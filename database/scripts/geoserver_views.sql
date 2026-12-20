-- ============================================================================
-- SIG-ARIC — Vues PostGIS prêtes à publier dans GeoServer (OGC WMS / WFS)
-- Exécuter après les migrations 001..006 et le chargement des données.
-- Respect strict de la classification N0–N3 (séparation publique / restreinte).
-- ============================================================================

-- 1. Vue publique / restreinte (N0 & N1 uniquement, aucun actif N2/N3 exposé)
CREATE OR REPLACE VIEW spatial.vw_gis_infrastructures_n0_n1 AS
SELECT
    i.id,
    i.code,
    i.name,
    s.code AS sector_code,
    s.name_fr AS sector_name,
    s.color_hex,
    w.code AS wilaya_code,
    w.name_fr AS wilaya_name,
    c.code AS commune_code,
    c.name_fr AS commune_name,
    i.classification::text AS classification,
    i.validation_status::text AS validation_status,
    i.is_synthetic,
    g.geom::geometry(Geometry, 4326) AS geom
FROM inventory.infrastructures i
JOIN spatial.infrastructure_geometries g
    ON g.infrastructure_id = i.id AND g.is_primary = TRUE
JOIN taxonomy.sectors s ON s.id = i.sector_id
JOIN territorial.communes c ON c.id = i.commune_id
JOIN territorial.wilayas w ON w.id = c.wilaya_id
WHERE i.classification IN ('N0_PUBLIC', 'N1_RESTRICTED')
  AND i.validation_status <> 'REJECTED';

-- 2. Vue complète (pour workspace GeoServer interne sécurisé / authentifié uniquement)
CREATE OR REPLACE VIEW spatial.vw_gis_infrastructures_all AS
SELECT
    i.id,
    i.code,
    i.name,
    s.code AS sector_code,
    s.name_fr AS sector_name,
    s.color_hex,
    w.code AS wilaya_code,
    w.name_fr AS wilaya_name,
    c.code AS commune_code,
    c.name_fr AS commune_name,
    i.classification::text AS classification,
    i.validation_status::text AS validation_status,
    i.is_synthetic,
    g.geom::geometry(Geometry, 4326) AS geom
FROM inventory.infrastructures i
JOIN spatial.infrastructure_geometries g
    ON g.infrastructure_id = i.id AND g.is_primary = TRUE
JOIN taxonomy.sectors s ON s.id = i.sector_id
JOIN territorial.communes c ON c.id = i.commune_id
JOIN territorial.wilayas w ON w.id = c.wilaya_id
WHERE i.validation_status <> 'REJECTED';

-- 3. Vue linéaire des dépendances orientées de service (ST_MakeLine amont -> aval)
CREATE OR REPLACE VIEW spatial.vw_gis_dependency_links AS
SELECT
    sd.id,
    su.code AS upstream_code,
    su.name AS upstream_name,
    sdn.code AS downstream_code,
    sdn.name AS downstream_name,
    dt.nature::text AS nature,
    sd.intensity,
    sd.threshold,
    sd.autonomy_hours,
    sd.validation_status::text AS validation_status,
    sd.is_synthetic,
    ST_MakeLine(ST_Centroid(gu.geom), ST_Centroid(gd.geom))::geometry(LineString, 4326) AS geom
FROM network.service_dependencies sd
JOIN inventory.infrastructure_services su ON su.id = sd.upstream_service_id
JOIN inventory.infrastructure_services sdn ON sdn.id = sd.downstream_service_id
JOIN spatial.infrastructure_geometries gu
    ON gu.infrastructure_id = su.infrastructure_id AND gu.is_primary = TRUE
JOIN spatial.infrastructure_geometries gd
    ON gd.infrastructure_id = sdn.infrastructure_id AND gd.is_primary = TRUE
JOIN network.dependency_types dt ON dt.id = sd.dependency_type_id
WHERE sd.validation_status <> 'REJECTED';

COMMENT ON VIEW spatial.vw_gis_infrastructures_n0_n1 IS
    'Vue GeoServer WMS/WFS limitée aux niveaux N0/N1 (aucun actif sensible N2/N3 exposé).';
COMMENT ON VIEW spatial.vw_gis_infrastructures_all IS
    'Vue GeoServer interne authentifiée couvrant toutes les classifications N0–N3.';
COMMENT ON VIEW spatial.vw_gis_dependency_links IS
    'Lignes orientées amont -> aval pour publication WMS des interdépendances SIG-ARIC.';
