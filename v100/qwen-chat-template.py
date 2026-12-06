"""Select the local text-chat template for the 1Cat Qwen4 export."""
import json
from pathlib import Path
import sys

model = Path(sys.argv[1])
native = model / "chat_template.jinja"
if native.is_file() and native.read_text().strip():
    print(native.read_text())
else:
    config = json.loads((model / "tokenizer_config.json").read_text())
    template = config.get("chat_template")
    if isinstance(template, list):
        template = {t["name"]: t["template"] for t in template}
    if isinstance(template, dict):
        template = template.get("default")
    if isinstance(template, str) and template.strip():
        print(template)
    else:
        # The application uses plain system/user/assistant messages. Only use
        # the ChatML fallback if this export actually registers both delimiters.
        tokenizer = json.loads((model / "tokenizer.json").read_text())
        special = {t["content"] for t in tokenizer["added_tokens"] if t.get("special")}
        if not {"<|im_start|>", "<|im_end|>"} <= special:
            sys.exit("Missing ChatML special tokens. Supply the native template from the model builder.")
        print("""{%- for m in messages %}
{{- '<|im_start|>' ~ m.role ~ '\\n' ~ m.content ~ '<|im_end|>\\n' }}
{%- endfor %}
{%- if add_generation_prompt %}
{{- '<|im_start|>assistant\\n' }}
{%- if enable_thinking is defined and not enable_thinking %}
{{- '<think>\\n\\n</think>\\n\\n' }}
{%- endif %}
{%- endif %}""")
