#!/usr/bin/env bash
# Saves a checked copy of the database in backups/. On the server it runs nightly and copies it to S3.
# Usage: deploy/backup.sh [--local]    (--local skips S3)
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p backups
unfinished=backups/unfinished
file="backups/hazard-$(date -u +%Y%m%dT%H%M%SZ).dump"

docker compose exec -T db pg_dump -U hazard -Fc hazard > "$unfinished"
# Reading it back in full catches a copy that was cut short.
docker compose exec -T db sh -c 'pg_restore -f /dev/null' < "$unfinished"
mv "$unfinished" "$file"
echo "Saved $file"

bucket="$(sed -n 's/^BACKUP_BUCKET=//p' .env)"
if [[ "${1:-}" != --local && -n "$bucket" ]]; then
  aws s3 cp --only-show-errors "$file" "s3://$bucket/backups/$(basename "$file")"
  echo "Copied it to S3"
  # Only the server clears old copies, and only once a new one is safe in S3.
  find backups -name 'hazard-*.dump' -mtime +14 -delete
fi
