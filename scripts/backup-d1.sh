#!/usr/bin/env bash
# Exports the production D1 database to $BACKUP_DIR (default ~/jetward-backups).
# Uses the untracked apps/worker/wrangler.production.jsonc (production env) and the DB binding,
# so the real database name never needs to be written here.
set -euo pipefail

backup_dir="${BACKUP_DIR:-$HOME/jetward-backups}"
backup_file="$backup_dir/jetward-$(date +%Y-%m).sql"

mkdir -p "$backup_dir"

if [[ -e "$backup_file" || -L "$backup_file" ]]; then
  printf 'Refusing to overwrite existing backup: %s\n' "$backup_file" >&2
  exit 1
fi

pnpm --filter @jetward/worker exec wrangler d1 export DB \
  --config wrangler.production.jsonc --remote --env production --output "$backup_file"

size=$(du -h "$backup_file" | awk '{print $1}')
printf 'Backup created: %s (%s)\n' "$backup_file" "$size"
