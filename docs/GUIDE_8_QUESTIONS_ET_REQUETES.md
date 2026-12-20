# SIG-ARIC — Guide détaillé des 8 questions stratégiques (SQL, API, Web & ArcGIS Pro)

Ce document détaille **chaque question analytique** avec :
- la **requête SQL exacte** (prête à exécuter dans `psql` ou pgAdmin sur **une seule base PostgreSQL/PostGIS** contenant toutes vos wilayas — ici filtrée sur Oran `31` en exemple, mais il suffit de retirer le `WHERE` pour le niveau national ou inter-wilayas) ;
- la **méthode de lecture et d’interprétation** des résultats ;
- le **parcours exact** dans la plateforme **Web**, dans **ArcGIS Pro (Add-in SIG-ARIC)** et via l’**API REST**.

> **Rappel architecture** : **une seule base de données par environnement** (`sigaric_demo` ou `sigaric_prod`), **jamais une base par wilaya**. Les requêtes ci-dessous utilisent le filtre `'31'` (Oran) uniquement comme exemple ; retirez-le pour analyser les dépendances inter-wilayas.

---

## Question 1 — Quels services essentiels dépendent de chaque secteur d’infrastructure ?

### Objectif
Cartographier, pour chaque secteur amont (`ENE`, `HYD`, `EAU`, `TEL`, etc.), l’ensemble des services essentiels aval qui en dépendent, y compris d’une wilaya à une autre.

### Requête SQL (vue officielle `network.vw_service_dependency_graph`)
```sql
SELECT
    g.upstream_sector,
    g.upstream_wilaya,
    g.upstream_service_code,
    g.downstream_sector,
    g.downstream_wilaya,
    g.downstream_service_code,
    s_down.name            AS nom_service_aval,
    g.dependency_nature,
    g.intensity,
    g.threshold,
    g.validation_status,
    g.confidence
FROM network.vw_service_dependency_graph g
JOIN inventory.infrastructure_services s_down
  ON s_down.id = g.downstream_service_id
WHERE s_down.is_essential = TRUE
  AND (g.upstream_wilaya = '31' OR g.downstream_wilaya = '31') -- Retirer cette ligne pour tout le pays
ORDER BY g.upstream_sector, g.intensity DESC;
```

### Synthèse matricielle par couple de secteurs
```sql
SELECT
    g.upstream_sector   AS secteur_fournisseur,
    g.downstream_sector AS secteur_dependant,
    COUNT(*)            AS nombre_liens,
    ROUND(AVG(g.intensity), 2) AS intensite_moyenne
FROM network.vw_service_dependency_graph g
WHERE g.upstream_wilaya = '31' OR g.downstream_wilaya = '31'
GROUP BY g.upstream_sector, g.downstream_sector
ORDER BY intensite_moyenne DESC, nombre_liens DESC;
```

### Comment interpréter le résultat
- **`upstream_sector` → `downstream_sector`** : identifie le couplage (ex. `ENE → EAU`, `ENE → SAN`, `EAU → SAN`).
- **`intensity` (0 à 1)** : plus elle est proche de `1`, plus une perte amont frappe fortement l’aval (ex. `0.950` entre le poste électrique et le CHU).
- **`threshold` (0 à 1)** : niveau de performance amont sous lequel la dégradation commence à se transmettre.
- **`upstream_wilaya <> downstream_wilaya`** : repère immédiatement les dépendances **trans-wilayas** qu’une base séparée par wilaya aurait cachées.
- **`validation_status` / `confidence`** : distingue les liens vérifiés terrain (`VERIFIED_FIELD`) des hypothèses à confirmer (`HYPOTHETICAL`).

### Où retrouver cette réponse
- **Web** : onglet **Dépendances** (graphe multicouche + matrice de couplage inter-secteurs).
- **ArcGIS Pro** : ruban **Afficher réseau** ou panneau **SIG-ARIC → Dépendances → Tracer Aval / Tracer Amont**.
- **API REST** : `GET /api/v1/dependencies` (avec en-tête `x-sig-wilaya: 31` pour filtrer).

---

## Question 2 — Quelles conséquences territoriales peuvent résulter de l’indisponibilité d’un service ?

### Objectif
Mesurer l’étendue spatiale et fonctionnelle d’une panne : quelles communes/wilayas sont touchées, quels seuils vitaux sont franchis (sans jamais être masqués par la moyenne) et quelle est la baisse minimale de performance.

### Requête SQL (résultats + non-masquage critique + localisation PostGIS)
```sql
-- Remplacer :run_id par l'UUID d'exécution dans simulation.simulation_runs
SELECT
    w.code                      AS wilaya_code,
    w.name_fr                   AS wilaya_nom,
    cm.name_fr                  AS commune_nom,
    sec.code                    AS secteur,
    svc.code                    AS service_code,
    svc.name                    AS service_nom,
    aff.min_performance,
    svc.vital_threshold,
    aff.breached_vital_threshold AS seuil_vital_franchi,
    aff.time_below_vital_min    AS duree_sous_seuil_min,
    aff.impact_certainty,
    ST_X(ST_Centroid(g.geom))   AS lon,
    ST_Y(ST_Centroid(g.geom))   AS lat
FROM simulation.affected_services aff
JOIN inventory.infrastructure_services svc ON svc.id = aff.service_id
JOIN inventory.infrastructures inf         ON inf.id = svc.infrastructure_id
JOIN taxonomy.sectors sec                  ON sec.id = inf.sector_id
JOIN territorial.communes cm               ON cm.id = inf.commune_id
JOIN territorial.wilayas w                 ON w.id  = cm.wilaya_id
LEFT JOIN spatial.infrastructure_geometries g
  ON g.infrastructure_id = inf.id AND g.is_primary = TRUE
WHERE aff.run_id = :'run_id'
  AND aff.min_performance < 0.999
ORDER BY aff.breached_vital_threshold DESC, aff.min_performance ASC;
```

### Vue officielle de non-masquage des alertes critiques
```sql
SELECT
    scenario_code,
    composite_score,
    has_critical_failure,
    service_code,
    service_name,
    sector_code,
    min_performance,
    time_below_vital_min,
    impact_certainty
FROM resilience.vw_resilience_critical_flags
WHERE run_id = :'run_id'
ORDER BY min_performance ASC;
```

### Comment interpréter le résultat
- **`seuil_vital_franchi = TRUE`** : alerte absolue (règle de non-masquage) — même si le score global territorial est élevé (ex. `72/100`), ce service vital a rompu son seuil minimal de fonctionnement.
- **`min_performance` vs `vital_threshold`** : si `min_performance = 0.350` pour un `vital_threshold = 0.800` (ex. CHU), le service est passé 45 points sous son seuil vital.
- **`lon` / `lat`** : permet de cartographier instantanément la zone impactée dans PostGIS, GeoServer ou ArcGIS Pro.

### Où retrouver cette réponse
- **Web** : **Carte** + **Simulation** (encadré *Alertes critiques non masquées*).
- **ArcGIS Pro** : bouton **Simuler sélection** ou onglet **Simulation** (nœuds colorés rouge/orange/vert directement sur la carte).
- **API REST** : `POST /api/v1/simulations/run` (champs `criticalFlags` et `affectedServices`) ou `GET /api/v1/reports/decision/:runId?format=md`.

---

## Question 3 — Comment les perturbations se propagent-elles entre les différents secteurs ?

### Objectif
Reconstruire chronologiquement et étape par étape le chemin de propagation (effet domino) d’un service vers les autres secteurs, en distinguant les liens amortis par une réserve de ceux dont le tampon est épuisé.

### Requête SQL (chaîne de cascade ordonnée dans le temps)
```sql
SELECT
    ce.step_index              AS etape,
    ce.elapsed_min             AS t_min,
    ce.cascade_depth           AS profondeur,
    sec_up.code                AS secteur_amont,
    s_up.code                  AS service_amont,
    sec_down.code              AS secteur_aval,
    s_down.code                AS service_aval,
    dt.nature                  AS nature_lien,
    ce.buffer_depleted         AS tampon_epuise,
    ce.performance_before      AS perf_avant,
    ce.performance_after       AS perf_apres,
    ce.certainty,
    ce.explanation
FROM simulation.cascading_effects ce
JOIN inventory.infrastructure_services s_down ON s_down.id = ce.downstream_service_id
JOIN inventory.infrastructures i_down         ON i_down.id = s_down.infrastructure_id
JOIN taxonomy.sectors sec_down                ON sec_down.id = i_down.sector_id
LEFT JOIN inventory.infrastructure_services s_up ON s_up.id = ce.upstream_service_id
LEFT JOIN inventory.infrastructures i_up         ON i_up.id = s_up.infrastructure_id
LEFT JOIN taxonomy.sectors sec_up                ON sec_up.id = i_up.sector_id
LEFT JOIN network.service_dependencies sd        ON sd.id = ce.trigger_dependency_id
LEFT JOIN network.dependency_types dt            ON dt.id = sd.dependency_type_id
WHERE ce.run_id = :'run_id'
ORDER BY ce.step_index ASC, ce.cascade_depth ASC, ce.elapsed_min ASC;
```

### Comment interpréter le résultat
- **`profondeur = 1`** : impact direct (ex. `ENE → EAU` et `ENE → SAN`). **`profondeur = 2+`** : impact indirect en cascade (ex. `ENE → EAU → SAN` ou `ENE → TEL → PRC`).
- **`nature_lien`** : explique le vecteur (`PHYSICAL`, `DIGITAL_CYBER`, `GEOGRAPHIC`, `FUNCTIONAL_ORG`).
- **`tampon_epuise = TRUE`** : les groupes électrogènes, onduleurs ou réservoirs ne couvrent plus la durée de la panne ; c’est à cet instant exact (`t_min`) que la rupture se propage.
- **`explanation`** : phrase lisible prête à être reprise dans un rapport de gestion de crise.

### Où retrouver cette réponse
- **Web** : **Simulation → Extrait des propagations en cascade** + export **Rapport (.md)**.
- **ArcGIS Pro** : **Panneau SIG-ARIC → Simulation → Curseur temporel d’étape** (déplacez le curseur de `0` au max pour voir chaque lien s’allumer sur la carte : pointillé ambre = amorti, trait plein rouge = tampon épuisé).
- **API REST** : tableau `baseline.cascadingEffects[]` renvoyé par `POST /api/v1/simulations/run`.

---

## Question 4 — Quels établissements et quelles populations peuvent subir les conséquences d’une interruption ?

### Objectif
Quantifier l’exposition humaine et identifier nommément les établissements sensibles (hôpitaux, stations d’eau, centres de secours) affectés par une simulation.

### Requête SQL (synthèse + détail par établissement et population)
```sql
-- 1. Synthèse globale du run
SELECT
    sr.run_number,
    r.total_services_evaluated,
    r.services_degraded_count,
    r.services_critical_breach,
    r.affected_population_est,
    r.affected_health_facilities,
    r.max_cascade_depth
FROM simulation.simulation_results r
JOIN simulation.simulation_runs sr ON sr.id = r.run_id
WHERE r.run_id = :'run_id';

-- 2. Détail des établissements touchés classés par population desservie et gravité
SELECT
    sec.code                AS secteur,
    inf.code                AS code_etablissement,
    inf.name                AS nom_etablissement,
    cm.name_fr              AS commune,
    w.name_fr               AS wilaya,
    svc.name                AS service_essentiel,
    svc.served_population   AS population_desservie,
    aff.min_performance,
    aff.breached_vital_threshold AS seuil_vital_franchi,
    aff.time_below_vital_min     AS minutes_sous_seuil,
    aff.impact_certainty
FROM simulation.affected_services aff
JOIN inventory.infrastructure_services svc ON svc.id = aff.service_id
JOIN inventory.infrastructures inf         ON inf.id = svc.infrastructure_id
JOIN taxonomy.sectors sec                  ON sec.id = inf.sector_id
JOIN territorial.communes cm               ON cm.id = inf.commune_id
JOIN territorial.wilayas w                 ON w.id  = cm.wilaya_id
WHERE aff.run_id = :'run_id'
  AND aff.min_performance < 0.999
ORDER BY aff.breached_vital_threshold DESC,
         CASE WHEN sec.code = 'SAN' THEN 0 ELSE 1 END,
         svc.served_population DESC;
```

### Comment interpréter le résultat
- **`affected_population_est`** et **`affected_health_facilities`** donnent l’ordre de grandeur consolidé pour prioriser les secours.
- Le tri place en tête les **établissements sous seuil vital** et le secteur **Santé (`SAN`)**, puis les services desservant la plus grande population.
- Les populations issues des données synthétiques restent marquées à des fins de comparaison entre scénarios (jamais comme bilan réel).

### Où retrouver cette réponse
- **Web** : **Simulation** (KPI + tableau *Services affectés*) et **Rapport décisionnel (.md)**.
- **ArcGIS Pro** : **Panneau SIG-ARIC → Simulation → Services affectés** + bouton **Zoomer sur le service sélectionné**.
- **API REST** : `summary.affectedPopulationEst`, `summary.affectedHealthFacilities` et `affectedServices[]` dans `POST /api/v1/simulations/run`.

---

## Question 5 — Quelles capacités alternatives permettent de maintenir les services essentiels ?

### Objectif
Inventorier les solutions de secours internes (groupes électrogènes, redondances, réservoirs) et les services de substitution inter-sites (`alternative_services`) capables de prendre le relais en cas de panne.

### Requête SQL (substitutions inter-sites + unités de secours locales)
```sql
-- 1. Services de substitution (reprise d'un service primaire par un autre site)
SELECT
    p.code                       AS service_primaire,
    p.name                       AS nom_primaire,
    a.code                       AS service_alternatif,
    a.name                       AS nom_alternatif,
    alt.max_substitution_ratio   AS taux_reprise_max,
    alt.activation_delay_min     AS delai_activation_min,
    alt.sustainable_duration_hours AS duree_soutenable_h,
    alt.priority_rank,
    alt.notes
FROM network.alternative_services alt
JOIN inventory.infrastructure_services p ON p.id = alt.primary_service_id
JOIN inventory.infrastructure_services a ON a.id = alt.alternative_service_id
JOIN inventory.infrastructures ip        ON ip.id = p.infrastructure_id
JOIN territorial.communes cm             ON cm.id = ip.commune_id
JOIN territorial.wilayas w               ON w.id  = cm.wilaya_id
WHERE w.code = '31' -- Retirer pour toutes les wilayas
ORDER BY p.code, alt.priority_rank ASC;

-- 2. Composants de secours locaux (groupes électrogènes, onduleurs, réserves)
SELECT
    inf.code            AS infra_code,
    inf.name            AS infra_nom,
    comp.code           AS composant_code,
    comp.name           AS composant_nom,
    comp.component_kind,
    comp.redundancy_count,
    comp.autonomy_hours,
    comp.state
FROM inventory.infrastructure_components comp
JOIN inventory.infrastructures inf ON inf.id = comp.infrastructure_id
JOIN territorial.communes cm       ON cm.id = inf.commune_id
JOIN territorial.wilayas w         ON w.id  = cm.wilaya_id
WHERE comp.is_backup = TRUE
  AND w.code = '31'
ORDER BY inf.code, comp.autonomy_hours DESC;
```

### Comment vérifier l’effet réel en simulation
Lancez **la même simulation deux fois** :
1. `enableBackups: false, enableSubstitutions: false` (scénario « sans secours »)
2. `enableBackups: true, enableSubstitutions: true` (scénario « avec capacités alternatives »)

Puis comparez `servicesCriticalBreach`, `affectedPopulationEst` et `backup_activated` / `alternative_used` dans `simulation.affected_services`.

### Où retrouver cette réponse
- **Web** : **Simulation** (cases *Secours* / *Substitutions*) et **Inventaire** (composants par actif).
- **ArcGIS Pro** : **Panneau SIG-ARIC → Simulation** (cases *Secours* / *Substitutions* et colonne *Atténuation* : `Secours activé`, `Substitution active`, `Secours + Substitution`).
- **API REST** : `GET /api/v1/reference` (champ `alternatives[]`) et `POST /api/v1/simulations/run`.

---

## Question 6 — Combien de temps les services peuvent-ils fonctionner en mode dégradé ?

### Objectif
Connaître l’autonomie tampon de chaque service et de chaque lien de dépendance **avant rupture**, le niveau minimal maintenu en mode dégradé, ainsi que le temps effectivement passé sous le seuil vital durant une panne donnée.

### Requête SQL (autonomie nominale + durée réelle sous seuil vital)
```sql
SELECT
    sec.code                AS secteur,
    svc.code                AS service_code,
    svc.name                AS service_nom,
    svc.autonomy_hours      AS autonomie_service_h,
    svc.degraded_mode_ratio AS capacite_mode_degrade,
    MIN(sd.autonomy_hours)  AS autonomie_min_liens_h,
    svc.vital_threshold     AS seuil_vital,
    COALESCE(aff.time_below_vital_min, 0) AS minutes_sous_seuil_run,
    COALESCE(aff.first_impact_min, -1)    AS debut_impact_min
FROM inventory.infrastructure_services svc
JOIN inventory.infrastructures inf ON inf.id = svc.infrastructure_id
JOIN taxonomy.sectors sec          ON sec.id = inf.sector_id
JOIN territorial.communes cm       ON cm.id = inf.commune_id
JOIN territorial.wilayas w         ON w.id  = cm.wilaya_id
LEFT JOIN network.service_dependencies sd ON sd.downstream_service_id = svc.id
LEFT JOIN simulation.affected_services aff
  ON aff.service_id = svc.id AND aff.run_id = :'run_id'
WHERE w.code = '31'
GROUP BY sec.code, svc.code, svc.name, svc.autonomy_hours,
         svc.degraded_mode_ratio, svc.vital_threshold,
         aff.time_below_vital_min, aff.first_impact_min
ORDER BY autonomie_service_h ASC, minutes_sous_seuil_run DESC;
```

### Comment interpréter le résultat
- **`autonomie_service_h`** : durée théorique que le site tient sans alimentation externe (ex. `4 h` station de dessalement, `12 h` CHU, `18 h` datacenter, `48 h` Protection civile).
- **`capacite_mode_degrade`** : part de service maintenue pendant le secours (ex. `0.500` = 50 % des lits/soins maintenus).
- **`autonomie_min_liens_h`** : met en évidence le **maillon faible** parmi les dépendances entrantes (un hôpital autonome 12 h en électricité peut manquer d’eau au bout de 8 h).
- **`minutes_sous_seuil_run`** : durée réelle d’insuffisance critique constatée dans la simulation choisie.

### Où retrouver cette réponse
- **Web** : **Inventaire** / **Dépendances** (`autonomie h`) et **Simulation** (courbe `Q(t)`).
- **ArcGIS Pro** : table **Dépendances** (colonne `Autonomie h`) et **Curseur temporel de cascade** (repérer le premier passage à `tampon épuisé`).
- **API REST** : `POST /api/v1/simulations/run` (champs `timeBelowVitalMin`, `firstImpactMin` et `timeProfile[]`).

---

## Question 7 — Quelles sont les capacités de récupération du système territorial ?

### Objectif
Évaluer la vitesse et l’organisation du retour à la normale : courbe de performance `Q(t)`, temps estimé de récupération, dimension *Récupération* et plans/ressources mobilisables (`recovery_plans`, `recovery_resources`, `restoration_scenarios`).

### Requête SQL (courbe de reprise + indicateur Récupération + plans mobilisables)
```sql
-- 1. Temps de reprise et score de la dimension Récupération
SELECT
    ri.scope_code,
    ri.recovery            AS score_recuperation_0_1,
    ri.continuity          AS score_continuite_0_1,
    ri.composite_score     AS score_composite_0_1,
    sr.estimated_recovery_hours AS temps_reprise_estime_h
FROM resilience.resilience_indicators ri
JOIN simulation.simulation_results sr ON sr.run_id = ri.run_id
WHERE ri.run_id = :'run_id';

-- 2. Profil temporel Q(t) pour tracer la courbe "creux → reprise"
SELECT
    elapsed_min,
    ROUND(elapsed_min / 60.0, 1) AS heure,
    performance_q                AS perf_globale_Q
FROM resilience.performance_profiles
WHERE run_id = :'run_id'
  AND scope_type = 'TERRITORY'
ORDER BY time_step ASC;

-- 3. Plans et ressources de rétablissement enregistrés pour Oran (31)
SELECT
    rp.code               AS plan_code,
    rp.name               AS plan_nom,
    rp.priority_level,
    rp.target_rto_hours   AS objectif_rto_h,
    rr.resource_type,
    rr.quantity,
    rr.deployment_delay_min,
    cm.name_fr            AS base_commune
FROM resilience.recovery_plans rp
JOIN territorial.wilayas w ON w.id = rp.wilaya_id
LEFT JOIN resilience.recovery_resources rr ON rr.recovery_plan_id = rp.id
LEFT JOIN territorial.communes cm ON cm.id = rr.base_location_commune_id
WHERE w.code = '31'
ORDER BY rp.priority_level ASC, rr.deployment_delay_min ASC;
```

### Comment interpréter le résultat
- **`objectif_rto_h`** (*Recovery Time Objective*) vs **`temps_reprise_estime_h`** : si la reprise simulée dépasse l’objectif RTO, les équipes ou groupes mobiles sont insuffisants.
- **Courbe `performance_q`** : mesure la profondeur du creux (robustesse) puis la pente de remontée jusqu’au retour à `1.00`.
- **`deployment_delay_min`** : permet d’identifier les ressources mobilisables plus vite que l’épuisement des tampons (Question 6).

### Où retrouver cette réponse
- **Web** : onglet **Résilience** (courbe `Q(t)` et radar des 8 dimensions).
- **ArcGIS Pro** : onglet **Simulation** (KPI `Reprise : X h` et barre de progression **Récupération**).
- **API REST** : `dimensions.recovery`, `summary.estimatedRecoveryHours` et `timeProfile[]`.

---

## Question 8 — Comment améliorer la résilience globale du territoire ?

### Objectif
Transformer les constats en **plan d’action chiffré et priorisé** : identifier la dimension la plus faible parmi les 8, comparer un scénario de référence avec un scénario renforcé, et lier les faiblesses aux mesures de continuité (`continuity_measures`).

### Requête SQL (comparaison de 2 runs + diagnostic des 8 dimensions + mesures proposées)
```sql
-- 1. Identifier la dimension la plus faible et comparer deux exécutions (référence vs renforcé)
SELECT
    sr.run_number,
    sc.code              AS scenario,
    ROUND(ri.composite_score * 100, 1)      AS score_global_100,
    ROUND(ri.robustness * 100, 0)           AS robustesse_pct,
    ROUND(ri.redundancy * 100, 0)           AS redondance_pct,
    ROUND(ri.adaptability * 100, 0)         AS adaptabilite_pct,
    ROUND(ri.substitutability * 100, 0)     AS substituabilite_pct,
    ROUND(ri.continuity * 100, 0)           AS continuite_pct,
    ROUND(ri.recovery * 100, 0)             AS recuperation_pct,
    ROUND(ri.accessibility * 100, 0)        AS accessibilite_pct,
    ROUND(ri.temporal_performance * 100, 0) AS perf_temp_pct,
    ri.has_critical_failure,
    res.affected_population_est,
    res.estimated_recovery_hours
FROM resilience.resilience_indicators ri
JOIN simulation.simulation_runs sr   ON sr.id = ri.run_id
JOIN simulation.scenarios sc         ON sc.id = sr.scenario_id
JOIN simulation.simulation_results res ON res.run_id = ri.run_id
WHERE ri.run_id IN (:'run_id_base', :'run_id_renforce')
  AND ri.scope_type = 'TERRITORY'
ORDER BY score_global_100 DESC;

-- 2. Mesures de continuité classées par gain d'autonomie / coût estimé
SELECT
    cm.code,
    cm.title,
    sec.code AS secteur,
    inf.code AS cible_infra,
    cm.measure_type,
    cm.expected_autonomy_gain_h,
    cm.estimated_cost_dzd,
    cm.implementation_status,
    CASE
      WHEN COALESCE(cm.estimated_cost_dzd, 0) > 0
      THEN ROUND(cm.expected_autonomy_gain_h / (cm.estimated_cost_dzd / 1000000.0), 3)
      ELSE NULL
    END AS gain_h_par_mdzd
FROM resilience.continuity_measures cm
LEFT JOIN taxonomy.sectors sec      ON sec.id = cm.sector_id
LEFT JOIN inventory.infrastructures inf ON inf.id = cm.target_infra_id
ORDER BY cm.implementation_status, cm.expected_autonomy_gain_h DESC NULLS LAST;
```

### Comment interpréter le résultat
- **Score global /100** : ne doit **jamais** être lu seul — vérifier systématiquement `has_critical_failure` (une mesure qui supprime une alerte vitale passe en priorité **`P1_CRITIQUE`** même si le gain moyen semble modeste).
- **Écart Référence ↔ Renforcé** : justifie budgétairement un investissement (doublement d’autonomie secours + hausse de substitution de +25 %).
- **`gain_h_par_mdzd`** : aide à arbitrer les mesures offrant le meilleur gain d’autonomie par million de dinars investi.

### Où retrouver cette réponse
- **Web** : **Simulation** (case *Comparer scénario renforcé*), **Résilience** (8 dimensions) et **Rapport décisionnel M9** (export `.md` ou `.json` avec recommandations `P1_CRITIQUE`, `P2_RENFORCEMENT`, `P3_MAINTIEN`).
- **ArcGIS Pro** : **Panneau SIG-ARIC → Simulation** (case *Comparer renforcé*, barres des 8 dimensions et bouton **Exporter (.md)**).
- **API REST** : `POST /api/v1/simulations/run` (`compareReinforced: true`) et `GET /api/v1/reports/decision/:runId?format=md|json`.
