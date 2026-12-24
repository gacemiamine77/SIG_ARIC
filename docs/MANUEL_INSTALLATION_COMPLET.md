# SIG-ARIC — Manuel complet d'installation et de configuration

**Plateforme web (React/Vite/Express), base PostgreSQL/PostGIS, migrations, scripts PowerShell et Add-in ArcGIS Pro (bilingue FR / AR)**

> **Règle de sécurité :** ne stockez jamais de mot de passe, clé API ou jeton dans les fichiers de configuration versionnés ni dans Git. Tous les exemples ci-dessous utilisent des placeholders (`<MOT_DE_PASSE_FORT>`, `<VOTRE_BASE>`, etc.).

---

## 1. Vue d'ensemble de l'architecture

| Composant | Rôle | Source de données | Port / Emplacement |
|---|---|---|---|
| **Plateforme Web SIG-ARIC** (`server.ts` + `src/`) | Carte interactive OpenLayers (OSM), tableaux de bord, simulation en cascade, continuité, import/export, audit | Jeu pilote en mémoire (`server/pilotData.ts`) | `http://localhost:3000` |
| **PostgreSQL 16+ / PostGIS 3.4+** | Base géospatiale persistante (9 schémas, géométries WGS84 `EPSG:4326`, vues GeoServer et ArcGIS) | Disque PostgreSQL | `localhost:5432` |
| **Add-in ArcGIS Pro** (`SigAric.ArcGisPro`) | Ruban à 13 contrôles avec icônes, DockPane 7 onglets FR/AR, outil d'identification, chargement direct PostGIS `.sde` et services Enterprise | API `localhost:3000` **+** PostgreSQL/PostGIS via `.sde` | `%LOCALAPPDATA%\SIG-ARIC\` |
| **Stack Docker optionnelle** (`docker-compose.yml`) | PostGIS, Redis, API FastAPI et GeoServer | PostgreSQL conteneurisé | API `:8000`, GeoServer `:8080` |

> **Comportement si le serveur Web (`localhost:3000`) est arrêté :** les couches PostgreSQL/PostGIS chargées via `.sde` restent consultables dans ArcGIS Pro (lecture directe de la base). Les fonctions qui appellent l'API (simulation, validation, audit, historique) nécessitent en revanche que le serveur soit démarré.

---

## 2. Prérequis système (Windows)

1. **Node.js 20+ (LTS)** — pour exécuter la plateforme Web (`node -v`, `npm -v`).
2. **PostgreSQL 16+ avec extension PostGIS 3.4+** (installable via *Stack Builder* après PostgreSQL).
   - Vérifier que `psql.exe` existe dans `C:\Program Files\PostgreSQL\<VERSION>\bin\` ou dans le `PATH`.
3. **ArcGIS Pro 3.x** (avec **ArcGIS Pro SDK for .NET** pour recompiler l'add-in).
4. **Visual Studio 2022 ou 2026** avec la charge de travail *Développement .NET Desktop* (`.NET 8.0 SDK`, `win-x64`).
5. **Optionnel — Python 3.10+** — uniquement si vous importez vos propres fichiers GeoJSON/GPKG/SHP/CSV via `import_and_update.py`.
6. **Optionnel — Docker Desktop** — uniquement si vous utilisez `docker-compose.yml`.

---

## 3. Installer et démarrer la plateforme Web (`localhost:3000`)

Depuis la racine du projet (ex. `D:\SIGARIC\sig-aric`) dans **PowerShell** :

```powershell
cd D:\SIGARIC\sig-aric

# 1. Installer les dépendances Node.js
npm install

# 2. Créer le fichier d'environnement local si nécessaire (ne jamais commiter .env)
Copy-Item .env.example .env -ErrorAction SilentlyContinue

# 3. Lancer la plateforme en mode développement (Express + Vite)
npm run dev
```

Ouvrez ensuite **`http://localhost:3000`** dans votre navigateur.

### Vérifications et compilation Web

```powershell
# Vérifier le typage TypeScript
npm run lint

# Construire le bundle de production (dossier dist/)
npm run build
```

---

## 4. Configuration de PostgreSQL / PostGIS et exécution des migrations

### 4.1. Ordre exact des scripts SQL

| Étape | Fichier | Rôle |
|---|---|---|
| 1 | `database/migrations/001_extensions_and_schemas.sql` | Extensions (`postgis`, `pgcrypto`, `btree_gist`, `pg_trgm`), 9 schémas, types `ENUM`, trigger dynamique `spatial.enforce_wgs84()` |
| 2 | `database/migrations/002_governance_and_territorial.sql` | Schémas `governance` et `territorial` |
| 3 | `database/migrations/003_taxonomy_inventory_spatial.sql` | Schémas `taxonomy`, `inventory` et `spatial` |
| 4 | `database/migrations/004_network_assessment.sql` | Schémas `network` et `assessment` (`overlap_geom`) |
| 5 | `database/migrations/005_simulation_resilience.sql` | Schémas `simulation` (`affected_geom`) et `resilience` |
| 6 | `database/migrations/006_views_and_integrity.sql` | Vues analytiques, intégrité et privilèges |
| 7 | `database/seeds/001_demo_data.sql` | Jeu pilote synthétique (3 wilayas, 12 secteurs, **8 infrastructures**, **6 liens**) — *omis avec `-SkipDemoData`* |
| 8 | `database/scripts/geoserver_views.sql` | Vues `spatial.vw_gis_infrastructures_n0_n1`, `spatial.vw_gis_infrastructures_all` et `spatial.vw_gis_dependency_links` |
| 9 | `arcgis-pro-addin/sql/arcgis_enterprise_setup.sql` | Vues ArcGIS avec `objectid` entier (`vw_arcgis_*`) + rôle lecture seule `sigaric_arcgis_ro` |
| 10 | `database/scripts/verify_schema.sql` | Contrôles d'intégrité automatiques (exécuté uniquement si le jeu de démo est chargé) |

### 4.2. Initialisation complète en une seule commande PowerShell (recommandé)

Le script `init_db.ps1` crée la base si elle n'existe pas (ou réutilise une base existante), demande le mot de passe de façon masquée et exécute tous les scripts dans l'ordre exact.

**Base de démonstration complète (migrations + données de démo + vues GeoServer + ArcGIS + vérification) :**

```powershell
cd D:\SIGARIC\sig-aric
powershell -ExecutionPolicy Bypass -File .\database\scripts\init_db.ps1 `
  -DbName sigaric_demo `
  -User postgres `
  -DbHost localhost `
  -Port 5432
```

**Base de production vierge (sans données de démonstration) :**

```powershell
powershell -ExecutionPolicy Bypass -File .\database\scripts\init_db.ps1 `
  -DbName sigaric_prod `
  -User postgres `
  -DbHost localhost `
  -Port 5432 `
  -SkipDemoData
```

**Options disponibles sur `init_db.ps1` :**
- `-DbHost` (défaut : `localhost`)
- `-Port` (défaut : `5432`)
- `-User` (défaut : `postgres`)
- `-DbName` (défaut : `sigaric_demo`)
- `-SkipDemoData` : ne charge pas `001_demo_data.sql` (et ignore automatiquement `verify_schema.sql`)
- `-SkipArcGis` : ne crée pas les vues/rôle `arcgis_enterprise_setup.sql`
- `-SkipVerify` : ignore `verify_schema.sql`

> **Équivalent Linux / macOS / Git Bash :**
> ```bash
> ./database/scripts/init_db.sh --db sigaric_demo --user postgres --host localhost --port 5432
> ```

### 4.3. Configurer les rôles PostgreSQL lecture seule (sécurité N0–N3)

Connectez-vous à PostgreSQL via `psql` ou **pgAdmin Query Tool** (sur la base `sigaric_demo`) :

```powershell
$psql = "C:\Program Files\PostgreSQL\16\bin\psql.exe"
& $psql -h localhost -p 5432 -U postgres -d sigaric_demo
```

1. **Définir le mot de passe du rôle lecture seule `sigaric_arcgis_ro` (accès limité à `N0_PUBLIC` / `N1_RESTRICTED` + liens) :**

```sql
ALTER ROLE sigaric_arcgis_ro WITH PASSWORD '<MOT_DE_PASSE_FORT>';
```

2. **Vérifier les droits système requis par ArcGIS Pro** (déjà inclus dans `arcgis_enterprise_setup.sql`) :

```sql
GRANT USAGE ON SCHEMA public TO sigaric_arcgis_ro;
GRANT SELECT ON public.spatial_ref_sys TO sigaric_arcgis_ro;
GRANT SELECT ON public.geometry_columns TO sigaric_arcgis_ro;
GRANT USAGE ON SCHEMA spatial TO sigaric_arcgis_ro;
GRANT SELECT ON spatial.vw_arcgis_infrastructures_n0_n1 TO sigaric_arcgis_ro;
GRANT SELECT ON spatial.vw_arcgis_dependency_links TO sigaric_arcgis_ro;
```

3. **Optionnel — rôle habilité séparé pour voir TOUTES les infrastructures (`N0` à `N3`) :**

> Dans le jeu de démo `001_demo_data.sql`, **7 infrastructures sur 8** sont classées **`N2_SENSITIVE`** et **1 seule** (`DEMO-16-SAN-001`, le CHU) est **`N1_RESTRICTED`**. C'est pourquoi la vue `vw_arcgis_infrastructures_n0_n1` n'affiche qu'un point alors que les 6 liens s'affichent.

Pour un poste habilité N0–N3, créez un rôle dédié (ne pas élargir `sigaric_arcgis_ro`) :

```sql
CREATE ROLE sigaric_arcgis_sec_ro LOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOSUPERUSER
  PASSWORD '<AUTRE_MOT_DE_PASSE_FORT>';

GRANT CONNECT ON DATABASE sigaric_demo TO sigaric_arcgis_sec_ro;
GRANT USAGE ON SCHEMA public TO sigaric_arcgis_sec_ro;
GRANT SELECT ON public.spatial_ref_sys TO sigaric_arcgis_sec_ro;
GRANT SELECT ON public.geometry_columns TO sigaric_arcgis_sec_ro;
GRANT USAGE ON SCHEMA spatial TO sigaric_arcgis_sec_ro;
GRANT SELECT ON spatial.vw_arcgis_infrastructures_all TO sigaric_arcgis_sec_ro;
GRANT SELECT ON spatial.vw_arcgis_dependency_links TO sigaric_arcgis_sec_ro;
```

*(Alternative uniquement en démo synthétique, ne jamais faire sur des données réelles sensibles : reclasser les actifs de test en `N1_RESTRICTED` via `UPDATE inventory.infrastructures SET classification = 'N1_RESTRICTED' WHERE is_synthetic = TRUE AND classification = 'N2_SENSITIVE';`.)*

### 4.4. Contrôle rapide des données chargées

```sql
SELECT classification, COUNT(*)
FROM inventory.infrastructures
GROUP BY classification
ORDER BY classification;

SELECT COUNT(*) AS nb_n0_n1 FROM spatial.vw_arcgis_infrastructures_n0_n1;
SELECT COUNT(*) AS nb_all   FROM spatial.vw_arcgis_infrastructures_all;
SELECT COUNT(*) AS nb_liens FROM spatial.vw_arcgis_dependency_links;
```

Résultat attendu avec le jeu pilote : `1` ligne dans `vw_arcgis_infrastructures_n0_n1`, `8` lignes dans `vw_arcgis_infrastructures_all`, `6` lignes dans `vw_arcgis_dependency_links`.

---

## 5. Importer vos propres données (optionnel — Python)

Le script `database/scripts/import_and_update.py` sert **uniquement** à importer vos propres fichiers (`.geojson`, `.gpkg`, `.shp`, `.csv`). Il n'est **pas** nécessaire pour charger le jeu de démonstration.

### 5.1. Installer les dépendances Python

```powershell
python -m pip install "psycopg[binary]" geopandas shapely pandas
```

*(Les guillemets autour de `"psycopg[binary]"` sont obligatoires dans PowerShell et zsh.)*

### 5.2. Créer une version non figée en base

La version `v1.0.0-pilot-demo` est figée (`is_frozen = TRUE`). Exécutez dans pgAdmin/`psql` :

```sql
INSERT INTO governance.data_versions (version_tag, environment, description, is_frozen, is_synthetic)
VALUES ('v1.1.0-import', 'DEMO', 'Version ouverte pour import initial', FALSE, FALSE)
ON CONFLICT (version_tag) DO NOTHING;
```

### 5.3. Colonnes obligatoires du fichier

Votre fichier doit contenir : `code`, `name`, `sector_code`, `category_code`, `type_code`, `owner_code`, `commune_code` (plus une géométrie valide, ou colonnes `lon`/`lat` pour un CSV). Les codes doivent exister dans les tables de référence (`taxonomy.*`, `inventory.infrastructure_owners`, `territorial.communes`).

### 5.4. Lancer la validation (`--dry-run`) puis l'import réel

```powershell
$env:DB_DSN = "postgresql://<USER>:<MOT_DE_PASSE>@localhost:5432/sigaric_demo"

# Test sans écriture en base (remplacez le chemin par votre vrai fichier)
python database/scripts/import_and_update.py "C:\Donnees\mes_infrastructures.geojson" `
  --source-code SRC-DEMO-SYNTH-2026 `
  --version-tag v1.1.0-import `
  --dry-run

# Import réel (retirez --dry-run ; ajoutez --synthetic pour des données fictives)
python database/scripts/import_and_update.py "C:\Donnees\mes_infrastructures.geojson" `
  --source-code SRC-DEMO-SYNTH-2026 `
  --version-tag v1.1.0-import `
  --classification N1_RESTRICTED
```

*(Pour un CSV sans CRS intégré, ajoutez `--source-crs EPSG:4326` et si besoin `--lon-col` / `--lat-col`. Le chemin du fichier est un argument positionnel, sans `--input`.)*

---

## 6. Créer la connexion PostgreSQL (`.sde`) dans ArcGIS Pro

1. Ouvrir **ArcGIS Pro** et afficher le panneau **Catalog** (*Affichage → Volet Catalogue*).
2. Faire un clic droit sur **Databases** → **New Database Connection**.
3. Renseigner les champs :
   - **Database Platform** : `PostgreSQL`
   - **Instance** : `localhost` (ou `localhost,5432` si port personnalisé)
   - **Authentication Type** : `Database authentication`
   - **Username** : `sigaric_arcgis_ro` (pour `N0/N1`) ou `sigaric_arcgis_sec_ro` (pour `N0–N3`)
   - **Password** : le mot de passe défini à l'étape 4.3
   - Cocher **Save username/password** si souhaité
   - **Database** : `sigaric_demo`
4. Cliquer sur **OK**.
5. Vérifier l'emplacement du fichier `.sde` généré (clic droit sur la connexion → *Properties* ou dans le dossier du projet ArcGIS Pro, ex. `C:\Users\<NOM>\Documents\ArcGIS\Projects\<Projet>\sigaric_ro.sde`).
   - *Astuce :* placez le fichier `.sde` dans un dossier fixe et simple, ex. `D:\SIGARIC\connections\sigaric_ro.sde`.

> **Remarque DLL PostgreSQL :** si ArcGIS Pro indique que la bibliothèque client PostgreSQL manque, installez `libpq.dll` via le portail My Esri (*Database Client Files for PostgreSQL*) ou vérifiez que le dossier `bin` de PostgreSQL 64 bits est accessible.

---

## 7. Compiler, installer et configurer l'Add-in ArcGIS Pro

### 7.1. Compiler le projet `.esriAddinX`

**Option A — Visual Studio 2022 / 2026 (recommandé) :**
1. Ouvrir `arcgis-pro-addin\SigAric.ArcGisPro\SigAric.ArcGisPro.csproj`.
2. Vérifier la propriété `ArcGISProInstallationPath` si ArcGIS Pro n'est pas installé dans `C:\Program Files\ArcGIS\Pro`.
3. Choisir la configuration **Release | x64** (ou **Debug | x64**).
4. Menu **Générer → Régénérer la solution**.
5. Récupérer le fichier généré :
   `arcgis-pro-addin\SigAric.ArcGisPro\bin\Release\net8.0-windows\win-x64\SigAric.ArcGisPro.esriAddinX`
   *(ou dans `bin\Debug\...` en mode Debug).*

**Option B — En ligne de commande PowerShell :**

```powershell
cd D:\SIGARIC\sig-aric\arcgis-pro-addin\SigAric.ArcGisPro
dotnet build -c Release -r win-x64 -p:Platform=x64
```

### 7.2. Installer l'add-in

1. Fermer **ArcGIS Pro**.
2. Double-cliquer sur **`SigAric.ArcGisPro.esriAddinX`** → cliquer sur **Install Add-In**.
3. Relancer **ArcGIS Pro** : un nouvel onglet **SIG-ARIC** apparaît dans le ruban avec les 13 icônes dédiées (tableau de bord, test API, couches empilées, graphe réseau, identification `i`, flux amont/aval, gomme, simulation, globe web, validation, rejet et export de rapport).

*(Si les icônes ne se mettent pas à jour après une recompilation, fermez complètement ArcGIS Pro puis relancez-le afin de vider le cache du ruban.)*

### 7.3. Configurer `%LOCALAPPDATA%\SIG-ARIC\sigaric-addin.json`

Créez le dossier et copiez le modèle via PowerShell :

```powershell
$cfgDir = Join-Path $env:LOCALAPPDATA "SIG-ARIC"
New-Item -ItemType Directory -Force -Path $cfgDir | Out-Null
Copy-Item `
  "D:\SIGARIC\sig-aric\arcgis-pro-addin\SigAric.ArcGisPro\Config\sigaric-addin.example.json" `
  (Join-Path $cfgDir "sigaric-addin.json")
notepad (Join-Path $cfgDir "sigaric-addin.json")
```

Contenu recommandé (sans aucun mot de passe) :

```json
{
  "ApiBaseUrl": "http://localhost:3000/api/v1",
  "WebAppUrl": "http://localhost:3000",
  "PortalUrl": "",
  "DefaultRoleDemoHeader": "ADMIN_SEC",
  "DefaultWilayaScope": "",
  "EnterpriseInfrastructuresServiceUrl": "",
  "EnterpriseDependenciesServiceUrl": "",
  "DefaultSdeConnectionFilePath": "D:\\SIGARIC\\connections\\sigaric_ro.sde",
  "UseAllInfrastructuresView": false
}
```

- Laissez **`"UseAllInfrastructuresView": false`** pour charger **`spatial.vw_arcgis_infrastructures_n0_n1`** (`N0`/`N1` uniquement).
- Passez à **`"UseAllInfrastructuresView": true`** pour charger **`spatial.vw_arcgis_infrastructures_all`** (`N0`–`N3`, **uniquement** avec un fichier `.sde` utilisant un rôle habilité comme `sigaric_arcgis_sec_ro`).
- Attention à doubler les antislashs `\\` dans le chemin JSON sous Windows.
- Redémarrez **ArcGIS Pro** après toute modification de ce fichier.

### 7.4. Langue Français / Arabe (RTL)

Dans le panneau ancrable **SIG-ARIC**, cliquez sur le bouton **`FR / العربية`** en en-tête pour basculer dynamiquement toute l'interface entre le français (LTR) et l'arabe (RTL). Le choix est mémorisé dans `%LOCALAPPDATA%\SIG-ARIC\language.txt`.

*(Les libellés du ruban `Config.daml` restent en français car ArcGIS Pro charge ce fichier de façon statique au démarrage.)*

---

## 8. Déploiement alternatif avec Docker (optionnel)

Si vous préférez exécuter PostGIS, Redis, FastAPI et GeoServer via Docker :

```powershell
cd D:\SIGARIC\sig-aric

# Définir POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD, JWT_SECRET_KEY et SIGARIC_ENV dans .env
docker compose up -d --build
docker compose ps
```

Services exposés :
- **FastAPI** : `http://localhost:8000`
- **GeoServer (WMS/WFS)** : `http://localhost:8080/geoserver`
- **PostGIS** : réseau interne Docker (`db:5432`)

---

## 9. Aide-mémoire : commandes PowerShell de diagnostic

```powershell
# 1. Vérifier que le service PostgreSQL tourne
Get-Service -Name "*postgres*"

# 2. Vérifier que le serveur Web SIG-ARIC répond
Invoke-RestMethod "http://localhost:3000/api/v1/health"

# 3. Vérifier la présence des fichiers de config de l'add-in
Get-Content "$env:LOCALAPPDATA\SIG-ARIC\sigaric-addin.json"

# 4. Vérifier que le fichier .sde existe
Test-Path "D:\SIGARIC\connections\sigaric_ro.sde"

# 5. Exécuter verify_schema.sql manuellement
$psql = "C:\Program Files\PostgreSQL\16\bin\psql.exe"
& $psql -h localhost -p 5432 -U postgres -d sigaric_demo -v ON_ERROR_STOP=1 -f ".\database\scripts\verify_schema.sql"
```

---

## 10. Dépannage rapide

| Erreur rencontrée | Cause | Solution |
|---|---|---|
| `Jeton inattendu` / `Ã‰chec` dans `init_db.ps1` | PowerShell 5.1 lit un script sans BOM UTF-8 en ANSI | Utiliser la version corrigée (UTF-8 avec BOM + tirets `-`) ou relancer avec la version à jour du dépôt |
| `l'enregistrement « new » n'a pas de champs « geom »` | Ancienne version du trigger `spatial.enforce_wgs84()` | Vérifier que les migrations `001`, `004` et `005` à jour sont bien réexécutées |
| `couldn't import psycopg 'binary' ... libpq library not found` | `psycopg` installé sans le module binaire | Exécuter `python -m pip install "psycopg[binary]"` dans l'environnement Python actif |
| `'Database' ne contient pas de définition pour 'OpenQueryClass'` | Ancienne version de `EnterpriseLayerService.cs` | Utiliser la version à jour qui emploie `Database.OpenTable(queryDescription)` |
| `sigaric_infrastructure_n0_n1:srid is invalid` | Droits manquants sur `public.spatial_ref_sys` / `geometry_columns` ou SRID absent | Réexécuter `arcgis-pro-addin/sql/arcgis_enterprise_setup.sql` et vérifier la version à jour d'`EnterpriseLayerService.cs` |
| 1 seule infrastructure visible mais 6 liens affichés | 7 des 8 actifs de démo sont `N2_SENSITIVE`, masqués par `vw_arcgis_infrastructures_n0_n1` | Passer `UseAllInfrastructuresView` à `true` avec un rôle habilité sur `vw_arcgis_infrastructures_all` (ou reclasser uniquement les données synthétiques en démo) |
| Couches en double au rechargement | Ancienne version de l'add-in | Recompiler et réinstaller l'add-in à jour : les couches déjà présentes sont simplement réactivées |
| Icônes du ruban absentes ou anciennes | Cache d'icônes ArcGIS Pro | Vérifier le dossier `Images\` dans le `.esriAddinX`, régénérer la solution, réinstaller puis redémarrer ArcGIS Pro |
| Erreur de permission sur `vw_arcgis_infrastructures_all` | `UseAllInfrastructuresView: true` utilisé avec `sigaric_arcgis_ro` | Utiliser un fichier `.sde` connecté avec un rôle habilité disposant de `GRANT SELECT ON spatial.vw_arcgis_infrastructures_all` |
