# Connexion PostGIS → GeoServer → SIG central (WMS / WFS)

Ce guide explique comment passer du jeu de démonstration intégré (couches vectorielles REST sur fond libre OpenStreetMap) à des couches **OGC WMS** publiées par **GeoServer** à partir de **PostgreSQL/PostGIS**.

---

## 1. Préparer les vues PostGIS publiables

Après exécution des migrations `database/migrations/001..006*.sql` et chargement des données (réelles ou démo via `database/scripts/import_and_update.py`), créer les vues dédiées :

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/scripts/geoserver_views.sql
```

Vues créées (projection `EPSG:4326`) :
- `spatial.vw_gis_infrastructures_n0_n1` — couche restreinte sans actif sensible (`N2`/`N3` exclus).
- `spatial.vw_gis_infrastructures_all` — couche complète réservée à un workspace GeoServer interne authentifié.
- `spatial.vw_gis_dependency_links` — liens orientés amont → aval (`LineString`).

---

## 2. Configurer GeoServer (`docker-compose.yml`, port `8080`)

1. Créer un **Workspace** nommé `sigaric`.
2. Ajouter un **Data Store PostGIS** pointant sur la base (`host=db`, `port=5432`, `schema=spatial`, utilisateur en lecture seule).
3. Publier chaque vue en tant que couche (`sigaric:vw_gis_infrastructures_n0_n1`, `sigaric:vw_gis_dependency_links`).
4. Renseigner le SRS natif `EPSG:4326` et calculer l’emprise (`Compute from data`).
5. **Sécurité / CORS** : n’activer CORS dans GeoServer que pour le domaine précis du portail SIG-ARIC (ne jamais utiliser `*` sur des couches sensibles).

---

## 3. Brancher la couche dans l’interface SIG-ARIC

Dans l’onglet **SIG central (M3)** :
1. Cliquer sur **WMS / GeoServer**.
2. Saisir :
   - **Nom d’affichage** : ex. `Infrastructures PostGIS (N0–N1)`
   - **URL endpoint WMS** : `http://<hôte-geoserver>:8080/geoserver/sigaric/wms`
   - **Nom de couche** : `sigaric:vw_gis_infrastructures_n0_n1`
   - **Version WMS** : `1.1.1` (ou `1.3.0`)
3. Cliquer sur **Ajouter la couche WMS**. OpenLayers affiche immédiatement les tuiles WMS transparentes au-dessus du fond libre OpenStreetMap et sous les couches vectorielles interactives.
