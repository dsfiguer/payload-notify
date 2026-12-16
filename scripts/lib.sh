# shellcheck shell=bash
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work=""
child=""
server=""
label=""

die() {
  echo "$*" >&2
  exit 1
}

require_node() {
  command -v node >/dev/null || die "node not found; Node 22 or later is required"
  [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || die "Node $(node -v) is too old; Node 22 or later is required"
  command -v pnpm >/dev/null || die "pnpm not found"
}

matrix_pins() {
  node -e '
    const [file, version] = process.argv.slice(1)
    const matrix = JSON.parse(require("fs").readFileSync(file, "utf8"))
    const entry = [...matrix.versions, ...matrix.experimental].find((e) => e.payload === version)
    if (!entry) { console.error(`${version} is not in matrix.json`); process.exit(1) }
    console.log(`${entry.next} ${entry.react}`)
  ' "$root/matrix.json" "$1"
}

kill_group() {
  kill -TERM -- "-$1" 2>/dev/null || return 0
  for _ in $(seq 20); do
    kill -0 -- "-$1" 2>/dev/null || return 0
    sleep 0.5
  done
  kill -KILL -- "-$1" 2>/dev/null || true
}

on_exit() { :; }

cleanup() {
  [ -z "$child" ] || kill_group "$child"
  [ -z "$server" ] || kill_group "$server"
  on_exit || true
  [ -z "$work" ] || rm -rf "$work"
}

start_work() {
  label="$1"
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  export pnpm_config_store_dir="${pnpm_config_store_dir:-$(dirname "$(cd "$root" && pnpm store path)")}"
  work="$(mktemp -d "${TMPDIR:-/tmp}/tmp.XXXXXXXXXX")"
  export TMPDIR="$work/tmp"
  mkdir "$TMPDIR"
}

copy_plugin() {
  mkdir -p "$1"
  (cd "$root" && find . \( -name node_modules -o -name .git -o -name .next -o -path ./dist \) -prune -o \
    \( -name .env -o -name '.env.*' \) ! -name .env.example -o -print0) |
    tar -C "$root" --null --no-recursion -T - -cf - | tar -C "$1" -xf -
}

check_installed() {
  local dir="$1" package expected installed
  shift
  while [ $# -gt 0 ]; do
    package="$1" expected="$2"
    shift 2
    installed="$(node -p 'require(process.argv[1]).version' "$dir/node_modules/$package/package.json" 2>/dev/null || echo none)"
    [ "$installed" = "$expected" ] || die "$label: installed $package $installed, expected $expected"
  done
}

check_access_includes() {
  node -e '
    const fs = require("fs")
    const access = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
    const slugs = Object.keys({ ...access.collections, ...access.globals })
    const missing = JSON.parse(fs.readFileSync(process.argv[2], "utf8")).accessIncludes.filter((slug) => !slugs.includes(slug))
    if (missing.length) {
      console.error(`GET /api/access lacks ${missing.join(", ")} (listed in test/fresh/expect.json)`)
      process.exit(1)
    }
  ' "$1" "$2"
}

check_plugin_peers() {
  node -e '
    const [file, plugin] = process.argv.slice(1)
    const projects = Object.values(JSON.parse(require("fs").readFileSync(file, "utf8")))
    const unmet = projects.flatMap((project) =>
      [...Object.entries(project.missing ?? {}), ...Object.entries(project.bad ?? {})].flatMap(([peer, issues]) =>
        issues
          .filter((issue) => issue.parents.some((parent) => parent.name === plugin))
          .map((issue) => `unmet peer: ${plugin} wants ${peer} ${issue.wantedRange}, found ${issue.foundVersion ?? "nothing"}`),
      ),
    )
    if (unmet.length) {
      console.error(unmet.join("\n"))
      process.exit(1)
    }
  ' "$1" "$2"
}

port_free() {
  ! (exec 3<>"/dev/tcp/localhost/$1") 2>/dev/null || die "port $1 is in use; stop whatever listens on it or set PPW_PORT_BASE"
}

run_step() {
  local name="$1" dir="$2" rc=0
  shift 2
  echo "$label: $name" >&2
  (cd "$dir" && exec setsid "$@") >"$work/step.log" 2>&1 </dev/null &
  child=$!
  wait "$child" || rc=$?
  child=""
  [ "$rc" -eq 0 ] && return 0
  tail -n 40 "$work/step.log" >&2
  die "$label: step '$name' failed (exit $rc)"
}
