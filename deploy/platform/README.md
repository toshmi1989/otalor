# OTA LOR CLINIC на платформе сервера (`/opt/platform`)

Для сервера, где уже работают другие проекты за общим Caddy (`manage.py`, `projects.json`). **Не запускайте здесь `deploy/install.sh`**: он поставит второй Caddy на порты 80 и 443. Он нужен только для чистого VPS.

Что получится: сайт клиники на `https://otalor.uz` (`www` перенаправляется на него), в отдельном контейнере `otalor`. Домен `testuchun.uz`, его поддомены и остальные проекты не меняются.

## Как это устроено и что не затрагивается

- Платформа умеет только адреса вида `<slug>.testuchun.uz`. Для своего домена нужна небольшая правка `manage.py` (`manage-domains.patch`): необязательные поля `domains` и `portal` в записи проекта.
- Правка **ничего не меняет у проектов без этих полей**. Проверено: для набора проектов, как на сервере (murojat, kasbiy, uzi, dmed, zadachi, flu, otchet, dmd), `Caddyfile` и карточки портала до правки и после байт в байт одинаковы. Перед применением вы повторите эту проверку на самом сервере (шаг 3), и она остановит процесс, если что-то отличается.
- Для `otalor.uz` Caddy сам выпустит сертификат. `caddy reload` применяет конфигурацию без остановки: остальные сайты не прерываются, а при ошибке в конфигурации Caddy оставляет старую.
- Карточка клиники на портале `testuchun.uz` не показывается (`"portal": false`), на адресе `otalor.testuchun.uz` клиника не отвечает.

## Что нужно заранее

1. **DNS у регистратора `otalor.uz`:** записи `A` для `@` и `www` на `91.98.226.108`. Записей `testuchun.uz` не трогайте. Дождитесь, пока `dig +short otalor.uz` вернёт этот IP, и только потом делайте `deploy`: иначе выпуск сертификата не пройдёт, а повторные попытки могут упереться в лимиты Let's Encrypt.
2. Репозиторий `toshmi1989/otalor` частный? Тогда нужен отдельный deploy key (шаг 2). Если публичный, шаг 2 пропустите, в шаге 3 используйте https-адрес, а в `projects-entry.json` поле `repo` замените на `https://github.com/toshmi1989/otalor.git`.

## Порядок на сервере

Шаги нужно выполнять по порядку. Если проверка в шаге 3 не пройдёт, остановитесь и пришлите мне вывод.

**1. Снимок до изменений** (чтобы можно было вернуть и сравнить):
```bash
cd /opt/platform
cp manage.py manage.py.bak-otalor && cp projects.json projects.json.bak-otalor
cp caddy/conf/Caddyfile /root/Caddyfile.before-otalor
python3 manage.py status | tee /root/status.before-otalor
```

**2. Deploy key (только для частного репозитория).** Как для otchet:
```bash
ssh-keygen -t ed25519 -N "" -C "otalor-deploy" -f ~/.ssh/otalor_deploy
cat >> ~/.ssh/config <<'CFG'
Host github-otalor
  HostName github.com
  User git
  IdentityFile ~/.ssh/otalor_deploy
  IdentitiesOnly yes
  StrictHostKeyChecking accept-new
CFG
cat ~/.ssh/otalor_deploy.pub
```
Публичный ключ добавьте в GitHub: репозиторий `toshmi1989/otalor` → Settings → Deploy keys → Add deploy key, **без** Write access. Проверка: `ssh -T git@github-otalor`.

**3. Применить правку `manage.py` и убедиться, что ничего не изменилось:**
```bash
cd /opt/platform
git clone --depth 1 -b main git@github-otalor:toshmi1989/otalor.git /tmp/otalor-src   # публичный репозиторий: https://github.com/toshmi1989/otalor.git
patch --dry-run manage.py < /tmp/otalor-src/deploy/platform/manage-domains.patch && patch manage.py < /tmp/otalor-src/deploy/platform/manage-domains.patch
python3 manage.py render
diff /root/Caddyfile.before-otalor caddy/conf/Caddyfile && echo "ПРОВЕРКА ПРОШЛА: Caddyfile не изменился"
```
Если `patch --dry-run` ругается, значит `manage.py` на сервере отличается от того, на котором я проверял, файл не тронут. Если `diff` что-то показал, верните файл: `cp manage.py.bak-otalor manage.py` и остановитесь.

**4. Добавить проект в реестр.** Запись лежит в `deploy/platform/projects-entry.json`. Добавьте её в список `projects` файла `/opt/platform/projects.json` (аккуратно, запятая между записями) и проверьте синтаксис:
```bash
nano /opt/platform/projects.json
python3 -m json.tool /opt/platform/projects.json > /dev/null && echo JSON_OK
cd /opt/platform && python3 manage.py render && diff /root/Caddyfile.before-otalor caddy/conf/Caddyfile
```
В `diff` должен появиться **только** блок `otalor.uz` и `www.otalor.uz`, остальных строк быть не должно.

**5. Первый deploy** (остановится на пустом `.env`, это нормально):
```bash
cd /opt/platform && python3 manage.py deploy otalor
nano projects/otalor/.env        # ADMIN_PASSWORD (не короче 8 символов), PUBLIC_URL=https://otalor.uz
python3 manage.py deploy otalor
python3 manage.py status
```
Откроется `https://otalor.uz` (сертификат выпускается до минуты). `status` для остальных проектов должен совпасть с `/root/status.before-otalor`. Админка: `https://otalor.uz/admin/`, логин `admin`, пароль из `ADMIN_PASSWORD`. Смените его при первом входе, затем подключите Telegram-бота в **Настройки → Telegram-бот** и проверьте контакты и график.

**6. Бэкап.** На платформе нет общего механизма бэкапа, поэтому поставьте его для клиники отдельно:
```bash
cp /tmp/otalor-src/deploy/platform/backup.sh /opt/platform/otalor-backup.sh && chmod +x /opt/platform/otalor-backup.sh
/opt/platform/otalor-backup.sh && ls -la /var/backups/otalor
echo '0 3 * * * root /opt/platform/otalor-backup.sh >> /var/log/otalor-backup.log 2>&1' > /etc/cron.d/otalor-backup && chmod 644 /etc/cron.d/otalor-backup
```
Копии (14 штук) лежат на том же диске. Раз в неделю скачивайте их к себе: `scp root@91.98.226.108:/var/backups/otalor/* .`. В них есть данные пациентов и токен бота: не выкладывайте их в публичные места.

## Обновление

```bash
cd /opt/platform && python3 manage.py deploy otalor
```
Данные (`projects/otalor/data`, `uploads`) сохраняются.

## Откат

- Остановить клинику, остальное не затрагивая: `python3 manage.py stop otalor`. Данные остаются на диске.
- Убрать запись `otalor` из `projects.json`, выполнить `python3 manage.py up`.
- Вернуть прежний `manage.py`: `cp manage.py.bak-otalor manage.py` (нужно, только если вы хотите убрать и правку).

## Важно

- Если вы обновляете саму платформу копированием `manage.py` из репозитория `murojat` (`cp … /opt/platform/`), правка **пропадёт**, и `otalor.uz` перестанет обслуживаться, а остальное продолжит работать. Применяйте `manage-domains.patch` заново или перенесите правку в репозиторий платформы.
- Сервер находится на Hetzner, то есть, скорее всего, за пределами Узбекистана. Данные пациентов граждан Узбекистана по закону, как правило, нужно хранить в стране. Проверьте это до запуска боевого сайта.
