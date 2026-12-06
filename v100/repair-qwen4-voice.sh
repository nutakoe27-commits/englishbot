#!/usr/bin/env bash
# Update the installed one-V100 service in place. Run as the GPU user.
set -Eeuo pipefail
src=$(cd "$(dirname "$0")" && pwd -P)
root="$HOME/1cat-qwen4"
profile="$root/englishbot-3x24k"
qwen=englishbot-qwen4.service
stt=whisper-stt.service
override=/etc/systemd/system/whisper-stt.service.d/92-englishbot-fast-cpu.conf
[[ $(systemctl show "$stt" -p WorkingDirectory --value) == "$profile" ]]
exec 8>"$HOME/englishbot-voice-one-v100/cpu-pilot.lock"
flock -n 8 || { echo 'Another GPU profile change is running'; exit 1; }
case ${1:-} in
  chat)
    "$root/.venv-fast/bin/python" "$src/qwen-chat-template.py" "$root/models/Qwen4-35B-A3B-NVFP4" --live >"$src/qwen4-service-chat.jinja"
    files=(pilot-qwen4.sh qwen-chat-template.py qwen4-service-chat.jinja)
    service=$qwen
    ;;
  speech)
    [[ ! -e "$override" ]] || { echo "Existing $override; inspect before changing."; exit 1; }
    echo 'Downloading multilingual Whisper small on the GPU host'
    "$HOME/englishbot-voice-one-v100/whisper-venv/bin/python" -c 'from faster_whisper.utils import download_model; download_model("small")'
    files=(stt_server.py)
    service=$stt
    ;;
  *) echo 'Usage: repair-qwen4-voice.sh chat|speech'; exit 2;;
esac
sudo -v
backup=$(mktemp -d "$root/before-voice-repair.XXXXXXXX")
echo "Backup: $backup"
for f in "${files[@]}"; do
  test -s "$src/$f"
  if [[ -f "$profile/$f" ]]; then cp -p "$profile/$f" "$backup/$f"; fi
done
rollback() {
  echo "Restoring previous $service configuration" >&2
  for f in "${files[@]}"; do
    if [[ -f "$backup/$f" ]]; then cp -p "$backup/$f" "$profile/$f"; else rm -f -- "$profile/$f"; fi
  done
  if [[ $service == "$stt" ]]; then sudo rm -f -- "$override"; sudo systemctl daemon-reload; fi
  sudo systemctl restart "$service"
}
trap 'rc=$?; if ((rc)); then rollback; fi; exit "$rc"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
for f in "${files[@]}"; do install -m 644 "$src/$f" "$profile/$f"; done
if [[ $service == "$stt" ]]; then
  printf '%s\n' '[Service]' 'Environment=WHISPER_MODEL=small WHISPER_BEAM_SIZE=1' >"$backup/fast.conf"
  sudo install -D -m 644 "$backup/fast.conf" "$override"
  sudo systemctl daemon-reload
fi
sudo systemctl restart "$service"
port=23333
[[ $service == "$qwen" ]] || port=23334
for ((i=0;i<300;i++)); do
  systemctl is-active --quiet "$service" || { echo "Inspect journalctl -u $service"; exit 1; }
  if curl --noproxy '*' -fs --max-time 2 "http://127.0.0.1:$port/health" >"$backup/health"; then break; fi
  sleep 2
done
if [[ $service == "$qwen" ]]; then
  python3 "$src/check-qwen4-context.py" --clients 3 --total-tokens 24576 --expected-context 24576
else
  python3 -c 'import json,sys; h=json.load(open(sys.argv[1])); print(h); sys.exit((h.get("model"),h.get("device"),h.get("compute_type"),h.get("beam_size"))!=("small","cpu","int8",1))' "$backup/health"
fi
echo "$service verified"
