#!/usr/bin/env bash
# AgentDeck daemon launcher.
# Usage: npm start [-- extra daemon args]
# Env:
#   PASEO_LISTEN       listen address (default 0.0.0.0:6768, LAN accessible)
#   PASEO_HOME         daemon home dir   (default ~/.agentdeck)
#   PASEO_PASSWORD     set to protect the daemon with a password
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

export PASEO_HOME="${PASEO_HOME:-$HOME/.agentdeck}"
export PASEO_LISTEN="${PASEO_LISTEN:-0.0.0.0:6768}"

mkdir -p "$PASEO_HOME"

# Serve the prebuilt browser UI from the repo's web-ui/ artifact directory.
if [ -d "$REPO_ROOT/web-ui" ]; then
  export PASEO_WEB_UI_DIST_DIR="$REPO_ROOT/web-ui"
fi

# Persist listen address + open CORS so remote clients (LAN devices) can connect.
node -e '
const fs = require("fs");
const [path, listen] = [process.argv[1], process.argv[2]];
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path, "utf8")); } catch {}
cfg.version = cfg.version || 1;
cfg.daemon = cfg.daemon || {};
cfg.daemon.listen = listen;
cfg.daemon.cors = cfg.daemon.cors || {};
cfg.daemon.cors.allowedOrigins = ["*"];
fs.writeFileSync(path, JSON.stringify(cfg, null, 2));
' "$PASEO_HOME/config.json" "$PASEO_LISTEN"

echo "══════════════════════════════════════════════════"
echo "  AgentDeck Daemon"
echo "══════════════════════════════════════════════════"
echo "  Home:   $PASEO_HOME"
echo "  Listen: $PASEO_LISTEN"
echo "  UI:     http://$(node -e '
const os = require("os");
const nets = os.networkInterfaces();
const port = process.argv[1].split(":").pop();
let lan = "localhost";
for (const addrs of Object.values(nets)) {
  for (const a of addrs ?? []) {
    if (a.family === "IPv4" && !a.internal && a.address.startsWith("192.168.")) lan = a.address;
  }
}
console.log(`${lan}:${port}`);
' "$PASEO_LISTEN")"
echo "══════════════════════════════════════════════════"

exec node "$REPO_ROOT/packages/server/dist/scripts/supervisor-entrypoint.js" "$@"
