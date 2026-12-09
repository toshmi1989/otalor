#!/usr/bin/env bash
# Установка на чистую Ubuntu 22.04/24.04. Запускать от root из каталога /opt/otalor:
#   git clone <repo> /opt/otalor && cd /opt/otalor && sudo bash deploy/install.sh example.uz
# Скрипт можно запускать повторно: уже сделанное он пропускает.
set -euo pipefail

DOMAIN=${1:-}
[ -n "$DOMAIN" ] || { echo "Использование: sudo bash deploy/install.sh ваш-домен.uz"; exit 1; }
[ "$(id -u)" = 0 ] || { echo "Нужен root (sudo)"; exit 1; }
cd "$(dirname "$0")/.."
[ "$(pwd)" = /opt/otalor ] || { echo "Репозиторий должен лежать в /opt/otalor (сейчас: $(pwd))"; exit 1; }

echo "==> Пакеты"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git sqlite3 ufw debian-keyring debian-archive-keyring apt-transport-https gpg

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "==> Node 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null; then
  echo "==> Caddy"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> Пользователь и права"
id otalor >/dev/null 2>&1 || useradd --system --home /opt/otalor --shell /usr/sbin/nologin otalor
mkdir -p data uploads
chown -R otalor:otalor data uploads

echo "==> Настройки (/etc/otalor.env)"
if [ ! -f /etc/otalor.env ]; then
  install -m 600 -o root -g root deploy/otalor.env.example /etc/otalor.env
  sed -i "s|^PUBLIC_URL=.*|PUBLIC_URL=https://$DOMAIN|" /etc/otalor.env
  NEWPASS=$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 16)
  sed -i "s|^ADMIN_PASSWORD=.*|ADMIN_PASSWORD=$NEWPASS|" /etc/otalor.env
  echo "    Создан /etc/otalor.env. Пароль первого входа (логин admin): $NEWPASS"
  echo "    Впишите TELEGRAM_BOT_TOKEN в /etc/otalor.env и выполните: systemctl restart otalor"
else
  echo "    /etc/otalor.env уже есть — не трогаю"
fi

echo "==> Сервис"
install -m 644 deploy/otalor.service /etc/systemd/system/otalor.service
systemctl daemon-reload
systemctl enable --now otalor

echo "==> Caddy (HTTPS)"
sed "s/example\.uz/$DOMAIN/g" deploy/Caddyfile > /etc/caddy/Caddyfile
systemctl reload caddy || systemctl restart caddy

echo "==> Фаервол (SSH, 80, 443; порт 3000 закрыт)"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

echo "==> Ежедневный бэкап в 03:00"
chmod +x deploy/backup.sh
echo "0 3 * * * root /opt/otalor/deploy/backup.sh >> /var/log/otalor-backup.log 2>&1" > /etc/cron.d/otalor-backup
chmod 644 /etc/cron.d/otalor-backup

echo
echo "Готово. Проверка:  systemctl status otalor   и   curl -I https://$DOMAIN"
echo "Админка: https://$DOMAIN/admin/  (смените пароль после входа)"
echo "Копии базы лежат в /var/backups/otalor — раз в неделю скачивайте их на свой компьютер."
