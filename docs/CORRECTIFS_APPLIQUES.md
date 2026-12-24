# Correctifs appliques (rapport d'anomalies)
| # | Anomalie | Correctif | Test |
|---|----------|-----------|------|
| 1 | Prise de controle admin via /auth/setup | 403 en production sauf SIGARIC_ADMIN_PASSWORD ou SIGARIC_ALLOW_SETUP=true | execute : 403 |
| 2 | DATABASE_URL ignore | parsing dans server/pgStore.ts | execute : connexion PG OK |
| 3 | npm install en echec | esbuild ^0.28.0 | execute : npm install OK |
| 4 | Limitation de connexions derriere proxy | trust proxy (production) | code |
| 5 | Nom d'utilisateur ignore avec mot de passe d'environnement | SIGARIC_ADMIN_USERNAME (defaut admin) verifie | execute : admin 200, intrus 401 |
| 6 | dataIsSynthetic faux | vrai sauf SIGARIC_DATA_IS_REAL=true | execute |
| 7 | tsx en devDependencies | deplace en dependencies | npm install OK |
| 8 | docker-compose sans Dockerfile / en-tetes de role usurpables | backend/Dockerfile, Dockerfile racine, jeton API_INTERNAL_TOKEN fail-closed | syntaxe Python OK, Docker non execute |
| 9 | En-tetes de securite | HSTS, X-Frame-Options, Permissions-Policy, COOP, x-powered-by desactive | execute |
| 10 | SSL require sans verification | PGSSL_REJECT_UNAUTHORIZED=true pour verifier | code |
| 11 | Bundle 877 ko | decoupage vendor-react / vendor-map (max 348 ko) | build OK |
| 12 | Nom du package | sig-aric | - |
Non corriges : sessions en memoire (perdues au redemarrage). La couche WMS est chargee par le navigateur, pas par le serveur : pas de SSRF serveur (point 12 du rapport initial retire).
