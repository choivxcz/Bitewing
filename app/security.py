import hashlib
import hmac
import io
import secrets
import threading
import time
from collections import defaultdict, deque

import numpy as np
from PIL import Image, ImageOps

from . import db

SESSION_COOKIE = "bw_session"
SESSION_TTL = 8 * 3600  # one clinic shift
MAX_UPLOAD_BYTES = 15 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 30_000_000  # Pillow errors at 2x this (60 MP): blocks decompression bombs, fits 48 MP phone photos


# ---- passwords (stdlib scrypt, no extra dependency) ----

def hash_password(pw: str) -> str:
    salt = secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${h.hex()}"


def verify_password(pw: str, stored: str) -> bool:
    try:
        _, salt, h = stored.split("$")
        got = hashlib.scrypt(pw.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1, dklen=32)
    except ValueError:
        return False
    return hmac.compare_digest(got.hex(), h)


_DUMMY_HASH = hash_password(secrets.token_hex(8))


def check_login(username: str, password: str):
    with db.connect() as c:
        u = c.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
    # hash even for unknown users so response time doesn't reveal which usernames exist
    ok = verify_password(password, u["pw_hash"] if u else _DUMMY_HASH)
    return dict(u) if (u and ok) else None


# ---- sessions: random token in an httpOnly cookie, only its hash stored ----

def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    with db.connect() as c:
        c.execute("DELETE FROM sessions WHERE expires_at < ?", (db.now(),))
        c.execute("INSERT INTO sessions VALUES (?, ?, ?)", (_hash_token(token), user_id, db.now() + SESSION_TTL))
    return token


def session_user(token: str | None):
    if not token:
        return None
    with db.connect() as c:
        r = c.execute(
            "SELECT u.id, u.username, u.display_name FROM sessions s JOIN users u ON u.id = s.user_id "
            "WHERE s.token_hash = ? AND s.expires_at > ?",
            (_hash_token(token), db.now()),
        ).fetchone()
    return dict(r) if r else None


def end_session(token: str | None):
    if token:
        with db.connect() as c:
            c.execute("DELETE FROM sessions WHERE token_hash = ?", (_hash_token(token),))


# ---- rate limiting ----
# shortcut: in-memory and per-process, resets on restart; move to Redis/DB if you run several workers.

class RateLimiter:
    def __init__(self, limit: int, window_s: int):
        self.limit, self.window = limit, window_s
        self.hits = defaultdict(deque)
        self.lock = threading.Lock()

    def _trim(self, key):
        q, cutoff = self.hits[key], time.monotonic() - self.window
        while q and q[0] < cutoff:
            q.popleft()
        return q

    def blocked(self, key) -> bool:
        with self.lock:
            return len(self._trim(key)) >= self.limit

    def hit(self, key):
        with self.lock:
            self._trim(key).append(time.monotonic())

    def reset(self, key):
        with self.lock:
            self.hits.pop(key, None)


login_failures = RateLimiter(limit=5, window_s=15 * 60)
triage_submissions = RateLimiter(limit=5, window_s=60 * 60)


# ---- uploads: decode, then re-encode so nothing but pixels is kept ----

class BadImage(ValueError):
    pass


def clean_image(raw: bytes, keep_png: bool) -> tuple[Image.Image, bytes, str]:
    """Returns (image, re-encoded bytes, extension). Strips EXIF/GPS and any trailing payload."""
    if len(raw) > MAX_UPLOAD_BYTES:
        raise BadImage("The image is larger than 15 MB.")
    try:
        img = Image.open(io.BytesIO(raw))
        if img.format not in ("PNG", "JPEG", "WEBP"):
            raise BadImage("Upload a PNG, JPEG or WebP image.")
        img.load()
    except Image.DecompressionBombError:
        raise BadImage("The image is too large to process.")
    except BadImage:
        raise
    except Exception:
        raise BadImage("The file is not a readable image.")
    img = ImageOps.exif_transpose(img)  # phone photos: apply rotation before metadata is dropped
    if img.mode.startswith("I"):  # 16-bit X-ray exports: stretch to 8-bit instead of clipping
        a = np.asarray(img, dtype=np.float32)
        a = (a - a.min()) / max(float(np.ptp(a)), 1.0) * 255
        img = Image.fromarray(a.astype(np.uint8))
    img = img.convert("L" if keep_png and img.mode == "L" else "RGB")
    out = io.BytesIO()
    if keep_png:
        img.save(out, "PNG")  # X-rays stay lossless
        return img, out.getvalue(), "png"
    img.save(out, "JPEG", quality=90)
    return img, out.getvalue(), "jpg"


def store_image(data: bytes, ext: str) -> str:
    name = f"{secrets.token_hex(16)}.{ext}"
    (db.IMAGE_DIR / name).write_bytes(data)
    return name
