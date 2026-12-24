-- ============================================================================
-- SIG-ARIC — Migration 005 : Schémas simulation et resilience
-- ============================================================================

BEGIN;

-- ============================================================================
-- SCHÉMA : simulation (préventive, déterministe, traçable et reproductible)
-- ============================================================================

CREATE TABLE IF NOT EXISTS simulation.scenarios (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code                VARCHAR(50) NOT NULL UNIQUE,
    name                VARCHAR(200) NOT NULL,
    description         TEXT NOT NULL,
    perturbation_type   simulation.perturbation_type NOT NULL,
    data_version_id     UUID NOT NULL REFERENCES governance.data_versions(id),
    scope_wilaya_ids    UUID[] NOT NULL DEFAULT '{}'::uuid[],
    horizon_hours       NUMERIC(8, 2) NOT NULL CHECK (horizon_hours > 0),
    time_step_minutes   INTEGER NOT NULL DEFAULT 15 CHECK (time_step_minutes > 0),
    classification      governance.security_classification NOT NULL DEFAULT 'N2_SENSITIVE',
    is_synthetic        BOOLEAN NOT NULL DEFAULT FALSE,
    assumptions         TEXT NOT NULL,
    created_by          UUID REFERENCES governance.users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS simulation.scenario_parameters (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scenario_id         UUID NOT NULL REFERENCES simulation.scenarios(id) ON DELETE CASCADE,
    param_key           VARCHAR(60) NOT NULL, -- ex. 'enable_backups', 'mode', 'confidence_filter'
    param_value         JSONB NOT NULL,
    description         TEXT,
    UNIQUE (scenario_id, param_key)
);

CREATE TABLE IF NOT EXISTS simulation.scenario_events (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scenario_id         UUID NOT NULL REFERENCES simulation.scenarios(id) ON DELETE CASCADE,
    target_type         VARCHAR(20) NOT NULL CHECK (target_type IN ('INFRASTRUCTURE', 'SERVICE', 'SEGMENT', 'SPATIAL_ZONE')),
    target_id           UUID, -- NULL uniquement si SPATIAL_ZONE
    perturbation_type   simulation.perturbation_type NOT NULL,
    start_offset_min    INTEGER NOT NULL DEFAULT 0 CHECK (start_offset_min >= 0),
    duration_min        INTEGER NOT NULL CHECK (duration_min > 0),
    degradation_ratio   NUMERIC(4, 3) NOT NULL CHECK (degradation_ratio BETWEEN 0 AND 1), -- 1.0 = perte totale
    restoration_delay_min INTEGER NOT NULL DEFAULT 0 CHECK (restoration_delay_min >= 0),
    affected_geom       GEOMETRY(Geometry, 4326),
    notes               TEXT,
    CHECK (target_type = 'SPATIAL_ZONE' OR target_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_scenario_events_geom
    ON simulation.scenario_events USING GIST (affected_geom);

CREATE TABLE IF NOT EXISTS simulation.simulation_runs (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scenario_id         UUID NOT NULL REFERENCES simulation.scenarios(id) ON DELETE CASCADE,
    data_version_id     UUID NOT NULL REFERENCES governance.data_versions(id),
    run_number          INTEGER NOT NULL DEFAULT 1,
    engine_version      VARCHAR(40) NOT NULL DEFAULT 'det-v1.0.0',
    mode                VARCHAR(25) NOT NULL DEFAULT 'DETERMINISTIC' CHECK (mode IN ('DETERMINISTIC', 'INTERVAL_BOUNDED', 'MONTE_CARLO')),
    random_seed         BIGINT,
    params_hash         VARCHAR(64) NOT NULL, -- garantit la reproductibilité
    status              simulation.simulation_status NOT NULL DEFAULT 'QUEUED',
    started_at          TIMESTAMPTZ,
    completed_at        TIMESTAMPTZ,
    triggered_by        UUID REFERENCES governance.users(id) ON DELETE SET NULL,
    error_message       TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (scenario_id, run_number)
);

CREATE TABLE IF NOT EXISTS simulation.simulation_results (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id              UUID NOT NULL UNIQUE REFERENCES simulation.simulation_runs(id) ON DELETE CASCADE,
    total_services_evaluated INTEGER NOT NULL CHECK (total_services_evaluated >= 0),
    services_degraded_count  INTEGER NOT NULL CHECK (services_degraded_count >= 0),
    services_critical_breach INTEGER NOT NULL CHECK (services_critical_breach >= 0),
    affected_population_est  INTEGER NOT NULL DEFAULT 0 CHECK (affected_population_est >= 0),
    affected_health_facilities INTEGER NOT NULL DEFAULT 0 CHECK (affected_health_facilities >= 0),
    estimated_recovery_hours NUMERIC(8, 2) CHECK (estimated_recovery_hours IS NULL OR estimated_recovery_hours >= 0),
    max_cascade_depth        SMALLINT NOT NULL DEFAULT 0 CHECK (max_cascade_depth >= 0),
    summary_metrics          JSONB NOT NULL DEFAULT '{}'::jsonb,
    computed_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS simulation.affected_services (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id              UUID NOT NULL REFERENCES simulation.simulation_runs(id) ON DELETE CASCADE,
    service_id          UUID NOT NULL REFERENCES inventory.infrastructure_services(id) ON DELETE CASCADE,
    min_performance     NUMERIC(4, 3) NOT NULL CHECK (min_performance BETWEEN 0 AND 1),
    time_below_vital_min INTEGER NOT NULL DEFAULT 0 CHECK (time_below_vital_min >= 0),
    first_impact_min    INTEGER,
    recovery_min        INTEGER,
    backup_activated    BOOLEAN NOT NULL DEFAULT FALSE,
    alternative_used    BOOLEAN NOT NULL DEFAULT FALSE,
    impact_certainty    simulation.consequence_certainty NOT NULL DEFAULT 'HYPOTHETICAL',
    breached_vital_threshold BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (run_id, service_id)
);

CREATE INDEX IF NOT EXISTS idx_affected_services_run_breach
    ON simulation.affected_services(run_id, breached_vital_threshold, impact_certainty);

CREATE TABLE IF NOT EXISTS simulation.cascading_effects (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id              UUID NOT NULL REFERENCES simulation.simulation_runs(id) ON DELETE CASCADE,
    step_index          INTEGER NOT NULL CHECK (step_index >= 0),
    elapsed_min         INTEGER NOT NULL CHECK (elapsed_min >= 0),
    cascade_depth       SMALLINT NOT NULL CHECK (cascade_depth >= 0),
    trigger_dependency_id UUID REFERENCES network.service_dependencies(id) ON DELETE SET NULL,
    upstream_service_id UUID REFERENCES inventory.infrastructure_services(id) ON DELETE SET NULL,
    downstream_service_id UUID NOT NULL REFERENCES inventory.infrastructure_services(id) ON DELETE CASCADE,
    buffer_depleted     BOOLEAN NOT NULL DEFAULT FALSE,
    performance_before  NUMERIC(4, 3) NOT NULL CHECK (performance_before BETWEEN 0 AND 1),
    performance_after   NUMERIC(4, 3) NOT NULL CHECK (performance_after BETWEEN 0 AND 1),
    certainty           simulation.consequence_certainty NOT NULL DEFAULT 'HYPOTHETICAL',
    explanation         TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cascading_run_step
    ON simulation.cascading_effects(run_id, step_index, cascade_depth);

-- ============================================================================
-- SCHÉMA : resilience (profils Q(t), 8 dimensions, plans et rétablissement)
-- ============================================================================

CREATE TABLE IF NOT EXISTS resilience.performance_profiles (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id              UUID NOT NULL REFERENCES simulation.simulation_runs(id) ON DELETE CASCADE,
    service_id          UUID REFERENCES inventory.infrastructure_services(id) ON DELETE CASCADE, -- NULL = agrégat territoire/secteur
    scope_type          VARCHAR(20) NOT NULL CHECK (scope_type IN ('SERVICE', 'SECTOR', 'WILAYA', 'TERRITORY')),
    scope_code          VARCHAR(50) NOT NULL,
    time_step           INTEGER NOT NULL CHECK (time_step >= 0),
    elapsed_min         INTEGER NOT NULL CHECK (elapsed_min >= 0),
    performance_q       NUMERIC(4, 3) NOT NULL CHECK (performance_q BETWEEN 0 AND 1),
    q_low               NUMERIC(4, 3) CHECK (q_low IS NULL OR q_low BETWEEN 0 AND 1),
    q_high              NUMERIC(4, 3) CHECK (q_high IS NULL OR q_high BETWEEN 0 AND 1)
);

CREATE INDEX IF NOT EXISTS idx_perf_profiles_lookup
    ON resilience.performance_profiles(run_id, scope_type, scope_code, time_step);

CREATE TABLE IF NOT EXISTS resilience.resilience_indicators (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id              UUID NOT NULL REFERENCES simulation.simulation_runs(id) ON DELETE CASCADE,
    scope_type          VARCHAR(20) NOT NULL CHECK (scope_type IN ('SECTOR', 'WILAYA', 'REGION', 'TERRITORY')),
    scope_code          VARCHAR(50) NOT NULL,
    -- Les 8 dimensions normalisées [0..1]
    robustness          NUMERIC(4, 3) NOT NULL CHECK (robustness BETWEEN 0 AND 1),
    redundancy          NUMERIC(4, 3) NOT NULL CHECK (redundancy BETWEEN 0 AND 1),
    adaptability        NUMERIC(4, 3) NOT NULL CHECK (adaptability BETWEEN 0 AND 1),
    substitutability    NUMERIC(4, 3) NOT NULL CHECK (substitutability BETWEEN 0 AND 1),
    continuity          NUMERIC(4, 3) NOT NULL CHECK (continuity BETWEEN 0 AND 1),
    recovery            NUMERIC(4, 3) NOT NULL CHECK (recovery BETWEEN 0 AND 1),
    accessibility       NUMERIC(4, 3) NOT NULL CHECK (accessibility BETWEEN 0 AND 1),
    temporal_performance NUMERIC(4, 3) NOT NULL CHECK (temporal_performance BETWEEN 0 AND 1),
    -- Score composite + transparence méthodologique
    weights_used        JSONB NOT NULL,
    composite_score     NUMERIC(4, 3) NOT NULL CHECK (composite_score BETWEEN 0 AND 1),
    sensitivity_range   NUMERIC(4, 3) CHECK (sensitivity_range IS NULL OR sensitivity_range BETWEEN 0 AND 1),
    -- Règle absolue de non-masquage des défaillances critiques
    has_critical_failure BOOLEAN NOT NULL DEFAULT FALSE,
    critical_failure_details JSONB NOT NULL DEFAULT '[]'::jsonb,
    computed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (run_id, scope_type, scope_code)
);

CREATE TABLE IF NOT EXISTS resilience.continuity_measures (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code                VARCHAR(50) NOT NULL UNIQUE,
    title               VARCHAR(200) NOT NULL,
    sector_id           UUID REFERENCES taxonomy.sectors(id) ON DELETE SET NULL,
    target_infra_id     UUID REFERENCES inventory.infrastructures(id) ON DELETE SET NULL,
    measure_type        VARCHAR(40) NOT NULL CHECK (measure_type IN (
                            'BACKUP_POWER', 'REDUNDANT_LINK', 'STRATEGIC_STOCK',
                            'MOBILE_UNIT', 'BYPASS_PROCEDURE', 'REINFORCEMENT'
                        )),
    expected_autonomy_gain_h NUMERIC(8, 2) CHECK (expected_autonomy_gain_h IS NULL OR expected_autonomy_gain_h >= 0),
    estimated_cost_dzd  NUMERIC(16, 2) CHECK (estimated_cost_dzd IS NULL OR estimated_cost_dzd >= 0),
    implementation_status VARCHAR(30) NOT NULL DEFAULT 'PROPOSED' CHECK (implementation_status IN (
                            'PROPOSED', 'APPROVED', 'IN_PROGRESS', 'DEPLOYED', 'CANCELLED'
                        )),
    notes               TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS resilience.recovery_plans (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code                VARCHAR(50) NOT NULL UNIQUE,
    name                VARCHAR(200) NOT NULL,
    wilaya_id           UUID REFERENCES territorial.wilayas(id) ON DELETE SET NULL,
    sector_id           UUID REFERENCES taxonomy.sectors(id) ON DELETE SET NULL,
    priority_level      SMALLINT NOT NULL DEFAULT 1 CHECK (priority_level BETWEEN 1 AND 3),
    target_rto_hours    NUMERIC(8, 2) CHECK (target_rto_hours IS NULL OR target_rto_hours > 0), -- Recovery Time Objective
    description         TEXT,
    validation_status   governance.validation_status NOT NULL DEFAULT 'DRAFT',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS resilience.recovery_resources (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recovery_plan_id    UUID NOT NULL REFERENCES resilience.recovery_plans(id) ON DELETE CASCADE,
    resource_type       VARCHAR(60) NOT NULL, -- ex. 'MOBILE_GENERATOR', 'REPAIR_TEAM', 'WATER_TANKER'
    quantity            INTEGER NOT NULL CHECK (quantity > 0),
    deployment_delay_min INTEGER NOT NULL DEFAULT 60 CHECK (deployment_delay_min >= 0),
    capacity_notes      TEXT,
    base_location_commune_id UUID REFERENCES territorial.communes(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS resilience.restoration_scenarios (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recovery_plan_id    UUID NOT NULL REFERENCES resilience.recovery_plans(id) ON DELETE CASCADE,
    base_run_id         UUID REFERENCES simulation.simulation_runs(id) ON DELETE SET NULL,
    name                VARCHAR(180) NOT NULL,
    priority_order      JSONB NOT NULL, -- ordre explicite et justifiable des remises en service
    estimated_total_hours NUMERIC(8, 2) CHECK (estimated_total_hours IS NULL OR estimated_total_hours >= 0),
    notes               TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_scenarios_updated ON simulation.scenarios;
CREATE TRIGGER trg_scenarios_updated BEFORE UPDATE ON simulation.scenarios
    FOR EACH ROW EXECUTE FUNCTION governance.set_updated_at();

DROP TRIGGER IF EXISTS trg_scenario_events_srid ON simulation.scenario_events;
CREATE TRIGGER trg_scenario_events_srid BEFORE INSERT OR UPDATE ON simulation.scenario_events
    FOR EACH ROW EXECUTE FUNCTION spatial.enforce_wgs84('affected_geom');

COMMIT;
