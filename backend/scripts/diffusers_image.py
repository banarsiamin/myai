#!/usr/bin/env python3
"""myai: ComfyUI ke bina image banana — diffusers + SDXL Turbo, Apple MPS (M4) par.

Optional fallback hai; main raasta ComfyUI hai (backend/lib/imagegen.js).
Pehli baar model download ke liye internet chahiye (~7GB), uske baad offline:
HF_HUB_OFFLINE=1 set karke chalao to network chhuega hi nahi.

Usage:
  python3 diffusers_image.py --prompt "..." --out assets/generated/x.png \
      [--width 1024] [--height 1024] [--steps 4] [--seed 42] [--model stabilityai/sdxl-turbo]
Output: ek JSON line — {"ok": true, "file": "...", ...} ya {"ok": false, "error":..., "install":...}
"""
import argparse
import json
import sys

INSTALL = ("python3 -m pip install --user torch diffusers transformers accelerate safetensors  "
           "# ek baar online; phir model cache se offline chalega. M4 16GB: SDXL Turbo fp16 theek hai, "
           "1024x1024 se upar mat jao, doosre bade apps band rakho.")


def fail(msg):
    print(json.dumps({"ok": False, "error": msg, "install": INSTALL}, ensure_ascii=False))
    return 2


def main():
    ap = argparse.ArgumentParser(description="myai diffusers SDXL Turbo (MPS) image fallback")
    ap.add_argument("--prompt", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--negative", default="cartoon, anime, distorted faces, text, watermark, blurry, low quality")
    ap.add_argument("--width", type=int, default=1024)
    ap.add_argument("--height", type=int, default=1024)
    ap.add_argument("--steps", type=int, default=4)
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--model", default="stabilityai/sdxl-turbo")
    args = ap.parse_args()

    try:
        import torch
        from diffusers import AutoPipelineForText2Image
    except ImportError as e:
        return fail(f"diffusers/torch installed nahi hai ({e.name or e}). ComfyUI wala raasta bina iske chalta hai.")

    if torch.backends.mps.is_available():
        device, dtype = "mps", torch.float16
    elif torch.cuda.is_available():
        device, dtype = "cuda", torch.float16
    else:
        device, dtype = "cpu", torch.float32  # chalega, par bahut slow — sirf emergency

    try:
        pipe = AutoPipelineForText2Image.from_pretrained(args.model, torch_dtype=dtype, variant="fp16")
        pipe = pipe.to(device)
        generator = None
        if args.seed is not None:
            generator = torch.Generator(device=device if device != "mps" else "cpu").manual_seed(args.seed)
        # SDXL Turbo distilled hai: guidance 0, 1-4 steps.
        image = pipe(prompt=args.prompt, negative_prompt=args.negative,
                     width=args.width, height=args.height,
                     num_inference_steps=max(1, min(args.steps, 8)),
                     guidance_scale=0.0, generator=generator).images[0]
        image.save(args.out)
    except Exception as e:
        return fail(f"Image nahi bani: {e}. Pehli baar model download ke liye internet chahiye; "
                    "cache ho gaya ho to HF_HUB_OFFLINE=1 se offline chalega.")
    print(json.dumps({"ok": True, "file": args.out, "device": device, "model": args.model,
                      "width": args.width, "height": args.height, "steps": args.steps,
                      "seed": args.seed, "prompt": args.prompt}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
