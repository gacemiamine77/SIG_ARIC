#!/usr/bin/env python3
"""
SIG-ARIC — Procédure d'importation, validation, normalisation CRS et mise à jour.

Formats supportés : GeoJSON, GeoPackage (.gpkg), Shapefile (.shp), CSV (lon/lat).
Sécurité : requêtes SQL strictement paramétrées, aucune interpolation de chaîne,
identifiants d'environnement chargés depuis variables d'environnement (DB_DSN).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from pathlib import Path
from typing import Any

import geopandas as gpd
import psycopg
from shapely.geometry import mapping


TARGET_CRS = "EPSG:4326"
REQUIRED_COLUMNS = {"code", "name", "sector_code", "category_code", "type_code", "owner_code", "commune_code"}


def compute_file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_dataset(input_path: Path, lon_col: str, lat_col: str, source_crs: str | None) -> gpd.GeoDataFrame:
    ext = input_path.suffix.lower()
    if ext in {".geojson", ".json", ".gpkg", ".shp"}:
        gdf = gpd.read_file(input_path)
    elif ext == ".csv":
        import pandas as pd

        df = pd.read_csv(input_path)
        if lon_col not in df.columns or lat_col not in df.columns:
            raise ValueError(f"Colonnes coordonnées manquantes dans le CSV : {lon_col}, {lat_col}")
        gdf = gpd.GeoDataFrame(
            df,
            geometry=gpd.points_from_xy(df[lon_col], df[lat_col]),
            crs=source_crs or TARGET_CRS,
        )
    else:
        raise ValueError(f"Format non supporté : {ext}")

    if gdf.crs is None:
        if not source_crs:
            raise ValueError("CRS absent : veuillez fournir --source-crs explicitement.")
        gdf = gdf.set_crs(source_crs)

    if str(gdf.crs) != TARGET_CRS:
        gdf = gdf.to_crs(TARGET_CRS)

    return gdf


def validate_dataframe(gdf: gpd.GeoDataFrame) -> tuple[gpd.GeoDataFrame, list[str]]:
    issues: list[str] = []
    missing = REQUIRED_COLUMNS - set(gdf.columns)
    if missing:
        raise ValueError(f"Colonnes obligatoires manquantes : {sorted(missing)}")

    # Détection des doublons de code métier
    dupes = gdf[gdf["code"].duplicated()]["code"].tolist()
    if dupes:
        issues.append(f"Doublons détectés sur 'code' : {sorted(set(dupes))}")
        gdf = gdf.drop_duplicates(subset=["code"], keep="last")

    # Vérification géométrique basique
    invalid_geom_mask = gdf.geometry.isna() | ~gdf.geometry.is_valid
    if invalid_geom_mask.any():
        count = int(invalid_geom_mask.sum())
        issues.append(f"{count} géométrie(s) vide(s) ou invalide(s) réparée(s)/ignorée(s).")
        gdf = gdf[~gdf.geometry.isna()].copy()
        gdf["geometry"] = gdf.geometry.buffer(0)

    return gdf, issues


def upsert_infrastructures(
    conn: psycopg.Connection[Any],
    gdf: gpd.GeoDataFrame,
    source_code: str,
    version_tag: str,
    is_synthetic: bool,
    classification: str,
) -> dict[str, int]:
    inserted = 0
    updated = 0

    with conn.cursor() as cur:
        cur.execute("SELECT id FROM governance.data_sources WHERE code = %s", (source_code,))
        src_row = cur.fetchone()
        if not src_row:
            raise ValueError(f"Source inconnue : {source_code}")
        source_id = src_row[0]

        cur.execute("SELECT id, is_frozen FROM governance.data_versions WHERE version_tag = %s", (version_tag,))
        ver_row = cur.fetchone()
        if not ver_row:
            raise ValueError(f"Version inconnue : {version_tag}")
        version_id, is_frozen = ver_row
        if is_frozen:
            raise ValueError(f"La version {version_tag} est figée : créez une nouvelle version avant mise à jour.")

        for _, row in gdf.iterrows():
            code = str(row["code"]).strip()
            name = str(row["name"]).strip()
            geom_geojson = json.dumps(mapping(row.geometry))

            cur.execute(
                """
                SELECT
                    s.id, c.id, t.id, o.id, cm.id
                FROM taxonomy.sectors s
                JOIN taxonomy.infrastructure_categories c ON c.sector_id = s.id AND c.code = %s
                JOIN taxonomy.infrastructure_types t ON t.category_id = c.id AND t.code = %s
                JOIN inventory.infrastructure_owners o ON o.code = %s
                JOIN territorial.communes cm ON cm.code = %s
                WHERE s.code = %s
                """,
                (
                    str(row["category_code"]).strip(),
                    str(row["type_code"]).strip(),
                    str(row["owner_code"]).strip(),
                    str(row["commune_code"]).strip(),
                    str(row["sector_code"]).strip(),
                ),
            )
            refs = cur.fetchone()
            if not refs:
                raise ValueError(f"Références introuvables pour l'actif '{code}'.")
            sector_id, category_id, type_id, owner_id, commune_id = refs

            cur.execute(
                """
                INSERT INTO inventory.infrastructures (
                    code, name, sector_id, category_id, type_id, owner_id,
                    commune_id, source_id, data_version_id, classification,
                    validation_status, is_synthetic
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::governance.security_classification, 'PENDING_REVIEW', %s)
                ON CONFLICT (code) DO UPDATE SET
                    name = EXCLUDED.name,
                    sector_id = EXCLUDED.sector_id,
                    category_id = EXCLUDED.category_id,
                    type_id = EXCLUDED.type_id,
                    owner_id = EXCLUDED.owner_id,
                    commune_id = EXCLUDED.commune_id,
                    source_id = EXCLUDED.source_id,
                    data_version_id = EXCLUDED.data_version_id,
                    classification = EXCLUDED.classification,
                    is_synthetic = EXCLUDED.is_synthetic,
                    updated_at = NOW()
                RETURNING id, (xmax = 0) AS was_inserted
                """,
                (
                    code, name, sector_id, category_id, type_id, owner_id,
                    commune_id, source_id, version_id, classification, is_synthetic,
                ),
            )
            infra_id, was_inserted = cur.fetchone()
            if was_inserted:
                inserted += 1
            else:
                updated += 1

            # Mise à jour de la géométrie primaire normalisée en EPSG:4326
            cur.execute(
                """
                UPDATE spatial.infrastructure_geometries
                SET is_primary = FALSE
                WHERE infrastructure_id = %s AND is_primary = TRUE
                """,
                (infra_id,),
            )
            cur.execute(
                """
                INSERT INTO spatial.infrastructure_geometries (
                    infrastructure_id, geom_role, geom, is_primary, source_id
                ) VALUES (%s, 'PRIMARY_LOCATION', ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326), TRUE, %s)
                """,
                (infra_id, geom_geojson, source_id),
            )

    return {"inserted": inserted, "updated": updated}


def main() -> int:
    parser = argparse.ArgumentParser(description="Importation & mise à jour SIG-ARIC")
    parser.add_argument("input", type=Path, help="Fichier GeoJSON, GPKG, SHP ou CSV")
    parser.add_argument("--source-code", required=True, help="Code de governance.data_sources")
    parser.add_argument("--version-tag", required=True, help="Tag de governance.data_versions (non figée)")
    parser.add_argument("--classification", default="N1_RESTRICTED", choices=["N0_PUBLIC", "N1_RESTRICTED", "N2_SENSITIVE", "N3_CRITICAL"])
    parser.add_argument("--synthetic", action="store_true", help="Marquer explicitement les lignes importées comme synthétiques")
    parser.add_argument("--source-crs", default=None, help="CRS source si absent du fichier (ex. EPSG:32631)")
    parser.add_argument("--lon-col", default="lon")
    parser.add_argument("--lat-col", default="lat")
    parser.add_argument("--dry-run", action="store_true", help="Valider sans écrire en base")
    args = parser.parse_args()

    if not args.input.exists():
        print(f"Erreur : fichier introuvable : {args.input}", file=sys.stderr)
        return 1

    checksum = compute_file_sha256(args.input)
    gdf = load_dataset(args.input, args.lon_col, args.lat_col, args.source_crs)
    gdf, issues = validate_dataframe(gdf)
    print(f"Fichier : {args.input.name} | SHA-256 : {checksum[:16]}... | Entités valides : {len(gdf)}")
    for issue in issues:
        print(f"  [QUALITÉ] {issue}")

    if args.dry_run:
        print("Mode dry-run terminé sans modification en base.")
        return 0

    dsn = os.environ.get("DB_DSN")
    if not dsn:
        print("Erreur : variable d'environnement DB_DSN requise.", file=sys.stderr)
        return 1

    with psycopg.connect(dsn) as conn:
        stats = upsert_infrastructures(
            conn, gdf, args.source_code, args.version_tag, args.synthetic, args.classification
        )
        conn.commit()
    print(f"Import terminé : {stats['inserted']} insérée(s), {stats['updated']} mise(s) à jour.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
