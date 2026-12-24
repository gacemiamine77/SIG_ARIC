-- ============================================================================
-- SIG-ARIC — Migration 003 : Schémas taxonomy, inventory et spatial
-- ============================================================================

BEGIN;

-- ============================================================================
-- SCHÉMA : taxonomy (hiérarchie sectorielle extensible)
-- ============================================================================

CREATE TABLE IF NOT EXISTS taxonomy.sectors (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(15) NOT NULL UNIQUE, -- ex. 'ENE', 'HYD', 'EAU', 'SAN'...
    name_fr         VARCHAR(140) NOT NULL,
    name_ar         VARCHAR(140),
    description     TEXT,
    color_hex       CHAR(7) NOT NULL DEFAULT '#475569' CHECK (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
    display_order   SMALLINT NOT NULL DEFAULT 100,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS taxonomy.infrastructure_categories (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sector_id       UUID NOT NULL REFERENCES taxonomy.sectors(id),
    code            VARCHAR(25) NOT NULL,
    name_fr         VARCHAR(150) NOT NULL,
    parent_category_id UUID REFERENCES taxonomy.infrastructure_categories(id) ON DELETE SET NULL,
    description     TEXT,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (sector_id, code)
);

CREATE TABLE IF NOT EXISTS taxonomy.infrastructure_types (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id     UUID NOT NULL REFERENCES taxonomy.infrastructure_categories(id),
    code            VARCHAR(35) NOT NULL,
    name_fr         VARCHAR(160) NOT NULL,
    default_capacity_unit VARCHAR(40),
    default_autonomy_hours NUMERIC(8, 2) CHECK (default_autonomy_hours IS NULL OR default_autonomy_hours >= 0),
    is_critical_default BOOLEAN NOT NULL DEFAULT FALSE,
    attribute_schema JSONB NOT NULL DEFAULT '{}'::jsonb, -- extension métier sans ALTER TABLE
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (category_id, code)
);

CREATE TABLE IF NOT EXISTS taxonomy.service_types (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sector_id       UUID NOT NULL REFERENCES taxonomy.sectors(id),
    code            VARCHAR(40) NOT NULL UNIQUE,
    name_fr         VARCHAR(160) NOT NULL,
    unit            VARCHAR(40) NOT NULL, -- ex. 'MW', 'm3/j', 'lits', 'Gbps', 'véh/h'
    essentiality_tier SMALLINT NOT NULL CHECK (essentiality_tier BETWEEN 1 AND 3), -- 1 = vital
    default_vital_threshold NUMERIC(4, 3) NOT NULL DEFAULT 0.500 CHECK (default_vital_threshold BETWEEN 0 AND 1),
    description     TEXT
);

-- Lien d'intégrité optionnel sur governance.user_role_scopes.scope_sector_code
ALTER TABLE governance.user_role_scopes
    DROP CONSTRAINT IF EXISTS fk_scope_sector_code;
ALTER TABLE governance.user_role_scopes
    ADD CONSTRAINT fk_scope_sector_code
    FOREIGN KEY (scope_sector_code) REFERENCES taxonomy.sectors(code) ON UPDATE CASCADE;

-- ============================================================================
-- SCHÉMA : inventory (multi-composants, multi-services, historisé)
-- ============================================================================

CREATE TABLE IF NOT EXISTS inventory.infrastructure_owners (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(40) NOT NULL UNIQUE,
    name            VARCHAR(180) NOT NULL,
    organization_id UUID REFERENCES governance.organizations(id) ON DELETE SET NULL,
    operator_type   VARCHAR(40) NOT NULL CHECK (operator_type IN ('PUBLIC', 'PRIVATE', 'MIXED', 'INTERMUNICIPAL')),
    emergency_contact VARCHAR(160),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inventory.infrastructures (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(50) NOT NULL UNIQUE, -- identifiant métier national ex. 'DZ-16-ENE-0001'
    name            VARCHAR(200) NOT NULL,
    description     TEXT,
    sector_id       UUID NOT NULL REFERENCES taxonomy.sectors(id),
    category_id     UUID NOT NULL REFERENCES taxonomy.infrastructure_categories(id),
    type_id         UUID NOT NULL REFERENCES taxonomy.infrastructure_types(id),
    owner_id        UUID NOT NULL REFERENCES inventory.infrastructure_owners(id),
    commune_id      UUID NOT NULL REFERENCES territorial.communes(id),
    source_id       UUID NOT NULL REFERENCES governance.data_sources(id),
    data_version_id UUID REFERENCES governance.data_versions(id) ON DELETE SET NULL,
    classification  governance.security_classification NOT NULL DEFAULT 'N1_RESTRICTED',
    validation_status governance.validation_status NOT NULL DEFAULT 'PENDING_REVIEW',
    is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE,
    commissioning_year SMALLINT CHECK (commissioning_year IS NULL OR commissioning_year BETWEEN 1850 AND 2100),
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_infra_sector_commune
    ON inventory.infrastructures(sector_id, commune_id);
CREATE INDEX IF NOT EXISTS idx_infra_classification
    ON inventory.infrastructures(classification, validation_status);
CREATE INDEX IF NOT EXISTS idx_infra_name_trgm
    ON inventory.infrastructures USING GIN (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_infra_metadata_gin
    ON inventory.infrastructures USING GIN (metadata);

CREATE TABLE IF NOT EXISTS inventory.infrastructure_components (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    infrastructure_id UUID NOT NULL REFERENCES inventory.infrastructures(id) ON DELETE CASCADE,
    code            VARCHAR(50) NOT NULL,
    name            VARCHAR(160) NOT NULL,
    component_kind  VARCHAR(60) NOT NULL, -- ex. 'TRANSFORMER', 'BACKUP_GEN', 'PUMP', 'SERVER_RACK'
    is_backup       BOOLEAN NOT NULL DEFAULT FALSE,
    redundancy_count SMALLINT NOT NULL DEFAULT 1 CHECK (redundancy_count >= 1),
    autonomy_hours  NUMERIC(8, 2) NOT NULL DEFAULT 0 CHECK (autonomy_hours >= 0),
    state           inventory.operational_state NOT NULL DEFAULT 'OPERATIONAL',
    attributes      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (infrastructure_id, code)
);

CREATE TABLE IF NOT EXISTS inventory.infrastructure_services (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(60) NOT NULL UNIQUE,
    infrastructure_id UUID NOT NULL REFERENCES inventory.infrastructures(id) ON DELETE CASCADE,
    component_id    UUID REFERENCES inventory.infrastructure_components(id) ON DELETE SET NULL,
    service_type_id UUID NOT NULL REFERENCES taxonomy.service_types(id),
    name            VARCHAR(180) NOT NULL,
    is_essential    BOOLEAN NOT NULL DEFAULT TRUE,
    vital_threshold NUMERIC(4, 3) NOT NULL DEFAULT 0.500 CHECK (vital_threshold BETWEEN 0 AND 1),
    nominal_capacity NUMERIC(14, 3) CHECK (nominal_capacity IS NULL OR nominal_capacity > 0),
    capacity_unit   VARCHAR(40),
    served_population INTEGER NOT NULL DEFAULT 0 CHECK (served_population >= 0),
    autonomy_hours  NUMERIC(8, 2) NOT NULL DEFAULT 0 CHECK (autonomy_hours >= 0),
    degraded_mode_ratio NUMERIC(4, 3) NOT NULL DEFAULT 0.000 CHECK (degraded_mode_ratio BETWEEN 0 AND 1),
    aggregation_logic network.aggregation_logic NOT NULL DEFAULT 'CRITICAL_AND',
    confidence      governance.confidence_level NOT NULL DEFAULT 'EXPERT_NORMATIVE',
    is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_infra_services_infra
    ON inventory.infrastructure_services(infrastructure_id);
CREATE INDEX IF NOT EXISTS idx_infra_services_type
    ON inventory.infrastructure_services(service_type_id, is_essential);

CREATE TABLE IF NOT EXISTS inventory.infrastructure_status (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    infrastructure_id UUID NOT NULL REFERENCES inventory.infrastructures(id) ON DELETE CASCADE,
    state           inventory.operational_state NOT NULL,
    performance_ratio NUMERIC(4, 3) NOT NULL DEFAULT 1.000 CHECK (performance_ratio BETWEEN 0 AND 1),
    reason          TEXT,
    valid_from      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    valid_to        TIMESTAMPTZ,
    is_current      BOOLEAN NOT NULL DEFAULT TRUE,
    recorded_by     UUID REFERENCES governance.users(id) ON DELETE SET NULL,
    CHECK (valid_to IS NULL OR valid_to > valid_from)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_infra_status_current
    ON inventory.infrastructure_status(infrastructure_id) WHERE is_current = TRUE;

CREATE TABLE IF NOT EXISTS inventory.infrastructure_capacity (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    infrastructure_id UUID NOT NULL REFERENCES inventory.infrastructures(id) ON DELETE CASCADE,
    metric_name     VARCHAR(60) NOT NULL, -- ex. 'puissance_installee', 'debit_max'
    nominal_value   NUMERIC(14, 3) NOT NULL CHECK (nominal_value >= 0),
    available_value NUMERIC(14, 3) NOT NULL CHECK (available_value >= 0),
    reserve_value   NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (reserve_value >= 0),
    unit            VARCHAR(40) NOT NULL,
    measured_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_current      BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_infra_capacity_current
    ON inventory.infrastructure_capacity(infrastructure_id, metric_name) WHERE is_current = TRUE;

-- ============================================================================
-- SCHÉMA : spatial (multi-géométries & graphes physiques)
-- ============================================================================

CREATE TABLE IF NOT EXISTS spatial.infrastructure_geometries (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    infrastructure_id UUID NOT NULL REFERENCES inventory.infrastructures(id) ON DELETE CASCADE,
    component_id    UUID REFERENCES inventory.infrastructure_components(id) ON DELETE SET NULL,
    geom_role       spatial.geometry_role NOT NULL,
    geom            GEOMETRY(Geometry, 4326) NOT NULL,
    is_primary      BOOLEAN NOT NULL DEFAULT FALSE,
    precision_m     NUMERIC(10, 2) CHECK (precision_m IS NULL OR precision_m >= 0),
    source_id       UUID REFERENCES governance.data_sources(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_infra_geom_gist
    ON spatial.infrastructure_geometries USING GIST (geom);
CREATE UNIQUE INDEX IF NOT EXISTS uq_infra_geom_primary
    ON spatial.infrastructure_geometries(infrastructure_id) WHERE is_primary = TRUE;

CREATE TABLE IF NOT EXISTS spatial.network_nodes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(50) NOT NULL UNIQUE,
    sector_id       UUID NOT NULL REFERENCES taxonomy.sectors(id),
    infrastructure_id UUID REFERENCES inventory.infrastructures(id) ON DELETE SET NULL,
    node_kind       VARCHAR(60) NOT NULL, -- ex. 'SUBSTATION', 'VALVE', 'JUNCTION', 'POP_FIBER'
    geom            GEOMETRY(Point, 4326) NOT NULL,
    elevation_m     NUMERIC(8, 2),
    is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_network_nodes_geom
    ON spatial.network_nodes USING GIST (geom);

CREATE TABLE IF NOT EXISTS spatial.network_segments (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(60) NOT NULL UNIQUE,
    sector_id       UUID NOT NULL REFERENCES taxonomy.sectors(id),
    infrastructure_id UUID REFERENCES inventory.infrastructures(id) ON DELETE SET NULL,
    from_node_id    UUID NOT NULL REFERENCES spatial.network_nodes(id),
    to_node_id      UUID NOT NULL REFERENCES spatial.network_nodes(id),
    is_bidirectional BOOLEAN NOT NULL DEFAULT FALSE,
    voltage_or_diameter VARCHAR(40),
    capacity_value  NUMERIC(14, 3) CHECK (capacity_value IS NULL OR capacity_value > 0),
    capacity_unit   VARCHAR(40),
    length_km       NUMERIC(10, 3) CHECK (length_km IS NULL OR length_km >= 0),
    geom            GEOMETRY(LineString, 4326) NOT NULL,
    is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE,
    CHECK (from_node_id <> to_node_id)
);

CREATE INDEX IF NOT EXISTS idx_network_segments_geom
    ON spatial.network_segments USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_network_segments_topology
    ON spatial.network_segments(from_node_id, to_node_id, sector_id);

CREATE TABLE IF NOT EXISTS spatial.land_use (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    commune_id      UUID REFERENCES territorial.communes(id) ON DELETE SET NULL,
    land_class      VARCHAR(60) NOT NULL, -- URBAN, INDUSTRIAL, AGRICULTURAL, FOREST, FLOODPLAIN, COASTAL
    sensitivity_factor NUMERIC(4, 3) CHECK (sensitivity_factor IS NULL OR sensitivity_factor BETWEEN 0 AND 1),
    geom            GEOMETRY(MultiPolygon, 4326) NOT NULL,
    source_id       UUID REFERENCES governance.data_sources(id) ON DELETE SET NULL,
    is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_land_use_geom
    ON spatial.land_use USING GIST (geom);

CREATE TABLE IF NOT EXISTS spatial.transportation_networks (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(50) NOT NULL UNIQUE,
    mode            VARCHAR(30) NOT NULL CHECK (mode IN ('MOTORWAY', 'NATIONAL_ROAD', 'SECONDARY_ROAD', 'RAIL', 'MARITIME', 'AIR_CORRIDOR')),
    name            VARCHAR(160) NOT NULL,
    max_speed_kmh   SMALLINT CHECK (max_speed_kmh IS NULL OR max_speed_kmh > 0),
    strategic_level SMALLINT NOT NULL DEFAULT 2 CHECK (strategic_level BETWEEN 1 AND 3),
    geom            GEOMETRY(MultiLineString, 4326) NOT NULL,
    is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_transport_geom
    ON spatial.transportation_networks USING GIST (geom);

-- Triggers updated_at et SRID
DROP TRIGGER IF EXISTS trg_infra_updated ON inventory.infrastructures;
CREATE TRIGGER trg_infra_updated BEFORE UPDATE ON inventory.infrastructures
    FOR EACH ROW EXECUTE FUNCTION governance.set_updated_at();

DROP TRIGGER IF EXISTS trg_infra_services_updated ON inventory.infrastructure_services;
CREATE TRIGGER trg_infra_services_updated BEFORE UPDATE ON inventory.infrastructure_services
    FOR EACH ROW EXECUTE FUNCTION governance.set_updated_at();

DROP TRIGGER IF EXISTS trg_infra_geom_srid ON spatial.infrastructure_geometries;
CREATE TRIGGER trg_infra_geom_srid BEFORE INSERT OR UPDATE ON spatial.infrastructure_geometries
    FOR EACH ROW EXECUTE FUNCTION spatial.enforce_wgs84();

DROP TRIGGER IF EXISTS trg_net_nodes_srid ON spatial.network_nodes;
CREATE TRIGGER trg_net_nodes_srid BEFORE INSERT OR UPDATE ON spatial.network_nodes
    FOR EACH ROW EXECUTE FUNCTION spatial.enforce_wgs84();

DROP TRIGGER IF EXISTS trg_net_segments_srid ON spatial.network_segments;
CREATE TRIGGER trg_net_segments_srid BEFORE INSERT OR UPDATE ON spatial.network_segments
    FOR EACH ROW EXECUTE FUNCTION spatial.enforce_wgs84();

DROP TRIGGER IF EXISTS trg_land_use_srid ON spatial.land_use;
CREATE TRIGGER trg_land_use_srid BEFORE INSERT OR UPDATE ON spatial.land_use
    FOR EACH ROW EXECUTE FUNCTION spatial.enforce_wgs84();

DROP TRIGGER IF EXISTS trg_transport_srid ON spatial.transportation_networks;
CREATE TRIGGER trg_transport_srid BEFORE INSERT OR UPDATE ON spatial.transportation_networks
    FOR EACH ROW EXECUTE FUNCTION spatial.enforce_wgs84();

COMMIT;
