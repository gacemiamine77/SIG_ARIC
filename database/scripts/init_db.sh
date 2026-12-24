#!/usr/bin/env bash
# ============================================================================
# SIG-ARIC — Initialisation complète PostgreSQL / PostGIS (Linux/macOS/Git Bash)
# Crée la base si elle n'existe pas, puis exécute tous les scripts SQL dans l'ordre.
# Aucun mot de passe n'est stocké dans ce script.
#
# Usage :
#   ./database/scripts/init_db.sh
#   ./database/scripts/init_db.sh --db sigaric_prod --skip-demo-data
# ============================================================================
set -euo pipefail

DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_USER="${DB_USER:-postgres}"
DB_NAME="${DB_NAME:-sigaric_demo}"
SKIP_DEMO=0
SKIP_ARCGIS=0
SKIP_VERIFY=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host) DB_HOST="$2"; shift 2 ;;
    --port) DB_PORT="$2"; shift 2 ;;
    --user) DB_USER="$2"; shift 2 ;;
    --db) DB_NAME="$2"; shift 2 ;;
    --skip-demo-data) SKIP_DEMO=1; shift ;;
    --skip-arcgis) SKIP_ARCGIS=1; shift ;;
    --skip-verify) SKIP_VERIFY=1; shift ;;
    *) echo "Option inconnue : $1" >&2; exit 1 ;;
  esac
done

if [[ ! "$DB_NAME" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]; then
  echo "Nom de base invalide : '$DB_NAME'." >&2
  exit 1
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "psql introuvable dans le PATH." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

if [[ -z "${PGPASSWORD:-}" ]]; then
  read -r -s -p "Mot de passe PostgreSQL pour '$DB_USER' : " PGPASSWORD
  echo
  export PGPASSWORD
  trap 'unset PGPASSWORD' EXIT
fi

echo "SIG-ARIC — Initialisation de '$DB_NAME' sur $DB_HOST:$DB_PORT (utilisateur: $DB_USER)"

EXISTS="$(psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME';")"
if [[ "$EXISTS" != "1" ]]; then
  echo "Création de la base '$DB_NAME' (UTF8)..."
  psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$DB_NAME\" ENCODING 'UTF8';"
else
  echo "Base '$DB_NAME' déjà existante — poursuite de l'initialisation."
fi

SQL_FILES=(
  "database/migrations/001_extensions_and_schemas.sql"
  "database/migrations/002_governance_and_territorial.sql"
  "database/migrations/003_taxonomy_inventory_spatial.sql"
  "database/migrations/004_network_assessment.sql"
  "database/migrations/005_simulation_resilience.sql"
  "database/migrations/006_views_and_integrity.sql"
)

if [[ "$SKIP_DEMO" -eq 0 ]]; then
  SQL_FILES+=("database/seeds/001_demo_data.sql")
fi

SQL_FILES+=("database/scripts/geoserver_views.sql")

if [[ "$SKIP_ARCGIS" -eq 0 ]]; then
  SQL_FILES+=("arcgis-pro-addin/sql/arcgis_enterprise_setup.sql")
fi

if [[ "$SKIP_VERIFY" -eq 0 && "$SKIP_DEMO" -eq 0 ]]; then
  SQL_FILES+=("database/scripts/verify_schema.sql")
elif [[ "$SKIP_VERIFY" -eq 0 && "$SKIP_DEMO" -eq 1 ]]; then
  echo "  (verify_schema.sql ignoré car --skip-demo-data est actif.)"
fi

TOTAL="${#SQL_FILES[@]}"
INDEX=1
for REL in "${SQL_FILES[@]}"; do
  FILE="$REPO_ROOT/$REL"
  if [[ ! -f "$FILE" ]]; then
    echo "Fichier SQL introuvable : $FILE" >&2
    exit 1
  fi
  echo "[$INDEX/$TOTAL] Exécution de $REL..."
  psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -f "$FILE"
  INDEX=$((INDEX + 1))
done

echo
echo "SUCCES : Base '$DB_NAME' initialisée ($TOTAL scripts exécutés)."
if [[ "$SKIP_ARCGIS" -eq 0 ]]; then
  echo "Pensez à définir le mot de passe du rôle lecture seule ArcGIS :"
  echo "  ALTER ROLE sigaric_arcgis_ro WITH PASSWORD '<MOT_DE_PASSE_FORT>';"
fi
