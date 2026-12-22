#!/usr/bin/env bash
# One-time expand-first release. Never restore a database over newer transactions.
set -euo pipefail
umask 077
[[ "$PWD" == /var/www/englishbot && $(id -u) == 0 && $(git branch --show-current) == main ]]
exec 9>/run/lock/englishbot-first-practice.lock
flock -n 9
base=b7f571367bf723e2b9f28bbbe1458c292beab739
dir=/var/backups/englishbot/practice-${base:0:12}
db=megotim4y2
mysql=(mysql --defaults-file=/etc/mysql/debian.cnf --database="$db" -NB)
services=(backend miniapp admin)
revision=$(git rev-parse HEAD)
dc(){ docker compose "$@" </dev/null; }
running(){ docker inspect --format '{{.Image}}' "$(dc ps -q "$1")"; }
clean(){
  git diff --quiet
  git diff --cached --quiet
  test "$(git rev-parse origin/main)" = "$revision"
}
save(){
  clean
  test "$revision" = "$base"
  test ! -e "$dir/ready"
  mkdir -m 700 -p "$dir"
  cp -p .env docker-compose.yml docker-compose.override.yml "$dir/"
  dc config >"$dir/compose.private"
  git status --porcelain >"$dir/git-status"
  echo "$revision" >"$dir/previous"
  for s in "${services[@]}"; do
    id=$(running "$s")
    echo "$id" >"$dir/original-$s"
    docker tag "$id" "englishbot-$s:practice-original"
    echo "$s $id"
  done
  docker image save englishbot-{backend,miniapp,admin}:practice-original | gzip -1 >"$dir/original-images.tar.gz"
  gzip -t "$dir/original-images.tar.gz"
  mysqldump --defaults-file=/etc/mysql/debian.cnf --single-transaction --quick --hex-blob \
      --no-tablespaces --set-gtid-purged=OFF --triggers "$db" | gzip -1 >"$dir/before.sql.gz"
  gzip -t "$dir/before.sql.gz"
  gzip -dc "$dir/before.sql.gz"|tail -2|grep -q 'Dump completed'
  gzip -dc "$dir/before.sql.gz"|grep -c '^CREATE TABLE' > "$dir/table-count"
  test "$(cat "$dir/table-count")" -ge 40
  (cd "$dir" && sha256sum original-images.tar.gz before.sql.gz .env docker-compose.override.yml > checksums)
  touch "$dir/ready"
  du -h "$dir/"*.gz
}
guard(){
  clean
  test "$revision" != "$base"
  git merge-base --is-ancestor "$base" "$revision"
  test -f "$dir/ready"
  cmp -s "$dir/.env" .env
  cmp -s "$dir/docker-compose.override.yml" docker-compose.override.yml
  cmp -s "$dir/docker-compose.yml" docker-compose.yml
  dc exec -T backend python -c "from sqlalchemy.engine import make_url; import os; assert make_url(os.environ['DATABASE_URL']).database=='$db'"
}
revert_tags(){
  for s in "${services[@]}"; do docker tag "$(running "$s")" "englishbot-$s:latest"; done
}
stage(){
  guard
  (cd "$dir" && sha256sum -c checksums)
  for s in "${services[@]}"; do
    test "$(running "$s")" = "$(cat "$dir/original-$s")"
  done
  trap revert_tags EXIT
  : >"$dir/verified"
  dc build backend miniapp admin >"$dir/build.log" 2>&1
  for s in miniapp admin; do
    docker tag "englishbot-$s" "englishbot-$s:practice-built"
    for side in after before; do
      src=original; target=built
      if [[ "$side" == before ]]; then src=built; target=original; fi
      docker build --pull=false -t "englishbot-$s:practice-$side" - >>"$dir/build.log" 2>&1 <<EOF
FROM englishbot-$s:practice-$src AS cache
FROM englishbot-$s:practice-$target
COPY --from=cache /usr/share/nginx/html/assets/ /usr/share/nginx/html/assets/
EOF
      docker image inspect -f '{{.Id}}' "englishbot-$s:practice-$side" >"$dir/$side-$s"
      docker run --rm --network none "$(cat "$dir/$side-$s")" nginx -t
    done
  done
  cp "$dir/original-backend" "$dir/before-backend"
  docker tag englishbot-backend englishbot-backend:practice-after
  docker image inspect -f '{{.Id}}' englishbot-backend:practice-after >"$dir/after-backend"
  echo "$revision" >"$dir/staged"
}
candidate(){
  guard
  local built
  built=$(cat "$dir/staged")
  git merge-base --is-ancestor "$built" "$revision"
  git diff --quiet "$built" "$revision" -- . ':(exclude)docs/**'
  revision=$built
  for s in "${services[@]}"; do
    for side in before after; do
      docker image inspect "$(cat "$dir/$side-$s")" >/dev/null
    done
  done
}
check(){
  candidate
  LOCAL_ONLY_GPU=1 bash scripts/practice-image-check.sh "$(cat "$dir/after-backend")"
  echo "$revision" >"$dir/verified"
}
migrate(){
  candidate
  test "$(cat "$dir/verified")" = "$revision"
  test "$("${mysql[@]}" -e 'SELECT COUNT(*) FROM schema_version WHERE version BETWEEN 1 AND 48')" = 48
  test "$("${mysql[@]}" -e 'SELECT MAX(version) FROM schema_version')" -le 49
  if [[ $("${mysql[@]}" -e 'SELECT MAX(version) FROM schema_version') == 48 ]]; then
    # Abort before the DDL if another migrator is holding the lock.
    { echo "SET SESSION lock_wait_timeout=10;"
      echo "SET @guard = IF(GET_LOCK('englishbot:migrations:$db',0)=1,'SELECT 1','MIGRATION_LOCK_BUSY'); PREPARE precheck FROM @guard; EXECUTE precheck;"
      cat db/migrations/0049_first_practice.sql
      echo "SELECT RELEASE_LOCK('englishbot:migrations:$db');"
    } | "${mysql[@]}"
  fi
  test "$("${mysql[@]}" -e "SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND LEFT(TRIGGER_NAME,3)='fp_'")" = 6
  test "$("${mysql[@]}" -e 'SELECT COUNT(*) FROM schema_version')" = 49
  test "$("${mysql[@]}" -e 'SELECT enabled FROM fp_control WHERE id=1')" = 0
  echo "Schema 49 verified, feature off"
}
control(){
  dc exec -T backend python -m app.practice_state "$1" --revision "$(cat "$dir/staged")"
}
apply_images(){
  local side=$1
  for s in "${services[@]}"; do
    docker tag "$(cat "$dir/$side-$s")" "englishbot-$s:latest"
  done
  dc up -d --no-build --no-deps --pull never --wait --wait-timeout 90 backend miniapp admin
  for s in "${services[@]}"; do
    test "$(running "$s")" = "$(cat "$dir/$side-$s")"
  done
  curl -fsS --max-time 10 http://127.0.0.1:8082/health >/dev/null
  curl -fsS --max-time 10 http://127.0.0.1:8081/app >/dev/null
  curl -fsS --max-time 10 http://127.0.0.1:8083/ >/dev/null
}
publish(){
  candidate
  test "$(cat "$dir/verified")" = "$revision"
  test "$("${mysql[@]}" -e 'SELECT COUNT(*) FROM schema_version')" = 49
  trap 'echo "Deployment failed, restoring previous images"; apply_images before' ERR
  set -E
  apply_images after
  control status
  trap - ERR
}
snapshot(){
  candidate
  test "$(running backend)" = "$(cat "$dir/after-backend")"
  test "$("${mysql[@]}" -e 'SELECT COUNT(*) FROM fp_control WHERE launched_at IS NULL AND enabled=0')" = 1
  for fmt in json csv; do
    opts=()
    if [[ $fmt == csv ]]; then opts+=(--csv); fi
    dc exec -T backend python -m app.practice_report --compare-start 2026-11-22 --compare-end 2026-12-08 \
      --start 2026-11-22 --end "$(TZ=Europe/Moscow date +%F)" "${opts[@]}" >"$dir/baseline.$fmt"
  done
  python3 -c 'import json,sys; d=json.load(open(sys.argv[1]));print(d["updated"],d["control"]);assert not d["enabled"]' "$dir/baseline.json"
}
case ${1:-} in
  save) save ;;
  stage) stage ;;
  check) check ;;
  migrate) migrate ;;
  publish) publish ;;
  snapshot) snapshot ;;
  enable) candidate; test -s "$dir/baseline.csv"; for s in "${services[@]}"; do test "$(running "$s")" = "$(cat "$dir/after-$s")"; done; control enable ;;
  disable) control disable ;;
  rollback)
    if [[ $(running backend) == "$(cat "$dir/after-backend")" ]]; then
      control disable || { echo "Cannot reach API, disabling via DB"; "${mysql[@]}" < scripts/practice-off.sql; }
    fi
    apply_images before ;;
  *) echo 'save | stage | check | migrate | publish | snapshot | enable | disable | rollback' >&2;exit 2;;
esac
