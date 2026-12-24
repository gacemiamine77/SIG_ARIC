# Contrat d’API SIG-ARIC pour l’Add-in ArcGIS Pro & ArcGIS Enterprise

Base URL configurable : `https://<SERVEUR_SIGARIC>/api/v1` (en développement local : `http://localhost:3000/api/v1`).

---

## 1. Authentification & en-têtes

- **Prototype DEMO actuel (`server.ts`)** :
  - `x-sig-role` : `ADMIN_SEC` | `MODELER` | `ANALYST_GIS` | `DECISION` | `AUDITOR`
  - `x-sig-wilaya` : `16` | `09` | `35` *(optionnel ; vide = portée nationale)*
- **Production (recommandé avec ArcGIS Enterprise)** :
  - `Authorization: Bearer <JWT_OIDC_PORTAL>`
  - L’API vérifie le jeton, extrait le groupe Portal (`SIGARIC_*`) et la portée territoriale, puis ignore tout en-tête client `x-sig-role`.

---

## 2. Endpoints consommés par l’add-in

| Méthode | Endpoint | Rôle / Permission | Usage dans ArcGIS Pro |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Vérifier la disponibilité du serveur et l’environnement (`DEMO` / `PROD`) |
| `GET` | `/reference` | Authentifié | Charger secteurs (12), wilayas, communes, services, rôles et poids par défaut |
| `GET` | `/infrastructures?sector=ALL&wilaya=ALL&q=` | Authentifié | Lister les actifs filtrés (attributs N2/N3 masqués selon le rôle) |
| `POST` | `/infrastructures` | `inventory:write` | Créer un actif depuis un point numérisé dans ArcGIS Pro |
| `PATCH` | `/infrastructures/:id/validation` | `inventory:write` ou `governance:manage` | Mettre à jour le statut (`PENDING_REVIEW`, `VALIDATED`, `REJECTED`) |
| `GET` | `/dependencies` | Authentifié | Récupérer le graphe orienté, les métriques de centralité et les boucles |
| `POST` | `/dependencies` | `network:write` | Ajouter un lien fonctionnel entre deux services |
| `PATCH` | `/dependencies/:id/validation` | `network:write` ou `governance:manage` | Valider ou rejeter un lien d’interdépendance |
| `POST` | `/simulations/run` | `simulation:run` | Lancer une simulation déterministe sur le(s) service(s) lié(s) à l’actif sélectionné |
| `GET` | `/simulations/history` | Authentifié | Consulter l’historique et comparer les scénarios |
| `GET` | `/continuity-measures` | Authentifié | Consulter les mesures de continuité du corridor |
| `PATCH` | `/continuity-measures/:id` | `network:write` ou `governance:manage` | Mettre à jour l’avancement d’une mesure |
| `POST` | `/import/infrastructures` | `inventory:write` | Import par lot GeoJSON/CSV avec `dryRun` et empreinte SHA-256 |
| `GET` | `/export/geojson` | `export:*` | Télécharger le FeatureCollection filigrané et audité |
| `GET` | `/reports/decision/:runId?format=md\|json` | `export:*` | Exporter le rapport décisionnel (refusé `403` pour `AUDITOR`) |
| `GET` | `/gis/layers` | Authentifié | Lister les couches WMS/GeoServer déclarées |
| `POST` | `/gis/layers` | `inventory:write` / `network:write` / `governance:manage` | Déclarer une nouvelle couche WMS (protocoles `http:` / `https:` uniquement) |
| `DELETE` | `/gis/layers/:id` | idem | Retirer une couche WMS |
| `GET` | `/audit` | `audit:read` | Consulter le journal d’audit immuable |

---

## 3. Clé de liaison ArcGIS Pro ↔ API SIG-ARIC

Dans les vues PostGIS (`spatial.vw_arcgis_*`) et les services ArcGIS Enterprise :
- `objectid` (`bigint`) : clé technique unique requise par ArcGIS Pro / ArcGIS Server.
- `id` (`uuid` ou texte) : identifiant stable pour les routes `PATCH /infrastructures/:id/validation`.
- `code` (`text`) : code métier affiché aux opérateurs (ex. `DEMO-16-ENE-001`).
- `geom` (`geometry(Geometry, 4326)`) : géométrie WGS84 partagée avec la plateforme web.

---

## 4. Exemple de payload `POST /api/v1/simulations/run`

```json
{
  "scenarioName": "Panne actif sélectionné — DEMO-16-ENE-001",
  "events": [
    {
      "targetServiceId": "svc-ene-01",
      "perturbationType": "TECHNICAL_FAULT",
      "startOffsetMin": 0,
      "durationMin": 1440,
      "degradationRatio": 0.85,
      "restorationDelayMin": 180
    }
  ],
  "horizonHours": 48,
  "timeStepMin": 30,
  "enableBackups": true,
  "enableSubstitutions": true,
  "compareReinforced": true
}
```
