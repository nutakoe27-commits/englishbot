#!/usr/bin/env bash
# Run the candidate, never app startup, with an empty MySQL in a networkless namespace.
set -euo pipefail
image=$1
[[ "$image" == sha256:* ]]
root=$(pwd)
db=$(docker run -d --rm --network none -e MYSQL_ALLOW_EMPTY_PASSWORD=yes \
  -e MYSQL_DATABASE=et_release_test -v /var/run/mysqld mysql:8.0.46 --skip-networking)
trap 'docker stop -t 10 "$db" >/dev/null' EXIT
for i in $(seq 1 90); do
  if docker exec "$db" mysql -uroot et_release_test -NBe 'SELECT 1' >/dev/null 2>&1 && \
    docker exec "$db" sh -c 'test "$(cat /proc/1/comm)" = mysqld'; then break; fi
  sleep 1
done
testurl='mysql+asyncmy://root@localhost/et_release_test?unix_socket=/var/run/mysqld/mysqld.sock'
options=(--rm --volumes-from "$db" -e DATABASE_URL="$testurl" -e TEST_DATABASE_URL="$testurl" -e PYTHONPATH=/app
  -v "$root/db/migrations:/migrations:ro" -v "$root/scripts:/checks:ro")
docker run --network none "${options[@]}" "$image" python /checks/migrate_database.py \
    --directory /migrations --expected-database et_release_test --expected-user root --apply | tail -4
docker run --network none "${options[@]}" -e PRACTICE_IMAGE_TEST=1 "$image" python /checks/practice_fixture.py
# Load only local GPU transport settings via a pipe. No production DB, JWT, billing or tracker keys.
if [[ ${LOCAL_ONLY_GPU:-0} == 1 ]]; then
  docker compose exec -T backend python -c '
import os
from urllib.parse import urlsplit
for key in ("VLLM_BASE_URL","VLLM_MODEL_NAME","WHISPER_STT_URL","KOKORO_TTS_URL"):
    value=os.environ.get(key,"")
    if key.endswith("URL"):
        url=urlsplit(value)
        assert url.hostname=="host.docker.internal" and not url.username and not url.password
        assert not url.query and not url.fragment
    if value:
        assert "\n" not in value
        print(key+"="+value)' </dev/null |
    docker run "${options[@]}" -e PRACTICE_IMAGE_TEST=1 -e LOCAL_GPU_FIXTURE=1 \
       --env-file /dev/stdin --add-host host.docker.internal:host-gateway \
       "$image" python /checks/practice_fixture.py
fi
