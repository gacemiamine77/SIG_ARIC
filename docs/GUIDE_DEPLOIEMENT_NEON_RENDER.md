# SIG-ARIC : Neon + Render (Windows / PowerShell)

## 1. Neon
1. Creer un projet Neon, region proche de Render (Frankfurt).
2. Recuperer la chaine de connexion **directe** (sans `-pooler`) : `postgresql://USER:PASS@ep-xxx.region.aws.neon.tech/neondb?sslmode=require`
3. Appliquer les migrations (psql requis) :
```powershell
$env:DATABASE_URL = "postgresql://USER:PASS@ep-xxx.region.aws.neon.tech/neondb?sslmode=require"
Get-ChildItem database\migrations\00*.sql | Sort-Object Name | ForEach-Object { psql $env:DATABASE_URL -v ON_ERROR_STOP=1 -f $_.FullName }
psql $env:DATABASE_URL -v ON_ERROR_STOP=1 -f database\seeds\001_demo_data.sql   # optionnel : donnees de demo
psql $env:DATABASE_URL -f database\scripts\verify_schema.sql
```
Les migrations doivent etre appliquees AVANT le premier demarrage (l'application cree `governance.web_kv_store`).

## 2. Render
1. Pousser le projet sur GitHub avec `render.yaml` a la racine.
2. Render > New > Blueprint > choisir le depot.
3. Renseigner les variables `sync: false` : `SIGARIC_ADMIN_PASSWORD` (fort), `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`.
4. Verifier `https://<service>.onrender.com/api/v1/health` : `"storage":"postgresql"`.
   Si `"storage"` indique la memoire, les variables PG* sont incompletes.

## Notes
- `DATABASE_URL` est maintenant supporte en plus des variables PG*.
- En production l'initialisation publique du compte admin est refusee : `SIGARIC_ADMIN_PASSWORD` est obligatoire.
- Les donnees chargees sont signalees fictives (`dataIsSynthetic:true`) tant que `SIGARIC_DATA_IS_REAL` n'est pas `true`.
