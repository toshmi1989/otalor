#!/bin/sh
# Каталоги данных монтируются с хоста и создаются от root: отдаём их пользователю node и понижаем права процесса.
set -e
mkdir -p "$DATA_DIR" "$UPLOAD_DIR"
chown -R node:node "$DATA_DIR" "$UPLOAD_DIR"
umask 077
exec setpriv --reuid=node --regid=node --init-groups "$@"
