#!/usr/bin/env bash
# Foreground pilot on the builder's 1cat-vLLM installation. Stop with Ctrl+C.
set -Eeuo pipefail
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
cd "${QWEN_ROOT:-$HOME/1cat-qwen4}"
gpu=${1:?Pass the UUID of the V100 shared with Whisper and Kokoro}
slots=${QWEN_MAX_NUM_SEQS:-8}
[[ "$slots" =~ ^[1-8]$ ]] || { echo 'QWEN_MAX_NUM_SEQS must be 1 through 8' >&2; exit 2; }
context=${QWEN_MAX_MODEL_LEN:-32768}
[[ "$context" == 24576 || "$context" == 32768 ]] || { echo 'Supported contexts: 24576, 32768' >&2; exit 2; }
model=models/Qwen4-35B-A3B-NVFP4
test -r "$model/config.json"
test -x .venv-fast/bin/vllm
[[ "$gpu" == GPU-* && $(nvidia-smi -i "$gpu" --query-gpu=uuid --format=csv,noheader) == "$gpu" ]]
exec 9>serve32.lock
flock -n 9 || { echo 'Another builder/pilot run holds serve32.lock'; exit 1; }
if [[ -n "$(ss -H -lnt 'sport = :23333')" ]]; then echo 'Port 23333 already in use'; exit 1; fi

# The original benchmark required an empty card. Permit the two voice daemons.
stt=$(systemctl show whisper-stt.service -p MainPID --value)
tts=$(systemctl show kokoro-tts.service -p MainPID --value)
processes=$(nvidia-smi -i "$gpu" --query-compute-apps=pid --format=csv,noheader,nounits)
for pid in $processes; do
  if [[ "$pid" != "$stt" && "$pid" != "$tts" ]]; then echo "Other GPU process: $pid"; exit 1; fi
done
action=$(nvidia-smi -i "$gpu" --query-gpu=gpu_recovery_action --format=csv,noheader)
[[ "$action" == None ]] || { echo "GPU recovery action: $action"; exit 1; }
mkdir -p runs
run=$(mktemp -d "$PWD/runs/englishbot-${slots}x$((context / 1024))k-XXXXXXXX")
echo "Pilot: $slots concurrent requests, $context tokens per request"
echo "Server log: $run/server.log"
echo "GPU monitor: $run/gpu.log"
chat_args=()
resolver="$script_dir/qwen-chat-template.py"
if [[ -s "$script_dir/qwen4-service-chat.jinja" ]]; then
  chat_args=(--chat-template "$script_dir/qwen4-service-chat.jinja")
elif [[ -f "$resolver" ]]; then
  .venv-fast/bin/python "$resolver" "$model" >"$run/chat_template.jinja"
  chat_args=(--chat-template "$run/chat_template.jinja")
fi
last_temp=unknown
check_temperature() {
  local reading rc reason deadline
  for deadline in 5 10; do
    if reading=$(timeout -k 1 "$deadline" nvidia-smi -i "$gpu" --query-gpu=temperature.gpu --format=csv,noheader,nounits 2>&1); then
      if [[ "$reading" =~ ^[0-9]+$ ]]; then
        printf '%s temperature=%s C\n' "$(date -Is)" "$reading" >>"$run/gpu.log"
        if ((10#$reading < 79)); then
          last_temp=$reading
          return 0
        fi
        reason="GPU temperature reached ${reading} C (pilot cutoff: 79 C)"
      else
        reason="Invalid GPU temperature reading: ${reading:-<empty>}"
      fi
      break
    else
      rc=$?
    fi
    if ((rc != 124 && rc != 137)); then
      reason="nvidia-smi failed (exit $rc): ${reading:-<no output>}"
      break
    fi
    reason="GPU telemetry unavailable after probe (exit $rc, timeout ${deadline}s)"
    # Retry a single missed sample only with a recent reading well below cutoff.
    if [[ $deadline == 5 && $last_temp != unknown ]] && ((10#$last_temp < 70)); then
      printf '%s %s; last good temperature=%s C; retrying once\n' "$(date -Is)" "$reason" "$last_temp" | tee -a "$run/gpu.log" >&2
      continue
    fi
    break
  done
  printf '%s Stopping pilot: %s; last good temperature=%s C\n' "$(date -Is)" "$reason" "$last_temp" | tee -a "$run/gpu.log" >&2
  return 1
}
check_temperature || exit 1

export CUDA_VISIBLE_DEVICES="$gpu" CUDA_HOME=/usr/local/cuda-12.8
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
export VLLM_QWEN4EXP_PLE_HOST_GIB=24 VLLM_PLE_DISK_OFFLOAD=0
# Noninteractive Bash launches the child in our process group, so setsid
# makes the child the leader of a separate group containing the engine workers.
setsid .venv-fast/bin/vllm serve "$model" \
  "${chat_args[@]}" --served-model-name qwen4-35b QuantTrio/Qwen3.5-35B-A3B-AWQ \
  --tensor-parallel-size 1 --dtype half --attention-backend FLASH_ATTN_V100 --language-model-only \
  --max-model-len "$context" --max-num-seqs "$slots" --gpu-memory-utilization "${QWEN_GPU_MEMORY_UTILIZATION:-0.74}" \
  --max-num-batched-tokens 4096 --enable-prefix-caching --partial-prefix-cache \
  --block-size 2048 --mamba-block-size 2048 --disable-custom-all-reduce \
  --kernel-config '{"ple_disk_cascade":false}' \
  --speculative-config '{"method":"mtp","num_speculative_tokens":4}' \
  --host 127.0.0.1 --port 23333 >"$run/server.log" 2>&1 9>&- &
engine=$!
stop() {
  kill -TERM -- "-$engine" 2>/dev/null || return 0
  for ((i=0;i<20;i++)); do kill -0 -- "-$engine" 2>/dev/null || return 0; sleep 1; done
  kill -KILL -- "-$engine" 2>/dev/null || true
}
trap stop EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
ready=0
while kill -0 "$engine" 2>/dev/null; do
  check_temperature || exit 1
  if ((ready==0)) && curl --noproxy '*' -fs --max-time 2 http://127.0.0.1:23333/health >/dev/null; then
    echo 'READY on 127.0.0.1:23333'; ready=1
  fi
  sleep 2
done
tail -n 40 "$run/server.log"
wait "$engine"
