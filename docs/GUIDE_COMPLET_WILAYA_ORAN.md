# Guide complet : déployer SIG-ARIC depuis une base vide pour la wilaya d’Oran (`31`)

Ce guide déroule un exemple **réel et complet de bout en bout** pour une nouvelle wilaya (**Oran, code ONS `31`, projection métrique `EPSG:32630`**) à partir d’une base PostgreSQL 16 + PostGIS 3.4 vide jusqu’à la simulation finale, puis détaille **comment répondre aux 8 questions stratégiques** depuis la plateforme Web et ArcGIS Pro.

> **Important — Une seule base pour les 58 wilayas** : en exploitation, vous créez **une seule base PostgreSQL/PostGIS par environnement** (`sigaric_demo` ou `sigaric_prod`), **jamais une base par wilaya**. Le nom `sigaric_oran` est utilisé ici uniquement pour illustrer un départ *à blanc* isolé ; pour ajouter Oran à une base existante, ignorez l’étape 1 et exécutez directement les `INSERT` des étapes 2 à 4.
>
> **Note données** : les valeurs numériques, coordonnées approximatives et capacités ci-dessous sont des **données d’exemple illustratives (`is_synthetic = TRUE`)** destinées à vous montrer le workflow exact avant d’injecter vos données opérateurs validées.
>
> **Documentation détaillée des 8 requêtes SQL, interprétations et parcours API/Web/ArcGIS Pro** : voir [`docs/GUIDE_8_QUESTIONS_ET_REQUETES.md`](./GUIDE_8_QUESTIONS_ET_REQUETES.md).

---

## Partie A — Exemple complet depuis une base vide (Wilaya d’Oran `31`)

### Étape 1 — Créer la base vide et appliquer le schéma

```bash
# 1. Créer la base PostgreSQL vide avec l'extension PostGIS
createdb sigaric_oran
export DB_DSN="postgresql://<utilisateur>:<mot_de_passe>@localhost:5432/sigaric_oran"

# 2. Exécuter les 6 migrations dans l'ordre
for f in database/migrations/00*.sql; do
  psql "$DB_DSN" -v ON_ERROR_STOP=1 -f "$f"
done

# 3. Ajouter les vues GeoServer + les vues ArcGIS Pro / Enterprise (rôle lecture seule sigaric_arcgis_ro)
psql "$DB_DSN" -v ON_ERROR_STOP=1 -f database/scripts/geoserver_views.sql
psql "$DB_DSN" -v ON_ERROR_STOP=1 -f arcgis-pro-addin/sql/arcgis_enterprise_setup.sql
```

À ce stade, les **9 schémas** existent (`governance`, `territorial`, `taxonomy`, `inventory`, `spatial`, `network`, `assessment`, `simulation`, `resilience`), mais toutes les tables sont vides.

---

### Étape 2 — Charger le référentiel de gouvernance, le territoire d’Oran (`31`) et la taxonomie

Enregistrez et exécutez le script SQL suivant (`oran_01_init.sql`) :

```sql
BEGIN;

-- 1. Organisations et rôles (alignés sur SIG-ARIC)
INSERT INTO governance.organizations (id, code, name, org_type) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'ORG-ORAN-COORD', 'Cellule Résilience Wilaya d’Oran', 'LOCAL_AUTHORITY'),
  ('a0000000-0000-0000-0000-000000000002', 'ORG-ORAN-ENE',   'Opérateur Énergie Oran',           'PUBLIC_OPERATOR'),
  ('a0000000-0000-0000-0000-000000000003', 'ORG-ORAN-EAU',   'Opérateur Eau & Dessalement Oran', 'PUBLIC_OPERATOR'),
  ('a0000000-0000-0000-0000-000000000004', 'ORG-ORAN-SAN',   'Direction de la Santé Oran',       'MINISTRY'),
  ('a0000000-0000-0000-0000-000000000005', 'ORG-ORAN-TEL',   'Opérateur Télécoms Oran',          'PUBLIC_OPERATOR'),
  ('a0000000-0000-0000-0000-000000000006', 'ORG-ORAN-PRC',   'Protection Civile Oran',           'EMERGENCY_SERVICE')
ON CONFLICT (code) DO NOTHING;

INSERT INTO governance.roles (code, name, description, max_classification) VALUES
  ('ADMIN_SEC',   'Administrateur Sécurité', 'Gouvernance, rôles, audit et classifications.', 'N3_CRITICAL'),
  ('ANALYST_GIS', 'Analyste SIG & Inventaire', 'Inventaire, validation et qualité spatiale.', 'N2_SENSITIVE'),
  ('MODELER',     'Modélisateur Résilience', 'Réseaux multicouches et simulations.',          'N3_CRITICAL'),
  ('DECISION',    'Décideur Territorial',    'Consultation, scénarios et rapports.',          'N2_SENSITIVE'),
  ('AUDITOR',     'Auditeur Lecture Seule',  'Revue des journaux et versions.',               'N1_RESTRICTED')
ON CONFLICT (code) DO NOTHING;

-- Source & version de données dédiées à Oran
INSERT INTO governance.data_sources (
  id, code, name, source_type, provider_org_id, original_crs,
  reference_date, spatial_accuracy_m, validation_status, classification, is_synthetic
) VALUES (
  'a1000000-0000-0000-0000-000000000001',
  'SRC-ORAN-DEMO-2026',
  'Jeu pilote exemple — Wilaya d’Oran (31)',
  'SYNTHETIC_DEMO',
  'a0000000-0000-0000-0000-000000000001',
  'EPSG:4326',
  DATE '2026-12-20',
  30.0,
  'VALIDATED',
  'N1_RESTRICTED',
  TRUE
) ON CONFLICT (code) DO NOTHING;

INSERT INTO governance.data_versions (id, version_tag, environment, description, is_frozen, is_synthetic) VALUES (
  'a2000000-0000-0000-0000-000000000001',
  'v1.0.0-oran-demo',
  'DEMO',
  'Version initiale de test pour la wilaya d’Oran (31).',
  FALSE,
  TRUE
) ON CONFLICT (version_tag) DO NOTHING;

-- 2. Territoire : Algérie → Région Ouest → Wilaya d’Oran (31, UTM 30N = EPSG:32630) → Communes clés
INSERT INTO territorial.countries (id, iso_code, name_fr, name_ar) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'DZ', 'Algérie', 'الجزائر')
ON CONFLICT (iso_code) DO NOTHING;

INSERT INTO territorial.regions (id, country_id, code, name_fr, name_ar) VALUES
  ('b1000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'DZ-OUEST', 'Région Ouest', 'المنطقة الغربية')
ON CONFLICT (code) DO NOTHING;

INSERT INTO territorial.wilayas (id, region_id, code, name_fr, name_ar, metric_crs_epsg, population_est, area_km2) VALUES
  ('b2000000-0000-0000-0000-000000000031', 'b1000000-0000-0000-0000-000000000001', '31', 'Oran', 'وهران', 32630, 1584000, 2121.0)
ON CONFLICT (code) DO NOTHING;

INSERT INTO territorial.communes (id, wilaya_id, code, name_fr, name_ar, population_est, is_urban) VALUES
  ('b3000000-0000-0000-0000-000000003101', 'b2000000-0000-0000-0000-000000000031', '3101', 'Oran',         'وهران',       650000, TRUE),
  ('b3000000-0000-0000-0000-000000003103', 'b2000000-0000-0000-0000-000000000031', '3103', 'Es Sénia',     'السانية',     140000, TRUE),
  ('b3000000-0000-0000-0000-000000003106', 'b2000000-0000-0000-0000-000000000031', '3106', 'Arzew',        'أرزيو',        95000, TRUE),
  ('b3000000-0000-0000-0000-000000003111', 'b2000000-0000-0000-0000-000000000031', '3111', 'Bir El Djir',  'بئر الجير',   210000, TRUE)
ON CONFLICT (code) DO NOTHING;

-- 3. Taxonomie sectorielle (codes officiels SIG-ARIC)
INSERT INTO taxonomy.sectors (id, code, name_fr, name_ar, color_hex, display_order) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'ENE', 'Énergie électrique',               'الطاقة الكهربائية',        '#F59E0B', 1),
  ('c0000000-0000-0000-0000-000000000002', 'EAU', 'Eau et assainissement',            'المياه والتطهير',          '#0284C7', 2),
  ('c0000000-0000-0000-0000-000000000003', 'SAN', 'Santé',                            'الصحة',                    '#DC2626', 3),
  ('c0000000-0000-0000-0000-000000000004', 'TEL', 'Télécommunications et numérique',  'الاتصالات والرقمنة',       '#7C3AED', 4),
  ('c0000000-0000-0000-0000-000000000005', 'PRC', 'Protection civile et urgences',    'الحماية المدنية والطوارئ', '#E11D48', 5)
ON CONFLICT (code) DO NOTHING;

INSERT INTO taxonomy.infrastructure_categories (id, sector_id, code, name_fr) VALUES
  ('c1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'ENE-TRANS', 'Postes HT/MT'),
  ('c1000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', 'EAU-DES',   'Dessalement & pompage'),
  ('c1000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000003', 'SAN-HOSP',  'Centres hospitaliers'),
  ('c1000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000004', 'TEL-DC',    'Nœuds fibre & datacenters'),
  ('c1000000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-000000000005', 'PRC-COG',   'Coordination secours')
ON CONFLICT (sector_id, code) DO NOTHING;

INSERT INTO taxonomy.infrastructure_types (id, category_id, code, name_fr, default_capacity_unit, default_autonomy_hours, is_critical_default) VALUES
  ('c2000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'POSTE-220-60', 'Poste source 220/60 kV',       'MVA',     0,  TRUE),
  ('c2000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000002', 'ST-DESSAL',    'Station de dessalement',       'm3/j',    4,  TRUE),
  ('c2000000-0000-0000-0000-000000000003', 'c1000000-0000-0000-0000-000000000003', 'CHU',          'Centre hospitalier',           'lits',    12, TRUE),
  ('c2000000-0000-0000-0000-000000000004', 'c1000000-0000-0000-0000-000000000004', 'POP-FIBRE',    'Nœud optique / datacenter',    'Gbps',    18, TRUE),
  ('c2000000-0000-0000-0000-000000000005', 'c1000000-0000-0000-0000-000000000005', 'COG-WILAYA',   'Centre opérationnel secours',  'équipes', 48, TRUE)
ON CONFLICT (category_id, code) DO NOTHING;

INSERT INTO taxonomy.service_types (id, sector_id, code, name_fr, unit, essentiality_tier, default_vital_threshold) VALUES
  ('c3000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'SVC-ELEC-HT',   'Alimentation électrique HT/MT', 'MVA',     1, 0.700),
  ('c3000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', 'SVC-EAU-POT',   'Production eau potable',        'm3/j',    1, 0.600),
  ('c3000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000003', 'SVC-SOINS-URG', 'Urgences & réanimation',        'lits',    1, 0.800),
  ('c3000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000004', 'SVC-FIBRE-COR', 'Connectivité fibre & SCADA',    'Gbps',    1, 0.500),
  ('c3000000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-000000000005', 'SVC-SECOURS',   'Coordination secours',          'équipes', 1, 0.750)
ON CONFLICT (code) DO NOTHING;

INSERT INTO network.dependency_types (id, code, name_fr, nature, default_lag_min) VALUES
  ('e0000000-0000-0000-0000-000000000001', 'ELEC_POWER',    'Alimentation électrique',      'PHYSICAL',       0),
  ('e0000000-0000-0000-0000-000000000002', 'WATER_SUPPLY',  'Alimentation hydraulique',     'PHYSICAL',       60),
  ('e0000000-0000-0000-0000-000000000003', 'TELECOM_SCADA', 'Télécoms / SCADA / Fibre',     'DIGITAL_CYBER',  5),
  ('e0000000-0000-0000-0000-000000000004', 'LOG_ORG',       'Soutien organisationnel',      'FUNCTIONAL_ORG', 120)
ON CONFLICT (code) DO NOTHING;

COMMIT;
```

---

### Étape 3 — Insérer les infrastructures d’Oran, leurs géométries, leurs services et leurs interdépendances

Exécutez `oran_02_assets_and_links.sql` (vous pouvez aussi importer les infrastructures via **CSV/GeoJSON** dans l’onglet *Inventaire* du web ou via `database/scripts/import_and_update.py --dry-run`) :

```sql
BEGIN;

-- Propriétaires
INSERT INTO inventory.infrastructure_owners (id, code, name, organization_id, operator_type) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'OWN-ORAN-ENE', 'Opérateur Énergie Oran', 'a0000000-0000-0000-0000-000000000002', 'PUBLIC'),
  ('d0000000-0000-0000-0000-000000000002', 'OWN-ORAN-EAU', 'Opérateur Eau Oran',     'a0000000-0000-0000-0000-000000000003', 'PUBLIC'),
  ('d0000000-0000-0000-0000-000000000003', 'OWN-ORAN-SAN', 'Direction Santé Oran',   'a0000000-0000-0000-0000-000000000004', 'PUBLIC'),
  ('d0000000-0000-0000-0000-000000000004', 'OWN-ORAN-TEL', 'Opérateur Télécoms Oran','a0000000-0000-0000-0000-000000000005', 'PUBLIC'),
  ('d0000000-0000-0000-0000-000000000005', 'OWN-ORAN-PRC', 'Protection Civile Oran', 'a0000000-0000-0000-0000-000000000006', 'PUBLIC')
ON CONFLICT (code) DO NOTHING;

-- 6 infrastructures représentatives sur Oran (dont un poste électrique de secours)
INSERT INTO inventory.infrastructures (
  id, code, name, sector_id, category_id, type_id, owner_id, commune_id, source_id,
  data_version_id, classification, validation_status, is_synthetic, commissioning_year
) VALUES
  ('d1000000-0000-0000-0000-000000000001', 'ORAN-31-ENE-001', 'Poste Source Es Sénia (Exemple)',        'c0000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'c2000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000003103', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'N2_SENSITIVE',  'VALIDATED', TRUE, 2015),
  ('d1000000-0000-0000-0000-000000000002', 'ORAN-31-ENE-002', 'Poste Secours Bir El Djir (Exemple)',    'c0000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'c2000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000003111', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'N2_SENSITIVE',  'VALIDATED', TRUE, 2020),
  ('d1000000-0000-0000-0000-000000000003', 'ORAN-31-EAU-001', 'Station Dessalement Arzew (Exemple)',    'c0000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000002', 'c2000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000002', 'b3000000-0000-0000-0000-000000003106', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'N2_SENSITIVE',  'VALIDATED', TRUE, 2018),
  ('d1000000-0000-0000-0000-000000000004', 'ORAN-31-SAN-001', 'CHU Oran Centre (Exemple)',              'c0000000-0000-0000-0000-000000000003', 'c1000000-0000-0000-0000-000000000003', 'c2000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000003', 'b3000000-0000-0000-0000-000000003101', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'N1_RESTRICTED', 'VALIDATED', TRUE, 2005),
  ('d1000000-0000-0000-0000-000000000005', 'ORAN-31-TEL-001', 'Nœud Fibre & Datacenter Oran (Exemple)', 'c0000000-0000-0000-0000-000000000004', 'c1000000-0000-0000-0000-000000000004', 'c2000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-000000000004', 'b3000000-0000-0000-0000-000000003111', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'N2_SENSITIVE',  'VALIDATED', TRUE, 2022),
  ('d1000000-0000-0000-0000-000000000006', 'ORAN-31-PRC-001', 'Centre Secours Wilaya Oran (Exemple)',   'c0000000-0000-0000-0000-000000000005', 'c1000000-0000-0000-0000-000000000005', 'c2000000-0000-0000-0000-000000000005', 'd0000000-0000-0000-0000-000000000005', 'b3000000-0000-0000-0000-000000003101', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'N2_SENSITIVE',  'VALIDATED', TRUE, 2019)
ON CONFLICT (code) DO NOTHING;

-- Géométries primaires WGS84 (EPSG:4326)
INSERT INTO spatial.infrastructure_geometries (infrastructure_id, geom_role, geom, is_primary, precision_m, source_id) VALUES
  ('d1000000-0000-0000-0000-000000000001', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(-0.620, 35.645), 4326), TRUE, 30, 'a1000000-0000-0000-0000-000000000001'),
  ('d1000000-0000-0000-0000-000000000002', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(-0.575, 35.720), 4326), TRUE, 30, 'a1000000-0000-0000-0000-000000000001'),
  ('d1000000-0000-0000-0000-000000000003', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(-0.315, 35.850), 4326), TRUE, 30, 'a1000000-0000-0000-0000-000000000001'),
  ('d1000000-0000-0000-0000-000000000004', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(-0.642, 35.697), 4326), TRUE, 20, 'a1000000-0000-0000-0000-000000000001'),
  ('d1000000-0000-0000-0000-000000000005', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(-0.585, 35.712), 4326), TRUE, 20, 'a1000000-0000-0000-0000-000000000001'),
  ('d1000000-0000-0000-0000-000000000006', 'PRIMARY_LOCATION', ST_SetSRID(ST_MakePoint(-0.655, 35.688), 4326), TRUE, 20, 'a1000000-0000-0000-0000-000000000001')
ON CONFLICT DO NOTHING;

-- Services essentiels (avec seuil vital, population desservie, autonomie locale et ratio en mode dégradé)
INSERT INTO inventory.infrastructure_services (
  id, code, infrastructure_id, service_type_id, name, is_essential, vital_threshold,
  nominal_capacity, capacity_unit, served_population, autonomy_hours, degraded_mode_ratio, is_synthetic
) VALUES
  ('d2000000-0000-0000-0000-000000000001', 'SVC-ORAN-ENE-01', 'd1000000-0000-0000-0000-000000000001', 'c3000000-0000-0000-0000-000000000001', 'Distribution HT Es Sénia',        TRUE, 0.700, 380,    'MVA',     720000, 0,  0.250, TRUE),
  ('d2000000-0000-0000-0000-000000000002', 'SVC-ORAN-ENE-02', 'd1000000-0000-0000-0000-000000000002', 'c3000000-0000-0000-0000-000000000001', 'Distribution HT Secours Bir Djir',TRUE, 0.700, 240,    'MVA',     410000, 0,  0.300, TRUE),
  ('d2000000-0000-0000-0000-000000000003', 'SVC-ORAN-EAU-01', 'd1000000-0000-0000-0000-000000000003', 'c3000000-0000-0000-0000-000000000002', 'Production Eau Dessalée Arzew',   TRUE, 0.600, 120000, 'm3/j',    580000, 4,  0.350, TRUE),
  ('d2000000-0000-0000-0000-000000000004', 'SVC-ORAN-SAN-01', 'd1000000-0000-0000-0000-000000000004', 'c3000000-0000-0000-0000-000000000003', 'Urgences & Réanimation CHU Oran', TRUE, 0.800, 900,    'lits',    650000, 12, 0.500, TRUE),
  ('d2000000-0000-0000-0000-000000000005', 'SVC-ORAN-TEL-01', 'd1000000-0000-0000-0000-000000000005', 'c3000000-0000-0000-0000-000000000004', 'Transit Fibre & SCADA Oran',      TRUE, 0.500, 180,    'Gbps',    980000, 18, 0.600, TRUE),
  ('d2000000-0000-0000-0000-000000000006', 'SVC-ORAN-PRC-01', 'd1000000-0000-0000-0000-000000000006', 'c3000000-0000-0000-0000-000000000005', 'Coordination Secours Oran',       TRUE, 0.750, 35,     'équipes', 950000, 48, 0.700, TRUE)
ON CONFLICT (code) DO NOTHING;

-- Interdépendances orientées (amont → aval)
INSERT INTO network.service_dependencies (
  id, upstream_service_id, downstream_service_id, dependency_type_id,
  intensity, threshold, temporal_lag_min, autonomy_hours, substitutability,
  transfer_function, confidence, validation_status, validation_source_id,
  data_version_id, is_synthetic, rationale
) VALUES
  ('e1000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001', 0.900, 0.650, 0,  4.0,  0.200, 'STEP_THRESHOLD', 'EXPERT_NORMATIVE', 'VALIDATED', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', TRUE, 'Pompage haute pression fortement électro-intensif.'),
  ('e1000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000001', 0.950, 0.700, 0,  12.0, 0.450, 'CONCAVE_BUFFER', 'EXPERT_NORMATIVE', 'VALIDATED', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', TRUE, 'Groupes électrogènes du CHU : 12 h d’autonomie.'),
  ('e1000000-0000-0000-0000-000000000003', 'd2000000-0000-0000-0000-000000000003', 'd2000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000002', 0.800, 0.500, 60, 8.0,  0.300, 'LINEAR',         'EXPERT_NORMATIVE', 'VALIDATED', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', TRUE, 'Dialyse, stérilisation et hygiène hospitalière.'),
  ('e1000000-0000-0000-0000-000000000004', 'd2000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000005', 'e0000000-0000-0000-0000-000000000001', 0.850, 0.600, 0,  18.0, 0.500, 'CONCAVE_BUFFER', 'EXPERT_NORMATIVE', 'VALIDATED', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', TRUE, 'Onduleurs et groupes de secours sur 18 h.'),
  ('e1000000-0000-0000-0000-000000000005', 'd2000000-0000-0000-0000-000000000005', 'd2000000-0000-0000-0000-000000000006', 'e0000000-0000-0000-0000-000000000003', 0.450, 0.300, 15, 24.0, 0.700, 'LINEAR',         'EXPERT_NORMATIVE', 'VALIDATED', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', TRUE, 'Réseau radio tactique indépendant réduisant la dépendance.')
ON CONFLICT (upstream_service_id, downstream_service_id, dependency_type_id) DO NOTHING;

-- Capacité alternative / substitution (le poste de secours Bir El Djir reprend 45 % d’Es Sénia en 30 min)
INSERT INTO network.alternative_services (
  primary_service_id, alternative_service_id, max_substitution_ratio,
  activation_delay_min, sustainable_duration_hours, priority_rank, notes
) VALUES (
  'd2000000-0000-0000-0000-000000000001',
  'd2000000-0000-0000-0000-000000000002',
  0.450, 30, 72.0, 1,
  'Reprise partielle par la boucle HT Bir El Djir (exemple).'
) ON CONFLICT (primary_service_id, alternative_service_id) DO NOTHING;

COMMIT;
```

---

### Étape 4 — Enregistrer le scénario et lancer la simulation finale

1. **Enregistrer le scénario dans PostgreSQL** (traçabilité `simulation.scenarios` / `simulation.scenario_events`) :

```sql
INSERT INTO simulation.scenarios (
  id, code, name, description, perturbation_type, data_version_id,
  scope_wilaya_ids, horizon_hours, time_step_minutes, classification, is_synthetic, assumptions
) VALUES (
  'f0000000-0000-0000-0000-000000000001',
  'SCEN-ORAN-HT-24H',
  'Panne Poste Source Es Sénia — 24 h',
  'Indisponibilité de 85 % sur Es Sénia pendant 24 h ; mesure des cascades vers l’eau, la santé, les télécoms et les secours.',
  'TECHNICAL_FAULT',
  'a2000000-0000-0000-0000-000000000001',
  ARRAY['b2000000-0000-0000-0000-000000000031']::uuid[],
  48.0, 30, 'N2_SENSITIVE', TRUE,
  'Groupes électrogènes disponibles à t0 ; substitution Bir El Djir activée après 30 min.'
) ON CONFLICT (code) DO NOTHING;

INSERT INTO simulation.scenario_events (
  scenario_id, target_type, target_id, perturbation_type,
  start_offset_min, duration_min, degradation_ratio, restoration_delay_min, notes
) VALUES (
  'f0000000-0000-0000-0000-000000000001',
  'SERVICE', 'd2000000-0000-0000-0000-000000000001',
  'TECHNICAL_FAULT', 0, 1440, 0.850, 180,
  'Dégradation de 85 % pendant 24 h avec délai de remise en service de 3 h.'
);
```

2. **Vérifier les vues prêtes pour GeoServer et ArcGIS Pro / Enterprise** :

```sql
SELECT objectid, code, name, sector_code, wilaya_code FROM spatial.vw_arcgis_infrastructures_all;
SELECT objectid, upstream_service_code, downstream_service_code, nature, intensity, autonomy_hours
FROM spatial.vw_arcgis_dependency_links;
```

3. **Lancer la simulation finale** (depuis le Web **onglet Simulation**, depuis **ArcGIS Pro → Panneau SIG-ARIC → Simulation**, ou via l’API REST) :

```bash
curl -X POST http://localhost:3000/api/v1/simulations/run \
  -H "Content-Type: application/json" \
  -H "x-sig-role: MODELER" \
  -H "x-sig-wilaya: 31" \
  -d '{
    "scenarioName": "Oran — Panne Poste Source Es Sénia 24h",
    "horizonHours": 48,
    "timeStepMin": 30,
    "enableBackups": true,
    "enableSubstitutions": true,
    "compareReinforced": true,
    "events": [{
      "targetServiceId": "d2000000-0000-0000-0000-000000000001",
      "perturbationType": "TECHNICAL_FAULT",
      "startOffsetMin": 0,
      "durationMin": 1440,
      "degradationRatio": 0.85,
      "restorationDelayMin": 180
    }]
  }'
```

*(Note technique : dans le prototype de démonstration actuel `server.ts`, l’API charge le jeu pilote en mémoire ; pour brancher directement l’API sur la base PostgreSQL d’Oran, il suffit de remplacer les tableaux en mémoire par des requêtes `pg` vers les tables ci-dessus.)*

---

## Partie B — Comment répondre aux 8 questions stratégiques avec SIG-ARIC

| # | Question stratégique | Où aller (Web & ArcGIS Pro) | Ce que la plateforme retourne concrètement |
| :---: | :--- | :--- | :--- |
| **1** | **Quels services essentiels dépendent de chaque secteur d’infrastructure ?** | **Web** : *Dépendances* (graphe multi-couches + matrice de couplage inter-secteurs).<br>**ArcGIS Pro** : ruban *Afficher réseau* ou panneau *Dépendances → Tracer Aval* / *Tracer Amont*. | Liste orientée `secteur amont → services aval`, degrés entrants/sortants, indice de centralité, et poids de couplage entre secteurs (ex. `ENE → EAU, SAN, TEL`). |
| **2** | **Quelles conséquences territoriales peuvent résulter de l’indisponibilité d’un service ?** | **Web** : *Carte* + *Simulation* (onglet impacts) + *Rapport (.md)*.<br>**ArcGIS Pro** : *Simuler sélection* (projection colorée sur la carte + zoom par service). | Emprise géographique des actifs touchés par wilaya/commune, baisse de performance minimale par service, et **alertes critiques non masquées** dès qu’un seuil vital est franchi. |
| **3** | **Comment les perturbations se propagent-elles entre les différents secteurs ?** | **Web** : *Simulation* (tableau des propagations en cascade).<br>**ArcGIS Pro** : *Panneau SIG-ARIC → Simulation → Curseur temporel d’étape*. | Chaîne horodatée (`t min`, profondeur `1, 2, 3…`, nature `PHYSICAL` / `DIGITAL_CYBER` / `GEOGRAPHIC` / `FUNCTIONAL_ORG`, tampon épuisé ou amorti) visualisable étape par étape sur la carte. |
| **4** | **Quels établissements et quelles populations peuvent subir les conséquences d’une interruption ?** | **Web** : *Simulation* (KPI + tableau *Services affectés*) & *Rapport décisionnel*.<br>**ArcGIS Pro** : *Simulation → Services affectés* (colonne `Seuil` + bouton *Zoomer*). | Estimation de la population affectée (`affectedPopulationEst`), nombre d’établissements de santé impactés (`affectedHealthFacilities`), et liste nominative des services sous seuil vital (ex. `CHU`). |
| **5** | **Quelles capacités alternatives permettent de maintenir les services essentiels ?** | **Web** : *Simulation* (cases *Activer secours* / *Substitutions*, comparaison avec/sans).<br>**ArcGIS Pro** : colonne *Atténuation* (*Secours activé*, *Substitution active*). | Comparaison directe du scénario **avec** vs **sans** `alternative_services` et groupes électrogènes (taux de reprise max, délai d’activation et durée soutenable). |
| **6** | **Combien de temps les services peuvent-ils fonctionner en mode dégradé ?** | **Web** : *Inventaire* / *Dépendances* (`autonomy_hours`, `degraded_mode_ratio`) & courbe temporelle.<br>**ArcGIS Pro** : table *Liens de dépendance* (`Autonomie h`) et *Curseur de cascade* (moment où `bufferDepleted = true`). | Autonomie tampon avant épuisement par service/lien (ex. **4 h** dessalement, **12 h** CHU, **18 h** datacenter, **48 h** Protection civile) et durée totale passée sous le seuil vital (`timeBelowVitalMin`). |
| **7** | **Quelles sont les capacités de récupération du système territorial ?** | **Web** : *Résilience* (dimension *Récupération* + courbe de reprise `Q(t)`).<br>**ArcGIS Pro** : barre de dimension *Récupération* + KPI `estimatedRecoveryHours`. | Temps estimé de retour à la normale (`estimatedRecoveryHours`), délai de remise en service (`restorationDelayMin`) et score normalisé `0–100 %` sur la dimension *Récupération*. |
| **8** | **Comment améliorer la résilience globale du territoire ?** | **Web** : *Simulation* (*Comparer scénario renforcé*) + *Résilience* (8 dimensions) + *Rapport décisionnel M9*.<br>**ArcGIS Pro** : case *Comparer renforcé* + export *Rapport (.md)*. | Écart chiffré entre scénario de référence et scénario renforcé (autonomie ×2, substitution +25 %), identification de la **dimension la plus faible**, et **recommandations priorisées (P1/P2/P3)** reliées aux mesures de continuité (gain en heures et coût estimé en MDZD). |

### Astuce de requête SQL directe (ex. Question 1 & Question 6 sur Oran)

```sql
-- Services essentiels dépendant directement du secteur Énergie (ENE) et leur autonomie tampon
SELECT
  s_up.code        AS service_amont,
  sec_down.code    AS secteur_aval,
  s_down.code      AS service_aval,
  s_down.name      AS nom_service_aval,
  d.intensity,
  d.autonomy_hours AS autonomie_lien_h,
  s_down.degraded_mode_ratio,
  s_down.served_population
FROM network.service_dependencies d
JOIN inventory.infrastructure_services s_up   ON s_up.id   = d.upstream_service_id
JOIN inventory.infrastructure_services s_down ON s_down.id = d.downstream_service_id
JOIN inventory.infrastructures i_up           ON i_up.id   = s_up.infrastructure_id
JOIN taxonomy.sectors sec_up                  ON sec_up.id = i_up.sector_id
JOIN inventory.infrastructures i_down         ON i_down.id = s_down.infrastructure_id
JOIN taxonomy.sectors sec_down                ON sec_down.id = i_down.sector_id
WHERE sec_up.code = 'ENE'
ORDER BY d.intensity DESC;
```
