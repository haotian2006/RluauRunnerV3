#!/bin/bash
# Run as root after the bot's own files are in place:
#   sudo bash /srv/luau-bot/RluauRunnerV3/deploy/install-render-service.sh
set -euo pipefail

SRC=${SRC:-/srv/luau-bot/RluauRunnerV3}
DEST=/opt/luau-render

install -d -o root -g root -m 755 "$DEST" "$DEST/src"
for file in render.js renderWorker.js renderSvg.js renderService.js; do
  install -o root -g root -m 644 "$SRC/src/$file" "$DEST/src/$file"
done

# resvg's native addon is a per-platform package, so install scripts aren't needed.
node -e '
  const path = require("path");
  const pick = ["mathjax-full", "@hpcc-js/wasm-graphviz", "@resvg/resvg-js"];
  const version = (name) => require(path.join(process.argv[1], "node_modules", name, "package.json")).version;
  const deps = Object.fromEntries(pick.map((name) => [name, version(name)]));
  process.stdout.write(JSON.stringify({ name: "luau-render", private: true, dependencies: deps }, null, 2) + "\n");
' "$SRC" > "$DEST/package.json"
(cd "$DEST" && npm install --omit=dev --ignore-scripts --no-audit --no-fund)
chown -R root:root "$DEST"
chmod -R a+rX,go-w "$DEST"

install -o root -g root -m 644 "$SRC/deploy/luau-render.socket" /etc/systemd/system/luau-render.socket
NODE=$(readlink -f "$(command -v node)")
case "$NODE" in
  /home/*|/root/*|/srv/*) echo "node at $NODE is hidden by the unit's ProtectHome/InaccessiblePaths; install a system node" >&2; exit 1 ;;
esac
sed "s|^ExecStart=/usr/bin/node |ExecStart=$NODE |" "$SRC/deploy/luau-render.service" > /etc/systemd/system/luau-render.service
chmod 644 /etc/systemd/system/luau-render.service
install -d -m 755 /etc/systemd/system/luau-bot.service.d
printf '[Service]\nEnvironment=RENDER_SOCKET=/run/luau-render.sock\n' > /etc/systemd/system/luau-bot.service.d/render.conf

systemctl daemon-reload
systemctl enable --now luau-render.socket
systemctl try-restart luau-render.service
echo "Installed. Restart luau-bot to use it: systemctl restart luau-bot"
