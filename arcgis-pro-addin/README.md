# SIG-ARIC — Intégration ArcGIS Pro & ArcGIS Enterprise (Add-in .NET)

Ce dossier fournit l’architecture technique, le contrat d’API, le script SQL de lecture sécurisée et un **squelette d’add-in ArcGIS Pro 3.x (C# / .NET 8)** permettant d’exploiter **SIG-ARIC** de deux façons simultanées sur **une seule base PostgreSQL 16 + PostGIS 3.4** :

1. **Mode Web autonome** (navigateur, OpenLayers + OSM libre, aucune licence bureautique requise).
2. **Mode intégré ArcGIS Pro / ArcGIS Enterprise** (ruban dédié dans ArcGIS Pro, couches PostGIS ou services Portal for ArcGIS, simulation et validation connectées à l’API SIG-ARIC).

---

## 1. Architecture cible (« une seule source de vérité »)

```
                     ┌─────────────────────────────────────────┐
                     │     PostgreSQL 16 + PostGIS 3.4         │
                     │  (Schémas métier sigaric + vues spatial)│
                     └───────────────┬──────────┬──────────────┘
                                     │          │
                   Lecture/Écriture  │          │ Lecture seule (sigaric_arcgis_ro)
                     métier + audit  │          │ ou Data Store enregistré
                                     ▼          ▼
        ┌──────────────────────────────┐    ┌────────────────────────────────┐
        │   API REST SIG-ARIC          │    │  ArcGIS Enterprise             │
        │   (/api/v1/*)                │    │  Portal + ArcGIS Server        │
        │   • RBAC / ABAC (N0–N3)      │    │  • Map/Feature Services        │
        │   • Moteur de simulation     │    │  • Groupes Portal = rôles      │
        │   • Validation & Audit       │    │  • WMS/WFS OGC optionnels      │
        └──────┬──────────────────┬────┘    └───────────────┬────────────────┘
               │                  │                         │
               ▼                  ▼                         ▼
     ┌──────────────────┐  ┌─────────────────────────────────────────┐
     │ Interface Web    │  │         ArcGIS Pro (Add-in C#)          │
     │ SIG-ARIC         │  │  • Charge couches PostGIS / Portal      │
     │ (React + OL)     │  │  • Simule sur l’actif sélectionné       │
     └──────────────────┘  │  • Valide / rejette via l’API (audité)  │
                           │  • Exporte rapport décisionnel          │
                           └─────────────────────────────────────────┘
```

### Règle d’or
- **Visualisation & analyse spatiale** dans ArcGIS Pro : directement depuis les vues **`spatial.vw_gis_*`** (en *Query Layers* PostgreSQL/PostGIS ou via les services **MapServer / FeatureServer** publiés par **ArcGIS Enterprise**).
- **Écritures métier, simulations, validations et exports** : **toujours via l’API REST SIG-ARIC**. Cela garantit un seul moteur de calcul, un seul contrôle d’accès N0–N3 et un seul journal d’audit immuable entre le Web et ArcGIS Pro.

---

## 2. Choisir le mode d’intégration avec votre licence ArcGIS Enterprise

| Approche | Quand l’utiliser | Ce qu’il faut configurer |
| :--- | :--- | :--- |
| **A. Recommandée : PostGIS natif + Data Store ArcGIS Enterprise + API SIG-ARIC** | Partager les données entre SIG-ARIC Web, GeoServer et ArcGIS Enterprise sans verrouiller le schéma dans `sde`. | Enregistrer la base PostgreSQL/PostGIS comme *Registered Data Store* dans **ArcGIS Server**, publier les vues `spatial.vw_arcgis_*` en *Map Service* sécurisé (lecture seule), et laisser toutes les écritures/simulations passer par l’API SIG-ARIC. |
| **B. Coexistence Enterprise Geodatabase (`sde`)** | Vos équipes SIG utilisent déjà le *Branch Versioning*, la topologie Esri ou l’édition multi-utilisateurs native ArcGIS Pro. | Exécuter *Enable Enterprise Geodatabase* sur la base PostgreSQL (crée le schéma `sde` **sans toucher** aux schémas SIG-ARIC `inventory`, `network`, `spatial`, etc.). Maintenir une synchronisation contrôlée (ETL ou trigger d’export vers l’API) pour éviter deux sources de vérité. |

---

## 3. Correspondance des rôles (Portal for ArcGIS ↔ SIG-ARIC)

| Groupe ArcGIS Enterprise Portal | Rôle SIG-ARIC | Classification max | Droits principaux |
| :--- | :--- | :--- | :--- |
| `SIGARIC_ADMIN_SEC` | `ADMIN_SEC` | `N3_CRITICAL` | Administration, référentiel, simulation, audit, export N3 |
| `SIGARIC_MODELER` | `MODELER` | `N3_CRITICAL` | Réseau d’interdépendances, simulations, export N2 |
| `SIGARIC_ANALYST_GIS` | `ANALYST_GIS` | `N2_SENSITIVE` | Inventaire, validation, liens fonctionnels, export N2 |
| `SIGARIC_DECISION` | `DECISION` | `N2_SENSITIVE` | Consultation par wilaya, simulations, rapports, export N1 |
| `SIGARIC_AUDITOR` | `AUDITOR` | `N1_RESTRICTED` | Lecture seule et revue du journal d’audit (pas d’export) |

---

## 4. Prérequis pour compiler l’add-in

- **ArcGIS Pro 3.2+** installé sur le poste de développement (licence active).
- **Visual Studio 2022** avec la charge de travail *.NET Desktop Development*.
- **ArcGIS Pro SDK for .NET** (extension Visual Studio officielle Esri).
- **PostgreSQL 16 + PostGIS 3.4** avec le script `sql/arcgis_enterprise_setup.sql` exécuté (après `database/migrations/00*.sql` et `database/scripts/geoserver_views.sql`).
- **Serveur SIG-ARIC** accessible en HTTPS (local ou Cloud Render/Neon).

---

## 5. Compiler et déployer l’add-in (`.esriAddinX`)

1. Ouvrir `SigAric.ArcGisPro/SigAric.ArcGisPro.csproj` dans **Visual Studio 2022** (vérifier la variable `ArcGISProInstallationPath` si ArcGIS Pro est installé dans un dossier personnalisé).
2. Restaurer les packages NuGet et compiler en **Release | x64**.
3. Le fichier compilé `SigAric.ArcGisPro.esriAddinX` est généré dans `bin/Release/net8.0-windows/win-x64/`.
4. Copier `Config/sigaric-addin.example.json` vers `%LOCALAPPDATA%\SIG-ARIC\sigaric-addin.json` et renseigner :
   - `ApiBaseUrl` (URL HTTPS du serveur SIG-ARIC),
   - `PortalUrl` (URL de votre Portal for ArcGIS Enterprise),
   - `EnterpriseInfrastructuresServiceUrl` et `EnterpriseDependenciesServiceUrl` (optionnel : services publiés depuis les vues `spatial.vw_arcgis_*`),
   - `DefaultSdeConnectionFilePath` (optionnel : chemin vers le fichier `.sde` PostgreSQL/PostGIS lecture seule),
   - `UseAllInfrastructuresView` (`false` par défaut → `vw_arcgis_infrastructures_n0_n1` ; `true` → `vw_arcgis_infrastructures_all`, uniquement pour un rôle PostgreSQL habilité).
   - **Ne jamais stocker de mot de passe ou de jeton API dans ce fichier.**
5. Double-cliquer sur `.esriAddinX` pour l’installer localement, ou le déposer dans un dossier réseau partagé déclaré dans **ArcGIS Pro → Options → Add-In Manager** pour toute l’équipe.

---

## 6. Sécurité et bonnes pratiques de production

- **Aucun compte PostgreSQL admin** sur les postes utilisateurs : seul le compte en lecture seule `sigaric_arcgis_ro` (limité au schéma `spatial`) est utilisé pour les *Query Layers* ou le *Registered Data Store* de lecture.
- **Authentification centrale** : en production, remplacer les en-têtes `x-sig-role` / `x-sig-wilaya` du prototype de démonstration par un jeton **OIDC / OAuth2 (JWT)** émis par votre Portal for ArcGIS Enterprise ou votre fournisseur d’identité, vérifié côté API SIG-ARIC.
- **Chiffrement en transit** : HTTPS obligatoire vers l’API SIG-ARIC et Portal, `sslmode=require` vers PostgreSQL/PostGIS.
- **Référentiel spatial** : `EPSG:4326` (WGS84) pour les vues de partage et les appels d’API ; projection métrique `EPSG:32631` (UTM 31N) côté analyses de distance dans ArcGIS Pro.
- **Séparation DEMO / PROD** : ne jamais mélanger des entités `is_synthetic = true` dans un service Enterprise de production.

---

## 7. Contenu du dossier et fonctionnalités complètes

- `API_CONTRACT.md` — Contrat complet des endpoints REST SIG-ARIC utilisés par l’add-in.
- `sql/arcgis_enterprise_setup.sql` — Rôle PostgreSQL lecture seule et vues dédiées ArcGIS Pro / Enterprise avec `objectid` entier stable.
- `SigAric.ArcGisPro/` — Projet C# (.NET 8 / WPF) prêt à ouvrir dans Visual Studio 2022 :
  - **Ruban `SIG-ARIC`** : ouverture du panneau ancrable, test d’API, chargement des couches Enterprise, affichage du réseau complet sur la carte, traçage amont/aval depuis l’actif sélectionné, effacement des calques, simulation 24 h avec projection de cascade, validation/rejet d’actif et export du rapport Markdown filigrané.
  - **Panneau ancrable (`UI/SigAricDockPane.xaml`, 7 onglets — parité complète Web)** :
    1. **Tableau** : indicateurs KPI (infrastructures, services, liens, boucles, qualité moyenne, mesures de continuité, badge synthétique/réel) et barres de répartition par secteur et par wilaya.
    2. **Réseau** : contexte rôle/wilaya DEMO, synchronisation API, couches Enterprise, filtre des liens par nature et registre de **couches WMS / GeoServer externes**.
    3. **Dépendances** : traçage amont (fournisseurs) et aval (impacts) avec détection de cycles, **matrice de couplage inter-secteurs**, liste des liens, validation/rejet et formulaire de création (`POST /api/v1/dependencies`).
    4. **Simulation** : paramétrage complet (9 types de perturbation, durée, dégradation, horizon, secours, substitutions, comparaison renforcée), **pondérations personnalisées des 8 dimensions**, **courbe graphique `Q(t)`** (repères 80 % / 50 %), indicateurs KPI, alertes vitales non masquées, 8 dimensions, **curseur temporel de lecture de cascade sur la carte**, zoom par service et export `.md`.
    5. **Continuité** : consultation des mesures de continuité (`GET /api/v1/continuity-measures`) et mise à jour du cycle de vie (`PROPOSED` → `APPROVED` → `IN_PROGRESS` → `DEPLOYED`).
    6. **Actifs** : recherche/zoom/validation d’infrastructures, **création manuelle d’infrastructure**, **import CSV / GeoJSON contrôlé (dry-run + commit)**, **export GeoJSON filigrané** et journal d’audit récent.
    7. **Historique** : rechargement d’une simulation passée directement sur la carte.
  - **Services** : `SigAricApiClient.cs` (API REST complète), `DependencyTraceService.cs` (traçage BFS + cycles), `CascadeMapService.cs` (overlays graphiques officiels `MapView.Active.AddOverlay`), `EnterpriseLayerService.cs` (services Enterprise & `.sde` PostGIS).
