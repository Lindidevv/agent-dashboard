#!/usr/bin/env bash
# Build beside production, wait for active work, then switch. Keep the previous checkout.
set -euo pipefail
APP=/opt/agent-dashboard
DATA=/var/lib/agent-dashboard
ENV_FILE=/etc/agent-dashboard.env
REPO=https://github.com/Lindidevv/agent-dashboard.git
TOKEN=$(sudo grep -E '^GITHUB_TOKEN=' "$ENV_FILE" | cut -d= -f2-)
AUTH=(-c "http.https://github.com/.extraheader=Authorization: Basic $(printf 'x-access-token:%s' "$TOKEN" | base64 -w0)")
ID=$(date +%s)-$$
NEXT="$APP.stage-$ID"
BACK="$APP.previous-$ID"
FLAG="$DATA/runner.drain"
sudo -u agent test -d "$DATA"
exec 9>/tmp/agent-dashboard-release.lock
flock -n 9 || exit 1
if sudo -u agent test -d "$APP/.git"; then
  [ -z "$(sudo -u agent git -C "$APP" status --porcelain)" ] || { echo "Production has local edits"; exit 1; }
fi
sudo mkdir "$NEXT"
sudo chown agent:agent "$NEXT"
sudo -u agent git "${AUTH[@]}" clone --branch main --single-branch "$REPO" "$NEXT"
cd "$NEXT"
sudo -u agent npm ci --no-audit --no-fund
sudo -u agent npm run typecheck
sudo -u agent npm test
sudo -u agent python3 -B -m unittest discover -s deploy -p widget_token_test.py
sudo -u agent npm run build
cd /opt
# A pre-drain runner must be stopped manually while idle for the first upgrade.
sudo -u agent test ! -e "$FLAG"
if systemctl is-active --quiet agent-dashboard-runner; then
  sudo -u agent grep -q 'runner.drain' "$APP/runner/index.ts" || { echo "First upgrade: stop the legacy runner while idle and rerun."; exit 1; }
fi
trap 'sudo -u agent rm -f "$FLAG"' EXIT
echo "$ID" | sudo -u agent tee "$FLAG" >/dev/null
if systemctl is-active --quiet agent-dashboard-runner; then
  for _ in $(seq 1 600); do
    if sudo -u agent node -e 'const h=require(process.argv[1]);process.exit(h.drained===process.argv[2]?0:1)' "$DATA/runner-heartbeat.json" "$ID"; then break; fi
    sleep 3
  done
  sudo -u agent node -e 'if(require(process.argv[1]).drained!==process.argv[2]) process.exit(1)' "$DATA/runner-heartbeat.json" "$ID"
fi
sudo cp -p "$ENV_FILE" "$ENV_FILE.$ID"
rollback() {
  trap - ERR
  sudo systemctl stop agent-dashboard-web agent-dashboard-runner || true
  if [ -d "$BACK" ]; then
    if [ -d "$APP" ]; then sudo mv "$APP" "$NEXT"; fi
    sudo mv "$BACK" "$APP"
  fi
  sudo cp -p "$ENV_FILE.$ID" "$ENV_FILE"
  sudo -u agent rm -f "$FLAG"
  sudo systemctl restart agent-dashboard-web agent-dashboard-runner
  exit 1
}
trap rollback ERR
sudo systemctl stop agent-dashboard-runner agent-dashboard-web
sudo mv "$APP" "$BACK"
sudo mv "$NEXT" "$APP"
sudo node "$APP/deploy/add-learning-repo.mjs" "$ENV_FILE"
for unit in agent-dashboard-web agent-dashboard-runner; do
  sudo install -D -m 644 "$APP/deploy/systemd/priority.conf" "/etc/systemd/system/$unit.service.d/priority.conf"
done
sudo systemctl daemon-reload
sudo systemctl enable agent-dashboard-web agent-dashboard-runner >/dev/null
START=$(date +%s)
sudo systemctl start agent-dashboard-web agent-dashboard-runner
healthy=false
for _ in $(seq 1 45); do
  if curl -fsS --max-time 2 http://127.0.0.1:3100/login >/dev/null &&
    sudo -u agent node -e 'const h=require(process.argv[1]);process.exit(Date.parse(h.at)>Number(process.argv[2])*1000 && h.pid && h.drained===process.argv[3]?0:1)' "$DATA/runner-heartbeat.json" "$START" "$ID"; then
    healthy=true; break
  fi
  sleep 1
done
"$healthy"
trap - ERR
echo "Live $(sudo -u agent git -C "$APP" rev-parse --short HEAD). Previous checkout $BACK."
