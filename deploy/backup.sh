#!/usr/bin/env bash
# Ежедневный бэкап базы и загруженных файлов. Хранит последние 14 копий.
# Запуск: из cron (ставит install.sh) или вручную: sudo /opt/otalor/deploy/backup.sh
set -euo pipefail

APP=${APP_DIR:-/opt/otalor}
OUT=${BACKUP_DIR:-/var/backups/otalor}
KEEP=${KEEP:-14}
STAMP=$(date +%Y%m%d-%H%M%S)

mkdir -p "$OUT"
chmod 700 "$OUT"

# .backup безопасен при работающем сервере (SQLite в режиме WAL)
sqlite3 "$APP/data/otalor.db" ".backup '$OUT/otalor-$STAMP.db'"
tar czf "$OUT/uploads-$STAMP.tgz" -C "$APP" uploads

# удаляем старые копии
ls -1t "$OUT"/otalor-*.db 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm --
ls -1t "$OUT"/uploads-*.tgz 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm --

echo "OK: $OUT/otalor-$STAMP.db"
