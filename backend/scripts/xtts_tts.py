#!/usr/bin/env python3
"""myai Voice Studio: XTTS-v2 + F5-TTS offline TTS/cloning (voicestudio.js bulata hai).

⚠️ LICENCE CAUTION — dono NON-COMMERCIAL hain:
  XTTS-v2 model: Coqui Public Model License (CPML), non-commercial.
  F5-TTS weights: CC-BY-NC 4.0, non-commercial (code MIT hai).
Monetised channel par inka output mat lagao — sirf personal test/experiment.
Monetised ke liye Piper (default) ya Kokoro (Apache-2.0) use karo.

Cloning sirf Amin ki APNI awaaz ki — JS side consent + attestation enforce
karta hai, ye script sirf di gayi sample file use karta hai.

Install (ek baar online, phir offline):
  pip3 install coqui-tts        # XTTS; import module "TTS", model ~1.8GB
  export COQUI_TOS_AGREED=1     # CPML shartein padhkar hi
  pip3 install f5-tts           # F5; import module "f5_tts", checkpoint ~1.2GB
M4 16GB: RAM ~3-4GB lagegi, doosre bade apps band rakho. MPS mile to use hoga,
warna CPU (slow).

Usage:
  python3 xtts_tts.py --engine xtts --text-file t.txt --out out.wav \
      --language hi --speaker-wav meri-awaaz.wav [--speaker "Claribel Dervla"]
  python3 xtts_tts.py --engine f5tts --text-file t.txt --out out.wav \
      --speaker-wav meri-awaaz.wav --ref-text "sample me bola gaya exact text"
Output: ek JSON line — {"ok": true, ...} ya {"ok": false, "error":..., "install":...}
"""
import argparse
import json
import os
import sys

INSTALL_XTTS = ("pip3 install coqui-tts && export COQUI_TOS_AGREED=1  "
                "# CPML non-commercial shartein padhkar hi; model ~1.8GB pehli baar download, phir offline.")
INSTALL_F5 = ("pip3 install f5-tts  # weights CC-BY-NC non-commercial; "
              "checkpoint pehli baar download, phir offline. Hindi ke liye alag checkpoint F5_MODEL se do.")

LICENCE_WARNING = {
    "xtts": "XTTS-v2 CPML non-commercial hai — monetised channel par ye audio mat lagao.",
    "f5tts": "F5-TTS weights CC-BY-NC non-commercial hain — monetised channel par ye audio mat lagao.",
}


def fail(msg, engine):
    install = INSTALL_XTTS if engine == "xtts" else INSTALL_F5
    print(json.dumps({"ok": False, "error": msg, "install": install}, ensure_ascii=False))
    return 2


def pick_device():
    try:
        import torch
        if torch.cuda.is_available():
            return "cuda"
        if torch.backends.mps.is_available():
            return "mps"
    except Exception:
        pass
    return "cpu"


def run_xtts(args, text, warnings):
    try:
        from TTS.api import TTS
    except ImportError as e:
        return fail(f"TTS (coqui-tts) installed nahi hai ({e.name or e}). Piper/say fallback chalega.", "xtts")
    model = args.model or os.environ.get("XTTS_MODEL") \
        or "tts_models/multilingual/multi-dataset/xtts_v2"
    device = pick_device()
    try:
        tts = TTS(model).to(device)
    except Exception as e:
        return fail(f"XTTS model load nahi hua: {e}. Pehli baar download ke liye internet + "
                    "COQUI_TOS_AGREED=1 (CPML) chahiye; cache ke baad offline chalega.", "xtts")
    kwargs = {"text": text, "language": args.language, "file_path": args.out,
              "speed": args.speed}
    if args.speaker_wav:
        kwargs["speaker_wav"] = args.speaker_wav
    elif args.speaker:
        kwargs["speaker"] = args.speaker
    else:
        return fail("XTTS ko --speaker-wav (clone) ya --speaker (built-in) chahiye.", "xtts")
    try:
        tts.tts_to_file(**kwargs)
    except TypeError:
        # Purane TTS version me speed kwarg nahi hota — bina speed ke retry.
        kwargs.pop("speed", None)
        warnings.append("Is TTS version me speed control nahi mila — speed ignore hui.")
        try:
            tts.tts_to_file(**kwargs)
        except Exception as e:
            return fail(f"XTTS synthesis fail: {e}", "xtts")
    except Exception as e:
        return fail(f"XTTS synthesis fail: {e}", "xtts")
    print(json.dumps({"ok": True, "file": args.out, "engine": "xtts", "device": device,
                      "language": args.language, "speaker": args.speaker,
                      "cloned": bool(args.speaker_wav), "warnings": warnings},
                     ensure_ascii=False))
    return 0


def run_f5(args, text, warnings):
    try:
        from f5_tts.api import F5TTS
    except ImportError as e:
        return fail(f"f5_tts installed nahi hai ({e.name or e}). Piper/say fallback chalega.", "f5tts")
    if not args.speaker_wav:
        return fail("F5-TTS ko --speaker-wav (apni awaaz ka reference sample) chahiye.", "f5tts")
    if not args.ref_text:
        return fail("F5-TTS ko --ref-text chahiye — sample me bola gaya exact text.", "f5tts")
    if args.language == "hi" and not (args.model or os.environ.get("F5_MODEL")):
        warnings.append("Base F5-TTS EN/ZH hai — Hindi text ka uchcharan bigad sakta hai. "
                        "Hindi checkpoint ho to F5_MODEL se do.")
    try:
        kwargs = {}
        model = args.model or os.environ.get("F5_MODEL")
        if model:
            kwargs["ckpt_file"] = model
        f5 = F5TTS(**kwargs)
        f5.infer(ref_file=args.speaker_wav, ref_text=args.ref_text, gen_text=text,
                 file_wave=args.out, speed=args.speed)
    except Exception as e:
        return fail(f"F5-TTS synthesis fail: {e}. Pehli baar checkpoint download ke liye internet chahiye; "
                    "cache ke baad offline chalega.", "f5tts")
    print(json.dumps({"ok": True, "file": args.out, "engine": "f5tts",
                      "language": args.language, "cloned": True, "warnings": warnings},
                     ensure_ascii=False))
    return 0


def main():
    ap = argparse.ArgumentParser(description="myai XTTS-v2 / F5-TTS offline TTS (non-commercial caution)")
    ap.add_argument("--engine", choices=["xtts", "f5tts"], default="xtts")
    ap.add_argument("--text", default=None)
    ap.add_argument("--text-file", default=None)
    ap.add_argument("--out", required=True)
    ap.add_argument("--language", default="hi")
    ap.add_argument("--speaker", default=None, help="XTTS built-in speaker naam")
    ap.add_argument("--speaker-wav", default=None, help="Clone ke liye apni awaaz ka sample")
    ap.add_argument("--ref-text", default=None, help="F5 ke liye sample ka exact text")
    ap.add_argument("--speed", type=float, default=1.0)
    ap.add_argument("--model", default=None)
    ap.add_argument("--style", default=None,
                    help="Emotion/style — XTTS/F5 seedha support nahi karte, note hokar ignore hoga")
    args = ap.parse_args()

    text = args.text
    if args.text_file:
        with open(args.text_file, encoding="utf-8") as f:
            text = f.read()
    text = (text or "").strip()
    if not text:
        return fail("text khaali hai", args.engine)
    if args.speaker_wav and not os.path.exists(args.speaker_wav):
        return fail(f"speaker sample nahi mila: {args.speaker_wav}", args.engine)

    warnings = [LICENCE_WARNING[args.engine]]
    if args.style:
        warnings.append(f'Emotion/style "{args.style}" {args.engine} seedha support nahi karta — '
                        "ignore hua; sample ki tone hi clone hoti hai.")
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    if args.engine == "xtts":
        return run_xtts(args, text, warnings)
    return run_f5(args, text, warnings)


if __name__ == "__main__":
    sys.exit(main())
