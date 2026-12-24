# SIG-ARIC — Guide Base de Données PostgreSQL/PostGIS (Phase 2)

## Arborescence des livrables

- `docs/phase2/01_mcd_mld_mpd_uml.md` — MCD, MLD, MPD, diagramme UML et justifications fonctionnelles.
- `database/migrations/001_extensions_and_schemas.sql` — Extensions PostGIS, 9 schémas, types ENUM, fonctions socles et rôles.
- `database/migrations/002_governance_and_territorial.sql` — Schémas `governance` et `territorial`.
- `database/migrations/003_taxonomy_inventory_spatial.sql` — Schémas `taxonomy`, `inventory` et `spatial`.
- `database/migrations/004_network_assessment.sql` — Schémas `network` et `assessment`.
- `database/migrations/005_simulation_resilience.sql` — Schémas `simulation` et `resilience`.
- `database/migrations/006_views_and_integrity.sql` — Vues analytiques, vue de non-masquage critique et privilèges.
- `database/seeds/001_demo_data.sql` — Jeu pilote synthétique (Alger `16`, Blida `09`, Boumerdès `35`, 12 secteurs).
- `database/scripts/import_and_update.py` — Importation/validation/mise à jour GeoJSON, GPKG, SHP et CSV.
- `database/scripts/verify_schema.sql` — Tests automatisés d'intégrité, index GiST, audit immuable et drapeaux critiques.

## Installation rapide (PostgreSQL 16 + PostGIS 3.4)

```bash
export DB_DSN="postgresql://<user>:<password>@localhost:5432/sigaric_demo"

for f in database/migrations/00*.sql; do
  psql "$DB_DSN" -v ON_ERROR_STOP=1 -f "$f"
done

# Charger le jeu pilote synthétique (environnement DEMO uniquement)
psql "$DB_DSN" -v ON_ERROR_STOP=1 -f database/seeds/001_demo_data.sql

# Exécuter la suite de vérification
psql "$DB_DSN" -v ON_ERROR_STOP=1 -f database/scripts/verify_schema.sql
```

## Importation & mise à jour incrémentale

```bash
pip install geopandas shapely psycopg[binary] pandas

python3 database/scripts/import_and_update.py chemin/vers/actifs.geojson \
  --source-code SRC-DEMO-SYNTH-2026 \
  --version-tag v1.1.0-pilot-update \
  --classification N1_RESTRICTED \
  --synthetic \
  --dry-run
```

Retirez `--dry-run` pour appliquer la transaction `UPSERT` en base (interdit sur une version figée `is_frozen = TRUE`).

## Sauvegarde & restauration chiffrée (recommandation PROD)

```bash
# Sauvegarde logique compressée + chiffrement AES-256
pg_dump -Fc "$DB_DSN" | gpg --symmetric --cipher-algo AES256 -o sigaric_$(date +%F).dump.gpg

# Restauration
gpg --decrypt sigaric_YYYY-MM-DD.dump.gpg | pg_restore --clean --if-exists -d "$DB_DSN"
```
