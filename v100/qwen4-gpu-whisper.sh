#!/usr/bin/env bash
# Switch the existing Englishbot installation to shared GPU speech and two 24K slots.
set -Eeuo pipefail
qwen=englishbot-qwen4.service
whisper=whisper-stt.service
kokoro=kokoro-tts.service
voice="$HOME/englishbot-voice-one-v100"
gpu=GPU-469cf5f8-06fd-4ad5-2579-d194314a8d41
src=$(cd "$(dirname "$0")" && pwd -P)
qconf=/etc/systemd/system/$qwen.d/95-englishbot-shared-v100.conf
wconf=/etc/systemd/system/$whisper.d/95-englishbot-shared-v100.conf
kconf=/etc/systemd/system/$kokoro.d/95-englishbot-shared-v100.conf
exec 8>"$voice/cpu-pilot.lock"
flock -n 8 || { echo 'Another GPU configuration operation is running'; exit 1; }
health() { curl --noproxy '*' -fs --max-time 3 "http://127.0.0.1:$1/health"; }
wait_health() {
  local svc=$1 port=$2 tries=$3
  for ((i=0;i<tries;i++)); do
    systemctl is-active --quiet "$svc" && health "$port" && return 0
    systemctl is-failed --quiet "$svc" && break
    sleep 2
  done
  echo "$svc did not become ready on $port" >&2
  return 1
}
restore() {
  local services=("$whisper")
  if [[ -e "$kconf" ]]; then services+=("$kokoro"); fi
  echo 'Restoring previous voice and Qwen settings' >&2
  sudo systemctl stop "$qwen" &&
    sudo rm -f -- "$qconf" "$wconf" "$kconf" &&
    sudo systemctl daemon-reload &&
    sudo systemctl restart "${services[@]}" &&
    wait_health "$whisper" 23334 120 &&
    wait_health "$kokoro" 23335 120 &&
    sudo systemctl start "$qwen" &&
    wait_health "$qwen" 23333 300 &&
    echo 'Previous voice and Qwen services are ready'
}
if [[ ${1:-} == rollback ]]; then
  [[ -e "$qconf" || -e "$wconf" || -e "$kconf" ]] || { echo 'No shared-GPU override installed'; exit 0; }
  restore
  exit
fi
cpu_tts=0
if [[ ${1:-} == cpu-kokoro ]]; then cpu_tts=1; shift; fi
[[ $# == 0 && ! -e "$qconf" && ! -e "$wconf" && ! -e "$kconf" ]] || { echo 'Profile already present or invalid argument; use rollback to restore'; exit 1; }
[[ $(nvidia-smi -i "$gpu" --query-gpu=uuid --format=csv,noheader) == "$gpu" ]]
[[ $(systemctl show "$qwen" -p ExecStart --value) == *"$gpu"* ]]
test -r "$src/check-qwen4-context.py"
systemctl is-active --quiet "$qwen"
health 23333 >/dev/null
health 23335 >/dev/null
health 23334 | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit((d.get("status"),d.get("device")) != ("ok","cpu"))'
tmp=$(mktemp -d)
changed=0
cleanup() {
  rc=$?
  trap - EXIT
  if ((rc && changed)); then
    journalctl -u "$qwen" -u "$whisper" -u "$kokoro" -n 18 --no-pager >&2 || true
    if ! restore; then echo "Rollback incomplete. Inspect $qwen and $whisper." >&2; fi
  fi
  rm -rf -- "$tmp"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
sudo -v
printf '[Service]\nEnvironment=WHISPER_DEVICE=cuda CUDA_VISIBLE_DEVICES=%s WHISPER_MODEL=large-v3-turbo WHISPER_BEAM_SIZE=1\n' "$gpu" >"$tmp/whisper"
changed=1
sudo systemctl stop "$qwen"
sudo install -D -m 644 "$tmp/whisper" "$wconf"
if ((cpu_tts)); then
  printf '[Service]\nEnvironment=KOKORO_DEVICE=cpu CUDA_VISIBLE_DEVICES=-1 OMP_NUM_THREADS=4 MKL_NUM_THREADS=4\n' >"$tmp/kokoro"
  sudo install -D -m 644 "$tmp/kokoro" "$kconf"
fi
sudo systemctl daemon-reload
if ((cpu_tts)); then
  sudo systemctl restart "$kokoro"
  wait_health "$kokoro" 23335 120 | python3 -c 'import json,sys; h=json.load(sys.stdin); print(h); sys.exit((h.get("status"),h.get("device")) != ("ok","cpu"))'
fi
sudo systemctl restart "$whisper"
wait_health "$whisper" 23334 120 | python3 -c 'import json,sys; h=json.load(sys.stdin); print(h); sys.exit((h.get("device"),h.get("model"),h.get("beam_size"),h.get("compute_type")) != ("cuda","large-v3-turbo",1,"float16"))'
speech_pid=$(systemctl show "$whisper" -p MainPID --value)
nvidia-smi -i "$gpu" --query-compute-apps=pid --format=csv,noheader,nounits | awk -v pid="$speech_pid" '$1==pid {seen=1} END {exit !seen}'
# Reserve 1 GiB beyond both warmed-up voice models; round down to whole percent.
mem=$(nvidia-smi -i "$gpu" --query-gpu=memory.total,memory.free --format=csv,noheader,nounits)
fraction=$(python3 -c 'import sys; total,free=map(int,sys.argv[1].split(",")); percent=min(90,(free-1024)*100//total); assert percent>0; print(f"{percent/100:.2f}")' "$mem")
echo "Total/free MiB with speech on GPU: $mem; Qwen budget: $fraction"
printf '[Unit]\nDescription=Englishbot Qwen4 on one V100 (2 x 24576)\n[Service]\nEnvironment=QWEN_MAX_NUM_SEQS=2 QWEN_MAX_MODEL_LEN=24576 QWEN_GPU_MEMORY_UTILIZATION=%s VLLM_SM70_ADMISSION_MODE=enforce\n' "$fraction" >"$tmp/qwen"
sudo install -D -m 644 "$tmp/qwen" "$qconf"
sudo systemctl daemon-reload
sudo systemctl start "$qwen"
wait_health "$qwen" 23333 300 >/dev/null
python3 "$src/check-qwen4-context.py" --clients 2 --total-tokens 24576 --expected-context 24576
health 23334
health 23335
if ((cpu_tts)); then
  "$voice/kokoro-venv/bin/python" - <<'PYTHON'
import asyncio
import json
from time import monotonic
import websockets

async def check_speech():
    started = monotonic()
    async with websockets.connect("ws://127.0.0.1:23335/ws") as ws:
        if json.loads(await ws.recv()).get("type") != "ready":
            raise RuntimeError("Kokoro did not send ready")
        await ws.send(json.dumps({"type": "text", "text": "Today we are learning English together."}))
        heard = False
        while True:
            msg = json.loads(await ws.recv())
            if msg["type"] == "audio" and msg.get("data") and not heard:
                heard = True
                print(f"Kokoro CPU first audio: {monotonic() - started:.2f} s")
            elif msg["type"] == "error":
                raise RuntimeError(msg.get("message"))
            elif msg["type"] == "done":
                if not heard:
                    raise RuntimeError("Kokoro returned empty audio")
                return

asyncio.run(asyncio.wait_for(check_speech(), timeout=45))
PYTHON
fi
echo 'Verified: Qwen 2 x 24576, Whisper large-v3-turbo on the shared V100'
