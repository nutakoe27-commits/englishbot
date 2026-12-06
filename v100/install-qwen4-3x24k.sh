#!/usr/bin/env bash
# Install the tested single-GPU layout. Enable at boot only after the full load check.
set -Eeuo pipefail
gpu=${1:?Pass the selected V100 UUID}
src=$(cd "$(dirname "$0")" && pwd -P)
root="$HOME/1cat-qwen4"
voice="$HOME/englishbot-voice-one-v100"
profile="$root/englishbot-3x24k"
svc=englishbot-qwen4.service
unit="/etc/systemd/system/$svc"
dropin=/etc/systemd/system/whisper-stt.service.d/91-englishbot-3x24k.conf
[[ $(id -u) != 0 && "$gpu" =~ ^GPU-[a-fA-F0-9-]+$ ]]
[[ $(nvidia-smi -i "$gpu" --query-gpu=uuid --format=csv,noheader) == "$gpu" ]]
[[ -r "$root/models/Qwen4-35B-A3B-NVFP4/config.json" && -x "$root/.venv-fast/bin/vllm" ]]
for f in stt_server.py pilot-qwen4.sh qwen-chat-template.py check-qwen4-context.py; do test -r "$src/$f"; done
exec 8>"$voice/cpu-pilot.lock"
flock -n 8 || { echo 'Stop the foreground pilot with Ctrl+C and wait for Whisper to recover.'; exit 1; }
[[ ! -e "$unit" && ! -e "$dropin" ]] || { echo "Profile already installed. Inspect systemctl status $svc"; exit 1; }
[[ -z "$(ss -H -lnt 'sport = :23333')" ]] || { echo 'Port 23333 already in use'; exit 1; }
sudo -v
# A terminated foreground pilot can leave its /run override or a stale systemd view.
pilot_override=/run/systemd/system/whisper-stt.service.d/90-englishbot-cpu-pilot.conf
sudo systemctl daemon-reload
workdir=$(systemctl show whisper-stt.service -p WorkingDirectory --value)
if [[ -e "$pilot_override" ]]; then
  stage=${workdir#"$voice/stt-cpu-pilot."}
  if [[ "$stage" == "$workdir" || ! "$stage" =~ ^[[:alnum:]]{8}$ ]] ||
     ! printf '%s\n' '[Service]' "WorkingDirectory=$workdir" 'Environment=WHISPER_DEVICE=cpu' 'Environment=CUDA_VISIBLE_DEVICES=-1' | cmp -s - "$pilot_override"; then
    echo "Unexpected Whisper pilot override: $pilot_override (WorkingDirectory=$workdir). Inspect systemctl cat whisper-stt.service." >&2
    exit 1
  fi
  echo "Found a leftover CPU pilot at $workdir; replacing its override with the permanent CPU profile."
elif [[ "$workdir" != "$voice" ]]; then
  echo "Unexpected Whisper WorkingDirectory=$workdir; inspect systemctl cat whisper-stt.service." >&2
  exit 1
fi
mkdir -p "$profile"
for f in stt_server.py pilot-qwen4.sh qwen-chat-template.py check-qwen4-context.py; do install -m 644 "$src/$f" "$profile/$f"; done
cat >"$profile/qwen.service" <<UNIT
[Unit]
Description=Englishbot Qwen4 on one V100 (3 x 24576)
After=whisper-stt.service kokoro-tts.service
Wants=whisper-stt.service kokoro-tts.service

[Service]
User=$(id -un)
WorkingDirectory=$root
Environment="HOME=$HOME"
Environment=QWEN_MAX_MODEL_LEN=24576 QWEN_MAX_NUM_SEQS=3 QWEN_GPU_MEMORY_UTILIZATION=0.90 VLLM_SM70_ADMISSION_MODE=enforce
ExecStartPre=/usr/bin/curl --noproxy * -fsS --max-time 2 --retry 90 --retry-connrefused --retry-delay 2 http://127.0.0.1:23334/health
ExecStartPre=/usr/bin/curl --noproxy * -fsS --max-time 2 --retry 90 --retry-connrefused --retry-delay 2 http://127.0.0.1:23335/health
ExecStart=/bin/bash "$profile/pilot-qwen4.sh" $gpu
TimeoutStartSec=7min
KillMode=mixed
TimeoutStopSec=45

[Install]
WantedBy=multi-user.target
UNIT
cat >"$profile/whisper.conf" <<UNIT
[Service]
WorkingDirectory=$profile
Environment=WHISPER_DEVICE=cpu CUDA_VISIBLE_DEVICES=-1
UNIT
rollback() {
  echo 'Reverting service installation and restoring Whisper' >&2
  sudo systemctl disable --now "$svc" || true
  sudo rm -f -- "$unit" "$dropin"
  sudo systemctl daemon-reload
  sudo systemctl restart whisper-stt.service
}
trap 'rc=$?; if ((rc)); then rollback; fi; exit "$rc"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
sudo install -D -m 644 "$profile/whisper.conf" "$dropin"
sudo install -m 644 "$profile/qwen.service" "$unit"
if [[ -e "$pilot_override" ]]; then sudo rm -- "$pilot_override"; fi
sudo systemctl daemon-reload
sudo systemctl restart whisper-stt.service
curl --noproxy '*' -fsS --retry 90 --retry-connrefused --retry-delay 2 --max-time 3 http://127.0.0.1:23334/health |
  python3 -c 'import json,sys; h=json.load(sys.stdin); sys.exit((h.get("device"),h.get("compute_type")) != ("cpu","int8"))'
sudo systemctl start "$svc"
echo 'Waiting for Qwen on 23333'
ready=0
for ((i=0;i<300;i++)); do
  systemctl is-active --quiet "$svc" || break
  if curl --noproxy '*' -fs --max-time 2 http://127.0.0.1:23333/health >/dev/null; then ready=1; break; fi
  sleep 2
done
((ready)) || { echo "Qwen failed to become ready; inspect journalctl -u $svc"; exit 1; }
python3 "$profile/check-qwen4-context.py" --clients 3 --total-tokens 24576 --expected-context 24576
sudo systemctl enable "$svc"
echo 'Qwen4 ready and enabled: 3 x 24576 on 127.0.0.1:23333'
