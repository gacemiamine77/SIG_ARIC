-- ============================================================================
-- SIG-ARIC — Migration 002 : Schémas governance et territorial
-- ============================================================================

BEGIN;

-- ============================================================================
-- SCHÉMA : governance
-- ============================================================================

CREATE TABLE IF NOT EXISTS governance.organizations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(40) NOT NULL UNIQUE,
    name            VARCHAR(180) NOT NULL,
    org_type        VARCHAR(60) NOT NULL CHECK (org_type IN (
                        'MINISTRY', 'PUBLIC_OPERATOR', 'LOCAL_AUTHORITY',
                        'EMERGENCY_SERVICE', 'REGULATOR', 'RESEARCH', 'PRIVATE_ESSENTIAL'
                    )),
    parent_org_id   UUID REFERENCES governance.organizations(id) ON DELETE SET NULL,
    contact_email   VARCHAR(180),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS governance.roles (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(40) NOT NULL UNIQUE,
    name            VARCHAR(120) NOT NULL,
    description     TEXT,
    max_classification governance.security_classification NOT NULL DEFAULT 'N1_RESTRICTED',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS governance.permissions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(80) NOT NULL UNIQUE, -- ex. 'simulation:run', 'export:n2'
    module_code     VARCHAR(10) NOT NULL,        -- M1..M10
    description     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS governance.role_permissions (
    role_id         UUID NOT NULL REFERENCES governance.roles(id) ON DELETE CASCADE,
    permission_id   UUID NOT NULL REFERENCES governance.permissions(id) ON DELETE CASCADE,
    PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS governance.users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           VARCHAR(180) NOT NULL UNIQUE,
    full_name       VARCHAR(160) NOT NULL,
    password_hash   TEXT NOT NULL, -- Argon2id géré par le backend (jamais en clair)
    organization_id UUID NOT NULL REFERENCES governance.organizations(id),
    mfa_enabled     BOOLEAN NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at   TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS governance.data_sources (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(50) NOT NULL UNIQUE,
    name            VARCHAR(200) NOT NULL,
    source_type     VARCHAR(50) NOT NULL CHECK (source_type IN (
                        'INSTITUTIONAL', 'FIELD_SURVEY', 'SATELLITE_RASTER',
                        'STATISTICAL', 'OGC_SERVICE', 'OPEN_DATA', 'SYNTHETIC_DEMO'
                    )),
    provider_org_id UUID REFERENCES governance.organizations(id) ON DELETE SET NULL,
    original_crs    VARCHAR(40) NOT NULL DEFAULT 'EPSG:4326',
    reference_date  DATE NOT NULL,
    spatial_accuracy_m NUMERIC(10, 2) CHECK (spatial_accuracy_m IS NULL OR spatial_accuracy_m >= 0),
    license_notes   TEXT,
    validation_status governance.validation_status NOT NULL DEFAULT 'PENDING_REVIEW',
    classification  governance.security_classification NOT NULL DEFAULT 'N1_RESTRICTED',
    is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS governance.data_versions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version_tag     VARCHAR(50) NOT NULL UNIQUE, -- ex. 'v1.0.0-pilot-demo'
    environment     VARCHAR(20) NOT NULL CHECK (environment IN ('DEV', 'DEMO', 'PROD')),
    description     TEXT NOT NULL,
    is_frozen       BOOLEAN NOT NULL DEFAULT FALSE, -- figée dès qu'utilisée en simulation
    created_by      UUID REFERENCES governance.users(id) ON DELETE SET NULL,
    snapshot_checksum VARCHAR(64),
    is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS governance.data_quality (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_schema   VARCHAR(40) NOT NULL,
    entity_table    VARCHAR(60) NOT NULL,
    entity_id       UUID NOT NULL,
    source_id       UUID REFERENCES governance.data_sources(id) ON DELETE SET NULL,
    completeness_score NUMERIC(4, 3) NOT NULL CHECK (completeness_score BETWEEN 0 AND 1),
    positional_score   NUMERIC(4, 3) NOT NULL CHECK (positional_score BETWEEN 0 AND 1),
    consistency_score  NUMERIC(4, 3) NOT NULL CHECK (consistency_score BETWEEN 0 AND 1),
    timeliness_score   NUMERIC(4, 3) NOT NULL CHECK (timeliness_score BETWEEN 0 AND 1),
    overall_score      NUMERIC(4, 3) GENERATED ALWAYS AS (
                           ROUND((completeness_score + positional_score + consistency_score + timeliness_score) / 4.0, 3)
                       ) STORED,
    issues          JSONB NOT NULL DEFAULT '[]'::jsonb,
    checked_by      UUID REFERENCES governance.users(id) ON DELETE SET NULL,
    checked_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_data_quality_entity
    ON governance.data_quality(entity_schema, entity_table, entity_id);

-- Journal d'audit immuable (append-only)
CREATE TABLE IF NOT EXISTS governance.audit_logs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_user_id   UUID REFERENCES governance.users(id) ON DELETE SET NULL,
    action          VARCHAR(60) NOT NULL, -- LOGIN, READ_N2, EXPORT, CREATE, UPDATE, DELETE, SIM_RUN
    module_code     VARCHAR(10) NOT NULL,
    entity_schema   VARCHAR(40),
    entity_table    VARCHAR(60),
    entity_id       UUID,
    classification  governance.security_classification,
    client_ip       INET,
    outcome         VARCHAR(20) NOT NULL CHECK (outcome IN ('SUCCESS', 'DENIED', 'ERROR')),
    details         JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_time
    ON governance.audit_logs USING BRIN (occurred_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor
    ON governance.audit_logs(actor_user_id, occurred_at DESC);

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON governance.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
    BEFORE UPDATE OR DELETE ON governance.audit_logs
    FOR EACH ROW EXECUTE FUNCTION governance.prevent_audit_mutation();

-- ============================================================================
-- SCHÉMA : territorial
-- ============================================================================

CREATE TABLE IF NOT EXISTS territorial.countries (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    iso_code        CHAR(2) NOT NULL UNIQUE, -- ex. 'DZ'
    name_fr         VARCHAR(120) NOT NULL,
    name_ar         VARCHAR(120),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS territorial.regions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    country_id      UUID NOT NULL REFERENCES territorial.countries(id),
    code            VARCHAR(20) NOT NULL UNIQUE, -- ex. 'DZ-CENTRE'
    name_fr         VARCHAR(120) NOT NULL,
    name_ar         VARCHAR(120),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS territorial.wilayas (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    region_id       UUID NOT NULL REFERENCES territorial.regions(id),
    code            VARCHAR(10) NOT NULL UNIQUE, -- code ONS officiel '01'..'58'
    name_fr         VARCHAR(120) NOT NULL,
    name_ar         VARCHAR(120),
    metric_crs_epsg INTEGER NOT NULL DEFAULT 32631 CHECK (metric_crs_epsg IN (32629, 32630, 32631, 32632, 30791)),
    population_est  INTEGER CHECK (population_est IS NULL OR population_est >= 0),
    area_km2        NUMERIC(12, 2) CHECK (area_km2 IS NULL OR area_km2 > 0),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS territorial.communes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wilaya_id       UUID NOT NULL REFERENCES territorial.wilayas(id),
    code            VARCHAR(15) NOT NULL UNIQUE, -- ex. '1601'
    name_fr         VARCHAR(140) NOT NULL,
    name_ar         VARCHAR(140),
    population_est  INTEGER CHECK (population_est IS NULL OR population_est >= 0),
    is_urban        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_communes_wilaya ON territorial.communes(wilaya_id);
CREATE INDEX IF NOT EXISTS idx_communes_name_trgm ON territorial.communes USING GIN (name_fr gin_trgm_ops);

CREATE TABLE IF NOT EXISTS territorial.administrative_boundaries (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    level           territorial.admin_level NOT NULL,
    entity_id       UUID NOT NULL, -- FK logique vers country/region/wilaya/commune
    geom            GEOMETRY(MultiPolygon, 4326) NOT NULL,
    centroid        GEOMETRY(Point, 4326) GENERATED ALWAYS AS (ST_Centroid(geom)) STORED,
    source_id       UUID REFERENCES governance.data_sources(id) ON DELETE SET NULL,
    reference_year  SMALLINT CHECK (reference_year BETWEEN 1962 AND 2100),
    is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (level, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_admin_boundaries_geom
    ON territorial.administrative_boundaries USING GIST (geom);

CREATE TABLE IF NOT EXISTS territorial.population_distribution (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    commune_id      UUID NOT NULL REFERENCES territorial.communes(id),
    grid_code       VARCHAR(40),
    population_count INTEGER NOT NULL CHECK (population_count >= 0),
    vulnerable_share NUMERIC(4, 3) CHECK (vulnerable_share IS NULL OR vulnerable_share BETWEEN 0 AND 1),
    density_per_km2 NUMERIC(12, 2) CHECK (density_per_km2 IS NULL OR density_per_km2 >= 0),
    reference_year  SMALLINT NOT NULL CHECK (reference_year BETWEEN 1990 AND 2100),
    geom            GEOMETRY(MultiPolygon, 4326) NOT NULL,
    source_id       UUID REFERENCES governance.data_sources(id) ON DELETE SET NULL,
    is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_pop_dist_geom
    ON territorial.population_distribution USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_pop_dist_commune
    ON territorial.population_distribution(commune_id);

-- Table ABAC (placée après territorial et avant taxonomy FK ajoutée en migration 003)
CREATE TABLE IF NOT EXISTS governance.user_role_scopes (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID NOT NULL REFERENCES governance.users(id) ON DELETE CASCADE,
    role_id             UUID NOT NULL REFERENCES governance.roles(id) ON DELETE CASCADE,
    scope_region_id     UUID REFERENCES territorial.regions(id) ON DELETE CASCADE,
    scope_wilaya_id     UUID REFERENCES territorial.wilayas(id) ON DELETE CASCADE,
    scope_sector_code   VARCHAR(15), -- NULL = tous secteurs
    max_classification  governance.security_classification NOT NULL DEFAULT 'N1_RESTRICTED',
    valid_from          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    valid_to            TIMESTAMPTZ,
    CHECK (valid_to IS NULL OR valid_to > valid_from)
);

CREATE INDEX IF NOT EXISTS idx_user_role_scopes_user
    ON governance.user_role_scopes(user_id, role_id);

-- Triggers updated_at
DROP TRIGGER IF EXISTS trg_orgs_updated ON governance.organizations;
CREATE TRIGGER trg_orgs_updated BEFORE UPDATE ON governance.organizations
    FOR EACH ROW EXECUTE FUNCTION governance.set_updated_at();

DROP TRIGGER IF EXISTS trg_users_updated ON governance.users;
CREATE TRIGGER trg_users_updated BEFORE UPDATE ON governance.users
    FOR EACH ROW EXECUTE FUNCTION governance.set_updated_at();

DROP TRIGGER IF EXISTS trg_admin_bounds_srid ON territorial.administrative_boundaries;
CREATE TRIGGER trg_admin_bounds_srid BEFORE INSERT OR UPDATE ON territorial.administrative_boundaries
    FOR EACH ROW EXECUTE FUNCTION spatial.enforce_wgs84();

DROP TRIGGER IF EXISTS trg_pop_dist_srid ON territorial.population_distribution;
CREATE TRIGGER trg_pop_dist_srid BEFORE INSERT OR UPDATE ON territorial.population_distribution
    FOR EACH ROW EXECUTE FUNCTION spatial.enforce_wgs84();

COMMIT;
