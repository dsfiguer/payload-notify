#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"

usage() {
  echo "usage: compat.sh <payload-version> [--db sqlite|mongodb|postgres] | compat.sh --list [--local]" >&2
  exit 2
}

if [ "${1:-}" = --list ]; then
  case "${2:-}" in
    "") only_ends=0 ;;
    --local) only_ends=1 ;;
    *) usage ;;
  esac
  require_node
  node -e '
    const fs = require("fs")
    const [root, onlyEnds] = process.argv.slice(1)
    const range = JSON.parse(fs.readFileSync(`${root}/package.json`, "utf8")).peerDependencies.payload
    const floor = range.match(/\d+\.\d+\.\d+/)[0].split(".").map(Number)
    const atOrAboveFloor = (version) => {
      const parts = version.split(".").map(Number)
      const index = parts.findIndex((part, i) => part !== floor[i])
      return index === -1 || parts[index] > floor[index]
    }
    const versions = JSON.parse(fs.readFileSync(`${root}/matrix.json`, "utf8"))
      .versions.map((entry) => entry.payload).filter(atOrAboveFloor)
    if (!versions.length) {
      console.error(`no matrix.json version is at or above the floor ${floor.join(".")}`)
      process.exit(1)
    }
    const listed = onlyEnds === "1" ? [...new Set([versions[0], versions.at(-1)])] : versions
    console.log(listed.join("\n"))
  ' "$root" "$only_ends" || exit 1
  exit 0
fi

version="${1:-}"
[ -n "$version" ] && [ "${version#-}" = "$version" ] || usage
shift
db=sqlite
while [ $# -gt 0 ]; do
  case "$1" in
    --db) [ $# -ge 2 ] || usage; db="$2"; shift 2 ;;
    *) usage ;;
  esac
done
case "$db" in sqlite | mongodb | postgres) ;; *) usage ;; esac
require_node
pins="$(matrix_pins "$version")" || exit 1
read -r next react <<<"$pins"

database_uri=""
if [ "$db" != sqlite ]; then
  if [ "$db" = mongodb ]; then
    url_variable=PPW_MONGO_URL default_url="mongodb://localhost:27117/?replicaSet=rs0&directConnection=true"
    service=MongoDB default_port=27017
  else
    url_variable=PPW_POSTGRES_URL default_url="postgres://payload:payload@localhost:5532"
    service=PostgreSQL default_port=5432
  fi
  plugin_name="$(node -p 'require(process.argv[1]).name.replace(/^@[^/]+\//, "").toLowerCase().replace(/[^a-z0-9]/g, "_")' "$root/package.json")"
  database="${plugin_name}_s${PPW_SLOT:-0}_${version//[^0-9a-z]/}"
  read -r host port database_uri < <(node -e '
    const url = new URL(process.argv[1])
    url.pathname = `/${process.argv[2]}`
    console.log(url.hostname, url.port || process.argv[3], url.href)
  ' "${!url_variable:-$default_url}" "$database" "$default_port")
  timeout 3 bash -c "exec 3<>/dev/tcp/$host/$port" 2>/dev/null ||
    die "$service is not reachable on $host:$port; start $service on $host:$port (workspace: scripts/services.sh up) or set $url_variable"
fi

database_admin() {
  node -e '
    const { createRequire } = require("module")
    const [plugin, action, db, uri] = process.argv.slice(1)
    const adapter = (name) =>
      createRequire(require("fs").realpathSync(`${plugin}/node_modules/@payloadcms/${name}/package.json`))
    const run = async () => {
      if (db === "mongodb") {
        const mongoose = adapter("db-mongodb")("mongoose")
        const connection = await mongoose.createConnection(uri).asPromise()
        if (action === "drop") await connection.dropDatabase()
        await connection.close()
        return
      }
      const { Client } = adapter("db-postgres")("pg")
      const url = new URL(uri)
      const name = url.pathname.slice(1)
      url.pathname = "/postgres"
      const client = new Client({ connectionString: url.href })
      await client.connect()
      await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
      if (action === "create") await client.query(`CREATE DATABASE "${name}"`)
      await client.end()
    }
    run().catch((error) => { console.error(error.message); process.exit(1) })
  ' "$work/plugin" "$1" "$db" "$database_uri"
}

on_exit() {
  [ -z "$database_uri" ] || [ ! -d "$work/plugin/node_modules" ] || database_admin drop
}

start_work "compat $version"
copy_plugin "$work/plugin"
node -e '
  const fs = require("fs")
  const [file, payload, next, react] = process.argv.slice(1)
  const pkg = JSON.parse(fs.readFileSync(file, "utf8"))
  for (const field of ["dependencies", "devDependencies"]) {
    for (const name of Object.keys(pkg[field] ?? {})) {
      if (name === "payload" || name.startsWith("@payloadcms/")) pkg[field][name] = payload
      if (name === "next") pkg[field][name] = next
      if (name === "react" || name === "react-dom") pkg[field][name] = react
    }
  }
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n")
' "$work/plugin/package.json" "$version" "$next" "$react"

run_step "pnpm install" "$work/plugin" pnpm install --no-frozen-lockfile
check_installed "$work/plugin" payload "$version" next "$next" react "$react"
if [ -n "$database_uri" ]; then
  database_admin create || die "compat $version: could not create database $database"
fi
run_step "pnpm test:int" "$work/plugin" env DATABASE_URI="$database_uri" pnpm test:int
echo "compat $version: ok"
