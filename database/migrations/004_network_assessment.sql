-- ============================================================================
-- SIG-ARIC — Migration 004 : Schémas network (interdépendances) et assessment
-- ============================================================================

BEGIN;

-- ============================================================================
-- SCHÉMA : network (réseaux multicouches & substitutions)
-- ============================================================================

CREATE TABLE IF NOT EXISTS network.dependency_types (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(35) NOT NULL UNIQUE, -- ex. 'ELEC_POWER', 'WATER_FLOW', 'TELECOM_DATA'
    name_fr         VARCHAR(140) NOT NULL,
    nature          network.dependency_nature NOT NULL,
    description     TEXT,
    default_lag_min INTEGER NOT NULL DEFAULT 0 CHECK (default_lag_min >= 0),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Liens macro entre infrastructures (ex. co-localisation géographique, alimentation brute)
CREATE TABLE IF NOT EXISTS network.infrastructure_dependencies (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    upstream_infra_id   UUID NOT NULL REFERENCES inventory.infrastructures(id) ON DELETE CASCADE,
    downstream_infra_id UUID NOT NULL REFERENCES inventory.infrastructures(id) ON DELETE CASCADE,
    dependency_type_id  UUID NOT NULL REFERENCES network.dependency_types(id),
    intensity       NUMERIC(4, 3) NOT NULL CHECK (intensity BETWEEN 0 AND 1),
    distance_m      NUMERIC(12, 2) CHECK (distance_m IS NULL OR distance_m >= 0),
    confidence      governance.confidence_level NOT NULL DEFAULT 'EXPERT_NORMATIVE',
    validation_status governance.validation_status NOT NULL DEFAULT 'PENDING_REVIEW',
    source_id       UUID REFERENCES governance.data_sources(id) ON DELETE SET NULL,
    notes           TEXT,
    is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (upstream_infra_id <> downstream_infra_id),
    UNIQUE (upstream_infra_id, downstream_infra_id, dependency_type_id)
);

CREATE INDEX IF NOT EXISTS idx_infra_deps_up ON network.infrastructure_dependencies(upstream_infra_id);
CREATE INDEX IF NOT EXISTS idx_infra_deps_down ON network.infrastructure_dependencies(downstream_infra_id);

-- Cœur analytique M4 : dépendances fonctionnelles orientées entre services
-- Sémantique : downstream_service dépend de upstream_service
CREATE TABLE IF NOT EXISTS network.service_dependencies (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    upstream_service_id UUID NOT NULL REFERENCES inventory.infrastructure_services(id) ON DELETE CASCADE,
    downstream_service_id UUID NOT NULL REFERENCES inventory.infrastructure_services(id) ON DELETE CASCADE,
    dependency_type_id  UUID NOT NULL REFERENCES network.dependency_types(id),
    intensity           NUMERIC(4, 3) NOT NULL CHECK (intensity BETWEEN 0 AND 1),
    threshold           NUMERIC(4, 3) NOT NULL DEFAULT 0.300 CHECK (threshold BETWEEN 0 AND 1),
    temporal_lag_min    INTEGER NOT NULL DEFAULT 0 CHECK (temporal_lag_min >= 0),
    autonomy_hours      NUMERIC(8, 2) NOT NULL DEFAULT 0 CHECK (autonomy_hours >= 0),
    substitutability    NUMERIC(4, 3) NOT NULL DEFAULT 0 CHECK (substitutability BETWEEN 0 AND 1),
    transfer_function   network.transfer_function_type NOT NULL DEFAULT 'STEP_THRESHOLD',
    confidence          governance.confidence_level NOT NULL DEFAULT 'EXPERT_NORMATIVE',
    validation_status   governance.validation_status NOT NULL DEFAULT 'PENDING_REVIEW',
    validation_source_id UUID REFERENCES governance.data_sources(id) ON DELETE SET NULL,
    data_version_id     UUID REFERENCES governance.data_versions(id) ON DELETE SET NULL,
    is_synthetic        BOOLEAN NOT NULL DEFAULT FALSE,
    rationale           TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (upstream_service_id <> downstream_service_id),
    UNIQUE (upstream_service_id, downstream_service_id, dependency_type_id)
);

CREATE INDEX IF NOT EXISTS idx_svc_deps_upstream
    ON network.service_dependencies(upstream_service_id, validation_status);
CREATE INDEX IF NOT EXISTS idx_svc_deps_downstream
    ON network.service_dependencies(downstream_service_id, validation_status);

CREATE TABLE IF NOT EXISTS network.dependency_parameters (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_dependency_id UUID NOT NULL REFERENCES network.service_dependencies(id) ON DELETE CASCADE,
    param_key           VARCHAR(60) NOT NULL, -- ex. 'concave_alpha', 'burn_rate_per_hour'
    param_value_numeric NUMERIC(14, 5),
    param_value_text    TEXT,
    uncertainty_low     NUMERIC(14, 5),
    uncertainty_high    NUMERIC(14, 5),
    unit                VARCHAR(40),
    UNIQUE (service_dependency_id, param_key)
);

CREATE TABLE IF NOT EXISTS network.alternative_services (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    primary_service_id  UUID NOT NULL REFERENCES inventory.infrastructure_services(id) ON DELETE CASCADE,
    alternative_service_id UUID NOT NULL REFERENCES inventory.infrastructure_services(id) ON DELETE CASCADE,
    max_substitution_ratio NUMERIC(4, 3) NOT NULL CHECK (max_substitution_ratio BETWEEN 0 AND 1),
    activation_delay_min INTEGER NOT NULL DEFAULT 0 CHECK (activation_delay_min >= 0),
    sustainable_duration_hours NUMERIC(8, 2) CHECK (sustainable_duration_hours IS NULL OR sustainable_duration_hours > 0),
    priority_rank       SMALLINT NOT NULL DEFAULT 1 CHECK (priority_rank >= 1),
    notes               TEXT,
    CHECK (primary_service_id <> alternative_service_id),
    UNIQUE (primary_service_id, alternative_service_id)
);

-- ============================================================================
-- SCHÉMA : assessment (séparation stricte Criticité / Vulnérabilité / Exposition / Risque)
-- ============================================================================

CREATE TABLE IF NOT EXISTS assessment.criticality_indicators (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    target_type         VARCHAR(20) NOT NULL CHECK (target_type IN ('INFRASTRUCTURE', 'SERVICE')),
    target_id           UUID NOT NULL,
    data_version_id     UUID NOT NULL REFERENCES governance.data_versions(id),
    service_importance  NUMERIC(4, 3) NOT NULL CHECK (service_importance BETWEEN 0 AND 1),
    dependent_count_score NUMERIC(4, 3) NOT NULL CHECK (dependent_count_score BETWEEN 0 AND 1),
    population_score    NUMERIC(4, 3) NOT NULL CHECK (population_score BETWEEN 0 AND 1),
    territorial_score   NUMERIC(4, 3) NOT NULL CHECK (territorial_score BETWEEN 0 AND 1),
    criticality_score   NUMERIC(4, 3) NOT NULL CHECK (criticality_score BETWEEN 0 AND 1),
    methodology_ref     VARCHAR(80) NOT NULL,
    weights_used        JSONB NOT NULL,
    uncertainty_band    NUMERIC(4, 3) CHECK (uncertainty_band IS NULL OR uncertainty_band BETWEEN 0 AND 1),
    computed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (target_type, target_id, data_version_id, methodology_ref)
);

CREATE TABLE IF NOT EXISTS assessment.vulnerability_indicators (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    target_type         VARCHAR(20) NOT NULL CHECK (target_type IN ('INFRASTRUCTURE', 'SERVICE')),
    target_id           UUID NOT NULL,
    data_version_id     UUID NOT NULL REFERENCES governance.data_versions(id),
    hazard_or_fault_type VARCHAR(60) NOT NULL, -- ex. 'POWER_OUTAGE', 'FLOOD', 'TELECOM_LOSS'
    redundancy_deficit  NUMERIC(4, 3) NOT NULL CHECK (redundancy_deficit BETWEEN 0 AND 1),
    substitution_deficit NUMERIC(4, 3) NOT NULL CHECK (substitution_deficit BETWEEN 0 AND 1),
    degraded_capacity_gap NUMERIC(4, 3) NOT NULL CHECK (degraded_capacity_gap BETWEEN 0 AND 1),
    autonomy_deficit    NUMERIC(4, 3) NOT NULL CHECK (autonomy_deficit BETWEEN 0 AND 1),
    vulnerability_score NUMERIC(4, 3) NOT NULL CHECK (vulnerability_score BETWEEN 0 AND 1),
    confidence          governance.confidence_level NOT NULL DEFAULT 'EXPERT_NORMATIVE',
    methodology_ref     VARCHAR(80) NOT NULL,
    computed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (target_type, target_id, data_version_id, hazard_or_fault_type)
);

CREATE TABLE IF NOT EXISTS assessment.exposure_assessments (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    target_type         VARCHAR(20) NOT NULL CHECK (target_type IN ('INFRASTRUCTURE', 'SERVICE')),
    target_id           UUID NOT NULL,
    hazard_name         VARCHAR(100) NOT NULL, -- ex. 'CRUE_DECENNALE', 'SEISME_MODERE'
    exposure_level      NUMERIC(4, 3) NOT NULL CHECK (exposure_level BETWEEN 0 AND 1),
    distance_to_hazard_m NUMERIC(12, 2) CHECK (distance_to_hazard_m IS NULL OR distance_to_hazard_m >= 0),
    overlap_geom        GEOMETRY(Geometry, 4326),
    source_id           UUID REFERENCES governance.data_sources(id) ON DELETE SET NULL,
    data_version_id     UUID NOT NULL REFERENCES governance.data_versions(id),
    assessed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_exposure_overlap_geom
    ON assessment.exposure_assessments USING GIST (overlap_geom);

CREATE TABLE IF NOT EXISTS assessment.risk_assessments (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    target_type         VARCHAR(20) NOT NULL CHECK (target_type IN ('INFRASTRUCTURE', 'SERVICE')),
    target_id           UUID NOT NULL,
    hazard_name         VARCHAR(100) NOT NULL,
    data_version_id     UUID NOT NULL REFERENCES governance.data_versions(id),
    criticality_id      UUID REFERENCES assessment.criticality_indicators(id) ON DELETE SET NULL,
    vulnerability_id    UUID REFERENCES assessment.vulnerability_indicators(id) ON DELETE SET NULL,
    exposure_id         UUID REFERENCES assessment.exposure_assessments(id) ON DELETE SET NULL,
    scenario_likelihood NUMERIC(5, 4) CHECK (scenario_likelihood IS NULL OR scenario_likelihood BETWEEN 0 AND 1),
    risk_score          NUMERIC(4, 3) NOT NULL CHECK (risk_score BETWEEN 0 AND 1),
    uncertainty_low     NUMERIC(4, 3) CHECK (uncertainty_low IS NULL OR uncertainty_low BETWEEN 0 AND 1),
    uncertainty_high    NUMERIC(4, 3) CHECK (uncertainty_high IS NULL OR uncertainty_high BETWEEN 0 AND 1),
    assumptions         TEXT NOT NULL,
    computed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_svc_deps_updated ON network.service_dependencies;
CREATE TRIGGER trg_svc_deps_updated BEFORE UPDATE ON network.service_dependencies
    FOR EACH ROW EXECUTE FUNCTION governance.set_updated_at();

DROP TRIGGER IF EXISTS trg_exposure_srid ON assessment.exposure_assessments;
CREATE TRIGGER trg_exposure_srid BEFORE INSERT OR UPDATE ON assessment.exposure_assessments
    FOR EACH ROW EXECUTE FUNCTION spatial.enforce_wgs84('overlap_geom');

COMMIT;
