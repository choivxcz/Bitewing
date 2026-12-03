"""Record the promo from the running app, then mix it with the voice and music from narrate.py.

Needs a demo server on http://127.0.0.1:8765 with demo data (see promo/README.md) and promo/build/ from narrate.py.
    .venv\\Scripts\\python promo\\record.py
Output: promo/bitewing-promo.mp4 (1920x1080, H.264 + stereo AAC) and promo/poster.jpg
"""
import asyncio
import base64
import json
import shutil
import subprocess
import time
from pathlib import Path

import imageio_ffmpeg
import numpy as np
import soundfile as sf
from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
BUILD = HERE / "build"
BASE = "http://127.0.0.1:8765"
STAGE = (HERE / "stage.html").as_uri()
XRAY = ROOT / "samples" / "sample4_OPG_1083.jpg"
PHOTO = next((ROOT / "datasets" / "photo" / "images" / "val").glob("*.jpg"))
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
TIMING = json.loads((BUILD / "timing.json").read_text())
READING_SECONDS = 2.8  # the sweep stays on screen this long; the model itself is faster on a GPU

CURSOR_JS = """() => {
  if (document.getElementById('__cur')) return;
  const c = document.createElement('div');
  c.id = '__cur';
  c.innerHTML = '<svg width="30" height="30" viewBox="0 0 24 24"><path d="M4 2l15 9-6.6 1.4L16 20l-2.6 1.3-3.7-7.6L4 18z" fill="#16181d" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, {position:'fixed', left:'0', top:'0', zIndex:'99999', pointerEvents:'none', transform:'translate(1100px, 700px)', filter:'drop-shadow(0 2px 3px rgba(0,0,0,.25))'});
  document.documentElement.appendChild(c);
}"""


class Screencast:
    """Chrome's screencast at JPEG quality 92: sharper than Playwright's built-in video recorder."""

    def __init__(self, page):
        self.page = page

    async def start(self, name):
        self.dir = BUILD / "frames" / name
        shutil.rmtree(self.dir, ignore_errors=True)
        self.dir.mkdir(parents=True)
        self.frames = []
        self.cdp = await self.page.context.new_cdp_session(self.page)
        self.cdp.on("Page.screencastFrame", self._frame)
        self.t0 = time.monotonic()
        await self.cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 92, "maxWidth": 1920, "maxHeight": 1080, "everyNthFrame": 1})

    def _frame(self, p):
        path = self.dir / f"{len(self.frames):05d}.jpg"
        path.write_bytes(base64.b64decode(p["data"]))
        self.frames.append((time.monotonic() - self.t0, path))
        asyncio.ensure_future(self._ack(p["sessionId"]))

    async def _ack(self, session_id):
        try:
            await self.cdp.send("Page.screencastFrameAck", {"sessionId": session_id})
        except Exception:
            pass  # a frame that arrives after the scene ends needs no reply

    async def stop(self, duration):
        await self.cdp.send("Page.stopScreencast")
        await self.cdp.detach()
        frames = [f for f in self.frames if f[0] < duration] or self.frames[:1]
        lines = []
        for i, (t, path) in enumerate(frames):
            start = 0.0 if i == 0 else t
            end = frames[i + 1][0] if i + 1 < len(frames) else duration
            lines += [f"file '{path.as_posix()}'", f"duration {max(end - start, 0.001):.4f}"]
        lines.append(f"file '{frames[-1][1].as_posix()}'")  # the concat demuxer needs the last frame twice
        (self.dir / "list.txt").write_text("\n".join(lines))
        return self.dir / "list.txt"


async def cursor(page):
    await page.evaluate(CURSOR_JS)


async def move(page, x, y, ms=700):
    await page.evaluate("""([x, y, ms]) => { const c = document.getElementById('__cur');
      c.style.transition = `transform ${ms}ms cubic-bezier(.3,.7,.25,1)`; c.style.transform = `translate(${x - 4}px, ${y - 3}px)`; }""", [x, y, ms])
    await asyncio.sleep(ms / 1000 + 0.05)


async def point(page, locator, ms=700):
    box = await locator.bounding_box()
    await move(page, box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, ms)


async def click(page, locator, ms=700, pause=0.15):
    await point(page, locator, ms)
    await asyncio.sleep(pause)
    await locator.click()


async def until(t0, seconds):
    await asyncio.sleep(max(0.0, seconds - (time.monotonic() - t0)))


async def strip_frame_guards(route):
    # The app refuses to be framed (right for production). The recording browser lifts that so the real
    # patient page can run inside the phone mock-up. Nothing changes in the app itself.
    if route.request.method != "GET":  # uploads pass through untouched (re-sending would mangle the file)
        if "/studies" in route.request.url:
            await asyncio.sleep(READING_SECONDS)
        return await route.continue_()
    resp = await route.fetch()
    headers = {k: v for k, v in resp.headers.items() if k.lower() not in ("x-frame-options", "content-security-policy")}
    await route.fulfill(response=resp, headers=headers)


async def record():
    BUILD.mkdir(exist_ok=True)
    lists = {}
    async with async_playwright() as p:
        browser = await p.chromium.launch(channel="msedge")
        ctx = await browser.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
        await ctx.route(f"{BASE}/**", strip_frame_guards)
        page = await ctx.new_page()
        cast = Screencast(page)

        async def scene(name, body):
            await cast.start(name)
            t0 = time.monotonic()
            await body(t0)
            await until(t0, TIMING[name])
            lists[name] = await cast.stop(TIMING[name])
            print(f"recorded {name:9s} {len(cast.frames):4d} frames")

        nothing = lambda t0: asyncio.sleep(0)

        # ---- title
        await page.goto(STAGE)
        await page.evaluate("() => setScene('title')")
        await scene("title", nothing)

        # ---- the patient's phone
        await page.evaluate("src => setScene('phone', {kicker: 'For patients', title: 'Ask from your phone.', text: 'A photo, a pain score and a number to call back. No app to download.', src})", f"{BASE}/")
        app = page.frame_locator("#app")
        await app.locator(".p-dock .btn.grow").wait_for()
        frame = next(f for f in page.frames if f.url.startswith(BASE))
        await page.wait_for_timeout(600)
        await cursor(page)

        async def patient(t0):
            await page.evaluate("() => setScene('phone')")
            await until(t0, 1.4)
            async with page.expect_file_chooser() as chooser:  # on a phone this opens the camera
                await click(page, app.locator("input[type=file]"), pause=0.1)
            await (await chooser.value).set_files(str(PHOTO))
            await until(t0, 3.4)
            await click(page, app.locator(".p-dock .btn.grow"), ms=600)
            await asyncio.sleep(0.7)
            await click(page, app.locator(".pain-scale button").nth(7), ms=600)
            await click(page, app.locator("button[role=tab]", has_text="Face or jaw"), ms=550)
            await until(t0, 7.6)
            await click(page, app.locator(".p-dock .btn.grow"), ms=550)
            await asyncio.sleep(0.6)
            await click(page, app.locator("input[autocomplete=name]"), ms=450, pause=0.05)
            await app.locator("input[autocomplete=name]").press_sequentially("Liza Fernandez", delay=32)
            await app.locator("input[type=tel]").click()
            await app.locator("input[type=tel]").press_sequentially("0917 555 0188", delay=28)
            await click(page, app.locator("label.consent .switch"), ms=450)
        await scene("patient", patient)

        async def receipt(t0):
            await page.evaluate("() => setScene('phone', {kicker: 'For patients', title: 'They know how soon to come in.', text: 'And why. Every answer comes with its reasons.'})")
            await click(page, app.locator(".p-dock .btn.grow"), ms=500)
            await app.locator(".verdict").wait_for()
            await until(t0, 5.4)
            await frame.evaluate("() => window.scrollTo({top: 430, behavior: 'smooth'})")
            await move(page, 1520, 780, 900)
        await scene("receipt", receipt)

        # ---- the clinic
        await page.goto(f"{BASE}/staff")
        await page.fill("input[aria-label=Username]", "demo")
        await page.fill("input[aria-label=Password]", "demo-password-123")
        await page.click("button:has-text('Sign in')")
        await page.locator(".today-grid").wait_for()
        await page.reload()  # replay Today's entrance on camera
        await page.locator(".nav-item").first.wait_for()
        await cursor(page)

        async def today(t0):
            await until(t0, 1.6)
            await point(page, page.locator(".requests-tile .metric"), ms=900)
            await until(t0, 3.6)
            await point(page, page.locator(".review-tile .review-row").first, ms=900)
            await until(t0, 6.0)
            await point(page, page.locator(".ai-tile"), ms=900)
        await scene("today", today)

        async def requests(t0):
            await click(page, page.locator(".nav-item", has_text="Requests"), ms=700)
            await page.locator(".link-row").first.wait_for()
            await until(t0, 2.6)
            await click(page, page.locator(".link-row").first, ms=800)
            await page.locator(".detail-panel .call-card").wait_for()
            await until(t0, 5.0)
            await point(page, page.locator(".detail-panel .call-card"), ms=800)
        await scene("requests", requests)

        await page.keyboard.press("Escape")
        await page.locator(".nav-item", has_text="Patients").click()
        await page.locator(".link-row", has_text="Maria Santos").click()
        await page.locator("#upload-btn").wait_for()
        await page.wait_for_timeout(600)
        await cursor(page)

        async def reading(t0):
            await until(t0, 1.0)
            async with page.expect_file_chooser() as chooser:
                await click(page, page.locator("#upload-btn"), ms=900)
            await (await chooser.value).set_files(str(XRAY))
            await page.locator(".arch-figure").wait_for(timeout=90000)
            await move(page, 900, 520, 1200)
        await scene("reading", reading)

        async def review(t0):
            await page.keyboard.press("j")
            await until(t0, 0.9)
            await page.keyboard.press("f")
            await until(t0, 2.4)
            await click(page, page.locator("li.finding.active .decide .yes"), ms=800)
            await until(t0, 4.2)
            await page.keyboard.press("j")  # step to the low-confidence one, which gets set aside
            await until(t0, 4.9)
            await click(page, page.locator("li.finding.active .decide .no"), ms=700)
            await until(t0, 6.7)
            await page.keyboard.press("0")
        await scene("review", review)

        async def chart(t0):
            await page.evaluate("() => document.querySelector('.arch-figure').scrollIntoView({behavior: 'smooth', block: 'center'})")
            await until(t0, 1.3)
            await point(page, page.locator(".arch-tooth[aria-label^='Tooth 24']"), ms=900)
            await page.locator(".arch-tooth[aria-label^='Tooth 24']").hover()
            await until(t0, 4.3)
            await point(page, page.locator(".ring"), ms=800)
            await until(t0, 6.0)
            await page.evaluate("() => document.querySelector('.note-tile').scrollIntoView({behavior: 'smooth', block: 'center'})")
            await asyncio.sleep(0.8)
            await point(page, page.locator(".note-tile .note"), ms=900)
        await scene("chart", chart)

        async def report(t0):
            await click(page, page.locator(".nav-item", has_text="AI report"), ms=800)
            await page.locator(".rp-card").first.wait_for()
            await until(t0, 2.2)
            await click(page, page.locator(".rp-card", has_text="findings"), ms=800)
            await until(t0, 4.6)
            await point(page, page.locator(".rp-classes .rp-table"), ms=900)
            await until(t0, 7.4)
            await point(page, page.locator(".rp-plain"), ms=900)
            await until(t0, 9.6)
            await page.mouse.wheel(0, 520)  # Lenis scrolls the page smoothly to the matrix and the cut-off chart
            await asyncio.sleep(1.0)
            await point(page, page.locator(".rp-matrix"), ms=900)
        await scene("report", report)

        # ---- end card
        await page.goto(STAGE)
        await page.evaluate("() => setScene('end')")
        await scene("end", nothing)
        await browser.close()
    return lists


def ff(*args):
    subprocess.run([FFMPEG, "-y", "-loglevel", "error", *map(str, args)], check=True)


def cut(lists):
    # 1. picture: each scene at exactly its voice length, joined
    parts = []
    for name in TIMING:
        fades = (["fade=t=in:st=0:d=0.7"] if name == "title" else []) + ([f"fade=t=out:st={TIMING[name] - 1.2:.2f}:d=1.2"] if name == "end" else [])
        vf = ",".join(["fps=30", "scale=1920:1080:flags=lanczos:in_range=full:out_range=tv", "format=yuv420p", *fades])
        out = BUILD / f"part_{name}.mp4"
        ff("-f", "concat", "-safe", "0", "-i", lists[name], "-vf", vf, "-t", f"{TIMING[name]:.3f}", "-an", "-c:v", "libx264", "-preset", "slow", "-crf", "18", out)
        parts.append(out)
    (BUILD / "parts.txt").write_text("\n".join(f"file '{p.as_posix()}'" for p in parts))
    ff("-f", "concat", "-safe", "0", "-i", BUILD / "parts.txt", "-c", "copy", BUILD / "picture.mp4")

    # 2. sound: the voice placed in a small room, the music ducking under it, levelled for the web
    voice = np.concatenate([sf.read(BUILD / f"vo_{n}.wav", dtype="float32")[0] for n in TIMING])
    sf.write(BUILD / "voice.wav", voice, 48000)
    mix = (
        "[0:a]highpass=f=75,equalizer=f=190:t=q:w=1.1:g=2.5,equalizer=f=3200:t=q:w=1.4:g=1.5,equalizer=f=7500:t=q:w=2:g=-2.5,"
        "acompressor=threshold=-21dB:ratio=3:attack=6:release=140:makeup=2,aecho=0.88:0.55:23|41:0.09|0.05,pan=stereo|c0=c0|c1=c0,asplit=2[v][key];"
        "[1:a]volume=0.22,aecho=0.8:0.75:70|105:0.28|0.2,pan=stereo|c0=c0|c1=c0[m];"
        "[m][key]sidechaincompress=threshold=0.025:ratio=7:attack=30:release=450[duck];"
        "[v][duck]amix=inputs=2:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[a]"
    )
    final = HERE / "bitewing-promo.mp4"
    ff("-i", BUILD / "voice.wav", "-i", BUILD / "music.wav", "-i", BUILD / "picture.mp4", "-filter_complex", mix,
       "-map", "2:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", final)
    ff("-ss", "4.2", "-i", final, "-frames:v", "1", "-q:v", "3", HERE / "poster.jpg")
    print(f"Saved {final}")


if __name__ == "__main__":
    cut(asyncio.run(record()))
