# Guide de déploiement SIG-ARIC — Serveur local & Cloud (Render + Neon PostgreSQL)

Ce guide explique exactement **quoi installer** et **comment déployer** la plateforme **SIG-ARIC** dans deux scénarios :
1. **Sur un serveur local** (Windows / Linux / macOS — idéal pour un réseau interne d’organisme).
2. **Sur le Cloud avec Render (application web/API) + Neon (PostgreSQL avec PostGIS)**.

---

## Option A — Déploiement sur un serveur local

### 1. Logiciels à installer

| Logiciel | Version recommandée | Rôle |
| :--- | :--- | :--- |
| **Node.js LTS** | `20.x` ou `22.x` | Exécuter l’interface React/Vite et le serveur Express (`server.ts`) |
| **Git** | Dernière stable | Récupérer et mettre à jour le code source |
| **Python** | `3.11+` (optionnel) | Script d’import PostGIS (`database/scripts/import_and_update.py`) et API FastAPI |
| **PostgreSQL + PostGIS** | `PostgreSQL 16` + `PostGIS 3.4` | Base géospatiale réelle persistante (53 tables) |
| **Docker Desktop** *(recommandé en alternative)* | Dernière stable | Lance PostgreSQL/PostGIS, Redis, FastAPI et GeoServer d’une seule commande |

> **Astuce :** si vous voulez juste exécuter l’interface SIG-ARIC avec son mode pilote intégré, **Node.js LTS** suffit. Pour stocker des données réelles sur disque et publier des couches GeoServer, ajoutez **Docker Desktop** (ou installez PostgreSQL 16 + extension PostGIS + GeoServer séparément).

### 2. Installation rapide (mode intégré Node.js seul)

```bash
git clone <URL_DU_DEPOT>
cd sig-aric
npm install
npm run build
NODE_ENV=production PORT=3000 npm start
```

L’application est accessible sur `http://localhost:3000` (ou `http://<IP_DU_SERVEUR>:3000` sur le réseau local).

### 3. Installation locale SANS Docker (PostgreSQL 16 + PostGIS 3.4 natif)

Vous pouvez installer PostgreSQL + PostGIS **directement sur votre machine** sans utiliser Docker.

#### a) Installer PostgreSQL 16 et PostGIS 3.4 selon votre système

- **Windows** :
  1. Télécharger et installer **PostgreSQL 16** depuis `https://www.postgresql.org/download/windows/` (garder **pgAdmin 4**, **Command Line Tools** et **Stack Builder** cochés).
  2. À la fin de l’installation, lancer **Stack Builder** → choisir votre serveur PostgreSQL 16 → catégorie **Spatial Extensions** → cocher **PostGIS 3.4 Bundle** et terminer l’installation.
- **Linux (Ubuntu / Debian)** :
  ```bash
  sudo apt update
  sudo apt install -y postgresql-16 postgresql-16-postgis-3 postgresql-client-16
  sudo systemctl enable --now postgresql
  ```
- **macOS (Homebrew)** :
  ```bash
  brew install postgresql@16 postgis
  brew services start postgresql@16
  ```

#### b) Créer la base, activer les extensions et exécuter les migrations

1. Créer la base (via **pgAdmin 4** : *Databases → Create → Database → `sigaric_db`*, ou en terminal) :
   ```bash
   createdb -U postgres sigaric_db
   ```
2. Dans **pgAdmin 4 (Query Tool)** ou `psql`, activer les 3 extensions requises :
   ```sql
   CREATE EXTENSION IF NOT EXISTS postgis;
   CREATE EXTENSION IF NOT EXISTS pgcrypto;
   CREATE EXTENSION IF NOT EXISTS pg_trgm;
   ```
3. Appliquer les scripts SQL SIG-ARIC :
   ```bash
   export DATABASE_URL="postgresql://postgres:<MOT_DE_PASSE>@localhost:5432/sigaric_db"
   for f in database/migrations/00*.sql; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"; done
   # Optionnel : charger uniquement si vous voulez les données pilotes synthétiques
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seeds/001_demo_data.sql
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/geoserver_views.sql
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/verify_schema.sql
   ```
   *(Sur Windows PowerShell, remplacez `for f in ...` par `Get-ChildItem database\migrations\00*.sql | Sort-Object Name | ForEach-Object { psql $env:DATABASE_URL -v ON_ERROR_STOP=1 -f $_.FullName }`.)*
4. **GeoServer sans Docker (optionnel)** : si vous souhaitez publier des flux WMS/WFS localement sans Docker, installez **Java (OpenJDK 17)** puis le **GeoServer Platform Independent Binary** ou l’installateur Windows depuis `https://geoserver.org/download/`.

### 4. Alternative tout-en-un avec Docker Compose (PostgreSQL + PostGIS + GeoServer)

1. Copier `.env.example` vers `.env` et définir des mots de passe robustes :
   ```bash
   cp .env.example .env
   ```
   Renseigner au minimum : `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `JWT_SECRET_KEY`, `SIGARIC_ENV=PROD` (ou `DEMO`).
2. Démarrer l’infrastructure :
   ```bash
   docker compose up -d --build
   ```
   Services exposés :
   - **API FastAPI** : `http://localhost:8000`
   - **GeoServer (WMS/WFS)** : `http://localhost:8080/geoserver`
   - **PostgreSQL / PostGIS** : réseau interne Docker (`db:5432`)
3. Charger les migrations, le jeu de démonstration (optionnel) et les vues GeoServer :
   ```bash
   export DATABASE_URL="postgresql://<USER>:<PASS>@localhost:5432/<DB>"
   for f in database/migrations/00*.sql; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"; done
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seeds/001_demo_data.sql
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/geoserver_views.sql
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/verify_schema.sql
   ```
4. Importer des données réelles (GeoJSON, CSV, Shapefile ou GeoPackage) :
   ```bash
   pip install "psycopg[binary]" geopandas pyproj shapely
   python3 database/scripts/import_and_update.py --input mes_actifs.geojson --dry-run
   python3 database/scripts/import_and_update.py --input mes_actifs.geojson
   ```

---

## Option B — Déploiement Cloud : Neon (PostgreSQL + PostGIS) + Render

Cette architecture sépare proprement la **base géospatiale (Neon)** et le **serveur applicatif (Render)**.

### Étape 1 — Créer et préparer la base sur Neon

1. Créer un compte sur **https://neon.tech** et créer un nouveau projet (région la plus proche : `eu-central-1` / Francfort ou `eu-west-2` / Londres).
2. Sélectionner **PostgreSQL 16**.
3. Dans l’onglet **SQL Editor** de Neon, activer les extensions requises :
   ```sql
   CREATE EXTENSION IF NOT EXISTS postgis;
   CREATE EXTENSION IF NOT EXISTS pgcrypto;
   CREATE EXTENSION IF NOT EXISTS pg_trgm;
   ```
   *(Neon supporte nativement PostGIS — aucune installation supplémentaire.)*
4. Copier la chaîne de connexion **Direct connection** (`postgresql://user:pass@ep-...neon.tech/neondb?sslmode=require`).
5. Depuis votre ordinateur (avec `psql` installé), appliquer les migrations SIG-ARIC sur Neon :
   ```bash
   export DATABASE_URL="postgresql://user:pass@ep-...neon.tech/neondb?sslmode=require"
   for f in database/migrations/00*.sql; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"; done
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/geoserver_views.sql
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/verify_schema.sql
   ```
   *(Ne chargez `001_demo_data.sql` que si vous souhaitez une base de démonstration séparée.)*

### Étape 2 — Déployer l’application SIG-ARIC sur Render

1. Pousser le code source sur **GitHub** (ou GitLab).
2. Créer un compte sur **https://render.com** → **New +** → **Web Service**.
3. Connecter votre dépôt GitHub et renseigner :
   - **Runtime** : `Node`
   - **Build Command** : `npm install && npm run build`
   - **Start Command** : `npm start`
   - **Instance Type** : Free (test) ou Starter (production sans mise en veille)
4. Dans **Environment Variables** sur Render, ajouter :
   - `NODE_ENV` = `production`
   - `DATABASE_URL` = *(la chaîne de connexion Neon avec `?sslmode=require`)*
   - `SIGARIC_ENV` = `DEMO` *(ou `PROD` après calibration réelle)*
   - *(Ne jamais commiter `.env` ou les clés dans GitHub.)*
5. Cliquer sur **Create Web Service**. Render attribue automatiquement le `PORT`, compile le frontend dans `dist/` et lance le serveur Express (`server.ts`).

### Points importants à connaître pour Render / Neon

- **Couche de persistance** : le prototype Node.js actuel (`server.ts`) utilise un jeu pilote en mémoire pour une exécution instantanée sans base. Pour brancher l’écriture directe vers Neon depuis l’API, vous pouvez utiliser soit le service **FastAPI (`/backend`)** connecté à `DATABASE_URL`, soit remplacer les tableaux en mémoire de `server.ts` par le driver `pg`.
- **GeoServer en cloud** : Neon et l’offre Node gratuite de Render n’embarquent pas GeoServer (application Java consommant ~1 Go de RAM). Pour publier des flux **WMS/WFS** depuis Neon vers l’onglet **SIG central**, hébergez GeoServer sur un petit VPS Docker (2 Go RAM minimum) ou un service Docker séparé pointant vers `DATABASE_URL` (lecture seule sur le schéma `spatial`).
- **Sécurité en production** : restreindre l’accès réseau, activer l’authentification forte (OIDC / SSO ou mots de passe hachés côté serveur), ne jamais mélanger des données `is_synthetic = TRUE` avec une base `PROD`, et planifier des exports/sauvegardes chiffrés réguliers (Neon fournit aussi le *Point-in-Time Restore*).
