"""Record the promo scenes from the running app, then cut them to the voiceover.

Needs: a demo server on http://127.0.0.1:8765 (see promo/README.md), promo/build/timing.json from narrate.py.
    .venv\\Scripts\\python promo\\record.py
Output: promo/bitewing-promo.mp4 (1920x1080, H.264 + AAC)
"""
import asyncio
import base64
import json
import shutil
import subprocess
import time
from pathlib import Path

import imageio_ffmpeg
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
READING_SECONDS = 2.6  # how long the X-ray "reading" sweep is on screen; the real model is faster than that on a GPU

CURSOR_JS = """() => {
  if (document.getElementById('__cur')) return;
  const c = document.createElement('div');
  c.id = '__cur';
  c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 9-6.6 1.4L16 20l-2.6 1.3-3.7-7.6L4 18z" fill="#1b1e1f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, {position:'fixed', left:'0', top:'0', zIndex:'99999', pointerEvents:'none', transform:'translate(960px, 640px)', transition:'transform 0ms'});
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
        asyncio.ensure_future(self.cdp.send("Page.screencastFrameAck", {"sessionId": p["sessionId"]}))

    async def stop(self, duration):
        await self.cdp.send("Page.stopScreencast")
        await self.cdp.detach()
        frames = [f for f in self.frames if f[0] < duration] or self.frames[:1]
        lines = []
        for i, (t, path) in enumerate(frames):
            start = 0.0 if i == 0 else t
            end = frames[i + 1][0] if i + 1 < len(frames) else duration
            lines += [f"file '{path.as_posix()}'", f"duration {max(end - start, 0.001):.4f}"]
        lines.append(f"file '{frames[-1][1].as_posix()}'")  # concat demuxer needs the last frame twice
        (self.dir / "list.txt").write_text("\n".join(lines))
        return self.dir / "list.txt"


async def cursor(page):
    await page.evaluate(CURSOR_JS)


async def move(page, x, y, ms=650):
    await page.evaluate("""([x, y, ms]) => { const c = document.getElementById('__cur');
      c.style.transition = `transform ${ms}ms cubic-bezier(.3,.7,.25,1)`; c.style.transform = `translate(${x - 4}px, ${y - 3}px)`; }""", [x, y, ms])
    await asyncio.sleep(ms / 1000 + 0.05)


async def click(page, locator, ms=650, pause=0.15):
    box = await locator.bounding_box()
    await move(page, box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, ms)
    await asyncio.sleep(pause)
    await locator.click()


async def until(t0, seconds):
    """Sleep until `seconds` after the scene started."""
    await asyncio.sleep(max(0.0, seconds - (time.monotonic() - t0)))


async def strip_frame_guards(route):
    # The app forbids being framed (good in production). The recording browser lifts that so the
    # real patient page can run inside the phone mock-up. Nothing changes in the app itself.
    if route.request.method != "GET":  # uploads pass through untouched (re-sending them would mangle the file)
        if "/studies" in route.request.url:
            await asyncio.sleep(READING_SECONDS)
        return await route.continue_()
    resp = await route.fetch()
    headers = {k: v for k, v in resp.headers.items() if k.lower() not in ("x-frame-options", "content-security-policy")}
    await route.fulfill(response=resp, headers=headers)


async def main():
    BUILD.mkdir(exist_ok=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch(channel="msedge")
        ctx = await browser.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
        await ctx.route(f"{BASE}/**", strip_frame_guards)
        page = await ctx.new_page()
        cast = Screencast(page)
        lists = {}

        async def scene(name, body):
            await cast.start(name)
            t0 = time.monotonic()
            await body(t0)
            await until(t0, TIMING[name])
            lists[name] = await cast.stop(TIMING[name])
            print(f"recorded {name} ({len(cast.frames)} frames)")

        # ---- title
        await page.goto(STAGE)
        await page.evaluate("f => setScene('title', {film: f})", XRAY.as_uri())
        await page.wait_for_timeout(200)
        await page.evaluate("() => setScene('title')")
        await scene("title", lambda t0: asyncio.sleep(0))

        # ---- patient fills the form on a phone
        await page.evaluate("src => setScene('phone', {title: 'Patients ask from their phone.', text: 'A photo, a pain score and a number to call. No app to install.', src})", f"{BASE}/")
        app = page.frame_locator("#app")
        await app.locator("#send").wait_for()
        frame = next(f for f in page.frames if f.url.startswith(BASE))
        await page.wait_for_timeout(500)
        await cursor(page)

        async def patient(t0):
            await page.evaluate("() => setScene('phone')")
            await until(t0, 1.0)
            async with page.expect_file_chooser() as chooser:  # on a phone this opens the camera
                await click(page, app.locator("input[name=photo]"), pause=0.1)
            await (await chooser.value).set_files(str(PHOTO))
            await until(t0, 2.6)
            await frame.evaluate("() => document.getElementById('pain-scale').scrollIntoView({behavior: 'smooth', block: 'center'})")
            await asyncio.sleep(0.7)
            await click(page, app.locator("#pain-scale label").nth(7), ms=500)
            await click(page, app.locator("label", has_text="Swollen face or jaw"), ms=450)
            await frame.evaluate("() => document.querySelector('[data-sec=contact]').scrollIntoView({behavior: 'smooth', block: 'start'})")
            await asyncio.sleep(0.7)
            await click(page, app.locator("input[name=name]"), ms=450, pause=0.05)
            await app.locator("input[name=name]").press_sequentially("Liza Fernandez", delay=35)
            await app.locator("input[name=phone]").click()
            await app.locator("input[name=phone]").press_sequentially("0917 555 0188", delay=30)
            await click(page, app.locator("input[name=consent]"), ms=400)
        await scene("patient", patient)

        async def receipt(t0):
            await page.evaluate("() => setScene('phone', {title: 'They know how soon to come in.', text: 'And why. Every answer comes with its reasons.'})")
            await click(page, app.locator("#send"), ms=500)
            await app.locator(".receipt").wait_for()
            await until(t0, 4.6)
            await frame.evaluate("() => window.scrollTo({top: 420, behavior: 'smooth'})")
            await move(page, 1500, 760, 900)
        await scene("receipt", receipt)

        # ---- the clinic side
        await page.goto(f"{BASE}/staff")
        await page.fill("input[name=username]", "demo")
        await page.fill("input[name=password]", "demo-password-123")
        await page.click("button[type=submit]")
        await page.click(".tab >> text=Requests")
        await page.locator(".log-table").wait_for()
        await page.wait_for_timeout(400)
        await cursor(page)

        async def requests(t0):
            await until(t0, 1.6)
            await click(page, page.locator(".log-table tbody tr").first, ms=800)
            await page.locator(".drawer").wait_for()
            await until(t0, 4.6)
            box = await page.locator(".drawer-foot .btn").first.bounding_box()
            await move(page, box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, 800)
        await scene("requests", requests)

        await page.keyboard.press("Escape")
        await page.click(".tab >> text=Patient file")
        await page.locator(".card-row", has_text="Maria Santos").click()
        await page.locator("#upload-btn").wait_for()
        await page.wait_for_timeout(500)
        await cursor(page)

        async def reading(t0):
            await until(t0, 0.8)
            async with page.expect_file_chooser() as chooser:
                await click(page, page.locator("#upload-btn"), ms=800)
            await (await chooser.value).set_files(str(XRAY))
            await page.locator("#odontogram svg").wait_for(timeout=60000)
            await move(page, 1000, 560, 1200)
        await scene("reading", reading)

        async def review(t0):
            await page.keyboard.press("j")
            await until(t0, 1.0)
            await page.keyboard.press("f")
            await until(t0, 2.8)
            await click(page, page.locator("tr.active .decide .yes"), ms=800)
            await until(t0, 4.6)
            await page.keyboard.press("j")  # next finding: the low-confidence one, which gets rejected
            await until(t0, 5.6)
            await click(page, page.locator("tr.active .decide .no"), ms=700)
            await until(t0, 7.6)
            await page.keyboard.press("0")
        await scene("review", review)

        async def chart(t0):
            await page.evaluate("() => document.querySelector('.chart-section').scrollIntoView({behavior: 'smooth', block: 'center'})")
            await until(t0, 1.4)
            tooth = page.locator(".odontogram .tooth[data-fdi='48']")
            box = await tooth.bounding_box()
            await move(page, box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, 800)
            await tooth.hover()
            await until(t0, 4.2)
            await click(page, tooth, ms=300)
            await until(t0, 6.2)
            await page.evaluate("() => document.getElementById('report-panel').scrollIntoView({behavior: 'smooth', block: 'center'})")
            await move(page, 700, 760, 900)
        await scene("chart", chart)

        # ---- end card
        await page.goto(STAGE)
        await page.evaluate("() => setScene('end')")
        await page.wait_for_timeout(100)
        await page.evaluate("() => setScene('end')")
        await scene("end", lambda t0: asyncio.sleep(0))
        await browser.close()

    # ---- cut: each scene with its voice line, then join and level the sound
    parts = []
    for name in TIMING:
        out = BUILD / f"part_{name}.mp4"
        fades = []
        if name == "title":
            fades.append("fade=t=in:st=0:d=0.6")
        if name == "end":
            fades.append(f"fade=t=out:st={TIMING[name] - 0.9:.2f}:d=0.9")
        vf = ",".join(["fps=30", "scale=1920:1080:flags=lanczos:in_range=full:out_range=tv", "format=yuv420p", *fades])
        subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(lists[name]),
                        "-i", str(BUILD / f"vo_{name}.wav"), "-vf", vf, "-af", "apad", "-t", f"{TIMING[name]:.2f}",
                        "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-c:a", "aac", "-ar", "48000", "-b:a", "192k", str(out)], check=True)
        parts.append(out)
    (BUILD / "parts.txt").write_text("\n".join(f"file '{p.as_posix()}'" for p in parts))
    joined = BUILD / "joined.mp4"
    subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(BUILD / "parts.txt"), "-c", "copy", str(joined)], check=True)
    final = HERE / "bitewing-promo.mp4"
    subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-i", str(joined), "-c:v", "copy",
                    "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(final)], check=True)
    print(f"Saved {final}")


if __name__ == "__main__":
    asyncio.run(main())
