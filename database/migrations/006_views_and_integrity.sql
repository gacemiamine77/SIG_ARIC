-- ============================================================================
-- SIG-ARIC — Migration 006 : Vues analytiques, non-masquage et privilèges
-- ============================================================================

BEGIN;

-- 1. Vue consolidée d'inventaire (consommée par M3 SIG / GeoServer)
CREATE OR REPLACE VIEW inventory.vw_infrastructure_overview AS
SELECT
    i.id,
    i.code,
    i.name,
    s.code AS sector_code,
    s.name_fr AS sector_name,
    s.color_hex AS sector_color,
    c.name_fr AS category_name,
    t.name_fr AS type_name,
    o.name AS owner_name,
    w.code AS wilaya_code,
    w.name_fr AS wilaya_name,
    cm.code AS commune_code,
    cm.name_fr AS commune_name,
    COALESCE(st.state, 'OPERATIONAL'::inventory.operational_state) AS current_state,
    COALESCE(st.performance_ratio, 1.000) AS current_performance,
    i.classification,
    i.validation_status,
    i.is_synthetic,
    g.geom AS primary_geom
FROM inventory.infrastructures i
JOIN taxonomy.sectors s ON s.id = i.sector_id
JOIN taxonomy.infrastructure_categories c ON c.id = i.category_id
JOIN taxonomy.infrastructure_types t ON t.id = i.type_id
JOIN inventory.infrastructure_owners o ON o.id = i.owner_id
JOIN territorial.communes cm ON cm.id = i.commune_id
JOIN territorial.wilayas w ON w.id = cm.wilaya_id
LEFT JOIN inventory.infrastructure_status st
    ON st.infrastructure_id = i.id AND st.is_current = TRUE
LEFT JOIN spatial.infrastructure_geometries g
    ON g.infrastructure_id = i.id AND g.is_primary = TRUE;

-- 2. Vue graphe multicouche des services (consommée par M4 NetworkX / M6)
CREATE OR REPLACE VIEW network.vw_service_dependency_graph AS
SELECT
    sd.id AS dependency_id,
    dt.code AS dependency_type_code,
    dt.nature AS dependency_nature,
    us.id AS upstream_service_id,
    us.code AS upstream_service_code,
    ui.code AS upstream_infra_code,
    usect.code AS upstream_sector,
    uw.code AS upstream_wilaya,
    ds.id AS downstream_service_id,
    ds.code AS downstream_service_code,
    di.code AS downstream_infra_code,
    dsect.code AS downstream_sector,
    dw.code AS downstream_wilaya,
    sd.intensity,
    sd.threshold,
    sd.temporal_lag_min,
    sd.autonomy_hours,
    sd.substitutability,
    sd.transfer_function,
    sd.confidence,
    sd.validation_status,
    sd.is_synthetic
FROM network.service_dependencies sd
JOIN network.dependency_types dt ON dt.id = sd.dependency_type_id
JOIN inventory.infrastructure_services us ON us.id = sd.upstream_service_id
JOIN inventory.infrastructures ui ON ui.id = us.infrastructure_id
JOIN taxonomy.sectors usect ON usect.id = ui.sector_id
JOIN territorial.communes ucm ON ucm.id = ui.commune_id
JOIN territorial.wilayas uw ON uw.id = ucm.wilaya_id
JOIN inventory.infrastructure_services ds ON ds.id = sd.downstream_service_id
JOIN inventory.infrastructures di ON di.id = ds.infrastructure_id
JOIN taxonomy.sectors dsect ON dsect.id = di.sector_id
JOIN territorial.communes dcm ON dcm.id = di.commune_id
JOIN territorial.wilayas dw ON dw.id = dcm.wilaya_id;

-- 3. Vue de non-masquage absolu des défaillances critiques (M8 / M9)
CREATE OR REPLACE VIEW resilience.vw_resilience_critical_flags AS
SELECT
    ri.run_id,
    sr.scenario_id,
    sc.code AS scenario_code,
    ri.scope_type,
    ri.scope_code,
    ri.composite_score,
    ri.has_critical_failure,
    aff.service_id,
    svc.code AS service_code,
    svc.name AS service_name,
    sec.code AS sector_code,
    aff.min_performance,
    aff.time_below_vital_min,
    aff.impact_certainty
FROM resilience.resilience_indicators ri
JOIN simulation.simulation_runs sr ON sr.id = ri.run_id
JOIN simulation.scenarios sc ON sc.id = sr.scenario_id
JOIN simulation.affected_services aff
    ON aff.run_id = ri.run_id AND aff.breached_vital_threshold = TRUE
JOIN inventory.infrastructure_services svc ON svc.id = aff.service_id
JOIN inventory.infrastructures inf ON inf.id = svc.infrastructure_id
JOIN taxonomy.sectors sec ON sec.id = inf.sector_id;

-- 4. Vue couverture & qualité par wilaya (Tableau de bord national)
CREATE OR REPLACE VIEW territorial.vw_data_coverage_by_wilaya AS
SELECT
    w.code AS wilaya_code,
    w.name_fr AS wilaya_name,
    COUNT(DISTINCT i.id) AS total_infrastructures,
    COUNT(DISTINCT i.sector_id) AS covered_sectors,
    COUNT(DISTINCT i.id) FILTER (WHERE i.is_synthetic) AS synthetic_count,
    COUNT(DISTINCT i.id) FILTER (WHERE NOT i.is_synthetic) AS verified_real_count,
    ROUND(AVG(dq.overall_score), 3) AS avg_quality_score
FROM territorial.wilayas w
LEFT JOIN territorial.communes cm ON cm.wilaya_id = w.id
LEFT JOIN inventory.infrastructures i ON i.commune_id = cm.id
LEFT JOIN governance.data_quality dq
    ON dq.entity_schema = 'inventory' AND dq.entity_table = 'infrastructures' AND dq.entity_id = i.id
GROUP BY w.code, w.name_fr
ORDER BY w.code;

-- 5. Attribution des privilèges aux rôles à moindre privilège
GRANT USAGE ON SCHEMA governance, territorial, taxonomy, inventory, spatial, network, assessment, simulation, resilience
    TO sigaric_readonly, sigaric_analyst, sigaric_simulator, sigaric_admin;

GRANT SELECT ON ALL TABLES IN SCHEMA territorial, taxonomy, inventory, spatial, network, assessment, simulation, resilience
    TO sigaric_readonly;

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA inventory, spatial, network, assessment
    TO sigaric_analyst;

GRANT SELECT ON ALL TABLES IN SCHEMA territorial, taxonomy, inventory, spatial, network, assessment
    TO sigaric_simulator;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA simulation, resilience
    TO sigaric_simulator;

-- audit_logs reste strictement append-only même pour les rôles applicatifs
GRANT SELECT, INSERT ON governance.audit_logs TO sigaric_analyst, sigaric_simulator, sigaric_admin;
REVOKE UPDATE, DELETE ON governance.audit_logs FROM sigaric_readonly, sigaric_analyst, sigaric_simulator, sigaric_admin;

COMMIT;
