"""Voice the promo script with Kokoro (Apache-2.0), fully offline.

    .venv\\Scripts\\python promo\\narrate.py

Writes promo/build/vo_<scene>.wav and promo/build/timing.json (seconds per scene).
"""
import json
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

HERE = Path(__file__).resolve().parent
OUT = HERE / "build"
VOICE = "af_heart"  # Kokoro's most natural English voice
SPEED = 0.96        # a touch slower than default sounds less read-aloud

SCRIPT = {
    "title": "This is Bitewing. An AI assistant, built for a small dental clinic.",
    "patient": "It starts on the patient's phone. They take a photo of the sore tooth, tick how much it hurts, and leave a number. There's no app to install.",
    "receipt": "Right away, they're told how soon to come in, and why. So a swollen jaw doesn't wait behind a routine check-up.",
    "requests": "At the clinic, every request lands in one list, the most urgent first. One tap, and you're calling the patient back.",
    "reading": "When an X-ray comes in, Bitewing reads it in a few seconds. It numbers every tooth, and marks anything that looks wrong.",
    "review": "But the dentist stays in charge. Each finding is only a suggestion. Zoom in, take a look, and confirm it, or reject it.",
    "chart": "Confirmed findings go onto the tooth chart, in the same red and blue ink dentists already use. And into a plain-language note the patient can take home.",
    "end": "Bitewing. Free, open source, and running on the clinic's own computer.",
}
PAD = {"title": 0.6, "end": 1.6}  # silence after the line, seconds; default below

if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    tts = Kokoro(str(HERE / "tts" / "kokoro-v1.0.onnx"), str(HERE / "tts" / "voices-v1.0.bin"))
    timing = {}
    for scene, text in SCRIPT.items():
        audio, rate = tts.create(text, voice=VOICE, speed=SPEED, lang="en-us")
        lead = np.zeros(int(0.35 * rate), dtype=audio.dtype)  # breath before speaking
        tail = np.zeros(int(PAD.get(scene, 0.9) * rate), dtype=audio.dtype)
        audio = np.concatenate([lead, audio, tail])
        sf.write(OUT / f"vo_{scene}.wav", audio, rate)
        timing[scene] = round(len(audio) / rate, 2)
        print(f"{scene:9s} {timing[scene]:5.2f}s  {text}")
    (OUT / "timing.json").write_text(json.dumps(timing, indent=2))
    print(f"total {sum(timing.values()):.1f}s")
