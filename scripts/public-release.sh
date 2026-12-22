#!/usr/bin/env bash
# One-off transition from f4cb0fe to the public site. No SQL or bot commands.
# As root, after the fast-forward in /var/www/englishbot:
#   bash scripts/public-release.sh prepare
#   ...test the images on loopback...
#   bash scripts/public-release.sh check
#   bash scripts/public-release.sh publish
#   bash scripts/public-release.sh rollback
set -Eeuo pipefail
umask 077
cd /var/www/englishbot
base=f4cb0fe05d2a221b0f3c4b87462846bfa6824d11
rev=$(git rev-parse HEAD)
short=$(git rev-parse --short=12 HEAD)
dir=/var/backups/englishbot/public-$short
sites=/etc/nginx/sites-available
files=(englishbot.conf api-english.conf)
services=(miniapp backend)
exec 9>/run/lock/englishbot-public.lock
flock -n 9
[[ $(git branch --show-current) == main && $rev != "$base" ]]
git merge-base --is-ancestor "$base" "$rev"
git diff --quiet "$base" "$rev" -- db/migrations docker-compose.yml
git diff --quiet HEAD -- scripts/public-release.sh docker-compose.yml
[[ $(docker compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["name"])') == englishbot ]]

capture() {
    [[ $(git rev-parse origin/main) == "$rev" ]]
    git diff --quiet HEAD
    git diff --quiet b98df76648ca49e125f495db5b6e42a387843833 "$rev" -- backend miniapp docker ':!miniapp/nginx.conf' ':!miniapp/tests/seo.cjs'
    [[ ! -e "$dir" ]]
    mkdir -p "$dir"/{before,after}
    printf '%s\n' "$rev" > "$dir/revision"
    for s in "${services[@]}"; do
        id=$(docker inspect --format '{{.Image}}' "englishbot-$s-1")
        [[ $id == "$(docker image inspect --format '{{.Id}}' "englishbot-$s")" ]]
        docker tag "$id" "englishbot-$s:original-$short"
        echo "$id" > "$dir/original-$s"
    done
    for f in "${files[@]}"; do
        [[ $(readlink -f "/etc/nginx/sites-enabled/$f") == "$sites/$f" ]]
        cp -p "$sites/$f" "$dir/before/"
        # Preserve Certbot and all existing proxy and timeout settings.
        python3 - "$dir" "$f" <<'PY'
from pathlib import Path
import sys
d, f = Path(sys.argv[1]), sys.argv[2]
old = (d / 'before' / f).read_text()
template = Path('docker/nginx/vps-site', f).read_text().splitlines()
fmt, = [l for l in template if l.startswith('log_format tutor_')]
log, = set(l for l in template if l.strip().startswith('access_log '))
assert old.count('server {\n') == 2 and 'access_log ' not in old and 'log_format ' not in old
(d / 'after' / f).write_text(fmt + '\n' + old.replace('server {\n', 'server {\n'+log+'\n'))
PY
    done
    # No secrets copied into Docker contexts or into Git.
    sha256sum .env docker-compose*.yml "$dir"/{before,after}/*.conf > "$dir/settings.sha256"
    cp -p .env docker-compose*.yml "$dir/before/"
}

build() {
    [[ $(cat "$dir/revision") == "$rev" && ! -e "$dir/after-backend" ]]
    sha256sum --check --quiet "$dir/settings.sha256"
    docker compose build backend miniapp
    docker tag englishbot-miniapp "englishbot-miniapp:built-$short"
    # Keep both sets of hashed assets on both sides of the switch.
    docker build --pull=false -t "englishbot-miniapp:public-$short" - <<EOF
FROM englishbot-miniapp:original-$short AS previous
FROM englishbot-miniapp:built-$short
COPY --from=previous /usr/share/nginx/html/assets/ /usr/share/nginx/html/assets/
EOF
    docker build --pull=false -t "englishbot-miniapp:rollback-$short" - <<EOF
FROM englishbot-miniapp:public-$short AS current
FROM englishbot-miniapp:original-$short
COPY --from=current /usr/share/nginx/html/assets/ /usr/share/nginx/html/assets/
RUN sed -i 's/"et-v1"/"et-rollback-$short"/; s/(k) => k !== CACHE/(k) => k.startsWith("et-") \\&\\& k !== CACHE/' /usr/share/nginx/html/sw.js
RUN sed -i '/^    location \\/ {/i\\    location = /app { absolute_redirect off; return 302 /\$is_args\$args; }\\n    location ~ ^/(speaking|podcasts|dialogues|android)(/|\$) { add_header Retry-After 300 always; return 503; }' /etc/nginx/conf.d/default.conf
EOF
    docker tag englishbot-backend "englishbot-backend:public-$short"
    cp "$dir/original-backend" "$dir/before-backend"
    docker image inspect -f '{{.Id}}' "englishbot-miniapp:rollback-$short" > "$dir/before-miniapp"
    for s in "${services[@]}"; do
        docker image inspect -f '{{.Id}}' "englishbot-$s:public-$short" > "$dir/after-$s"
    done
    for s in "${services[@]}"; do
        docker tag "$(cat "$dir/original-$s")" "englishbot-$s:latest"
    done
    for side in before after; do
        docker run --rm --network none "$(cat "$dir/$side-miniapp")" nginx -t
    done
    docker run --rm --network none --entrypoint grep "$(cat "$dir/before-miniapp")" -qF 'k.startsWith("et-") && k !== CACHE' /usr/share/nginx/html/sw.js
    echo "Prepared $dir"
}

check() {
    [[ $(cat "$dir/revision") == "$rev" ]]
    sha256sum --check --quiet "$dir/settings.sha256"
    for f in "${files[@]}"; do
        cmp -s "$sites/$f" "$dir/before/$f" || cmp -s "$sites/$f" "$dir/after/$f"
    done
    for s in "${services[@]}"; do
        for side in before after; do
            docker image inspect "$(cat "$dir/$side-$s")" >/dev/null
        done
        if running=$(docker inspect --format '{{.Image}}' "englishbot-$s-1" 2>/dev/null); then
            grep -qxF "$running" "$dir/original-$s" "$dir/before-$s" "$dir/after-$s"
        fi
    done
    echo "Validated images and settings for $short"
}

apply() {
    local side=$1 s f
    for f in "${files[@]}"; do
        install -m 0644 "$dir/$side/$f" "$sites/$f"
    done
    nginx -t
    systemctl reload nginx
    for s in "${services[@]}"; do
        docker tag "$(cat "$dir/$side-$s")" "englishbot-$s:latest"
    done
    docker compose up -d --pull never --no-deps --no-build --wait --wait-timeout 90 backend miniapp
    for s in "${services[@]}"; do
        [[ $(docker inspect --format '{{.Image}}' "englishbot-$s-1") == "$(cat "$dir/$side-$s")" ]]
    done
    curl -fsS --max-time 6 http://127.0.0.1:8082/health | grep -q '"ok"'
    curl -fsS --max-time 6 http://127.0.0.1:8081/ -o /dev/null
    if [[ $side == after ]]; then
        curl -fsS --max-time 6 http://127.0.0.1:8081/dialogues/shop -o /dev/null
        curl -fsS --max-time 6 http://127.0.0.1:8081/sw.js | grep -q 'et-v2'
    fi
    echo "Healthy $side $short"
}

recover() {
    trap - ERR
    echo "Publish failed, restoring previous images and proxy files" >&2
    apply before
    exit 1
}
case "${1:-}" in
    prepare) capture; build; check ;;
    resume-build) build; check ;;
    check) check ;;
    publish)
        check
        [[ $(git rev-parse origin/main) == "$rev" ]]
        trap recover ERR
        apply after
        trap - ERR ;;
    rollback) check; apply before ;;
    *) echo "Use prepare, check, publish or rollback" >&2; exit 2 ;;
esac
