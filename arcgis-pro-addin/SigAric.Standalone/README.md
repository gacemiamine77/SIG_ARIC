# SIG-ARIC Direct — Add-in ArcGIS Pro 100 % Autonome

Solution indépendante intégrée à **ArcGIS Pro 3.2+** (`.NET 8`, `win-x64`, `WPF`) qui se connecte **directement à PostgreSQL / PostGIS** (Neon.tech ou serveur local) avec rôle administrateur — **sans aucun besoin de serveur Node.js ni de plateforme web**.

## Fonctionnalités incluses
- **Connexion directe sécurisée** : `DATABASE_URL` (Neon/Render/local) ou champs séparés, TLS activé par défaut, mémorisation locale chiffrée **Windows DPAPI** (aucun mot de passe en clair).
- **Référentiel complet (CRUD)** : infrastructures, services, validation/rejet, import **GeoJSON** (`Point` + `LineString`) et export **GeoJSON**.
- **Dessin complet sur carte ArcGIS Pro** :
  - Projection des limites administratives (wilayas/communes PostGIS), de toutes les infrastructures colorées par secteur et de **toutes les dépendances avec flèches directionnelles amont → aval**.
  - Outil interactif **Créer lien** : 1er clic sur l’infrastructure amont, 2e clic sur l’infrastructure aval → enregistré immédiatement dans PostgreSQL.
  - Outil **Identifier** et traçages **amont / aval** avec détection de cycles.
- **Moteur de simulation identique à la plateforme web** : fonctions de transfert (`LINEAR`, `STEP_THRESHOLD`, `CONCAVE_BUFFER`, `CONVEX_CRITICAL`), autonomie de secours, substitution, délais temporels, curseur temporel de propagation sur la carte.
- **Diagrammes natifs WPF** (sans navigateur) : courbe temporelle `Q(t)` territoire & secteurs, barres des **8 dimensions de résilience (الصمود)**, performance minimale par secteur et matrice de couplage intersectorielle.
- **Administration & gouvernance** : gestion des utilisateurs (`governance.users`, empreintes `scrypt` compatibles avec la plateforme web), journal d’audit immuable et réinitialisation sélective protégée par saisie de `RESET`.
- **Rapports complets** : HTML/SVG autonome imprimable en PDF, Markdown (`.md`) filigrané et GeoJSON complet.

## Compilation & installation dans ArcGIS Pro
Sur un poste Windows avec **ArcGIS Pro 3.2+**, **.NET 8 SDK** (ou Visual Studio 2022) :

```powershell
cd arcgis-pro-addin/SigAric.Standalone
dotnet restore
dotnet build -c Release -p:Platform=x64
```

Double-cliquez ensuite sur le fichier généré :
`bin\x64\Release\net8.0-windows\win-x64\SigAric.Standalone.esriAddinX`

Dans ArcGIS Pro, ouvrez l’onglet **SIG-ARIC Direct → Panneau Complet → Connexion**, saisissez votre `DATABASE_URL` Neon (sans `-pooler`) ou vos paramètres PostgreSQL, puis cliquez sur **Connecter & Charger**.

> **Important :** les 6 migrations SQL (`database/migrations/001` à `006`) doivent avoir été exécutées une fois sur la base PostgreSQL/Neon cible.
