# SIG-ARIC — Phase 2 : Conception Détaillée de la Base de Données PostgreSQL/PostGIS

## 1. Hypothèses et décisions validées

| Décision | Valeur retenue |
|---|---|
| Périmètre pilote (Palier 1) | Corridor algérien synthétique de **3 wilayas interconnectées** : Alger (`16`), Blida (`09`), Boumerdès (`35`). |
| CRS stockage & échange | **EPSG:4326** (WGS84) pour toutes les géométries stockées et les échanges OGC/GeoJSON. |
| CRS calculs métriques | **UTM Nord** (principalement `EPSG:32631` — zone 31N pour le centre algérien ; `32629`–`32632` selon la wilaya) ou `EPSG:30791` selon le référentiel retenu, appliqué dynamiquement lors des `ST_Transform`. |
| Granularité des dépendances | Priorité au niveau **service** (`network.service_dependencies`) avec rattachement ascendant aux infrastructures et composants. |
| Sécurité & gouvernance | Classification à **4 niveaux** (`N0_PUBLIC`, `N1_RESTRICTED`, `N2_SENSITIVE`, `N3_CRITICAL`), marquage explicite `is_synthetic`, audit immuable (*append-only*), séparation stricte `DEMO` / `PROD`. |
| Non-masquage des alertes | Vue dédiée `resilience.vw_resilience_critical_flags` exposant tout franchissement de seuil vital indépendamment du score composite. |

---

## 2. Modèle Conceptuel de Données (MCD)

### Diagramme Entité-Association par domaine

```text
╔══════════════════════════════════════════════════════════════════════════════╗
║ 1. TERRITORIAL                                                               ║
║  COUNTRIES ──1,n── REGIONS ──1,n── WILAYAS ──1,n── COMMUNES                  ║
║      └───────────────┴────────────────┴──────────────┴──1,n── ADMIN_BOUND.   ║
║                                                       └──1,n── POP_DISTRIB.  ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ 2. TAXONOMY (hiérarchie extensible sans migration DDL)                       ║
║  SECTORS ──1,n── INFRASTRUCTURE_CATEGORIES ──1,n── INFRASTRUCTURE_TYPES      ║
║                                                         └──1,n── SERVICE_TYP ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ 3. INVENTORY (multi-composants, multi-services, historisé)                   ║
║  INFRASTRUCTURE_OWNERS ──1,n── INFRASTRUCTURES ──1,n── INFRA_COMPONENTS      ║
║                                  ├──1,n── INFRASTRUCTURE_STATUS (historique) ║
║                                  ├──1,n── INFRASTRUCTURE_CAPACITY (histor.)  ║
║                                  └──1,n── INFRASTRUCTURE_SERVICES            ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ 4. SPATIAL (multi-géométrie + graphe physique + occupation du sol)           ║
║  INFRASTRUCTURES ──1,n── INFRASTRUCTURE_GEOMETRIES (Point/Line/Polygon/Multi)║
║  NETWORK_NODES ◄──from/to── NETWORK_SEGMENTS (linéaires orientés)            ║
║  TRANSPORTATION_NETWORKS    LAND_USE                                         ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ 5. NETWORK (réseau multicouche d'interdépendances)                           ║
║  DEPENDENCY_TYPES ──1,n──┬── INFRASTRUCTURE_DEPENDENCIES                     ║
║                          └── SERVICE_DEPENDENCIES ──1,n── DEPENDENCY_PARAMS  ║
║  INFRASTRUCTURE_SERVICES ──0,n── ALTERNATIVE_SERVICES ──n,1── (backup svc)   ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ 6. ASSESSMENT (séparation stricte C / V / E / R)                             ║
║  CRITICALITY_INDICATORS   VULNERABILITY_INDICATORS                           ║
║  EXPOSURE_ASSESSMENTS     RISK_ASSESSMENTS                                   ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ 7. SIMULATION (déterministe, reproductible, versionnée)                      ║
║  DATA_VERSIONS ──1,n── SCENARIOS ──┬──1,n── SCENARIO_PARAMETERS              ║
║                                    ├──1,n── SCENARIO_EVENTS                  ║
║                                    └──1,n── SIMULATION_RUNS                  ║
║                                               ├──1,n── SIMULATION_RESULTS    ║
║                                               ├──1,n── AFFECTED_SERVICES     ║
║                                               └──1,n── CASCADING_EFFECTS     ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ 8. RESILIENCE (profils Q(t), 8 dimensions, plans & reprise)                  ║
║  SIMULATION_RUNS ──1,n── PERFORMANCE_PROFILES (Q(t))                         ║
║  SIMULATION_RUNS ──1,n── RESILIENCE_INDICATORS (8 dim + drapeau critique)    ║
║  CONTINUITY_MEASURES ──n,m── RECOVERY_PLANS ──1,n── RECOVERY_RESOURCES       ║
║  RESTORATION_SCENARIOS                                                       ║
╠══════════════════════════════════════════════════════════════════════════════╣
║ 9. GOVERNANCE (RBAC + ABAC territorial/sectoriel + audit immuable)           ║
║  ORGANIZATIONS ──1,n── USERS ──1,n── USER_ROLE_SCOPES ──n,1── ROLES          ║
║  ROLES ──n,m── PERMISSIONS                                                   ║
║  DATA_SOURCES ──1,n── DATA_QUALITY    DATA_VERSIONS    AUDIT_LOGS            ║
╚══════════════════════════════════════════════════════════════════════════════╝
```

---

## 3. Diagramme de Classes UML (cœur métier)

```text
+-----------------------------------+       +-----------------------------------+
|         Infrastructure            |       |       InfrastructureService       |
+-----------------------------------+       +-----------------------------------+
| # id: UUID                        | 1   * | # id: UUID                        |
| + code: VARCHAR(40) <<UQ>>        |<>---->| # infrastructure_id: UUID <<FK>>  |
| + name: VARCHAR(180)              |       | # component_id: UUID <<FK?>>      |
| # sector_id: UUID <<FK>>          |       | # service_type_id: UUID <<FK>>    |
| # category_id: UUID <<FK>>        |       | + is_essential: BOOLEAN           |
| # type_id: UUID <<FK>>            |       | + vital_threshold: NUMERIC(4,3)   |
| # owner_id: UUID <<FK>>           |       | + nominal_capacity: NUMERIC       |
| # commune_id: UUID <<FK>>         |       | + served_population: INTEGER      |
| + classification: security_level  |       | + autonomy_hours: NUMERIC(8,2)    |
| + is_synthetic: BOOLEAN           |       +-----------------+-----------------+
| + metadata: JSONB                 |                         |
+--------+-----------------+--------+                         | source / target
         | 1               | 1                                v
         |                 |                +-----------------------------------+
         | *               | *              |        ServiceDependency          |
         v                 v                +-----------------------------------+
+--------------------+ +-----------------+  | # id: UUID                        |
| InfraGeometry      | | InfraComponent  |  | # upstream_service_id: UUID <<FK>>|
+--------------------+ +-----------------+  | # downstream_service_id: UUID     |
| # id: UUID         | | # id: UUID      |  | # dependency_type_id: UUID <<FK>> |
| + geom_role: ENUM  | | + code: VARCHAR |  | + intensity: NUMERIC(4,3) [0..1]  |
| + geom: GEOMETRY   | | + autonomy_hrs  |  | + threshold: NUMERIC(4,3) [0..1]  |
|   (SRID 4326)      | | + redundancy_ok |  | + temporal_lag_min: INTEGER       |
| + is_primary: BOOL | +-----------------+  | + autonomy_hours: NUMERIC(8,2)    |
+--------------------+                      | + substitutability: NUMERIC(4,3)  |
                                            | + confidence_level: ENUM          |
                                            | + validation_status: ENUM         |
                                            +-----------------------------------+
```

---

## 4. Justification fonctionnelle et synthèse MLD / MPD (53 tables)

Chaque table répond à une exigence explicite du cahier des charges ; aucune table redondante ou spéculative n'est créée.

### Schéma `governance` (10 tables)
| Table | Justification fonctionnelle | Clés & index majeurs |
|---|---|---|
| `organizations` | Organismes gestionnaires, régulateurs, ministères, autorités territoriales. | PK `id`, UQ `code` |
| `roles` | Définition des rôles métier (admin, analyste SIG, modélisateur, décideur, auditeur). | PK `id`, UQ `code` |
| `permissions` | Actions atomiques (`module:action`). | PK `id`, UQ `code` |
| `role_permissions` | Association N:M entre rôles et permissions. | PK `(role_id, permission_id)` |
| `users` | Comptes authentifiés (hash Argon2id externe, MFA, statut). | PK `id`, UQ `email`, FK `organization_id` |
| `user_role_scopes` | Contrôle ABAC : portée `Rôle × Secteur × Territoire × Classification max`. | PK `id`, index `(user_id, role_id)` |
| `data_sources` | Provenance officielle ou synthétique, CRS d'origine, licence, émetteur. | PK `id`, UQ `code`, flag `is_synthetic` |
| `data_versions` | Snapshots immuables des données pour la reproductibilité des simulations. | PK `id`, UQ `version_tag` |
| `data_quality` | Évaluation qualité normalisée (complétude, précision géométrique, fraîcheur). | PK `id`, index `(entity_table, entity_id)` |
| `audit_logs` | Journal immuable (*append-only* via trigger bloquant UPDATE/DELETE). | PK `id`, BRIN/B-Tree `occurred_at` |

### Schéma `territorial` (6 tables)
| Table | Justification fonctionnelle | Clés & index majeurs |
|---|---|---|
| `countries` | Niveau national (extensible au-delà de l'Algérie). | PK `id`, UQ `iso_code` |
| `regions` | Regroupements régionaux stratégiques (multi-wilayas). | PK `id`, UQ `code`, FK `country_id` |
| `wilayas` | 58 wilayas (code ONS officiel `01` à `58`). | PK `id`, UQ `code`, FK `region_id` |
| `communes` | Communes (granularité locale de calcul et agrégation). | PK `id`, UQ `code`, FK `wilaya_id` |
| `administrative_boundaries` | Limites vectorielles multi-niveaux (MultiPolygon, EPSG:4326) + centroïde. | PK `id`, GiST `geom`, check niveau |
| `population_distribution` | Cellules ou polygones démographiques pour M7 et accessibilité. | PK `id`, GiST `geom`, FK `commune_id` |

### Schéma `taxonomy` (4 tables)
| Table | Justification fonctionnelle | Clés & index majeurs |
|---|---|---|
| `sectors` | Les 12 secteurs initiaux + extensibilité à chaud. | PK `id`, UQ `code` |
| `infrastructure_categories` | Catégories par secteur (ex. Production, Transport, Dessalement). | PK `id`, UQ `(sector_id, code)` |
| `infrastructure_types` | Types précis d'actifs avec schéma JSONB optionnel d'attributs métier. | PK `id`, UQ `(category_id, code)` |
| `service_types` | Catalogue normé des services essentiels et unités de mesure. | PK `id`, UQ `code`, FK `sector_id` |

### Schéma `inventory` (6 tables)
| Table | Justification fonctionnelle | Clés & index majeurs |
|---|---|---|
| `infrastructure_owners` | Exploitants/opérateurs des infrastructures. | PK `id`, UQ `code`, FK `organization_id` |
| `infrastructures` | Table maître des actifs (code unique, classification, source, `is_synthetic`). | PK `id`, UQ `code`, GIN `metadata`, index `(sector_id, commune_id)` |
| `infrastructure_components` | Sous-ensembles techniques (transformateur, groupe électrogène, pompe). | PK `id`, UQ `(infrastructure_id, code)` |
| `infrastructure_services` | Services rendus, seuils vitaux, autonomies locales, population desservie. | PK `id`, index `(infrastructure_id, service_type_id)` |
| `infrastructure_status` | Historique temporel des états opérationnels (`valid_from`, `valid_to`). | PK `id`, index `(infrastructure_id, is_current)` |
| `infrastructure_capacity` | Historique des capacités nominales/disponibles/réserve. | PK `id`, index `(infrastructure_id, is_current)` |

### Schéma `spatial` (5 tables)
| Table | Justification fonctionnelle | Clés & index majeurs |
|---|---|---|
| `infrastructure_geometries` | **Multi-géométrie** (point d'accès, emprise polygone, linéaire) par actif. | PK `id`, GiST `geom`, unique partiel primaire |
| `network_nodes` | Nœuds topologiques physiques (postes, réservoirs, nœuds fibre, échangeurs). | PK `id`, GiST `geom` |
| `network_segments` | Tronçons linéaires orientés (lignes HT, gazoducs, conduites, fibre). | PK `id`, GiST `geom`, FK `from_node_id`/`to_node_id` |
| `land_use` | Occupation du sol pour l'analyse environnementale et l'exposition. | PK `id`, GiST `geom` |
| `transportation_networks` | Axes routiers, ferroviaires, maritimes, aériens pour l'accessibilité (M7/M8). | PK `id`, GiST `geom` |

### Schéma `network` (5 tables)
| Table | Justification fonctionnelle | Clés & index majeurs |
|---|---|---|
| `dependency_types` | Typologie physique, numérique, géographique, fonctionnelle/organisationnelle. | PK `id`, UQ `code` |
| `infrastructure_dependencies` | Liens macro entre actifs (ex. co-localisation géographique, alimentation brute). | PK `id`, check `upstream != downstream`, UQ `(up, down, type)` |
| `service_dependencies` | **Cœur analytique M4** : intensité, seuil, latence, autonomie, substitution, confiance. | PK `id`, check `upstream != downstream`, index `upstream`/`downstream` |
| `dependency_parameters` | Courbes de transfert et paramètres avancés/sensibilité par lien. | PK `id`, FK `service_dependency_id` |
| `alternative_services` | Capacités de substitution et délais d'activation vers des services de secours. | PK `id`, check `primary != alternative` |

### Schéma `assessment` (4 tables — séparation stricte des concepts)
| Table | Justification fonctionnelle | Clés & index majeurs |
|---|---|---|
| `criticality_indicators` | Importance intrinsèque du service/actif ($C$). | PK `id`, index `(target_type, target_id, data_version_id)` |
| `vulnerability_indicators` | Sensibilité intrinsèque à un type de perturbation ($V$). | PK `id`, index `(target_type, target_id, hazard_type)` |
| `exposure_assessments` | Exposition spatiale à un aléa donné ($E$). | PK `id`, GiST `overlap_geom` |
| `risk_assessments` | Synthèse contextualisée $R = f(\text{aléa}, E, V, C)$ avec incertitude. | PK `id`, index `(scenario_or_hazard, data_version_id)` |

### Schéma `simulation` (7 tables)
| Table | Justification fonctionnelle | Clés & index majeurs |
|---|---|---|
| `scenarios` | Définition d'un scénario hypothétique préventif lié à une version figée. | PK `id`, UQ `code`, FK `data_version_id` |
| `scenario_parameters` | Paramètres de contrôle (pas de temps, horizon, mode déterministe/intervalle). | PK `id`, UQ `(scenario_id, param_key)` |
| `scenario_events` | Perturbations initiales (cible, type, durée, sévérité, emprise spatiale). | PK `id`, GiST `affected_geom` |
| `simulation_runs` | Exécutions reproductibles (`random_seed`, hash paramètres, statut, auteur). | PK `id`, FK `scenario_id`, FK `data_version_id` |
| `simulation_results` | Résultats agrégés d'un run (bilan global, indicateurs clés, incertitude). | PK `id`, FK `run_id` |
| `affected_services` | État par service avec étiquette `certain` / `estimated` / `hypothetical`. | PK `id`, index `(run_id, impact_level)` |
| `cascading_effects` | Chaînes de propagation (rang, pas de temps, lien déclencheur, tampon épuisé). | PK `id`, index `(run_id, step_index, cascade_depth)` |

### Schéma `resilience` (6 tables)
| Table | Justification fonctionnelle | Clés & index majeurs |
|---|---|---|
| `resilience_indicators` | Les 8 dimensions $[0,1]$, poids appliqués, score composite, **`has_critical_failure`**. | PK `id`, index `(run_id, scope_type)` |
| `performance_profiles` | Séries temporelles $Q(t)$ avant / pendant / après perturbation. | PK `id`, index `(run_id, service_id, time_step)` |
| `continuity_measures` | Mesures préventives/correctives (groupes électrogènes, redondance fibre, stock). | PK `id`, UQ `code` |
| `recovery_plans` | Plans de rétablissement structurés et priorisés par territoire/secteur. | PK `id`, UQ `code` |
| `recovery_resources` | Équipes, équipements mobiles, stocks mobilisables et temps de déploiement. | PK `id`, FK `recovery_plan_id` |
| `restoration_scenarios` | Courbes/séquences comparées de remise en service. | PK `id`, FK `recovery_plan_id` |

---

## 5. Conventions MPD, performance & préparation à l'échelle nationale

- **Clés primaires** : `UUID` généré via `gen_random_uuid()` pour faciliter la fédération multi-nœuds (wilayas/ministères) sans collision d'identifiants.
- **Contraintes d'intégrité** : plages bornées `[0, 1]` pour tous les ratios/scores, `> 0` pour durées/capacités, interdiction des auto-dépendances (`upstream != downstream`), intégrité `SRID = 4326`.
- **Index spatiaux** : index `GiST` systématiques sur toutes les colonnes géométriques (`administrative_boundaries`, `population_distribution`, `infrastructure_geometries`, `network_nodes`, `network_segments`, `land_use`, `transportation_networks`, `exposure_assessments`, `scenario_events`).
- **Stratégie de partitionnement (Palier 2/3)** : les tables volumineuses `simulation.cascading_effects`, `resilience.performance_profiles` et `governance.audit_logs` sont conçues pour être partitionnées par `RANGE (occurred_at / created_at)` ou `LIST (run_id)` dès dépassement de 10 M lignes.
- **Séparation `DEMO` / `PROD`** : colonne `is_synthetic BOOLEAN NOT NULL DEFAULT FALSE` sur les référentiels opérationnels + contrainte applicative/base empêchant le mélange non contrôlé.
