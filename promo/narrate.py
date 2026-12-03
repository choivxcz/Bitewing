"""Voice the Bitewing promo, write its captions, and compose its music bed. Fully offline.

    .venv\\Scripts\\python promo\\narrate.py          # synthesized voice (Kokoro, Apache-2.0)
    .venv\\Scripts\\python promo\\narrate.py --own    # your own recordings: promo/voice/<scene>.wav

To use a real human voice, record each scene's line from SCRIPT below as promo/voice/<scene>.wav
(any sample rate, mono or stereo), run with --own, then run record.py. Scene lengths follow the recordings.

Writes promo/build/: vo_<scene>.wav, timing.json, captions.en.vtt, music.wav
"""
import json
import random
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

HERE = Path(__file__).resolve().parent
OUT = HERE / "build"
RATE = 48000

SCRIPT = {
    "title": "Meet Bitewing. It helps a small dental clinic look after people, from their first message all the way to the X-ray.",
    "patient": "It starts on the patient's phone. A quick photo of the sore tooth, how much it hurts, and a number to call back. That's it. No app to download.",
    "receipt": "Right away, they find out how soon to come in, and why. So someone with a swollen jaw isn't stuck waiting behind a routine check-up.",
    "today": "At the clinic, the day starts here. Who's waiting for a call, which X-rays still need a look, and how far to trust the AI.",
    "requests": "Requests are sorted by urgency. Open one, and you're a single tap away from calling them back.",
    "reading": "Drop in a panoramic X-ray, and Bitewing reads it in a couple of seconds. Every tooth gets numbered, and anything unusual is marked.",
    "review": "But the dentist still makes every call. Zoom in, check the finding, and confirm it, or set it aside.",
    "chart": "Confirmed findings fill in the tooth chart, and the ring shows how much is left to review. The patient gets a plain-language note to take home.",
    "report": "And the AI shows its homework. Every model is scored on X-rays it never trained on, finding by finding, so the dentist knows where to trust it, and where to look twice.",
    "end": "Bitewing. Free, open source, and it runs on the clinic's own computer.",
}
LEAD = 0.45                     # quiet before each scene's first word
TAIL = {"title": 0.9, "end": 2.4}  # quiet after the last word; default below
DEFAULT_TAIL = 1.0


def sentences(text):
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]


def resample(audio, src, dst=RATE):
    if src == dst:
        return audio.astype(np.float32)
    n = int(len(audio) * dst / src)
    return np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio).astype(np.float32)


def synthesize():
    from kokoro_onnx import Kokoro
    tts = Kokoro(str(HERE / "tts" / "kokoro-v1.0.onnx"), str(HERE / "tts" / "voices-v1.0.bin"))
    # a blend of Kokoro's two warmest voices sounds less like a stock preset than either alone
    voice = 0.75 * tts.get_voice_style("af_heart") + 0.25 * tts.get_voice_style("af_bella")
    rng = random.Random(7)  # same small variations every run
    scenes = {}
    for scene, text in SCRIPT.items():
        parts, cues, t = [np.zeros(int(LEAD * RATE), np.float32)], [], LEAD
        for i, sentence in enumerate(sentences(text)):
            # people don't read every sentence at one speed, and they breathe between them
            audio, rate = tts.create(sentence, voice=voice, speed=rng.uniform(0.93, 0.99), lang="en-us")
            audio = resample(audio, rate)
            parts.append(audio)
            cues.append((t, t + len(audio) / RATE, sentence))
            t += len(audio) / RATE
            if i < len(sentences(text)) - 1:
                gap = rng.uniform(0.32, 0.5) if not sentence.endswith(",") else 0.2
                parts.append(np.zeros(int(gap * RATE), np.float32))
                t += gap
        parts.append(np.zeros(int(TAIL.get(scene, DEFAULT_TAIL) * RATE), np.float32))
        scenes[scene] = (np.concatenate(parts), cues)
        print(f"{scene:9s} {len(scenes[scene][0]) / RATE:5.2f}s")
    return scenes


def own_recordings():
    scenes = {}
    for scene, text in SCRIPT.items():
        path = HERE / "voice" / f"{scene}.wav"
        if not path.exists():
            sys.exit(f"Missing {path}. Record every scene, or run without --own.")
        audio, rate = sf.read(path, dtype="float32", always_2d=True)
        audio = resample(audio.mean(axis=1), rate)
        peak = np.abs(audio).max() or 1.0
        audio = audio / peak * 0.8
        lead, tail = np.zeros(int(LEAD * RATE), np.float32), np.zeros(int(TAIL.get(scene, DEFAULT_TAIL) * RATE), np.float32)
        spoken = len(audio) / RATE
        # without word timings, captions split the line by sentence length
        lines, cues, t = sentences(text), [], LEAD
        total = sum(len(s) for s in lines)
        for s in lines:
            d = spoken * len(s) / total
            cues.append((t, t + d, s))
            t += d
        scenes[scene] = (np.concatenate([lead, audio, tail]), cues)
    return scenes


def music_bed(seconds):
    """An original, quiet electric-piano and pad progression, so the promo needs no licensed track."""
    n = int(seconds * RATE)
    out = np.zeros(n, np.float64)
    t_all = np.arange(n) / RATE
    hz = lambda m: 440.0 * 2 ** ((m - 69) / 12)  # MIDI note to frequency
    chords = [[50, 54, 57, 61, 64], [47, 50, 54, 57, 62], [43, 47, 50, 54, 59], [45, 52, 57, 61, 64]]  # Dmaj9, Bm7, Gmaj7, A
    bar = 4.0
    rng = np.random.default_rng(3)
    for b, start in enumerate(np.arange(0, seconds, bar)):
        chord = chords[b % len(chords)]
        for j, note in enumerate(chord):  # gently strummed, like a pianist's hand
            onset = start + j * 0.045 + rng.uniform(0, 0.012)
            i0 = int(onset * RATE)
            if i0 >= n:
                continue
            length = min(n - i0, int(bar * 1.6 * RATE))
            t = np.arange(length) / RATE
            f = hz(note)
            tone = np.zeros(length)
            for k, amp in enumerate([1.0, 0.42, 0.18, 0.07], start=1):
                tone += amp * np.exp(-t / (2.4 / k ** 0.7)) * (np.sin(2 * np.pi * f * k * t) + np.sin(2 * np.pi * f * k * 1.0015 * t)) / 2
            tone *= np.minimum(1, t / 0.008) * (0.55 if j else 0.7)
            out[i0:i0 + length] += tone
        # a soft pad underneath: root and fifth, slow swell
        i0, length = int(start * RATE), min(n - int(start * RATE), int((bar + 1.2) * RATE))
        t = np.arange(length) / RATE
        swell = np.sin(np.pi * np.clip(t / (bar + 1.2), 0, 1)) ** 1.5
        for note, amp in [(chord[0] + 12, 0.16), (chord[2] + 12, 0.1)]:
            out[i0:i0 + length] += amp * swell * np.sin(2 * np.pi * hz(note) * t)
        # one high, quiet chord tone on the second beat
        i0 = int((start + 1.0) * RATE)
        if i0 < n:
            length = min(n - i0, int(2.5 * RATE))
            t = np.arange(length) / RATE
            out[i0:i0 + length] += 0.16 * np.exp(-t / 1.1) * np.minimum(1, t / 0.01) * np.sin(2 * np.pi * hz(chord[3] + 24) * t)
    alpha = 0.18  # one-pole low-pass: takes the edge off
    for i in range(1, n):
        out[i] = out[i - 1] + alpha * (out[i] - out[i - 1])
    out *= 0.5 / (np.abs(out).max() or 1)
    fade_in, fade_out = int(1.5 * RATE), int(3.0 * RATE)
    out[:fade_in] *= np.linspace(0, 1, fade_in)
    out[-fade_out:] *= np.linspace(1, 0, fade_out)
    return out.astype(np.float32)


def vtt_time(s):
    m, sec = divmod(s, 60)
    return f"00:{int(m):02d}:{sec:06.3f}"


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    scenes = own_recordings() if "--own" in sys.argv else synthesize()
    timing, vtt, offset = {}, ["WEBVTT", ""], 0.0
    for scene, (audio, cues) in scenes.items():
        sf.write(OUT / f"vo_{scene}.wav", audio, RATE)
        timing[scene] = round(len(audio) / RATE, 3)
        for a, b, line in cues:
            vtt += [str((len(vtt) - 2) // 4 + 1), f"{vtt_time(offset + a)} --> {vtt_time(offset + b)}", line, ""]
        offset += timing[scene]
    (OUT / "timing.json").write_text(json.dumps(timing, indent=2))
    (OUT / "captions.en.vtt").write_text("\n".join(vtt), encoding="utf-8")
    sf.write(OUT / "music.wav", music_bed(offset), RATE)
    print(f"total {offset:.1f}s, {sum(len(c) for _, c in scenes.values())} caption lines")
