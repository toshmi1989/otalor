#!/usr/bin/env bash
# Ежедневная копия данных клиники на платформе. Запуск от root на сервере (cron ставится по инструкции в README.md).
# 1) консистентный снимок базы внутри контейнера (VACUUM INTO), 2) архив снимков и загруженных файлов в /var/backups/otalor.
# База и бот-токен попадают в архив: каталог закрыт правами 700, файлы 600. Копии лежат на том же диске — периодически скачивайте их к себе.
set -euo pipefail
umask 077
PROJECT=${PROJECT_DIR:-/opt/platform/projects/otalor}
OUT=${BACKUP_DIR:-/var/backups/otalor}
KEEP=${KEEP:-14}

mkdir -p "$OUT"; chmod 700 "$OUT"
docker exec -u node -e KEEP="$KEEP" otalor node --disable-warning=ExperimentalWarning server/backup.js > /dev/null
STAMP=$(date +%Y%m%d-%H%M%S)
tar czf "$OUT/otalor-$STAMP.tgz" -C "$PROJECT" data/backups uploads
ls -1t "$OUT"/otalor-*.tgz | tail -n +$((KEEP + 1)) | xargs -r rm --
echo "OK: $OUT/otalor-$STAMP.tgz"
