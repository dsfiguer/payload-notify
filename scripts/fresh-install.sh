#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"

[ $# -eq 1 ] && [ "${1#-}" = "$1" ] || { echo "usage: fresh-install.sh <payload-version>" >&2; exit 2; }
version="$1"
require_node
pins="$(matrix_pins "$version")" || exit 1
read -r next react <<<"$pins"
expect="$root/test/fresh/expect.json"
[ -f "$expect" ] || die "test/fresh/expect.json is missing; it lists what GET /api/access must include, e.g. {\"accessIncludes\": [\"my-collection\"]}"
port=$((${PPW_PORT_BASE:-3000} + 5))
port_free "$port"
start_work "fresh-install $version"
app="$work/app"

copy_plugin "$work/plugin"
run_step "plugin install" "$work/plugin" pnpm install --frozen-lockfile
run_step "plugin build" "$work/plugin" pnpm build
run_step "pnpm pack" "$work/plugin" pnpm pack --out "$work/plugin.tgz"

run_step "create-payload-app" "$work" pnpm dlx create-payload-app@latest -n app -t blank --db sqlite \
  --db-accept-recommended --no-agent --use-pnpm --no-deps --version "$version" --branch "v$version"
node -e '
  const fs = require("fs")
  const pkg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
  delete pkg.engines
  pkg.dependencies["react-dom"] ??= pkg.dependencies.react
  fs.writeFileSync(process.argv[1], JSON.stringify(pkg, null, 2) + "\n")
' "$app/package.json"
rm -f "$app/pnpm-lock.yaml" "$app/.env"
[ -f "$app/pnpm-workspace.yaml" ] || cp "$root/pnpm-workspace.yaml" "$app/"

run_step "install plugin tarball" "$app" pnpm add "$work/plugin.tgz"
check_installed "$app" payload "$version" next "$next" react "$react"
(cd "$app" && pnpm peers check --json >"$work/peers.json" 2>/dev/null) || true
check_plugin_peers "$work/peers.json" "$(node -p 'require(process.argv[1]).name' "$root/package.json")" ||
  die "$label: the plugin's peer ranges do not accept what Payload $version installs"
cp "$root/test/fresh/payload.config.ts" "$app/src/payload.config.ts"
run_step "generate import map" "$app" pnpm exec payload generate:importmap
run_step "generate types" "$app" pnpm exec payload generate:types
run_step "create migration" "$app" pnpm exec payload migrate:create initial
run_step "run migrations" "$app" pnpm exec payload migrate
run_step "next build" "$app" pnpm exec next build

port_free "$port"
echo "$label: next start on port $port" >&2
(cd "$app" && exec setsid pnpm exec next start -p "$port") >"$work/server.log" 2>&1 </dev/null &
server=$!
url="http://localhost:$port"
status=""
for _ in $(seq 120); do
  kill -0 "$server" 2>/dev/null || { tail -n 40 "$work/server.log" >&2; die "$label: next start exited"; }
  status="$(curl -s --max-time 5 -o "$work/access.json" -w '%{http_code} %{content_type}' "$url/api/access" || true)"
  case "$status" in 200*json*) break ;; esac
  sleep 1
done
case "$status" in 200*json*) ;; *) tail -n 40 "$work/server.log" >&2; die "$label: GET /api/access returned '$status', expected 200 JSON" ;; esac
admin="$(curl -s --max-time 30 -o /dev/null -w '%{http_code}' "$url/admin" || true)"
case "$admin" in 200 | 3??) ;; *) tail -n 40 "$work/server.log" >&2; die "$label: GET /admin returned '$admin', expected 200 or a redirect" ;; esac
password="$(node -p 'crypto.randomUUID()')"
curl -s --max-time 30 -o "$work/user.json" -H 'Content-Type: application/json' \
  -d "{\"email\":\"fresh-install@example.com\",\"password\":\"$password\"}" "$url/api/users/first-register" || true
token="$(node -p 'require(process.argv[1]).token ?? ""' "$work/user.json" 2>/dev/null || true)"
[ -n "$token" ] || { head -c 400 "$work/user.json" >&2; echo >&2; die "$label: POST /api/users/first-register returned no token"; }
curl -s --max-time 30 -o "$work/access.json" -H "Authorization: JWT $token" "$url/api/access" || true
check_access_includes "$work/access.json" "$expect" || { head -c 400 "$work/access.json" >&2; echo >&2; die "$label: plugin not loaded"; }
echo "fresh-install $version: ok"
