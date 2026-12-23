import base64, hashlib, io, uuid, datetime
import os, shutil, subprocess, tempfile, wave


import numpy as np
from PIL import Image, ImageChops, ImageFilter, ExifTags
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas


FFMPEG_BIN = r"C:\Users\haris\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.1-full_build\bin"
os.environ["PATH"] += os.pathsep + FFMPEG_BIN


app = FastAPI(title="Media Forensics API")
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1|.*\.ngrok-free\.(dev|app)|.*\.ngrok\.app)(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)


MODEL_ID = "haywoodsloan/ai-image-detector-deploy"
VIDEO_MODEL_ID = "Ateeqq/ai-vs-human-image-detector"
AUDIO_MODEL_ID = "Gustking/wav2vec2-large-xlsr-deepfake-audio-classification"
AI_WORDS = ("artificial", "fake", "ai", "generated", "synthetic", "spoof")

AUDIO_ENDINGS = (".mp3", ".mpeg", ".mpg", ".wav", ".m4a", ".ogg", ".flac",
                 ".aac", ".opus", ".wma", ".weba", ".amr")
VIDEO_ENDINGS = (".mp4", ".mov", ".mkv", ".webm", ".avi")


MAX_IMAGE = 100 * 1024 * 1024
MAX_MEDIA = 500 * 1024 * 1024


try:
    import torch
    DEVICE = 0 if torch.cuda.is_available() else -1
except Exception:
    DEVICE = -1
print("Running on", "GPU" if DEVICE == 0 else "CPU")

MAX_FRAMES = 24  # fewer is faster, more is more thorough


detector = None
try:
    from transformers import pipeline
    detector = pipeline("image-classification", model=MODEL_ID, device=DEVICE)
except Exception as e:
    print("Detector not loaded, using forensic cues only:", e)


video_detector = None
try:
    from transformers import pipeline
    video_detector = pipeline("image-classification", model=VIDEO_MODEL_ID, device=DEVICE)
except Exception as e:
    print("Second video detector not loaded:", e)


audio_detector = None
try:
    from transformers import pipeline
    audio_detector = pipeline("audio-classification", model=AUDIO_MODEL_ID, device=DEVICE)
except Exception as e:
    print("Audio detector not loaded:", e)


RESULTS = {}



@app.get("/status")
def status():
    return {
        "image_detector": detector is not None,
        "video_detector_2": video_detector is not None,
        "audio_detector": audio_detector is not None,
        "ffmpeg": shutil.which("ffmpeg") is not None,
        "image_labels": list(detector.model.config.id2label.values()) if detector else None,
        "audio_labels": list(audio_detector.model.config.id2label.values()) if audio_detector else None,
    }



# ---------- Image analysis ----------
def to_b64_png(img):
    """Small copy for the browser. Analysis still uses the larger image."""
    small = img.copy()
    buf = io.BytesIO()
    if small.mode == "RGBA":  # heatmap needs transparency
        small.thumbnail((400, 400))
        small.save(buf, format="PNG", optimize=True)
    else:
        small.thumbnail((900, 900))
        small.save(buf, format="JPEG", quality=80)
    return base64.b64encode(buf.getvalue()).decode()



def ela_map(img, quality=90):
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=quality)
    buf.seek(0)
    resaved = Image.open(buf).convert("RGB")
    arr = np.asarray(ImageChops.difference(img, resaved), dtype=np.float32).sum(axis=2)
    return arr / (arr.max() + 1e-6)



def noise_map(img):
    gray = img.convert("L")
    blur = gray.filter(ImageFilter.GaussianBlur(2))
    res = np.abs(np.asarray(gray, dtype=np.float32) - np.asarray(blur, dtype=np.float32))
    # Pillow cannot blur float images, so convert to 8-bit first
    res_img = Image.fromarray(res.clip(0, 255).astype(np.uint8))
    res = np.asarray(res_img.filter(ImageFilter.GaussianBlur(8)), dtype=np.float32)
    return res / (res.max() + 1e-6)



def heatmap_rgba(arr, size):
    a = (np.clip(arr, 0, 1) * 255).astype(np.uint8)
    g = (255 - np.abs(a.astype(int) - 128) * 2).clip(0, 255).astype(np.uint8)
    alpha = (a * 0.8).astype(np.uint8)
    rgba = np.dstack([a, g, 255 - a, alpha])
    return Image.fromarray(rgba).resize(size)



def read_exif(data):
    try:
        exif = Image.open(io.BytesIO(data)).getexif()
        tags = dict(exif)
        tags.update(exif.get_ifd(0x8769))  # camera settings and capture date
        out = {str(ExifTags.TAGS.get(k, k)): str(v)[:80] for k, v in tags.items()}
        if "DateTimeOriginal" in out:
            out["DateTime"] = out["DateTimeOriginal"]
        return out
    except Exception:
        return {}



def detect_ai(img):
    if detector is None:
        return None
    try:
        for p in detector(img, top_k=None):
            if any(w in p["label"].lower() for w in AI_WORDS):
                return float(p["score"])
    except Exception as e:
        print("Detector error:", e)
    return None



@app.post("/analyze")
def analyze(file: UploadFile = File(...)):
    data = file.file.read(MAX_IMAGE + 1)
    if len(data) > MAX_IMAGE:
        raise HTTPException(413, "Image must be under 100 MB")
    try:
        img = Image.open(io.BytesIO(data)).convert("RGB")
    except Exception:
        raise HTTPException(400, "Invalid image file")


    if max(img.size) > 1600:
        img.thumbnail((1600, 1600))


    exif = read_exif(data)
    combined = 0.6 * ela_map(img) + 0.4 * noise_map(img)
    combined = combined / (combined.max() + 1e-6)
    heat = heatmap_rgba(combined, img.size)
    overlay = img.convert("RGBA")
    overlay.alpha_composite(heat)


    ai_score = detect_ai(img)
    frac = float((combined > 0.6).mean())
    is_jpeg = file.content_type == "image/jpeg"
    edit_score = min(1.0, frac * 2) if is_jpeg else 0.0
    final = edit_score if ai_score is None else max(ai_score, edit_score)


    if ai_score is None:
        verdict = "Inconclusive (AI detector not loaded)"
    elif ai_score >= 0.8:
        verdict = "Likely AI-generated"
    elif ai_score >= 0.5:
        verdict = "Possibly AI-generated"
    elif edit_score >= 0.8:
        verdict = "Possibly manipulated"
    elif ai_score < 0.3:
        verdict = "No strong signs of AI generation"
    else:
        verdict = "Inconclusive"


    rid = str(uuid.uuid4())
    result = {
        "id": rid,
        "filename": file.filename,
        "sha256": hashlib.sha256(data).hexdigest(),
        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "verdict": verdict,
        "confidence": round(final, 3),
        "ai_score": None if ai_score is None else round(ai_score, 3),
        "edit_score": round(edit_score, 3),
        "suspicious_area_pct": round(frac * 100, 2),
        "exif": exif,
        "has_exif": bool(exif),
        "original_b64": to_b64_png(img),
        "heatmap_b64": to_b64_png(heat),
        "overlay_b64": to_b64_png(overlay.convert("RGB")),
    }
    RESULTS[rid] = result
    return result



@app.get("/report/{rid}")
def report(rid: str):
    r = RESULTS.get(rid)
    if not r:
        raise HTTPException(404, "Result not found")


    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    y = A4[1] - 50
    c.setFont("Helvetica-Bold", 16)
    c.drawString(40, y, "Digital Image Forensic Report")
    y -= 25
    c.setFont("Helvetica", 10)
    for line in [
        f"Case ID: {r['id']}",
        f"File: {r['filename']}",
        f"SHA-256: {r['sha256']}",
        f"Analysed (UTC): {r['timestamp']}",
        f"Verdict: {r['verdict']}",
        f"Overall score: {r['confidence']}  |  AI score: {r['ai_score']}  |  Edit score: {r['edit_score']}",
        f"Suspicious area: {r['suspicious_area_pct']}% of image",
        f"EXIF metadata present: {r['has_exif']}",
    ]:
        c.drawString(40, y, line)
        y -= 15


    def draw(b64, x, top, label):
        im = Image.open(io.BytesIO(base64.b64decode(b64)))
        im.thumbnail((250, 250))
        c.drawString(x, top, label)
        c.drawImage(ImageReader(im), x, top - 10 - im.height, im.width, im.height)
        return im.height


    y -= 10
    height = draw(r["original_b64"], 40, y, "Original")
    draw(r["overlay_b64"], 310, y, "Suspicious regions (heatmap)")
    y -= height + 40


    c.setFont("Helvetica-Oblique", 9)
    for note in [
        "Limitations: this is an automated, probabilistic analysis performed without the original image.",
        "Results can be wrong on heavily compressed, resized or screenshot images and on new generators.",
        "A qualified human analyst must review these findings before they are used as evidence.",
    ]:
        c.drawString(40, y, note)
        y -= 13


    c.showPage()
    c.save()
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename=report_{rid[:8]}.pdf"},
    )



# ---------- Audio and video analysis ----------
def ffmpeg(*args):
    cmd = ["ffmpeg", "-v", "error", "-y", *args]
    try:
        r = subprocess.run(cmd, capture_output=True, timeout=300)
    except Exception as e:
        print("ffmpeg failed:", e)
        return False
    if r.returncode != 0:
        print("ffmpeg error:", r.stderr.decode(errors="ignore")[-500:])
    return r.returncode == 0



def score_frames(images):
    """Score all frames in batches. Each result is the average of the two models."""
    per_frame = [[] for _ in images]
    for model in (detector, video_detector):
        if model is None:
            continue
        try:
            for i, preds in enumerate(model(images, top_k=None, batch_size=8)):
                for p in preds:
                    if any(w in p["label"].lower() for w in AI_WORDS):
                        per_frame[i].append(float(p["score"]))
                        break
        except Exception as e:
            print("Detector error:", e)
    for scores in per_frame:
        print("frame scores:", scores)
    return [sum(x) / len(x) if x else None for x in per_frame]



def check_frames(path, folder):
    """Check up to MAX_FRAMES frames spread across the video."""
    try:
        r = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "default=nw=1:nk=1", path],
            capture_output=True, text=True, timeout=60)
        fps = min(4, MAX_FRAMES / float(r.stdout.strip()))
    except Exception:
        fps = 1  # some files do not report a duration
    ffmpeg("-i", path, "-vf", f"fps={fps}", "-frames:v", str(MAX_FRAMES),
           "-compression_level", "1", os.path.join(folder, "f%03d.png"))
    images = []
    for name in sorted(n for n in os.listdir(folder) if n.endswith(".png")):
        with Image.open(os.path.join(folder, name)) as im:
            images.append(im.convert("RGB"))
    if not images:
        return []
    return [(i / fps, (i + 1) / fps, s)
            for i, s in enumerate(score_frames(images)) if s is not None]



def check_audio(path, folder):
    """Check the sound in 10 second pieces, up to 10 minutes."""
    out = os.path.join(folder, "audio.wav")
    if audio_detector is None or not ffmpeg(
            "-i", path, "-vn", "-ac", "1", "-ar", "16000",
            "-t", "600", "-acodec", "pcm_s16le", out):
        return []
    with wave.open(out) as w:
        samples = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
    samples = samples.astype(np.float32) / 32768
    found = []
    for start in range(0, len(samples), 160000):
        piece = samples[start:start + 160000]
        if len(piece) < 16000:  # skip pieces under 1 second
            continue
        for p in audio_detector({"raw": piece, "sampling_rate": 16000}, top_k=None):
            if any(w in p["label"].lower() for w in AI_WORDS):
                t = start / 16000
                found.append((t, t + len(piece) / 16000, float(p["score"])))
    return found



def overall(found):
    """Average of the 3 highest scores, so one odd piece matters less."""
    if not found:
        return None
    top = sorted((s for _, _, s in found), reverse=True)[:3]
    return round(sum(top) / len(top), 3)



@app.post("/analyze-media")
def analyze_media(file: UploadFile = File(...)):
    name = (file.filename or "").lower()
    kind = (file.content_type or "").split("/")[0]
    if name.endswith(AUDIO_ENDINGS):
        kind = "audio"
    elif kind not in ("audio", "video"):
        if name.endswith(VIDEO_ENDINGS):
            kind = "video"
        else:
            raise HTTPException(400, "Please upload an audio or video file")
    if not shutil.which("ffmpeg"):
        raise HTTPException(500, "ffmpeg is not installed on the server")


    sha = hashlib.sha256()
    size = 0
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "upload")
        with open(path, "wb") as f:
            while chunk := file.file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_MEDIA:
                    raise HTTPException(413, "File must be under 500 MB")
                sha.update(chunk)
                f.write(chunk)


        try:
            frames = check_frames(path, folder) if kind == "video" else []
        except Exception as e:
            print("Frame check failed:", e)
            frames = []
        try:
            sound = check_audio(path, folder)
        except Exception as e:
            print("Audio check failed:", e)
            sound = []


    video_score, audio_score = overall(frames), overall(sound)
    scores = [s for s in (video_score, audio_score) if s is not None]
    if scores and max(scores) >= 0.65:
        verdict = "Possible signs of AI generation"
    elif kind == "video" and video_score is None:
        verdict = "Inconclusive (video frames could not be checked)"
    elif not scores:
        verdict = "Inconclusive (no check could run)"
    elif max(scores) >= 0.4:
        verdict = "Inconclusive"
    else:
        verdict = "No strong signs of AI generation"


    segments = [{"start": a, "end": b, "reason": reason}
                for found, reason in ((frames, "Picture scored as possibly AI"),
                                      (sound, "Voice scored as possibly AI"))
                for a, b, s in found if s >= 0.65]


    return {
        "sha256": sha.hexdigest(),
        "verdict": verdict,
        "video_score": video_score,
        "audio_score": audio_score,
        "edit_score": None,
        "segments": sorted(segments, key=lambda x: x["start"]),
    }