#!/usr/bin/env python3
"""myai Voice Studio: Kokoro-82M offline TTS (backend/lib/voicestudio.js bulata hai).

Licence: Apache-2.0 (code + weights) — monetised use theek hai.
Hindi: naye Kokoro releases me Hindi voices hf_alpha / hm_omega (lang_code 'h')
aayi hain. VERIFY-ON-INSTALL: purane version me ye voices nahi milengi, tab ye
script saaf error dega aur JS side Piper/say fallback chala dega.
Install (ek baar online, phir offline):
  brew install espeak-ng
  pip3 install kokoro soundfile
Pehli baar weights (~330MB) download honge; uske baad HF_HUB_OFFLINE=1 chalega.

Usage:
  python3 kokoro_tts.py --text-file t.txt --out out.wav --voice hf_alpha \
      --lang-code h --speed 1.0 [--model hexgrad/Kokoro-82M] [--style "..."]
Output: ek JSON line — {"ok": true, ...} ya {"ok": false, "error":..., "install":...}
"""
import argparse
import json
import os
import sys

INSTALL = ("brew install espeak-ng && pip3 install kokoro soundfile  "
           "# ek baar online; weights ~330MB cache hone ke baad offline. "
           "Hindi voice hf_alpha/hm_omega ke liye naya kokoro version chahiye — verify-on-install.")


def fail(msg):
    print(json.dumps({"ok": False, "error": msg, "install": INSTALL}, ensure_ascii=False))
    return 2


def main():
    ap = argparse.ArgumentParser(description="myai Kokoro-82M offline TTS")
    ap.add_argument("--text", default=None)
    ap.add_argument("--text-file", default=None)
    ap.add_argument("--out", required=True)
    ap.add_argument("--voice", default="hf_alpha")
    ap.add_argument("--lang-code", default="h", help="h=Hindi, a=American EN, b=British EN")
    ap.add_argument("--speed", type=float, default=1.0)
    ap.add_argument("--model", default=os.environ.get("KOKORO_MODEL") or None)
    ap.add_argument("--style", default=None, help="Emotion/style — Kokoro support nahi karta, note hokar ignore hoga")
    args = ap.parse_args()

    text = args.text
    if args.text_file:
        with open(args.text_file, encoding="utf-8") as f:
            text = f.read()
    text = (text or "").strip()
    if not text:
        return fail("text khaali hai")

    warnings = []
    if args.style:
        warnings.append(f'Emotion/style "{args.style}" Kokoro support nahi karta — ignore hua.')

    try:
        from kokoro import KPipeline
    except ImportError as e:
        return fail(f"kokoro installed nahi hai ({e.name or e}). Piper/say fallback chalega.")
    try:
        import numpy as np
        import soundfile as sf
    except ImportError as e:
        return fail(f"numpy/soundfile missing hai ({e.name or e}) — pip3 install soundfile")

    try:
        kwargs = {"lang_code": args.lang_code}
        if args.model:
            kwargs["repo_id"] = args.model
        pipe = KPipeline(**kwargs)
    except Exception as e:
        return fail(f"Kokoro pipeline nahi bani: {e}. Pehli baar weights download ke liye internet chahiye; "
                    "cache ho gaya ho to HF_HUB_OFFLINE=1 se offline chalega.")

    try:
        chunks = []
        for _graphemes, _phonemes, audio in pipe(text, voice=args.voice, speed=args.speed):
            if audio is not None:
                chunks.append(np.asarray(audio, dtype="float32"))
        if not chunks:
            return fail(f'Kokoro ne koi audio nahi banaya (voice "{args.voice}"). '
                        "Hindi voice hai ya nahi, installed version me verify karo: "
                        "python3 -c \"from kokoro import KPipeline; print(list(KPipeline(lang_code='h').voices))\"")
        audio = np.concatenate(chunks)
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        sf.write(args.out, audio, 24000)
    except Exception as e:
        hint = ""
        if args.lang_code == "h":
            hint = (" Hindi voice (hf_alpha/hm_omega) is kokoro version me shayad nahi hai — "
                    "verify-on-install: kokoro upgrade karo ya Piper Hindi use karo.")
        return fail(f"Kokoro synthesis fail: {e}.{hint}")

    print(json.dumps({"ok": True, "file": args.out, "engine": "kokoro", "voice": args.voice,
                      "lang_code": args.lang_code, "speed": args.speed, "sample_rate": 24000,
                      "warnings": warnings}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
