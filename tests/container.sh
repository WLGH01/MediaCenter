#!/usr/bin/env bash
# Only disposable GitHub-hosted runners. Never target an existing host volume or compose project.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ! -e .env ]]
python3 tests/unraid.py
project="mcverify${GITHUB_RUN_ID}x${GITHUB_RUN_ATTEMPT}"
vol="$project-data"
app="$project-app"
export COMPOSE_PROJECT_NAME=$project MC_IMAGE=mediacenter:verify
export ADMIN_PASSWORD="$(openssl rand -hex 18)" JWT_SECRET="$(openssl rand -hex 32)" API_TOKEN="$(openssl rand -hex 32)"
export POSTGRES_PASSWORD="p@ss:'#/$(openssl rand -hex 12)" ADMIN_USERNAME=review
export MEDIA_DIR="$RUNNER_TEMP/$project" PORT=13024
mkdir "$MEDIA_DIR"
sudo chown 10001:10001 "$MEDIA_DIR"
printf 'UPLOAD_DIR=/app/uploads\nADMIN_USERNAME=review\nJWT_SECRET=%s\nADMIN_PASSWORD=%s\nAPI_TOKEN=%s\n' "$JWT_SECRET" "$ADMIN_PASSWORD" "$API_TOKEN" > .env
if docker volume inspect "$vol" >/dev/null 2>&1; then exit 1; fi
docker volume create "$vol"
trap 'docker rm -fv "$app" >/dev/null 2>&1 || true; docker compose down -v; docker volume rm "$vol"; rm -f .env' EXIT
run() {
  docker run -d --name "$app" -v "$vol:/var/lib/postgresql/data" -p 127.0.0.1:13023:3000 \
    --env-file .env -e POSTGRES_PASSWORD -e POSTGRES_DB="$1" "$MC_IMAGE"
}
ready() {
  for i in {1..60}; do
    if curl -fs "http://127.0.0.1:$1/api/version" | grep -q version; then return; fi
    sleep 1
  done
  docker logs "$app" || true
  docker compose logs --tail 40 || true
  exit 1
}
sql() { docker exec -i -u postgres "$app" psql -XqAt -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
echo '::group::Fresh PG18 and video streaming'
run mediacenter
ready 13023
docker exec "$app" sh -ec '
  node -v | grep -E "^v24[.]"
  grep -q "PolyForm Noncommercial License 1.0.0" LICENSE
  command -v ffprobe pg_dump pg_restore
  test -s public/sw.js
  ps -o user,args | grep "^mediacen.*node index.js"
  ffmpeg -loglevel error -f lavfi -i color=c=blue:s=320x180:d=2 -c:v libx264 /tmp/video.mp4
'
test "$(sql mediacenter "select count(*) from pg_extension where extname in ('vector','pg_trgm')")" = 2
base=http://127.0.0.1:13023
curl -fsS -D "$RUNNER_TEMP/headers" "$base/" -o /dev/null
grep -qi '^content-security-policy:' "$RUNNER_TEMP/headers"
docker cp "$app:/tmp/video.mp4" "$RUNNER_TEMP/video.mp4"
auth="Authorization: Bearer $API_TOKEN"
id=$(curl -fsS -H "$auth" -F "file=@$RUNNER_TEMP/video.mp4;type=video/mp4" "$base/api/media/upload" | jq -er .id)
stream=$(curl -fsS -H "$auth" "$base/api/media/$id/stream-token" | jq -er .streamUrl)
[[ "$stream" == /api/stream/* && "$stream" == *sig=* ]]
test "$(curl -fsS -o /dev/null -w '%{http_code}' -r 0-7 "$base$stream")" = 206
# Exercise the four visibility levels with an actual JWT and a static API token.
member=$(curl -fsS -H "$auth" -H 'Content-Type: application/json' -d '{"username":"viewer","password":"Preview12345"}' "$base/api/admin/users" | jq -er .user.id)
jwt=$(curl -fsS -H 'Content-Type: application/json' -d '{"username":"viewer","password":"Preview12345"}' "$base/api/auth/login" | jq -er .token)
count() { curl -fsS "$@" "$base/api/media?type=video" | jq -er .pagination.total; }
sql mediacenter "update media set min_role='guest' where id='$id'"
test "$(count)" = 1
sql mediacenter "update media set min_role='user' where id='$id'"
test "$(count)" = 0
test "$(count -H "Authorization: Bearer $jwt")" = 1
sql mediacenter "update media set min_role='owner' where id='$id'"
test "$(count -H "Authorization: Bearer $jwt")" = 0
sql mediacenter "update media set uploader_id='$member' where id='$id'"
test "$(count -H "Authorization: Bearer $jwt")" = 1
sql mediacenter "update media set min_role='admin' where id='$id'"
test "$(count -H "Authorization: Bearer $jwt")" = 0
test "$(count -H "$auth")" = 1
echo '::endgroup::'
echo '::group::Legacy migration, rollback guard, dump restore, restart'
sql postgres 'create database legacy owner mediacenter'
sql legacy 'create extension vector; create extension pg_trgm'
{ echo 'SET ROLE mediacenter;'; node --experimental-strip-types --input-type=module -e 'import {baseline} from "./src/db/baseline.ts";console.log(baseline)'; } | docker exec -i -u postgres "$app" psql -qX -v ON_ERROR_STOP=1 -d legacy
sql legacy "insert into users(username,password_hash) values ('sentinel','fixture')"
docker exec -u postgres "$app" sh -c 'touch "$PGDATA/backups"'
docker stop -t 40 "$app"
docker rm -v "$app"
run legacy
test "$(timeout 70 docker wait "$app")" != 0
docker logs "$app" 2>&1 | grep 'EEXIST'
docker rm -v "$app"
docker run --rm -v "$vol:/pg" --entrypoint sh "$MC_IMAGE" -c 'test -f /pg/backups && unlink /pg/backups'
run legacy
ready 13023
test "$(sql legacy "select count(*) from users where username='sentinel'")" = 1
test "$(sql legacy "select count(*) from schema_migrations")" = 1
sql postgres 'create database recovery'
docker exec -u postgres "$app" sh -ec 'pg_restore -e -d recovery "$PGDATA"/backups/mc-*.dump'
test "$(sql recovery "select count(*) from users where username='sentinel'")" = 1
test "$(sql recovery "select to_regclass('public.schema_migrations') is null")" = t
docker restart -t 40 "$app"
ready 13023
docker exec -u postgres "$app" sh -ec 'set -- "$PGDATA"/backups/mc-*.dump; test "$#" = 1 && test -s "$1"'
echo '::endgroup::'
echo '::group::External PG16 and read-only Compose application'
docker compose config --quiet
docker compose up -d --wait db
if docker compose run --rm --no-deps app > "$RUNNER_TEMP/empty.log" 2>&1; then exit 1; fi
grep 'Empty external database' "$RUNNER_TEMP/empty.log" || { cat "$RUNNER_TEMP/empty.log"; exit 1; }
MC_ALLOW_EMPTY_DB=true docker compose up -d --no-build
ready 13024
docker compose exec -T app sh -ec 'test "$(id -u)" = 10001; test -w /backups; test ! -e "$PGDATA/PG_VERSION"'
docker compose up -d --no-build --force-recreate --no-deps app
ready 13024
test "$(docker compose exec -T db psql -U mediacenter -d mediacenter -Atc "select count(*) from pg_extension where extname in ('vector','pg_trgm')")" = 2
echo '::endgroup::'
