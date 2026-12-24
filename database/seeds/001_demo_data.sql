-- ============================================================================
-- SIG-ARIC — Jeu de données de démonstration (EXCLUSIVEMENT SYNTHÉTIQUE)
-- Périmètre pilote : Corridor Alger (16) / Blida (09) / Boumerdès (35)
-- Toutes les données opérationnelles sont explicitement marquées is_synthetic = TRUE.
-- ============================================================================

BEGIN;

-- 1. Gouvernance : source synthétique, version figée et rôles de référence
INSERT INTO governance.organizations (id, code, name, org_type) VALUES
    ('10000000-0000-0000-0000-000000000001', 'ORG-PILOT-COORD', 'Cellule Pilote SIG-ARIC (Démo)', 'RESEARCH'),
    ('10000000-0000-0000-0000-000000000002', 'ORG-OP-ENE',      'Opérateur Énergie (Synthétique)', 'PUBLIC_OPERATOR'),
    ('10000000-0000-0000-0000-000000000003', 'ORG-OP-EAU',      'Opérateur Eau & Dessalement (Synthétique)', 'PUBLIC_OPERATOR'),
    ('10000000-0000-0000-0000-000000000004', 'ORG-OP-SAN',      'Secteur Santé Pilote (Synthétique)', 'MINISTRY'),
    ('10000000-0000-0000-0000-000000000005', 'ORG-OP-TEL',      'Opérateur Télécoms (Synthétique)', 'PUBLIC_OPERATOR'),
    ('10000000-0000-0000-0000-000000000006', 'ORG-OP-PRC',      'Protection Civile Pilote (Synthétique)', 'EMERGENCY_SERVICE')
ON CONFLICT (code) DO NOTHING;

INSERT INTO governance.roles (code, name, description, max_classification) VALUES
    ('ADMIN_SEC',  'Administrateur Sécurité', 'Gouvernance, rôles, audit et classifications.', 'N3_CRITICAL'),
    ('ANALYST_GIS','Analyste SIG & Inventaire','Gestion référentiel et qualité spatiale.', 'N2_SENSITIVE'),
    ('MODELER',    'Modélisateur Résilience',  'Réseaux multicouches et simulations préventives.', 'N3_CRITICAL'),
    ('DECISION',   'Décideur Territorial',     'Consultation tableaux de bord, scénarios et rapports.', 'N2_SENSITIVE'),
    ('AUDITOR',    'Auditeur Lecture Seule',   'Revue des journaux, versions et méthodologies.', 'N1_RESTRICTED')
ON CONFLICT (code) DO NOTHING;

INSERT INTO governance.permissions (code, module_code, description) VALUES
    ('governance:manage',   'M1', 'Gérer utilisateurs, rôles et classifications'),
    ('inventory:write',     'M2', 'Créer/modifier infrastructures et importer des couches'),
    ('map:read',            'M3', 'Consulter le SIG selon portée ABAC'),
    ('network:write',       'M4', 'Gérer les dépendances fonctionnelles'),
    ('assessment:compute',  'M5', 'Lancer les évaluations C/V/E/R'),
    ('simulation:run',      'M6', 'Exécuter des simulations préventives'),
    ('consequences:read',   'M7', 'Consulter les impacts territoriaux'),
    ('resilience:evaluate', 'M8', 'Calculer les indicateurs à 8 dimensions'),
    ('decision:export',     'M9', 'Exporter des rapports filigranés autorisés'),
    ('history:read',        'M10','Consulter versions figées et archives')
ON CONFLICT (code) DO NOTHING;

INSERT INTO governance.data_sources (
    id, code, name, source_type, provider_org_id, original_crs,
    reference_date, spatial_accuracy_m, validation_status, classification, is_synthetic
) VALUES (
    '20000000-0000-0000-0000-000000000001',
    'SRC-DEMO-SYNTH-2026',
    'Jeu de données synthétique pilote SIG-ARIC (Alger–Blida–Boumerdès)',
    'SYNTHETIC_DEMO',
    '10000000-0000-0000-0000-000000000001',
    'EPSG:4326',
    DATE '2026-01-15',
    50.0,
    'VALIDATED',
    'N0_PUBLIC',
    TRUE
) ON CONFLICT (code) DO NOTHING;

INSERT INTO governance.data_versions (
    id, version_tag, environment, description, is_frozen, is_synthetic
) VALUES (
    '21000000-0000-0000-0000-000000000001',
    'v1.0.0-pilot-demo',
    'DEMO',
    'Version figée synthétique pour validation fonctionnelle du corridor Alger–Blida–Boumerdès.',
    TRUE,
    TRUE
) ON CONFLICT (version_tag) DO NOTHING;

-- 2. Référentiel territorial (Algérie → Centre → 3 wilayas pilotes → communes clés)
INSERT INTO territorial.countries (id, iso_code, name_fr, name_ar) VALUES
    ('30000000-0000-0000-0000-000000000001', 'DZ', 'Algérie', 'الجزائر')
ON CONFLICT (iso_code) DO NOTHING;

INSERT INTO territorial.regions (id, country_id, code, name_fr, name_ar) VALUES
    ('31000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'DZ-CENTRE', 'Région Centre', 'المنطقة الوسطى')
ON CONFLICT (code) DO NOTHING;

INSERT INTO territorial.wilayas (id, region_id, code, name_fr, name_ar, metric_crs_epsg, population_est, area_km2) VALUES
    ('32000000-0000-0000-0000-000000000016', '31000000-0000-0000-0000-000000000001', '16', 'Alger',     'الجزائر', 32631, 3400000, 1190.0),
    ('32000000-0000-0000-0000-000000000009', '31000000-0000-0000-0000-000000000001', '09', 'Blida',     'البليدة', 32631, 1300000, 1575.0),
    ('32000000-0000-0000-0000-000000000035', '31000000-0000-0000-0000-000000000001', '35', 'Boumerdès', 'بومرداس', 32631, 1050000, 1356.0)
ON CONFLICT (code) DO NOTHING;

INSERT INTO territorial.communes (id, wilaya_id, code, name_fr, population_est, is_urban) VALUES
    ('33000000-0000-0000-0000-000000001601', '32000000-0000-0000-0000-000000000016', '1601', 'Alger-Centre', 85000, TRUE),
    ('33000000-0000-0000-0000-000000001620', '32000000-0000-0000-0000-000000000016', '1620', 'El Harrach',   62000, TRUE),
    ('33000000-0000-0000-0000-000000001631', '32000000-0000-0000-0000-000000000016', '1631', 'Dar El Beïda', 95000, TRUE),
    ('33000000-0000-0000-0000-000000001644', '32000000-0000-0000-0000-000000000016', '1644', 'Rouïba',       78000, TRUE),
    ('33000000-0000-0000-0000-000000000901', '32000000-0000-0000-0000-000000000009', '0901', 'Blida',       180000, TRUE),
    ('33000000-0000-0000-0000-000000000907', '32000000-0000-0000-0000-000000000009', '0907', 'Boufarik',     84000, TRUE),
    ('33000000-0000-0000-0000-000000003501', '32000000-0000-0000-0000-000000000035', '3501', 'Boumerdès',    65000, TRUE),
    ('33000000-0000-0000-0000-000000003510', '32000000-0000-0000-0000-000000000035', '3510', 'Corso',        35000, TRUE)
ON CONFLICT (code) DO NOTHING;

-- 3. Nomenclature complète des 12 secteurs
INSERT INTO taxonomy.sectors (id, code, name_fr, color_hex, display_order) VALUES
    ('40000000-0000-0000-0000-000000000001', 'ENE', 'Énergie électrique',               '#F59E0B', 1),
    ('40000000-0000-0000-0000-000000000002', 'HYD', 'Hydrocarbures et gaz',             '#EA580C', 2),
    ('40000000-0000-0000-0000-000000000003', 'EAU', 'Eau et assainissement',            '#0284C7', 3),
    ('40000000-0000-0000-0000-000000000004', 'SAN', 'Santé',                            '#DC2626', 4),
    ('40000000-0000-0000-0000-000000000005', 'TRA', 'Transport',                        '#475569', 5),
    ('40000000-0000-0000-0000-000000000006', 'TEL', 'Télécommunications et numérique',  '#7C3AED', 6),
    ('40000000-0000-0000-0000-000000000007', 'IND', 'Industrie et production',          '#64748B', 7),
    ('40000000-0000-0000-0000-000000000008', 'AGR', 'Agriculture et alimentation',      '#16A34A', 8),
    ('40000000-0000-0000-0000-000000000009', 'ADM', 'Administration et services publics','#1D4ED8', 9),
    ('40000000-0000-0000-0000-000000000010', 'PRC', 'Protection civile et urgences',    '#E11D48', 10),
    ('40000000-0000-0000-0000-000000000011', 'LOG', 'Logistique',                       '#0D9488', 11),
    ('40000000-0000-0000-0000-000000000012', 'FIN', 'Finance et services numériques',   '#4338CA', 12)
ON CONFLICT (code) DO NOTHING;

-- Catégories, types et types de services essentiels (échantillon complet multi-secteurs)
INSERT INTO taxonomy.infrastructure_categories (id, sector_id, code, name_fr) VALUES
    ('41000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'ENE-TRANS', 'Postes de transformation HT/MT'),
    ('41000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001', 'ENE-PROD',  'Centrales de production'),
    ('41000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000002', 'HYD-GAZ',   'Transport & stations gaz'),
    ('41000000-0000-0000-0000-000000000004', '40000000-0000-0000-0000-000000000003', 'EAU-DES',   'Dessalement & traitement'),
    ('41000000-0000-0000-0000-000000000005', '40000000-0000-0000-0000-000000000004', 'SAN-HOSP',  'Centres hospitaliers'),
    ('41000000-0000-0000-0000-000000000006', '40000000-0000-0000-0000-000000000005', 'TRA-HUB',   'Hubs & axes stratégiques'),
    ('41000000-0000-0000-0000-000000000007', '40000000-0000-0000-0000-000000000006', 'TEL-DC',    'Datacenters & nœuds fibre'),
    ('41000000-0000-0000-0000-000000000008', '40000000-0000-0000-0000-000000000010', 'PRC-COG',   'Centres de secours & coordination'),
    ('41000000-0000-0000-0000-000000000009', '40000000-0000-0000-0000-000000000011', 'LOG-PLAT',  'Plateformes logistiques'),
    ('41000000-0000-0000-0000-000000000010', '40000000-0000-0000-0000-000000000012', 'FIN-PAY',   'Infrastructures de paiement')
ON CONFLICT (sector_id, code) DO NOTHING;

INSERT INTO taxonomy.infrastructure_types (id, category_id, code, name_fr, default_capacity_unit, default_autonomy_hours, is_critical_default) VALUES
    ('42000000-0000-0000-0000-000000000001', '41000000-0000-0000-0000-000000000001', 'POSTE-220-60', 'Poste source 220/60 kV', 'MVA', 0, TRUE),
    ('42000000-0000-0000-0000-000000000002', '41000000-0000-0000-0000-000000000002', 'CENT-CC',      'Centrale cycle combiné', 'MW', 2, TRUE),
    ('42000000-0000-0000-0000-000000000003', '41000000-0000-0000-0000-000000000003', 'ST-GAZ',       'Station de détente gaz', 'm3/h', 6, TRUE),
    ('42000000-0000-0000-0000-000000000004', '41000000-0000-0000-0000-000000000004', 'ST-DESSAL',    'Station de dessalement', 'm3/j', 4, TRUE),
    ('42000000-0000-0000-0000-000000000005', '41000000-0000-0000-0000-000000000005', 'CHU',          'Centre hospitalier universitaire', 'lits', 12, TRUE),
    ('42000000-0000-0000-0000-000000000006', '41000000-0000-0000-0000-000000000007', 'DATACENTER',   'Centre de données critique', 'MW', 24, TRUE),
    ('42000000-0000-0000-0000-000000000007', '41000000-0000-0000-0000-000000000008', 'COG-WILAYA',   'Centre opérationnel de gestion', 'équipes', 48, TRUE),
    ('42000000-0000-0000-0000-000000000008', '41000000-0000-0000-0000-000000000010', 'PAY-SWITCH',   'Commutateur interbancaire', 'TPS', 24, TRUE)
ON CONFLICT (category_id, code) DO NOTHING;

INSERT INTO taxonomy.service_types (id, sector_id, code, name_fr, unit, essentiality_tier, default_vital_threshold) VALUES
    ('43000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'SVC-ELEC-HT',   'Alimentation électrique HT/MT', 'MVA',  1, 0.700),
    ('43000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002', 'SVC-GAZ-IND',   'Approvisionnement gaz combustible', 'm3/h', 1, 0.600),
    ('43000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000003', 'SVC-EAU-POT',   'Production & distribution eau potable', 'm3/j', 1, 0.600),
    ('43000000-0000-0000-0000-000000000004', '40000000-0000-0000-0000-000000000004', 'SVC-SOINS-URG', 'Urgences et réanimation', 'lits', 1, 0.800),
    ('43000000-0000-0000-0000-000000000005', '40000000-0000-0000-0000-000000000006', 'SVC-FIBRE-COR', 'Connectivité fibre & cloud', 'Gbps', 1, 0.500),
    ('43000000-0000-0000-0000-000000000006', '40000000-0000-0000-0000-000000000010', 'SVC-SECOURS',   'Coordination secours & intervention', 'équipes', 1, 0.750),
    ('43000000-0000-0000-0000-000000000007', '40000000-0000-0000-0000-000000000012', 'SVC-PAIEMENT',  'Paiements électroniques essentiels', 'TPS', 2, 0.500)
ON CONFLICT (code) DO NOTHING;

-- 4. Propriétaires et infrastructures synthétiques (8 nœuds stratégiques représentatifs)
INSERT INTO inventory.infrastructure_owners (id, code, name, organization_id, operator_type) VALUES
    ('50000000-0000-0000-0000-000000000001', 'OWN-ENE', 'Opérateur Énergie Démo', '10000000-0000-0000-0000-000000000002', 'PUBLIC'),
    ('50000000-0000-0000-0000-000000000002', 'OWN-EAU', 'Opérateur Eau Démo',     '10000000-0000-0000-0000-000000000003', 'PUBLIC'),
    ('50000000-0000-0000-0000-000000000003', 'OWN-SAN', 'Direction Santé Démo',   '10000000-0000-0000-0000-000000000004', 'PUBLIC'),
    ('50000000-0000-0000-0000-000000000004', 'OWN-TEL', 'Opérateur Télécoms Démo','10000000-0000-0000-0000-000000000005', 'PUBLIC'),
    ('50000000-0000-0000-0000-000000000005', 'OWN-PRC', 'Protection Civile Démo', '10000000-0000-0000-0000-000000000006', 'PUBLIC')
ON CONFLICT (code) DO NOTHING;

INSERT INTO inventory.infrastructures (
    id, code, name, sector_id, category_id, type_id, owner_id, commune_id, source_id,
    data_version_id, classification, validation_status, is_synthetic, commissioning_year
) VALUES
    ('51000000-0000-0000-0000-000000000001', 'DEMO-16-ENE-001', 'Poste Source Est (Synthétique)', '40000000-0000-0000-0000-000000000001', '41000000-0000-0000-0000-000000000001', '42000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', '33000000-0000-0000-0000-000000001644', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'N2_SENSITIVE', 'VALIDATED', TRUE, 2012),
    ('51000000-0000-0000-0000-000000000002', 'DEMO-09-ENE-002', 'Poste Secours Mitidja (Synthétique)', '40000000-0000-0000-0000-000000000001', '41000000-0000-0000-0000-000000000001', '42000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', '33000000-0000-0000-0000-000000000907', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'N2_SENSITIVE', 'VALIDATED', TRUE, 2018),
    ('51000000-0000-0000-0000-000000000003', 'DEMO-35-EAU-001', 'Station Dessalement Littoral (Synthétique)', '40000000-0000-0000-0000-000000000003', '41000000-0000-0000-0000-000000000004', '42000000-0000-0000-0000-000000000004', '50000000-0000-0000-0000-000000000002', '33000000-0000-0000-0000-000000003510', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'N2_SENSITIVE', 'VALIDATED', TRUE, 2016),
    ('51000000-0000-0000-0000-000000000004', 'DEMO-16-SAN-001', 'CHU Référent Pilote (Synthétique)', '40000000-0000-0000-0000-000000000004', '41000000-0000-0000-0000-000000000005', '42000000-0000-0000-0000-000000000005', '50000000-0000-0000-0000-000000000003', '33000000-0000-0000-0000-000000001601', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'N1_RESTRICTED', 'VALIDATED', TRUE, 2008),
    ('51000000-0000-0000-0000-000000000005', 'DEMO-16-TEL-001', 'Datacenter Régional Centre (Synthétique)', '40000000-0000-0000-0000-000000000006', '41000000-0000-0000-0000-000000000007', '42000000-0000-0000-0000-000000000006', '50000000-0000-0000-0000-000000000004', '33000000-0000-0000-0000-000000001631', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'N2_SENSITIVE', 'VALIDATED', TRUE, 2021),
    ('51000000-0000-0000-0000-000000000006', 'DEMO-09-PRC-001', 'Centre Coordination Secours (Synthétique)', '40000000-0000-0000-0000-000000000010', '41000000-0000-0000-0000-000000000008', '42000000-0000-0000-0000-000000000007', '50000000-0000-0000-0000-000000000005', '33000000-0000-0000-0000-000000000901', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'N2_SENSITIVE', 'VALIDATED', TRUE, 2019),
    ('51000000-0000-0000-0000-000000000007', 'DEMO-35-HYD-001', 'Station Détente Gaz Est (Synthétique)', '40000000-0000-0000-0000-000000000002', '41000000-0000-0000-0000-000000000003', '42000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000001', '33000000-0000-0000-0000-000000003501', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'N2_SENSITIVE', 'VALIDATED', TRUE, 2015),
    ('51000000-0000-0000-0000-000000000008', 'DEMO-16-FIN-001', 'Plateforme Paiement Centre (Synthétique)', '40000000-0000-0000-0000-000000000012', '41000000-0000-0000-0000-000000000010', '42000000-0000-0000-0000-000000000008', '50000000-0000-0000-0000-000000000004', '33000000-0000-0000-0000-000000001620', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'N2_SENSITIVE', 'VALIDATED', TRUE, 2022)
ON CONFLICT (code) DO NOTHING;

-- Multi-géométries EPSG:4326 (point primaire + emprise polygone sur le site de dessalement)
INSERT INTO spatial.infrastructure_geometries (infrastructure_id, geom_role, geom, is_primary, precision_m, source_id) VALUES
    ('51000000-0000-0000-0000-000000000001', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(3.285, 36.735), 4326), TRUE, 50, '20000000-0000-0000-0000-000000000001'),
    ('51000000-0000-0000-0000-000000000002', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(2.912, 36.578), 4326), TRUE, 50, '20000000-0000-0000-0000-000000000001'),
    ('51000000-0000-0000-0000-000000000003', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(3.418, 36.774), 4326), TRUE, 50, '20000000-0000-0000-0000-000000000001'),
    ('51000000-0000-0000-0000-000000000003', 'SITE_FOOTPRINT',   ST_GeomFromText('POLYGON((3.415 36.772, 3.421 36.772, 3.421 36.776, 3.415 36.776, 3.415 36.772))', 4326), FALSE, 20, '20000000-0000-0000-0000-000000000001'),
    ('51000000-0000-0000-0000-000000000004', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(3.058, 36.764), 4326), TRUE, 30, '20000000-0000-0000-0000-000000000001'),
    ('51000000-0000-0000-0000-000000000005', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(3.204, 36.712), 4326), TRUE, 30, '20000000-0000-0000-0000-000000000001'),
    ('51000000-0000-0000-0000-000000000006', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(2.828, 36.472), 4326), TRUE, 30, '20000000-0000-0000-0000-000000000001'),
    ('51000000-0000-0000-0000-000000000007', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(3.475, 36.752), 4326), TRUE, 50, '20000000-0000-0000-0000-000000000001'),
    ('51000000-0000-0000-0000-000000000008', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(3.135, 36.721), 4326), TRUE, 30, '20000000-0000-0000-0000-000000000001')
ON CONFLICT DO NOTHING;

-- Services rendus (avec autonomies locales réalistes)
INSERT INTO inventory.infrastructure_services (
    id, code, infrastructure_id, service_type_id, name, is_essential, vital_threshold,
    nominal_capacity, capacity_unit, served_population, autonomy_hours, degraded_mode_ratio, is_synthetic
) VALUES
    ('52000000-0000-0000-0000-000000000001', 'SVC-DEMO-ENE-01', '51000000-0000-0000-0000-000000000001', '43000000-0000-0000-0000-000000000001', 'Distribution HT Est', TRUE, 0.700, 420, 'MVA', 950000, 0, 0.250, TRUE),
    ('52000000-0000-0000-0000-000000000002', 'SVC-DEMO-ENE-02', '51000000-0000-0000-0000-000000000002', '43000000-0000-0000-0000-000000000001', 'Distribution HT Secours Mitidja', TRUE, 0.700, 260, 'MVA', 480000, 0, 0.300, TRUE),
    ('52000000-0000-0000-0000-000000000003', 'SVC-DEMO-EAU-01', '51000000-0000-0000-0000-000000000003', '43000000-0000-0000-0000-000000000003', 'Production Eau Potable Dessalée', TRUE, 0.600, 150000, 'm3/j', 720000, 4, 0.350, TRUE),
    ('52000000-0000-0000-0000-000000000004', 'SVC-DEMO-SAN-01', '51000000-0000-0000-0000-000000000004', '43000000-0000-0000-0000-000000000004', 'Urgences & Soins Critiques CHU', TRUE, 0.800, 850, 'lits', 600000, 12, 0.500, TRUE),
    ('52000000-0000-0000-0000-000000000005', 'SVC-DEMO-TEL-01', '51000000-0000-0000-0000-000000000005', '43000000-0000-0000-0000-000000000005', 'Transit Fibre & Hébergement', TRUE, 0.500, 200, 'Gbps', 1800000, 18, 0.600, TRUE),
    ('52000000-0000-0000-0000-000000000006', 'SVC-DEMO-PRC-01', '51000000-0000-0000-0000-000000000006', '43000000-0000-0000-0000-000000000006', 'Coordination Crise Régionale', TRUE, 0.750, 40, 'équipes', 1300000, 48, 0.700, TRUE),
    ('52000000-0000-0000-0000-000000000007', 'SVC-DEMO-HYD-01', '51000000-0000-0000-0000-000000000007', '43000000-0000-0000-0000-000000000002', 'Alimentation Gaz Est', TRUE, 0.600, 80000, 'm3/h', 520000, 6, 0.400, TRUE),
    ('52000000-0000-0000-0000-000000000008', 'SVC-DEMO-FIN-01', '51000000-0000-0000-0000-000000000008', '43000000-0000-0000-0000-000000000007', 'Compensation Paiements', TRUE, 0.500, 4500, 'TPS', 2200000, 24, 0.500, TRUE)
ON CONFLICT (code) DO NOTHING;

-- 5. Types de dépendances & graphe multicouche
INSERT INTO network.dependency_types (id, code, name_fr, nature, default_lag_min) VALUES
    ('60000000-0000-0000-0000-000000000001', 'ELEC_POWER',   'Alimentation électrique',      'PHYSICAL',       0),
    ('60000000-0000-0000-0000-000000000002', 'WATER_SUPPLY', 'Alimentation hydraulique',     'PHYSICAL',       60),
    ('60000000-0000-0000-0000-000000000003', 'TELECOM_SCADA','Télécoms / SCADA / Fibre',     'DIGITAL_CYBER',  5),
    ('60000000-0000-0000-0000-000000000004', 'GEO_COLOC',    'Co-localisation géographique', 'GEOGRAPHIC',     0),
    ('60000000-0000-0000-0000-000000000005', 'LOG_ORG',      'Soutien logistique / secours', 'FUNCTIONAL_ORG', 120)
ON CONFLICT (code) DO NOTHING;

INSERT INTO network.service_dependencies (
    id, upstream_service_id, downstream_service_id, dependency_type_id,
    intensity, threshold, temporal_lag_min, autonomy_hours, substitutability,
    transfer_function, confidence, validation_status, validation_source_id,
    data_version_id, is_synthetic, rationale
) VALUES
    -- Dessalement dépend de Poste Est (autonomie pompage 4h)
    ('61000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000003', '60000000-0000-0000-0000-000000000001', 0.900, 0.650, 0, 4.0, 0.200, 'STEP_THRESHOLD', 'HYPOTHETICAL', 'VALIDATED', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', TRUE, 'Pompage haute pression fortement électro-intensif.'),
    -- CHU dépend de Poste Est (groupe électrogène 12h)
    ('61000000-0000-0000-0000-000000000002', '52000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000004', '60000000-0000-0000-0000-000000000001', 0.950, 0.700, 0, 12.0, 0.450, 'CONCAVE_BUFFER', 'HYPOTHETICAL', 'VALIDATED', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', TRUE, 'Groupes électrogènes couvrent 12h avant besoin de ravitaillement.'),
    -- CHU dépend de l'eau potable (réservoirs internes 8h)
    ('61000000-0000-0000-0000-000000000003', '52000000-0000-0000-0000-000000000003', '52000000-0000-0000-0000-000000000004', '60000000-0000-0000-0000-000000000002', 0.800, 0.500, 60, 8.0, 0.300, 'LINEAR', 'HYPOTHETICAL', 'VALIDATED', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', TRUE, 'Stérilisation, dialyse et hygiène hospitalière.'),
    -- Datacenter dépend de Poste Est (onduleurs + groupes 18h)
    ('61000000-0000-0000-0000-000000000004', '52000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000005', '60000000-0000-0000-0000-000000000001', 0.850, 0.600, 0, 18.0, 0.500, 'CONCAVE_BUFFER', 'HYPOTHETICAL', 'VALIDATED', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', TRUE, 'Alimentation primaire + redondance partielle.'),
    -- Paiements dépendent du Datacenter
    ('61000000-0000-0000-0000-000000000005', '52000000-0000-0000-0000-000000000005', '52000000-0000-0000-0000-000000000008', '60000000-0000-0000-0000-000000000003', 0.900, 0.500, 5, 2.0, 0.250, 'STEP_THRESHOLD', 'HYPOTHETICAL', 'VALIDATED', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', TRUE, 'Transit réseau nécessaire à la compensation interbancaire.'),
    -- Protection civile dépend partiellement des télécoms (radio indépendante)
    ('61000000-0000-0000-0000-000000000006', '52000000-0000-0000-0000-000000000005', '52000000-0000-0000-0000-000000000006', '60000000-0000-0000-0000-000000000003', 0.400, 0.300, 15, 24.0, 0.700, 'LINEAR', 'HYPOTHETICAL', 'VALIDATED', '20000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', TRUE, 'Réseau radio tactique indépendant réduit la dépendance.')
ON CONFLICT (upstream_service_id, downstream_service_id, dependency_type_id) DO NOTHING;

-- Substitution électrique partielle (Poste Mitidja secourt Poste Est)
INSERT INTO network.alternative_services (
    primary_service_id, alternative_service_id, max_substitution_ratio,
    activation_delay_min, sustainable_duration_hours, priority_rank, notes
) VALUES (
    '52000000-0000-0000-0000-000000000001',
    '52000000-0000-0000-0000-000000000002',
    0.450, 30, 72.0, 1,
    'Délestage/reprise partielle synthétique via la boucle HT Mitidja.'
) ON CONFLICT (primary_service_id, alternative_service_id) DO NOTHING;

-- 6. Scénario de référence synthétique + run + non-masquage critique
INSERT INTO simulation.scenarios (
    id, code, name, description, perturbation_type, data_version_id,
    scope_wilaya_ids, horizon_hours, time_step_minutes, classification, is_synthetic, assumptions
) VALUES (
    '70000000-0000-0000-0000-000000000001',
    'SCEN-DEMO-HT-24H',
    'Panne transformateur Poste Est — 24h (Synthétique)',
    'Scénario préventif testant l''efficacité des autonomies locales et de la boucle de secours Mitidja.',
    'TECHNICAL_FAULT',
    '21000000-0000-0000-0000-000000000001',
    ARRAY['32000000-0000-0000-0000-000000000016','32000000-0000-0000-0000-000000000009','32000000-0000-0000-0000-000000000035']::uuid[],
    48.0, 30, 'N2_SENSITIVE', TRUE,
    'Données 100% synthétiques. Reprise partielle à 45% après 30 min. Groupes électrogènes opérationnels à t0.'
) ON CONFLICT (code) DO NOTHING;

INSERT INTO simulation.scenario_events (
    scenario_id, target_type, target_id, perturbation_type,
    start_offset_min, duration_min, degradation_ratio, restoration_delay_min, notes
) VALUES (
    '70000000-0000-0000-0000-000000000001',
    'SERVICE', '52000000-0000-0000-0000-000000000001',
    'TECHNICAL_FAULT', 0, 1440, 0.850, 180,
    'Indisponibilité hypothétique de 85% sur le Poste Source Est pendant 24h.'
);

INSERT INTO simulation.simulation_runs (
    id, scenario_id, data_version_id, run_number, engine_version, mode, params_hash, status, started_at, completed_at
) VALUES (
    '71000000-0000-0000-0000-000000000001',
    '70000000-0000-0000-0000-000000000001',
    '21000000-0000-0000-0000-000000000001',
    1, 'det-v1.0.0', 'DETERMINISTIC',
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    'COMPLETED', NOW() - INTERVAL '5 minutes', NOW()
) ON CONFLICT (scenario_id, run_number) DO NOTHING;

INSERT INTO simulation.affected_services (
    run_id, service_id, min_performance, time_below_vital_min,
    first_impact_min, recovery_min, backup_activated, alternative_used,
    impact_certainty, breached_vital_threshold
) VALUES
    ('71000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001', 0.533, 1440, 0,   1620, FALSE, TRUE,  'HYPOTHETICAL', TRUE),
    ('71000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000003', 0.420, 1200, 240, 1680, TRUE,  FALSE, 'HYPOTHETICAL', TRUE),
    ('71000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000004', 0.720, 360,  720, 1500, TRUE,  FALSE, 'ESTIMATED',    TRUE),
    ('71000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000005', 0.650, 0,    1080,1440, TRUE,  FALSE, 'ESTIMATED',    FALSE)
ON CONFLICT (run_id, service_id) DO NOTHING;

INSERT INTO resilience.resilience_indicators (
    run_id, scope_type, scope_code,
    robustness, redundancy, adaptability, substitutability, continuity, recovery, accessibility, temporal_performance,
    weights_used, composite_score, sensitivity_range, has_critical_failure, critical_failure_details
) VALUES (
    '71000000-0000-0000-0000-000000000001', 'TERRITORY', 'PILOT-16-09-35',
    0.580, 0.520, 0.710, 0.450, 0.610, 0.640, 0.760, 0.680,
    '{"robustness":0.16,"redundancy":0.12,"adaptability":0.10,"substitutability":0.10,"continuity":0.18,"recovery":0.12,"accessibility":0.10,"temporal_performance":0.12}'::jsonb,
    0.625, 0.045, TRUE,
    '[{"service":"SVC-DEMO-EAU-01","reason":"Seuil vital franchi après épuisement tampon 4h"},{"service":"SVC-DEMO-SAN-01","reason":"Passage sous seuil vital après 12h (réserve carburant)"}]'::jsonb
) ON CONFLICT (run_id, scope_type, scope_code) DO NOTHING;

COMMIT;
