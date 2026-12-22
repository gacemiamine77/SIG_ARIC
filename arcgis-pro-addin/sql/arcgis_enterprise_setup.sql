-- ============================================================================
-- SIG-ARIC — Préparation PostgreSQL / PostGIS pour ArcGIS Pro & ArcGIS Enterprise
-- Exécuter APRÈS database/migrations/00*.sql et database/scripts/geoserver_views.sql
--
-- Objectifs :
--   1. Fournir un identifiant entier unique `objectid` requis par les Query Layers
--      ArcGIS Pro et les Map/Feature Services ArcGIS Enterprise.
--   2. Créer un rôle PostgreSQL strictement en LECTURE SEULE limité au schéma `spatial`.
--   3. Préserver la séparation par niveau de classification (N0/N1 vs N0–N3).
-- ============================================================================

-- 1. Vue ArcGIS Enterprise / Pro — Public & Restreint (N0 & N1 uniquement)
CREATE OR REPLACE VIEW spatial.vw_arcgis_infrastructures_n0_n1 AS
SELECT
    ('x' || substr(md5(v.id::text), 1, 15))::bit(60)::bigint AS objectid,
    v.id::text AS id,
    v.code,
    v.name,
    v.sector_code,
    v.sector_name,
    v.color_hex,
    v.wilaya_code,
    v.wilaya_name,
    v.commune_code,
    v.commune_name,
    v.classification,
    v.validation_status,
    v.is_synthetic,
    v.geom
FROM spatial.vw_gis_infrastructures_n0_n1 v;

-- 2. Vue ArcGIS Enterprise / Pro — Complète (services Portal authentifiés uniquement)
CREATE OR REPLACE VIEW spatial.vw_arcgis_infrastructures_all AS
SELECT
    ('x' || substr(md5(v.id::text), 1, 15))::bit(60)::bigint AS objectid,
    v.id::text AS id,
    v.code,
    v.name,
    v.sector_code,
    v.sector_name,
    v.color_hex,
    v.wilaya_code,
    v.wilaya_name,
    v.commune_code,
    v.commune_name,
    v.classification,
    v.validation_status,
    v.is_synthetic,
    v.geom
FROM spatial.vw_gis_infrastructures_all v;

-- 3. Vue ArcGIS Enterprise / Pro — Liens d'interdépendances orientés
CREATE OR REPLACE VIEW spatial.vw_arcgis_dependency_links AS
SELECT
    ('x' || substr(md5(v.id::text), 1, 15))::bit(60)::bigint AS objectid,
    v.id::text AS id,
    v.upstream_code,
    v.upstream_name,
    v.downstream_code,
    v.downstream_name,
    v.nature,
    v.intensity,
    v.threshold,
    v.autonomy_hours,
    v.validation_status,
    v.is_synthetic,
    v.geom
FROM spatial.vw_gis_dependency_links v;

-- 4. Rôle PostgreSQL lecture seule pour ArcGIS Pro / Registered Data Store
--    Définir un mot de passe robuste hors dépôt Git :
--    ALTER ROLE sigaric_arcgis_ro WITH PASSWORD '<MOT_DE_PASSE_FORT>';
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigaric_arcgis_ro') THEN
        CREATE ROLE sigaric_arcgis_ro LOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOSUPERUSER;
    END IF;
END
$$;

DO $$
BEGIN
    EXECUTE format('REVOKE ALL ON DATABASE %I FROM sigaric_arcgis_ro', current_database());
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO sigaric_arcgis_ro', current_database());
END
$$;
GRANT USAGE ON SCHEMA public TO sigaric_arcgis_ro;
GRANT SELECT ON public.spatial_ref_sys TO sigaric_arcgis_ro;
GRANT SELECT ON public.geometry_columns TO sigaric_arcgis_ro;
GRANT USAGE ON SCHEMA spatial TO sigaric_arcgis_ro;
GRANT SELECT ON spatial.vw_arcgis_infrastructures_n0_n1 TO sigaric_arcgis_ro;
GRANT SELECT ON spatial.vw_arcgis_dependency_links TO sigaric_arcgis_ro;

-- Accorder la vue complète UNIQUEMENT à un rôle séparé pour le workspace sécurisé Portal :
-- GRANT SELECT ON spatial.vw_arcgis_infrastructures_all TO sigaric_arcgis_sec_ro;

COMMENT ON VIEW spatial.vw_arcgis_infrastructures_n0_n1 IS
    'Vue ArcGIS Pro / Enterprise (N0–N1) avec objectid entier déterministe.';
COMMENT ON VIEW spatial.vw_arcgis_infrastructures_all IS
    'Vue ArcGIS Enterprise authentifiée (N0–N3) avec objectid entier déterministe.';
COMMENT ON VIEW spatial.vw_arcgis_dependency_links IS
    'Vue linéaire des interdépendances SIG-ARIC prête pour publication ArcGIS Enterprise.';
