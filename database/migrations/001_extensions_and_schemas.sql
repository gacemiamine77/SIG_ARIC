-- ============================================================================
-- SIG-ARIC — Migration 001 : Extensions, schémas, types ENUM et fonctions socles
-- PostgreSQL 16+ / PostGIS 3.4+
-- ============================================================================

BEGIN;

-- 1. Extensions requises
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;     -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- contraintes d'exclusion temporelles/spatiales
CREATE EXTENSION IF NOT EXISTS pg_trgm;      -- recherche floue multicritères

-- 2. Création des 9 schémas fonctionnels isolés
CREATE SCHEMA IF NOT EXISTS governance;
CREATE SCHEMA IF NOT EXISTS territorial;
CREATE SCHEMA IF NOT EXISTS taxonomy;
CREATE SCHEMA IF NOT EXISTS inventory;
CREATE SCHEMA IF NOT EXISTS spatial;
CREATE SCHEMA IF NOT EXISTS network;
CREATE SCHEMA IF NOT EXISTS assessment;
CREATE SCHEMA IF NOT EXISTS simulation;
CREATE SCHEMA IF NOT EXISTS resilience;

-- 3. Types ENUM normalisés
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'security_classification') THEN
        CREATE TYPE governance.security_classification AS ENUM (
            'N0_PUBLIC',      -- Données publiques ou agrégées validées
            'N1_RESTRICTED',  -- Diffusion interne / institutionnelle restreinte
            'N2_SENSITIVE',   -- Caractéristiques techniques & dépendances détaillées
            'N3_CRITICAL'     -- Résultats multi-défaillances & plans opérationnels
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'validation_status') THEN
        CREATE TYPE governance.validation_status AS ENUM (
            'DRAFT',          -- Brouillon en cours de saisie
            'PENDING_REVIEW', -- En attente de vérification
            'VALIDATED',      -- Validé par autorité métier
            'DEPRECATED',     -- Obsolète / remplacé
            'REJECTED'        -- Rejeté au contrôle qualité
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'confidence_level') THEN
        CREATE TYPE governance.confidence_level AS ENUM (
            'VERIFIED_FIELD', -- Vérifié terrain / opérateur officiel
            'EXPERT_NORMATIVE', -- Estimation experte ou norme technique
            'INFERRED_MODEL', -- Inféré par analyse spatiale ou statistique
            'HYPOTHETICAL'    -- Hypothèse de scénario ou donnée synthétique
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'admin_level') THEN
        CREATE TYPE territorial.admin_level AS ENUM (
            'COUNTRY',
            'REGION',
            'WILAYA',
            'COMMUNE'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'operational_state') THEN
        CREATE TYPE inventory.operational_state AS ENUM (
            'OPERATIONAL',
            'DEGRADED',
            'MAINTENANCE',
            'STANDBY',
            'OUT_OF_SERVICE',
            'PLANNED',
            'DECOMMISSIONED'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'geometry_role') THEN
        CREATE TYPE spatial.geometry_role AS ENUM (
            'PRIMARY_LOCATION',   -- Point de référence principal
            'SITE_FOOTPRINT',     -- Emprise bâtie / parcelle (Polygon/MultiPolygon)
            'SERVICE_AREA',       -- Zone de desserte estimée
            'LINEAR_CORRIDOR',    -- Tracé linéaire (LineString/MultiLineString)
            'ACCESS_POINT',       -- Accès routier / secours
            'BUFFER_SAFETY'       -- Périmètre de sécurité interne
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'dependency_nature') THEN
        CREATE TYPE network.dependency_nature AS ENUM (
            'PHYSICAL',           -- Flux matière/énergie (électricité, gaz, eau)
            'DIGITAL_CYBER',      -- Télécoms, fibre, SCADA, données
            'GEOGRAPHIC',         -- Co-localisation spatiale / corridor partagé
            'FUNCTIONAL_ORG'      -- Logistique, maintenance, décision, accès
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'transfer_function_type') THEN
        CREATE TYPE network.transfer_function_type AS ENUM (
            'LINEAR',             -- Dégradation proportionnelle
            'STEP_THRESHOLD',     -- Bascule brutale sous le seuil
            'CONCAVE_BUFFER',     -- Amortissement initial puis chute
            'CONVEX_CRITICAL'     -- Chute rapide dès petite dégradation
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'aggregation_logic') THEN
        CREATE TYPE network.aggregation_logic AS ENUM (
            'CRITICAL_AND',       -- Le maillon le plus faible domine (min)
            'WEIGHTED_SUM',       -- Combinaison pondérée des apports
            'REDUNDANT_OR'        -- Une voie alternative suffisante compense (max)
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'perturbation_type') THEN
        CREATE TYPE simulation.perturbation_type AS ENUM (
            'TECHNICAL_FAULT',
            'ACCIDENTAL_FAILURE',
            'SUPPLY_INTERRUPTION',
            'ENVIRONMENTAL_EVENT',
            'EXTREME_WEATHER',
            'SERVICE_UNAVAILABILITY',
            'TRANSPORT_DISRUPTION',
            'TELECOM_DISRUPTION',
            'MULTIPLE_FAILURE'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'simulation_status') THEN
        CREATE TYPE simulation.simulation_status AS ENUM (
            'QUEUED',
            'RUNNING',
            'COMPLETED',
            'FAILED',
            'CANCELLED',
            'ARCHIVED'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'consequence_certainty') THEN
        CREATE TYPE simulation.consequence_certainty AS ENUM (
            'CERTAIN',            -- Conséquence directe sur lien validé
            'ESTIMATED',          -- Conséquence estimée via modèle spatial/démographique
            'HYPOTHETICAL'        -- Conséquence liée à lien inféré ou scénario exploratoire
        );
    END IF;
END $$;

-- 4. Fonctions utilitaires transverses
CREATE OR REPLACE FUNCTION governance.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- Protection append-only pour governance.audit_logs
CREATE OR REPLACE FUNCTION governance.prevent_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Les journaux d''audit SIG-ARIC sont immuables (opération % interdite).', TG_OP;
END;
$$;

-- Vérification SRID EPSG:4326 (compatible geom, overlap_geom, affected_geom ou TG_ARGV[0])
CREATE OR REPLACE FUNCTION spatial.enforce_wgs84()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_col TEXT := COALESCE(
        NULLIF(TG_ARGV[0], ''),
        CASE
            WHEN TG_TABLE_SCHEMA = 'assessment' AND TG_TABLE_NAME = 'exposure_assessments' THEN 'overlap_geom'
            WHEN TG_TABLE_SCHEMA = 'simulation' AND TG_TABLE_NAME = 'scenario_events' THEN 'affected_geom'
            ELSE 'geom'
        END
    );
    v_geom geometry;
BEGIN
    EXECUTE format('SELECT ($1).%I', v_col) INTO v_geom USING NEW;
    IF v_geom IS NOT NULL AND ST_SRID(v_geom) <> 4326 THEN
        RAISE EXCEPTION 'La géométrie (%.%) doit être stockée en EPSG:4326 (reçu: %).',
            TG_TABLE_NAME, v_col, ST_SRID(v_geom);
    END IF;
    RETURN NEW;
END;
$$;

-- 5. Rôles base de données à moindre privilège (sans mot de passe codé en dur)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigaric_readonly') THEN
        CREATE ROLE sigaric_readonly NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigaric_analyst') THEN
        CREATE ROLE sigaric_analyst NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigaric_simulator') THEN
        CREATE ROLE sigaric_simulator NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigaric_admin') THEN
        CREATE ROLE sigaric_admin NOLOGIN;
    END IF;
END $$;

COMMENT ON SCHEMA governance IS 'Administration, RBAC/ABAC, classification, sources, qualité, versioning et audit immuable.';
COMMENT ON SCHEMA territorial IS 'Référentiel administratif hiérarchique (pays, régions, wilayas, communes) et population.';
COMMENT ON SCHEMA taxonomy IS 'Nomenclature sectorielle extensible (12 secteurs initiaux → catégories → types → services).';
COMMENT ON SCHEMA inventory IS 'Inventaire des infrastructures critiques, composants, services, propriétaires, statuts et capacités.';
COMMENT ON SCHEMA spatial IS 'Multi-géométries vectorielles EPSG:4326, graphe physique, occupation du sol et transport.';
COMMENT ON SCHEMA network IS 'Modélisation multicouche des interdépendances (services, actifs, paramètres, substitutions).';
COMMENT ON SCHEMA assessment IS 'Évaluations séparées de criticité (C), vulnérabilité (V), exposition (E) et risque (R).';
COMMENT ON SCHEMA simulation IS 'Scénarios préventifs, événements, exécutions reproductibles et propagation en cascade.';
COMMENT ON SCHEMA resilience IS 'Profils temporels Q(t), indicateurs à 8 dimensions, plans de continuité et rétablissement.';

COMMIT;
