"""Resolve a Qwen text-chat template using only this export or its running vLLM."""
import argparse
import json
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

MARKERS = ("<|im_start|>", "<|im_end|>")
CHATML = """{%- for m in messages %}
{{- '<|im_start|>' ~ m.role ~ '\\n' ~ m.content ~ '<|im_end|>\\n' }}
{%- endfor %}
{%- if add_generation_prompt %}
{{- '<|im_start|>assistant\\n' }}
{%- if enable_thinking is defined and not enable_thinking %}
{{- '<think>\\n\\n</think>\\n\\n' }}
{%- endif %}
{%- endif %}"""


def read_json(path):
    return json.loads(path.read_text()) if path.is_file() else {}


def default_template(value):
    if isinstance(value, list):
        value = {t["name"]: t["template"] for t in value}
    if isinstance(value, dict):
        value = value.get("default")
    return value if isinstance(value, str) and value.strip() else None


def verified_ids(parts, joined):
    return (all(isinstance(p, list) and len(p) == 1 and type(p[0]) is int for p in parts)
            and parts[0] != parts[1] and joined == parts[0] + parts[1])


def live_markers():
    client = build_opener(ProxyHandler({}))
    def encode(text):
        payload = {"model": "qwen4-35b", "prompt": text, "add_special_tokens": False}
        request = Request("http://127.0.0.1:23333/tokenize", data=json.dumps(payload).encode(),
                          headers={"Content-Type": "application/json"})
        with client.open(request, timeout=10) as response:
            return json.load(response)["tokens"]
    return verified_ids([encode(m) for m in MARKERS], encode("".join(MARKERS)))


def resolve(model, live):
    for path in (model / "chat_template.jinja", model / "chat_templates/default.jinja"):
        if path.is_file() and (text := path.read_text()).strip():
            return text
    config = read_json(model / "tokenizer_config.json")
    if template := default_template(config.get("chat_template")):
        return template
    special = {t["content"] for t in config.get("added_tokens_decoder", {}).values()
               if isinstance(t, dict) and t.get("special")}
    if not special.issuperset(MARKERS):
        special.update(t["content"] for t in read_json(model / "tokenizer.json").get("added_tokens", [])
                       if t.get("special"))
    if special.issuperset(MARKERS):
        return CHATML
    try:
        from transformers import AutoTokenizer
        tok = AutoTokenizer.from_pretrained(str(model), local_files_only=True, trust_remote_code=False)
        if template := default_template(tok.chat_template):
            return template
        if (set(tok.all_special_tokens).issuperset(MARKERS)
                and verified_ids([tok.encode(m, add_special_tokens=False) for m in MARKERS],
                                 tok.encode("".join(MARKERS), add_special_tokens=False))):
            return CHATML
    except (ImportError, OSError, ValueError, TypeError, KeyError, RuntimeError) as exc:
        print(f"Local tokenizer loader: {exc}", file=sys.stderr)
    if live:
        try:
            if live_markers():
                return CHATML
        except (HTTPError, URLError, OSError, ValueError, KeyError) as exc:
            print(f"Local vLLM /tokenize: {exc}", file=sys.stderr)
    raise SystemExit(f"Could not verify ChatML markers or find a native template in {model}. "
                     "List the tokenizer files and obtain the chat template for this exact export.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path)
    parser.add_argument("--live", action="store_true", help="also query the running local Qwen tokenizer")
    args = parser.parse_args()
    print(resolve(args.model, args.live))
