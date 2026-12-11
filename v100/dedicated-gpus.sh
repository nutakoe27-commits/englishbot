#!/usr/bin/env bash
# Run on the GPU host, using its existing Englishbot systemd units.
set -Eeuo pipefail
q=englishbot-qwen4.service
w=whisper-stt.service
k=kokoro-tts.service
src=$(cd "$(dirname "$0")" && pwd)
name=99-englishbot-dedicated-voice.conf
wc=/etc/systemd/system/$w.d/$name
kc=/etc/systemd/system/$k.d/$name
trial=/run/systemd/system/$q.d/zz-englishbot-capacity.conf
exec 8>"$HOME/englishbot-voice-one-v100/cpu-pilot.lock"
flock -n 8 || { echo 'Another profile operation is running'; exit 1; }
health() {
  local port=$1 limit=360 service started=$SECONDS
  case $port in
    23333) service=$q; limit=1200 ;;
    23334) service=$w ;;
    23335) service=$k ;;
  esac
  while ((SECONDS - started < limit)); do
    curl --noproxy '*' -fs --max-time 2 "http://127.0.0.1:$port/health" && return 0
    if systemctl is-failed --quiet "$service"; then
      journalctl -u "$service" -n 12 --no-pager >&2 || true
      return 1
    fi
    sleep 2
  done
  echo "Health timeout on $port after ${limit}s" >&2
  return 1
}
speech_ready() { health 23334 && health 23335; }
restore_speech() {
  sudo rm -f -- "$wc" "$kc" &&
  sudo systemctl daemon-reload && sudo systemctl restart "$w" "$k" && speech_ready
}
restore_qwen() {
  sudo rm -f -- "$trial" && sudo systemctl daemon-reload &&
  sudo systemctl restart "$q" && health 23333
}
case ${1:-} in
  rollback-voice) restore_speech; exit;;
  rollback-bench) restore_qwen; exit;;
  move|bench) ;;
  *) echo 'Usage: dedicated-gpus.sh move|bench|rollback-voice|rollback-bench'; exit 2;;
esac
gpu_uuid() {
  local row uuid size
  row=$(nvidia-smi -i "$1" --query-gpu=uuid,memory.total --format=csv,noheader,nounits)
  IFS=, read -r uuid size <<< "$row"
  [[ "$uuid" == GPU-* && ${size// /} == "$2" ]] || return 1
  echo "$uuid"
}
qgpu=$(gpu_uuid 0 32768)
vgpu=$(gpu_uuid 1 16384)
[[ $(systemctl show "$q" -p ExecStart --value) == *"$qgpu"* ]] || { echo 'Inspect Qwen ExecStart: expected GPU 0 UUID'; exit 1; }
verify_speech() {
  local service pid
  for service in "$w" "$k"; do
    pid=$(systemctl show "$service" -p MainPID --value)
    nvidia-smi -i "$vgpu" --query-compute-apps=pid --format=csv,noheader,nounits | awk -v p="$pid" '$1==p {found=1} END {exit !found}' || {
      echo "$service PID $pid not found on 16 GiB GPU" >&2; return 1; }
  done
}
sudo -v
if [[ $1 == move ]]; then
  [[ ! -e $wc && ! -e $kc ]] || { echo 'Existing dedicated voice profile'; verify_speech; exit; }
  tmp=$(mktemp)
  trap 'rc=$?; trap - EXIT; rm -f -- "$tmp"; if ((rc)); then restore_speech || echo "Check speech rollback" >&2; fi; exit "$rc"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP
  printf '[Service]\nEnvironment=CUDA_VISIBLE_DEVICES=%s WHISPER_DEVICE=cuda\n' "$vgpu" >"$tmp"
  sudo install -Dm644 "$tmp" "$wc"
  printf '[Service]\nEnvironment=CUDA_VISIBLE_DEVICES=%s KOKORO_GPU_INDEX=%s KOKORO_DEVICE=cuda\n' "$vgpu" "$vgpu" >"$tmp"
  sudo install -Dm644 "$tmp" "$kc"
  sudo systemctl daemon-reload
  sudo systemctl restart "$w" "$k"
  speech_ready
  verify_speech
  nvidia-smi
  exit
fi
verify_speech
[[ ! -e $trial ]] || { echo 'Existing benchmark override; run rollback-bench first'; exit 1; }
test -r "$src/check-qwen4-context.py"
report=$(mktemp -d "$HOME/englishbot-capacity.XXXXXXXX")
echo "Results: $report"
tmp=$(mktemp)
trap 'rc=$?; trap - EXIT; rm -f -- "$tmp"; restore_qwen || exit 1; exit "$rc"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
printf '[Service]\nEnvironment=QWEN_MAX_NUM_SEQS=8 QWEN_MAX_MODEL_LEN=32768 QWEN_GPU_MEMORY_UTILIZATION=0.90\n' >"$tmp"
sudo install -Dm644 "$tmp" "$trial"
sudo systemctl daemon-reload
sudo systemctl restart "$q"
health 23333
for context in 8192 16384 24576 32768; do
  for clients in 1 2 3 4 5 6 7 8; do
    health 23333 >/dev/null
    log="$report/${clients}x${context}.log"
    if python3 "$src/check-qwen4-context.py" --clients "$clients" --total-tokens "$context" --expected-context 32768 2>&1 | tee "$log"; then
      echo "PASS $clients x $context" | tee -a "$report/summary.txt"
    else
      echo "UNCONFIRMED $clients x $context" | tee -a "$report/summary.txt"
      systemctl is-active --quiet "$q" || exit 1
      break
    fi
  done
done
cat "$report/summary.txt"
