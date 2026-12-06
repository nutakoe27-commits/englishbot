"""Measure simultaneous full-context completions on the local pilot."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import random
import re
from threading import Barrier
from time import monotonic, sleep
from urllib.request import ProxyHandler, Request, build_opener

BASE = "http://127.0.0.1:23333"
MODEL = "qwen4-35b"
INPUT = 31744
OUTPUT = 1024


def read(path, data=None, timeout=5):
    headers = {"Content-Type": "application/json"} if data else {}
    req = Request(BASE + path, data=json.dumps(data).encode() if data else None, headers=headers)
    with build_opener(ProxyHandler({})).open(req, timeout=timeout) as response:
        return response.read()


def metric(page, name):
    values = re.findall(r"^vllm:" + name + r"(?:\{[^\n]*?\})?\s+([\d.eE+-]+)", page, re.M)
    return sum(map(float, values)) if values else None


def complete(index, gate):
    rng = random.Random(index)
    # Distinct tokens from the start of every prompt to avoid sharing cached blocks.
    prompt = [rng.randrange(1000, 10000) for _ in range(INPUT)]
    gate.wait(timeout=60)
    start = monotonic()
    data = json.loads(read("/v1/completions", {
        "model": MODEL, "prompt": prompt, "max_tokens": OUTPUT, "ignore_eos": True,
        "add_special_tokens": False, "temperature": 0,
    }, timeout=1800))
    usage = data["usage"]
    valid = (usage["prompt_tokens"], usage["completion_tokens"]) == (INPUT, OUTPUT)
    print(f"client {index+1}: {usage}, {monotonic()-start:.1f} s", flush=True)
    return valid


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--clients", type=int, choices=range(1, 9), default=8)
    clients = parser.parse_args().clients
    models = json.loads(read("/v1/models"))["data"]
    row = next(m for m in models if m["id"] == MODEL)
    if row.get("max_model_len") != INPUT + OUTPUT:
        raise SystemExit(f"Unexpected model context: {row.get('max_model_len')}")
    page = read("/metrics").decode()
    before = metric(page, "num_preemptions_total")
    peak = 0
    print(f"{clients} requests, {INPUT} input + {OUTPUT} output tokens each", flush=True)
    gate = Barrier(clients)
    with ThreadPoolExecutor(clients) as pool:
        futures = [pool.submit(complete, i, gate) for i in range(clients)]
        while not all(f.done() for f in futures):
            try:
                peak = max(peak, metric(read("/metrics").decode(), "num_requests_running") or 0)
            except OSError:
                pass
            sleep(.5)
        valid = all(f.result() for f in futures)
    after = metric(read("/metrics").decode(), "num_preemptions_total")
    delta = after-before if before is not None and after is not None else None
    print(f"peak running={peak:g}, preemptions={delta}")
    if not valid or peak != clients or delta != 0:
        raise SystemExit("Full parallel capacity unconfirmed: inspect metrics and server.log.")


if __name__ == "__main__":
    main()
