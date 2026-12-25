#!/bin/bash
# Runs every migration and database test in a throwaway Postgres 17, and deletes it afterwards.
# It never touches the real project. On Windows, from the repository's folder:
#   wsl -d parrot -- bash supabase/local/run.sh
# "ALL PASSED" means success. The parts of Supabase in stub.sql are only stand-ins, so the tests
# still have to be run on the real project after a migration is applied there.
cd "$(dirname "$0")" || exit 1
bin=/usr/lib/postgresql/17/bin
dir=$(mktemp -d /tmp/drawpg.XXXXXX)
trap '$bin/pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1; rm -rf "$dir"' EXIT
$bin/initdb -D "$dir/data" -U postgres -A trust >/dev/null || exit 1
$bin/pg_ctl -D "$dir/data" -o "-p 55439 -k $dir -c listen_addresses=''" -l "$dir/log" -w start >/dev/null || exit 1
sql() { psql -h "$dir" -p 55439 -U postgres -v ON_ERROR_STOP=1 -q "$@" 2>&1; }

sql -f stub.sql || exit 1
for f in ../migrations/*.sql; do sql -1 -f "$f" >"$dir/out" || { echo "$f"; cat "$dir/out"; exit 1; }; done
failed=0
for f in ../tests/*.sql; do
  said=$(sql -f "$f" | grep -m1 ERROR)
  echo "$(basename "$f"): ${said##*ERROR:  }"
  [[ $said == *"ALL PASSED"* ]] || failed=1
done
for f in ../queries/*.sql; do sql -f "$f" >"$dir/out" || { echo "$f"; cat "$dir/out"; failed=1; }; done
exit $failed
