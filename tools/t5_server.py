#!/usr/bin/env python3
"""Local text-to-text server (T5 family) for the Lecture Pro Obsidian plugin.

Speaks the Hugging Face text2text shape:
    POST /   {"inputs": "text" | ["text", ...], "parameters": {"max_new_tokens": 128}}
          -> [{"generated_text": "..."}, ...]
    GET /health -> 200 {"ok": true, "model": "<as given>", "device": "cpu"}
                   503 {"ok": false, "loading": true, "model": ...} while the model is still loading

Listens on 127.0.0.1 only. Requirements (once):
    python -m pip install transformers torch sentencepiece
Run by hand (the plugin can also start it for you):
    python t5_server.py --model google/flan-t5-base --port 8765
The model (a Hugging Face id or a local folder) is downloaded on the first start.
"""
import argparse
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_BODY = 1_000_000  # bytes
MAX_INPUT_TOKENS = 512
MAX_NEW_TOKENS = 512


def log(*parts):
    print(*parts, file=sys.stderr, flush=True)


def load_model(name, device):
    import torch
    from transformers import AutoModelForSeq2SeqLM, AutoTokenizer

    log(f"LOADING {name} (the first start downloads the model) ...")
    tokenizer = AutoTokenizer.from_pretrained(name)
    model = AutoModelForSeq2SeqLM.from_pretrained(name)
    if device == "auto":
        if torch.cuda.is_available():
            device = "cuda"
        elif getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            device = "mps"
        else:
            device = "cpu"
    model.to(device).eval()
    return torch, tokenizer, model, device


class Engine:
    def __init__(self, name, device):
        self.name = name
        self.torch, self.tokenizer, self.model, self.device = load_model(name, device)
        self.lock = threading.Lock()  # one generation at a time

    def generate(self, texts, params):
        max_new = max(1, min(int(params.get("max_new_tokens", 128)), MAX_NEW_TOKENS))
        beams = max(1, min(int(params.get("num_beams", 4)), 8))
        sample = params.get("do_sample") is True  # "write it again": varied wording instead of beam search
        temperature = max(0.1, min(float(params.get("temperature", 0.7)), 1.5))
        options = {"max_new_tokens": max_new, "do_sample": sample}
        if sample:
            options.update(temperature=temperature, top_p=0.95, num_beams=1)
        else:
            options.update(num_beams=beams, early_stopping=beams > 1)
        enc = self.tokenizer(texts, return_tensors="pt", padding=True, truncation=True, max_length=MAX_INPUT_TOKENS)
        enc = {k: v.to(self.device) for k, v in enc.items()}
        with self.lock, self.torch.inference_mode():
            out = self.model.generate(**enc, **options)
        return self.tokenizer.batch_decode(out, skip_special_tokens=True)


def make_handler(state):
    """state["engine"] is None while the model loads, so the server can answer /health right away."""

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):  # no access log
            pass

        def _send(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path.split("?")[0] == "/health":
                engine = state["engine"]
                if engine is None:
                    return self._send(503, {"ok": False, "loading": True, "model": state["name"]})
                return self._send(200, {"ok": True, "model": engine.name, "device": engine.device})
            self._send(404, {"error": "not found"})

        def do_POST(self):
            engine = state["engine"]
            if engine is None:
                return self._send(503, {"error": "model still loading"})
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > MAX_BODY:
                    return self._send(400, {"error": "body missing or too large"})
                data = json.loads(self.rfile.read(length).decode("utf-8"))
                inputs = data.get("inputs")
                texts = [inputs] if isinstance(inputs, str) else inputs
                if not isinstance(texts, list) or not texts or not all(isinstance(x, str) for x in texts):
                    return self._send(400, {"error": '"inputs" must be a string or a list of strings'})
                params = data.get("parameters") or {}
                if not isinstance(params, dict):
                    return self._send(400, {"error": '"parameters" must be an object'})
                results = engine.generate(texts, params)
                self._send(200, [{"generated_text": r} for r in results])
            except (ValueError, UnicodeDecodeError) as e:  # bad JSON / bad numbers
                self._send(400, {"error": str(e)})
            except Exception as e:  # generation failed
                log("ERROR", repr(e))
                self._send(500, {"error": str(e)})

    return Handler


def main(argv=None):
    ap = argparse.ArgumentParser(description="Local T5 text2text server (127.0.0.1 only)")
    ap.add_argument("--model", required=True, help="Hugging Face model id or local folder, e.g. google/flan-t5-base")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda", "mps"])
    args = ap.parse_args(argv)

    state = {"engine": None, "name": args.model}
    try:
        # bind first (fail fast if the port is taken) and answer /health while the model loads
        server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(state))
    except OSError as e:
        log(f"Address already in use or not available: port {args.port} ({e})")
        return 2
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        state["engine"] = Engine(args.model, args.device)
    except Exception as e:
        log(f"MODEL ERROR: {e!r}")
        server.shutdown()
        server.server_close()
        return 3
    log(f"READY {args.model} on {state['engine'].device}, port {args.port}")
    try:
        thread.join()  # serve until the process is stopped
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
