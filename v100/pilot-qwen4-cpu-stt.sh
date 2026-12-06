#!/usr/bin/env bash
# Temporarily move the existing Whisper service to CPU for the one-GPU pilot.
set -Eeuo pipefail
gpu=${1:?Pass the V100 UUID}
src=$(cd "$(dirname "$0")" && pwd -P)
voice="$HOME/englishbot-voice-one-v100"
svc=whisper-stt.service
dir="/run/systemd/system/$svc.d"
override="$dir/90-englishbot-cpu-pilot.conf"
health=http://127.0.0.1:23334/health
[[ -r "$src/stt_server.py" && -r "$src/pilot-qwen4.sh" && -x "$voice/whisper-venv/bin/python" ]]
[[ $(systemctl show "$svc" -p WorkingDirectory --value) == "$voice" ]]
systemctl is-active --quiet "$svc"
curl --noproxy '*' -fsS --max-time 3 "$health" >/dev/null
[[ "$(nvidia-smi -i "$gpu" --query-gpu=uuid --format=csv,noheader)" == "$gpu" ]]
[[ -z "$(ss -H -lnt 'sport = :23333')" ]] || { echo 'Port 23333 is busy'; exit 1; }
exec 8>"$voice/cpu-pilot.lock"
flock -n 8 || { echo 'Whisper pilot already running'; exit 1; }
[[ ! -e "$override" ]] || { echo "Existing pilot override: $override"; exit 1; }
sudo -v
stage=$(mktemp -d "$voice/stt-cpu-pilot.XXXXXXXX")
installed=0
restore() {
  if ((installed)); then
    echo 'Restoring the original Whisper service'
    sudo rm -f -- "$override" && sudo systemctl daemon-reload && sudo systemctl restart "$svc" || return 1
    curl --noproxy '*' -fsS --retry 60 --retry-connrefused --retry-delay 2 --max-time 5 "$health" || return 1
    echo
  fi
  rm -rf -- "$stage"
}
trap 'rc=$?; restore || rc=1; exit "$rc"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
install -m 600 "$src/stt_server.py" "$stage/stt_server.py"
cat >"$stage/override.conf" <<UNIT
[Service]
WorkingDirectory=$stage
Environment=WHISPER_DEVICE=cpu
Environment=CUDA_VISIBLE_DEVICES=-1
UNIT
sudo install -d "$dir"
installed=1
sudo install -m 644 "$stage/override.conf" "$override"
sudo systemctl daemon-reload
sudo systemctl restart "$svc"
echo 'Waiting for CPU Whisper on 23334'
cpu_ready=0
for ((i=0;i<90;i++)); do
  if curl --noproxy '*' -fs --max-time 2 "$health" | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit((d.get("device"), d.get("compute_type")) != ("cpu","int8"))' 2>/dev/null; then
    cpu_ready=1
    break
  fi
  sleep 2
done
((cpu_ready)) || { echo 'CPU warmup failed. Inspect journalctl -u whisper-stt.service'; exit 1; }
echo 'Whisper ready on CPU (int8). Starting Qwen.'
QWEN_GPU_MEMORY_UTILIZATION=0.90 VLLM_SM70_ADMISSION_MODE=enforce bash "$src/pilot-qwen4.sh" "$gpu"
