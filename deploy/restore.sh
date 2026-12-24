#!/usr/bin/env bash
# Replaces the database with a saved copy. The old one is kept under another name.
# Usage: deploy/restore.sh backups/hazard-....dump
set -euo pipefail
[[ -f "${1:-}" ]] || { echo "Usage: deploy/restore.sh FILE" >&2; exit 2; }
file="$(realpath "$1")"
cd "$(dirname "$0")/.."

sql() { docker compose exec -T db psql -U hazard -d "$1" -v ON_ERROR_STOP=1 -qAt; }
stamp="$(date -u +%Y%m%d%H%M%S)"
new="hazard_new_$stamp"
old="hazard_before_$stamp"

docker compose up -d --wait db
finish() {
  status=$?
  if ((status)); then
    echo "Restoring failed. The database is as it was; the partial copy is $new." >&2
  fi
  docker compose up -d --build --wait || status=1
  exit "$status"
}
trap finish EXIT
docker compose stop poller api

# Load it beside the current database, so a bad file can't damage anything.
sql postgres <<< "CREATE DATABASE $new TEMPLATE template0;"
docker compose exec -T db pg_restore -U hazard -d "$new" --exit-on-error < "$file"
sql "$new" <<< "ANALYZE; SELECT count(*) || ' saved reports restored' FROM observations;"
sql postgres <<< "BEGIN; ALTER DATABASE hazard RENAME TO $old; ALTER DATABASE $new RENAME TO hazard; COMMIT;"
echo "Done. The previous database is kept as $old."
