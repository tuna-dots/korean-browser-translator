import base64
import io
import json
import os
import sys
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFilter

MODEL_URL = "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx"
DATA_DIR = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "KoreanBrowserTranslator" / "local-inpaint"
MODEL_PATH = Path(os.environ.get("KBT_LAMA_MODEL", str(DATA_DIR / "lama_fp32.onnx")))
HOST = "127.0.0.1"
PORT = int(os.environ.get("KBT_INPAINT_PORT", "18180"))

_SESSION = None
_ACTIVE_PROVIDER = "unknown"


def ensure_model() -> Path:
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    if MODEL_PATH.exists() and MODEL_PATH.stat().st_size > 50_000_000:
        return MODEL_PATH
    tmp = MODEL_PATH.with_suffix(".part")
    req = urllib.request.Request(MODEL_URL, headers={"User-Agent": "KoreanBrowserTranslator/1.4"})
    with urllib.request.urlopen(req, timeout=300) as resp, open(tmp, "wb") as out:
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            out.write(chunk)
    tmp.replace(MODEL_PATH)
    return MODEL_PATH


def get_session():
    global _SESSION, _ACTIVE_PROVIDER
    if _SESSION is not None:
        return _SESSION
    model_file = ensure_model()
    avail = ort.get_available_providers()
    # Skip DmlExecutionProvider because DirectML rejects LaMa's Fast Fourier Convolution MatMul ops on Windows.
    preferred = [p for p in ("CUDAExecutionProvider", "CPUExecutionProvider") if p in avail]
    if not preferred:
        preferred = ["CPUExecutionProvider"]
    opts = ort.SessionOptions()
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    try:
        _SESSION = ort.InferenceSession(str(model_file), sess_options=opts, providers=preferred)
    except Exception:
        _SESSION = ort.InferenceSession(str(model_file), sess_options=opts, providers=["CPUExecutionProvider"])
    _ACTIVE_PROVIDER = _SESSION.get_providers()[0]
    return _SESSION


def run_lama_512(img_rgb: Image.Image, mask_l: Image.Image) -> Image.Image:
    sess = get_session()
    im512 = img_rgb.resize((512, 512), Image.Resampling.BICUBIC)
    mk512 = mask_l.resize((512, 512), Image.Resampling.NEAREST)
    img_arr = np.asarray(im512, dtype=np.float32) / 255.0
    img_arr = np.transpose(img_arr, (2, 0, 1))[None, ...]  # [1, 3, 512, 512]
    mask_arr = (np.asarray(mk512, dtype=np.float32) > 127.0).astype(np.float32)[None, None, ...]  # [1, 1, 512, 512]
    out = sess.run(None, {"image": img_arr, "mask": mask_arr})[0]  # [1, 3, 512, 512] in [0, 255]
    out_img = np.clip(np.transpose(out[0], (1, 2, 0)), 0, 255).astype(np.uint8)
    return Image.fromarray(out_img, mode="RGB")


def inpaint_crop(data_url: str, box_frac: dict | None = None, quality: int = 88) -> tuple[str, int, int]:
    if "," in data_url:
        _, b64 = data_url.split(",", 1)
    else:
        b64 = data_url
    raw = base64.b64decode(b64)
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    w, h = img.size

    # Build binary mask covering the central text zone (box_frac in 0..1 relative to crop) with modest dilation.
    mask = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(mask)
    if isinstance(box_frac, dict) and box_frac.get("fw", 0) > 0 and box_frac.get("fh", 0) > 0:
        x1 = max(0, int(round(float(box_frac["fx"]) * w)))
        y1 = max(0, int(round(float(box_frac["fy"]) * h)))
        x2 = min(w, int(round((float(box_frac["fx"]) + float(box_frac["fw"])) * w)))
        y2 = min(h, int(round((float(box_frac["fy"]) + float(box_frac["fh"])) * h)))
    else:
        pad_x = max(8, int(round(w * 0.12)))
        pad_y = max(8, int(round(h * 0.12)))
        x1, y1, x2, y2 = pad_x, pad_y, max(pad_x + 4, w - pad_x), max(pad_y + 4, h - pad_y)
    # Soft rounded rectangle mask so LaMa reconstructs edges naturally without hard seams.
    rad = max(4, min(20, int(min(x2 - x1, y2 - y1) * 0.12)))
    draw.rounded_rectangle([x1, y1, x2, y2], radius=rad, fill=255)

    inpainted_512 = run_lama_512(img, mask)
    inpainted = inpainted_512.resize((w, h), Image.Resampling.BICUBIC)
    # Feather-blend ONLY the masked text region back onto untouched high-res original pixels.
    soft_mask = mask.filter(ImageFilter.GaussianBlur(radius=max(2, min(8, int(min(w, h) * 0.015)))))
    merged = Image.composite(inpainted, img, soft_mask)

    buf = io.BytesIO()
    merged.save(buf, format="JPEG", quality=quality, optimize=True)
    out_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{out_b64}", w, h


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def _send_json(self, code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path in ("/", "/health"):
            ready = MODEL_PATH.exists() and MODEL_PATH.stat().st_size > 50_000_000
            self._send_json(200, {
                "ok": True,
                "ready": ready,
                "provider": _ACTIVE_PROVIDER,
                "model": str(MODEL_PATH.name),
            })
            return
        self._send_json(404, {"ok": False, "error": "not_found"})

    def do_POST(self):
        if self.path != "/inpaint":
            self._send_json(404, {"ok": False, "error": "not_found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 15_000_000:
                self._send_json(400, {"ok": False, "error": "invalid_payload_size"})
                return
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            data_url = payload.get("dataUrl", "")
            box_frac = payload.get("boxFrac")
            if not isinstance(data_url, str) or not data_url:
                self._send_json(400, {"ok": False, "error": "missing_image"})
                return
            out_url, w, h = inpaint_crop(data_url, box_frac)
            self._send_json(200, {"ok": True, "dataUrl": out_url, "width": w, "height": h, "provider": _ACTIVE_PROVIDER})
        except Exception as err:
            self._send_json(500, {"ok": False, "error": str(err)[:240]})


def main():
    if "--prepare" in sys.argv:
        get_session()
        print(json.dumps({"ok": True, "provider": _ACTIVE_PROVIDER, "model": str(MODEL_PATH)}))
        return
    get_session()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(json.dumps({"listening": f"http://{HOST}:{PORT}", "provider": _ACTIVE_PROVIDER}), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
