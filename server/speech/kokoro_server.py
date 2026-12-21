"""
Kokoro-82M neural Text-to-Speech over HTTP on Apple Silicon via MLX.

Launched by `server/speech/kokoro.ts` via `uv run` in an isolated environment,
paralleling `parakeet_server.py`. Loads the quantized Kokoro model once, warms
it on a short word, and serves `GET /health` + `POST /synthesize` returning a
24 kHz mono 16-bit PCM WAV payload.

The process exits on its own when the board's parent process disappears.
"""

import argparse
import io
import json
import os
import sys
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, HTTPServer

import mlx.core as mx
import numpy as np
from mlx_audio.tts.utils import load_model


# PyTorch 2.16+ removed torch.jit.script, which spaCy's curated-transformers
# entry point imports when misaki loads en_core_web_sm during pipeline creation.
try:
    import torch

    if hasattr(torch, "jit") and not hasattr(torch.jit, "script"):
        torch.jit.script = lambda fn, *_args, **_kwargs: fn  # type: ignore[attr-defined]
except ImportError:
    pass


def lang_code_for_voice(voice: str) -> str:
    return "b" if voice.startswith("b") else "a"


def to_numpy(arr) -> np.ndarray:
    if isinstance(arr, mx.array):
        mx.eval(arr)
    out = np.asarray(arr, dtype=np.float32)
    if out.ndim > 1:
        out = out.reshape(-1)
    return np.clip(out, -1.0, 1.0)


def synthesize_wav(model, text: str, voice: str, speed: float) -> bytes:
    result = model.generate(
        text=text,
        voice=voice,
        speed=speed,
        lang_code=lang_code_for_voice(voice),
    )
    pieces = []
    sample_rate = 24000

    if hasattr(result, "audio"):
        pieces.append(to_numpy(result.audio))
        sr = getattr(result, "sample_rate", None)
        if sr:
            sample_rate = int(sr)
    else:
        for chunk in result:
            audio = getattr(chunk, "audio", chunk)
            pieces.append(to_numpy(audio))
            sr = getattr(chunk, "sample_rate", None)
            if sr:
                sample_rate = int(sr)

    samples = np.concatenate(pieces) if pieces else np.zeros(0, dtype=np.float32)
    pcm = (samples * 32767.0).astype(np.int16).tobytes()

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(pcm)
    return buf.getvalue()


def exit_with_parent() -> None:
    parent = os.getppid()
    while True:
        time.sleep(1)
        if os.getppid() != parent:
            os._exit(0)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--model", default="mlx-community/Kokoro-82M-bf16")
    args = parser.parse_args()

    threading.Thread(target=exit_with_parent, daemon=True).start()

    model = load_model(args.model)
    synthesize_wav(model, "Ready.", "af_heart", 1.0)

    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def reply_json(self, status: int, payload: dict) -> None:
            body = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            if self.path == "/health":
                self.reply_json(200, {"model": args.model})
            else:
                self.reply_json(404, {"error": "not found"})

        def do_POST(self) -> None:
            if self.path != "/synthesize":
                return self.reply_json(404, {"error": "not found"})
            try:
                length = int(self.headers.get("Content-Length") or 0)
                payload = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
                text = str(payload.get("text") or "").strip()
                if not text:
                    return self.reply_json(400, {"error": "Text is required"})
                voice = str(payload.get("voice") or "af_heart").strip() or "af_heart"
                speed = float(payload.get("speed") or 1.0)
                with lock:
                    wav_bytes = synthesize_wav(model, text, voice, speed)
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(wav_bytes)))
                self.end_headers()
                self.wfile.write(wav_bytes)
            except Exception as error:  # noqa: BLE001 — return JSON error to Node
                self.reply_json(500, {"error": str(error)})

        def log_message(self, *_args) -> None:
            pass

    server = HTTPServer(("127.0.0.1", args.port), Handler)
    print(f"kokoro ready on {args.port}", file=sys.stderr, flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
