#!/usr/bin/env bash
set -euo pipefail
if [[ $(id -u) == 0 || $# != 1 || $1 != GPU-* ]]; then
  echo "Run as the GPU user: bash install-voice.sh GPU-UUID" >&2
  exit 1
fi
gpu_uuid=$1
detected=$(nvidia-smi -i "$gpu_uuid" --query-gpu=uuid --format=csv,noheader)
[[ "$detected" == "$gpu_uuid" ]] || { echo "Selected GPU UUID is unavailable" >&2; exit 1; }
src=$(cd "$(dirname "$0")" && pwd -P)
root="$HOME/englishbot-voice-one-v100"
for file in kokoro_tts_server.py stt_server.py; do
  [[ -r "$src/$file" ]] || { echo "Missing $src/$file" >&2; exit 1; }
done
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
base_unit() {
  cat <<EOF
[Unit]
Description=Englishbot $1 on selected V100
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$root
Environment="CUDA_VISIBLE_DEVICES=$gpu_uuid"
Environment="PYTHONUNBUFFERED=1"
EOF
}
end_unit() {
  cat <<'EOF'
Restart=on-failure
RestartSec=30

[Install]
WantedBy=multi-user.target
EOF
}
stt="$root/whisper-venv"
tts="$root/kokoro-venv"
pyver=$(python3 -c 'import sys;print(f"python{sys.version_info.major}.{sys.version_info.minor}")')
lib="$stt/lib/$pyver/site-packages/nvidia"
{
  base_unit Whisper
  echo "Environment=\"LD_LIBRARY_PATH=$lib/cudnn/lib:$lib/cublas/lib\""
  echo "ExecStart=$stt/bin/python -m uvicorn stt_server:app --host 127.0.0.1 --port 23334"
  end_unit
} > "$tmp/whisper-stt.service"
{
  base_unit Kokoro
  echo "Environment=\"KOKORO_GPU_INDEX=$gpu_uuid\""
  echo "Environment=KOKORO_HOST=127.0.0.1 KOKORO_PORT=23335 KOKORO_DEVICE=cuda"
  echo "ExecStart=$tts/bin/python $root/kokoro_tts_server.py"
  end_unit
} > "$tmp/kokoro-tts.service"

for svc in whisper-stt kokoro-tts; do
  path=$(systemctl show "$svc.service" -p FragmentPath --value || true)
  if [[ -n "$path" ]] && ! cmp -s "$tmp/$svc.service" "$path"; then
    echo "Existing $path differs; inspect it before installing." >&2; exit 1
  fi
  port=23334
  [[ $svc == whisper-stt ]] || port=23335
  if [[ -n "$(ss -H -lnt "sport = :$port")" ]] && ! systemctl is-active --quiet "$svc.service"; then
    echo "Port $port already in use." >&2; exit 1
  fi
done
mkdir -p "$root"
for file in kokoro_tts_server.py stt_server.py; do
  if [[ -e "$root/$file" ]] && ! cmp -s "$src/$file" "$root/$file"; then
    echo "Existing $root/$file differs; inspect it before installing." >&2; exit 1
  fi
done
for file in kokoro_tts_server.py stt_server.py; do
  cmp -s "$src/$file" "$root/$file" || install -m 644 "$src/$file" "$root/$file"
done
sudo apt-get update
sudo apt-get install -y python3-venv espeak-ng libsndfile1
python3 -m venv "$tts"
python3 -m venv "$stt"
"$tts/bin/python" -m pip install --upgrade pip
"$stt/bin/python" -m pip install --upgrade pip
"$tts/bin/python" -m pip install 'torch==2.5.1' --index-url https://download.pytorch.org/whl/cu124
"$tts/bin/python" -m pip install 'torch==2.5.1' 'kokoro==0.9.4' 'misaki[en]==0.9.4' 'transformers>=4.45,<4.50' 'fastapi<1' 'uvicorn[standard]<1' soundfile
if ! "$tts/bin/python" -c 'import en_core_web_sm' 2>/dev/null; then
  "$tts/bin/python" -m spacy download en_core_web_sm
fi
CUDA_VISIBLE_DEVICES="$gpu_uuid" "$tts/bin/python" -c 'import torch; print(torch.cuda.get_device_name(),torch.cuda.get_device_capability()); print(torch.ones(1,device="cuda").item())'
"$stt/bin/python" -m pip install 'faster-whisper==1.2.1' 'ctranslate2==4.6.0' 'nvidia-cublas-cu12==12.4.5.8' 'nvidia-cudnn-cu12==9.1.0.70' 'fastapi<1' 'uvicorn[standard]<1'
sudo systemd-analyze verify "$tmp/whisper-stt.service" "$tmp/kokoro-tts.service"
for svc in whisper-stt kokoro-tts; do sudo install -m 644 "$tmp/$svc.service" "/etc/systemd/system/$svc.service"; done
sudo systemctl daemon-reload
sudo systemctl enable --now whisper-stt.service kokoro-tts.service
echo "Services started. Waiting for weights and model warmup..."
for ((i=0; i<240; i++)); do
  if curl --noproxy '*' -fs --max-time 2 http://127.0.0.1:23334/health >/dev/null &&
     curl --noproxy '*' -fs --max-time 2 http://127.0.0.1:23335/health >/dev/null; then
    echo "Both HTTP health endpoints ready."; exit 0
  fi
  sleep 5
done
echo "Check journalctl -u whisper-stt -u kokoro-tts -n 80 --no-pager"; exit 1
