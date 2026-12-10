#!/bin/bash
# Ставит или обновляет «Холст агентов» на сервере, где уже работает Paperclip. Запуск от root:
#   install.sh <папка с кодом> [файл с ключом Paperclip] [id компании]
# Ключ нужен только при первой установке. Данные холста (/var/lib/agents-canvas) при обновлении не трогаются.
set -euo pipefail
SRC=${1:?укажите папку с кодом}; KEY=${2:-}; COMPANY=${3:-}
[ "$(id -u)" = 0 ] || { echo "нужен root"; exit 1; }
NODE=$(readlink -f "$(command -v node)")
# Служба запускает ровно эту программу (путь пишется в ExecStart), поэтому проверяем её же. Из домашней папки (nvm) служба
# node не увидит (ProtectHome), а владелец там не root — такой node не годится.
case "$NODE" in /root/*|/home/*) echo "node лежит в домашней папке ($NODE): поставьте Node 24 для всей системы (например, пакет nodejs из NodeSource)"; exit 1;; esac
"$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>24||(a===24&&b>=11)?0:1)' || { echo "нужен Node 24.11 или новее, сейчас $("$NODE" -v)"; exit 1; }
# Программу node не должен менять никто, кроме root: иначе агент подменит её и получит ключ холста
[ "$(stat -c %U "$NODE")" = root ] || { echo "владелец $NODE не root — исправьте: chown root:root $NODE"; exit 1; }
# PDF из ответов сервисов агент читает текстом: pdftotext из poppler-utils
command -v pdftotext >/dev/null || { DEBIAN_FRONTEND=noninteractive apt-get install -y -qq poppler-utils >/dev/null 2>&1 || { apt-get update -qq >/dev/null 2>&1 && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq poppler-utils >/dev/null 2>&1; } || echo "не удалось поставить poppler-utils: PDF из ответов сервисов агент не прочитает"; }
# Папка доработок ведётся в git: каждая правка записывается, любую можно откатить
command -v git >/dev/null || { DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git >/dev/null 2>&1 || { apt-get update -qq >/dev/null 2>&1 && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git >/dev/null 2>&1; } || echo "не удалось поставить git: папка доработок будет без истории правок"; }
# Датчик других серверов на «Сервере»: холст ходит к ним по SSH своим ключом (ssh и ssh-keygen из openssh-client)
command -v ssh-keygen >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-client >/dev/null 2>&1 || echo "нет openssh-client: другие серверы на «Сервере» не будут видны"
# Изоляция агентов — Paperclip Runner. Paperclip 2026.11 при запуске узнаёт glibc с пределом 1 с, пока грузит свои модули;
# на медленном сервере (2 ядра) не успевает и выключает Runner — холст тогда строит агентов запасным путём. Подсказка
# paperclip-getconf.mjs даёт этому вызову 15 с; ставим её в службу Paperclip (служба пользователя, как в курсе).
install -o root -g root -m 644 "$SRC/deploy/paperclip-getconf.mjs" /usr/local/lib/paperclip-getconf.mjs
PCPID=$(pgrep -f 'paperclipai/dist/index.js run' | head -1 || true); PCU=$([ -n "$PCPID" ] && ps -o user= -p "$PCPID" | tr -d ' ' || true)
if [ -n "$PCU" ] && [ "$PCU" != root ]; then
  PCH=$(getent passwd "$PCU" | cut -d: -f6); PCD="$PCH/.config/systemd/user/paperclipai.service.d"; PCX="XDG_RUNTIME_DIR=/run/user/$(id -u "$PCU")"
  if [ -f "$PCH/.config/systemd/user/paperclipai.service" ]; then
    WANT=$'[Service]\nEnvironment=NODE_OPTIONS=--import=/usr/local/lib/paperclip-getconf.mjs'
    if [ "$(cat "$PCD/runner.conf" 2>/dev/null)" != "$WANT" ]; then
      runuser -u "$PCU" -- mkdir -p "$PCD"; printf '%s\n' "$WANT" | runuser -u "$PCU" -- tee "$PCD/runner.conf" >/dev/null
      runuser -u "$PCU" -- env "$PCX" systemctl --user daemon-reload; runuser -u "$PCU" -- env "$PCX" systemctl --user restart paperclipai
      for i in $(seq 1 60); do sleep 2; curl -fsS -o /dev/null http://127.0.0.1:3100/api/health 2>/dev/null && break; done
      echo "Paperclip перезапущен с подсказкой для Runner (изоляция агентов)"
    fi
  else echo "Paperclip работает не службой пользователя $PCU — подсказку для Runner не ставлю; canvas check покажет, есть ли Runner"; fi
fi
id canvas >/dev/null 2>&1 || useradd --system --home-dir /var/lib/agents-canvas --shell /usr/sbin/nologin canvas
install -d -o canvas -g canvas -m 700 /var/lib/agents-canvas
NEW=$(mktemp -d /opt/agents-canvas.new.XXXXXX)
mkdir -p "$NEW/docs"; cp -R "$SRC/src" "$SRC/web" "$SRC/themes" "$SRC/bin" "$SRC/examples" "$SRC/package.json" "$SRC/release.json" "$NEW/"; cp "$SRC/docs/BUILDER.md" "$SRC/docs/DEV.md" "$NEW/docs/"
chown -R root:root "$NEW"; chmod -R u=rwX,go=rX "$NEW"; chmod 755 "$NEW/bin/canvas.mjs"
# Прежний код — в prev (для отката); пустую папку (первая установка) prev не делаем: откат в пустоту ломает canvas
if [ -d /opt/agents-canvas ] && [ -z "$(ls -A /opt/agents-canvas)" ]; then rmdir /opt/agents-canvas
elif [ -e /opt/agents-canvas ]; then PREV=/opt/agents-canvas.prev-$(date +%Y%m%d-%H%M%S); mv /opt/agents-canvas "$PREV"; fi
mv "$NEW" /opt/agents-canvas
# Папка доработок: создаётся один раз, при обновлении её содержимое не трогается. Холст читает её при запуске и никогда в неё не пишет.
CUSTOM=/opt/agents-canvas-custom
if [ ! -d "$CUSTOM" ]; then
  install -d -o root -g root -m 755 "$CUSTOM" "$CUSTOM/keys" "$CUSTOM/agents" "$CUSTOM/sections"
  install -o root -g root -m 644 "$SRC/deploy/custom-README.md" "$CUSTOM/README.md"
  for d in keys agents sections; do : > "$CUSTOM/$d/.keep"; done
  if command -v git >/dev/null; then
    git -C "$CUSTOM" init -q && git -C "$CUSTOM" config user.name "Доработки холста" && git -C "$CUSTOM" config user.email canvas@example.com \
      && git -C "$CUSTOM" add -A && git -C "$CUSTOM" commit -qm "Папка доработок: начало" || echo "git в папке доработок не настроился — canvas custom check подскажет"
  fi
elif [ ! -d "$CUSTOM/.git" ] && command -v git >/dev/null; then
  git -C "$CUSTOM" init -q && git -C "$CUSTOM" config user.name "Доработки холста" && git -C "$CUSTOM" config user.email canvas@example.com \
    && git -C "$CUSTOM" add -A && git -C "$CUSTOM" commit -qm "начало записи" || echo "git в папке доработок не настроился"
fi
echo "папка доработок: $CUSTOM (правила — canvas guide dev)"
# Команда для нейросети-строителя. Ключ строителя читает только root (файл холста 0600), поэтому она работает от root.
ln -sfn /opt/agents-canvas/bin/canvas.mjs /usr/local/bin/canvas
[ -z "$KEY" ] || { install -o canvas -g canvas -m 600 "$KEY" /var/lib/agents-canvas/paperclip.key; echo "ключ Paperclip скопирован в холст; исходный файл $KEY больше не нужен — удалите его"; }
[ -s /var/lib/agents-canvas/paperclip.key ] || { echo "нет ключа Paperclip: передайте файл вторым параметром"; exit 1; }
[ -z "$COMPANY" ] || printf 'PAPERCLIP_COMPANY=%s\n' "$COMPANY" > /etc/agents-canvas.env
sed "s#^ExecStart=/usr/bin/env node #ExecStart=$NODE #" "$SRC/deploy/agents-canvas.service" > /etc/systemd/system/agents-canvas.service.new
chmod 644 /etc/systemd/system/agents-canvas.service.new; mv /etc/systemd/system/agents-canvas.service.new /etc/systemd/system/agents-canvas.service
systemctl daemon-reload; systemctl enable -q agents-canvas; systemctl restart agents-canvas
for i in 1 2 3 4 5 6 7 8 9 10; do sleep 1; curl -fsS -o /dev/null http://127.0.0.1:3200/ 2>/dev/null && break; done
curl -fsS -o /dev/null http://127.0.0.1:3200/ || { journalctl -u agents-canvas -n 20 --no-pager; echo "холст не ответил; прежний код — $PREV"; exit 1; }
echo "холст работает: http://127.0.0.1:3200"
for i in 1 2 3 4 5; do [ -s /var/lib/agents-canvas/builder.token ] && break; sleep 1; done
canvas show >/dev/null && echo "команда canvas для нейросети работает (canvas help)" || echo "команда canvas не достучалась до холста — проверьте: canvas show"
[ ! -f /var/lib/agents-canvas/setup-code.txt ] || echo "код для создания входа: /var/lib/agents-canvas/setup-code.txt"
echo; canvas check || true
