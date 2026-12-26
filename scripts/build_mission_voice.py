"""Record the "Kylie Saves Downingtown" lines (frontend/src/epanet/mission/lines.ts) as MP3s.

The voice is Kokoro, an open-weight speech model (Apache 2.0), with its "Heart"
voice. It runs on this computer: no account or key. Run it again after changing a
line, naming the lines to redo, or none for all of them:

    pip install kokoro-onnx soundfile          (and ffmpeg on the path)
    curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
    curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
    python scripts/build_mission_voice.py <folder with those two files> [line ...]
"""

import re
import subprocess
import sys
import tempfile
from pathlib import Path

import soundfile
from kokoro_onnx import Kokoro

MISSION = Path(__file__).parent.parent / "frontend/src/epanet/mission"
VOICE = "af_heart"
SPEED = 1.0


def main() -> None:
    models = Path(sys.argv[1])
    only = sys.argv[2:]
    source = (MISSION / "lines.ts").read_text(encoding="utf-8")
    lines = dict(re.findall(r"^  (\w+): '(.+)',$", source, re.M))
    kokoro = Kokoro(str(models / "kokoro-v1.0.onnx"), str(models / "voices-v1.0.bin"))
    out = MISSION / "voice"
    out.mkdir(exist_ok=True)
    for name in only or lines:
        text = lines[name].replace("’", "'")
        print(name, kokoro.tokenizer.phonemize(text, "en-us"))
        audio, rate = kokoro.create(text, voice=VOICE, speed=SPEED, lang="en-us")
        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "line.wav"
            soundfile.write(wav, audio, rate)
            # Even loudness, one channel, small.
            subprocess.run(
                ["ffmpeg", "-v", "error", "-y", "-i", wav, "-af", "loudnorm=I=-16:TP=-1.5", "-ar", "24000", "-ac", "1", "-b:a", "48k", out / f"{name}.mp3"],
                check=True,
            )


if __name__ == "__main__":
    main()
