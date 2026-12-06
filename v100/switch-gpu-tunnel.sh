#!/usr/bin/env bash
# Run as root on the Englishbot VPS. Both reverse SSH links must remain available.
set -Eeuo pipefail
svc=englishbot-gpu-services.service
conf=/etc/systemd/system/$svc.d/95-englishbot-gpu-22023.conf
known=/etc/ssh/englishbot-gpu-22023.known_hosts
alias_name=englishbot-gpu-192-168-1-60
fingerprint='SHA256:hIOrvuZ5k3CaUIqF7GKJ6Lq/z4cnVkeN8w2ZkQzI8Hw'
key=/home/tunnel/.ssh/englishbot_gpu_services
[[ $EUID == 0 ]] || { echo 'Run as root on VPS-1'; exit 1; }
exec 9>/run/lock/englishbot-gpu-cutover.lock
flock -n 9 || { echo 'Another cutover is running'; exit 1; }
if [[ ${1:-} == rollback ]]; then
  [[ -f "$conf" ]] || { echo 'No cutover override installed'; exit 1; }
  rm -- "$conf"
  systemctl daemon-reload
  systemctl restart "$svc"
  systemctl is-active "$svc"
  exit
fi
[[ $# == 0 ]] || { echo 'Usage: switch-gpu-tunnel.sh [rollback]'; exit 2; }
[[ ! -e "$conf" ]] || { echo "Cutover override already present: $conf"; exit 1; }
systemctl is-active --quiet "$svc"
old=$(systemctl show "$svc" -p ExecStart --value)
[[ $old == *' -p 22022 user@127.0.0.1 '* && $old == *"$key"* ]] || { echo 'Unexpected current SSH route'; exit 1; }
account=$(systemctl show "$svc" -p User --value)
account=${account:-root}
tmp=$(mktemp -d)
master=
switched=0
cleanup() {
  rc=$?
  trap - EXIT
  if ((rc && switched)); then
    echo 'Check failed; restoring the previous SSH route' >&2
    rm -f -- "$conf"
    systemctl daemon-reload && systemctl restart "$svc" && systemctl is-active "$svc" || echo 'Rollback failed: inspect the tunnel unit now' >&2
  fi
  if [[ -n "$master" ]]; then
    runuser -u "$account" -- ssh -S "$master" -O exit user@127.0.0.1 >/dev/null 2>&1 || true
  fi
  rm -rf -- "$tmp"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
ssh-keyscan -T 5 -p 22023 -t ed25519 127.0.0.1 >"$tmp/scan"
actual=$(ssh-keygen -lf "$tmp/scan" -E sha256 | awk '{print $2}')
[[ $actual == "$fingerprint" ]] || { echo "Unexpected GPU host fingerprint: $actual"; exit 1; }
awk -v name="$alias_name" '$2=="ssh-ed25519" {print name,$2,$3}' "$tmp/scan" >"$tmp/known"
install -m 644 "$tmp/known" "$known"
opts=(-NT -i "$key" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes
      -o "UserKnownHostsFile=$known" -o GlobalKnownHostsFile=/dev/null -o "HostKeyAlias=$alias_name"
      -o HostKeyAlgorithms=ssh-ed25519 -o ExitOnForwardFailure=yes -o ConnectTimeout=10
      -o ServerAliveInterval=20 -o ServerAliveCountMax=3)
# Temporary SSH master and forwards use the same SSH identity as the live unit.
mkdir "$tmp/control"
chown "$account" "$tmp/control"
chmod 711 "$tmp"
master="$tmp/control/m"
local_fwd=()
live_fwd=()
for n in 3 4 5; do
  local_fwd+=(-L "127.0.0.1:2343$n:127.0.0.1:2333$n")
  live_fwd+=(-L "172.17.0.1:2333$n:127.0.0.1:2333$n")
done
runuser -u "$account" -- ssh "${opts[@]}" -f -M -S "$master" "${local_fwd[@]}" -p 22023 user@127.0.0.1 9>&-
cat >"$tmp/check.py" <<'PY'
import json, sys, time
from urllib.request import ProxyHandler, Request, build_opener
from urllib.error import URLError
host, port = sys.argv[1], int(sys.argv[2])
client = build_opener(ProxyHandler({}))
def get(offset, path):
    with client.open(f"http://{host}:{port+offset}/{path}", timeout=5) as r:
        return json.load(r)
for attempt in range(10):
    try:
        models = get(0, 'v1/models')['data']
        stt = get(1, 'health')
        tts = get(2, 'health')
        break
    except (URLError, OSError):
        if attempt == 9:
            raise
        time.sleep(1)
for model in ('qwen4-35b', 'QuantTrio/Qwen3.5-35B-A3B-AWQ'):
    if not any(m.get('id') == model and m.get('max_model_len') == 24576 for m in models):
        sys.exit(f"Unexpected model or context: {model}")
if stt.get('status') != 'ok' or (stt.get('device'), stt.get('compute_type')) not in {('cpu', 'int8'), ('cuda', 'float16')}:
    sys.exit(f"Unexpected Whisper response: {stt}")
if (tts.get('status'), tts.get('model')) != ('ok', 'kokoro-82m'):
    sys.exit(f"Unexpected Kokoro response: {tts}")
payload = {"model": "QuantTrio/Qwen3.5-35B-A3B-AWQ",
           "messages": [{"role": "user", "content": "/no_think\nSay hello in one word."}],
           "max_tokens": 32, "temperature": 0, "chat_template_kwargs": {"enable_thinking": False}}
chat = Request(f"http://{host}:{port}/v1/chat/completions", data=json.dumps(payload).encode(),
               headers={"Content-Type": "application/json"})
with client.open(chat, timeout=60) as response:
    if not (json.load(response)["choices"][0]["message"].get("content") or "").strip():
        sys.exit("Chat endpoint returned no visible text")
print(f"{host}: Qwen4 24576, Whisper {stt['device']} {stt['compute_type']} and Kokoro OK")
PY
python3 "$tmp/check.py" 127.0.0.1 23433
docker exec englishbot-backend-1 python -V
{
  printf '[Service]\nExecStart=\nExecStart=/usr/bin/ssh'
  printf ' %s' "${opts[@]}" "${live_fwd[@]}" -p 22023 user@127.0.0.1
  printf '\n'
} >"$tmp/unit.conf"
switched=1
install -D -m 644 "$tmp/unit.conf" "$conf"
systemctl daemon-reload
systemctl restart "$svc"
docker exec -i englishbot-backend-1 python - host.docker.internal 23333 <"$tmp/check.py"
systemctl is-active "$svc"
echo 'Englishbot backend verified via 22023'
