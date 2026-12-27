#!/usr/bin/env python3
"""myai: PDF se text nikalo (offline, koi paid API nahi).

Usage:  python3 pdf_text.py <file.pdf>
Output: hamesha ek JSON line stdout par —
        {"ok": true,  "text": "...", "pages": N, "engine": "pypdf"}
        {"ok": false, "error": "...", "install": "python3 -m pip install --user pypdf"}
Exit code ok=0, fail=2 (Node dono haal me stdout JSON parse karta hai).
"""
import json
import sys

INSTALL = "python3 -m pip install --user pypdf   # ek baar online; uske baad PDF hamesha offline chalega"


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "PDF path zaroori hai: pdf_text.py <file.pdf>", "install": INSTALL}))
        return 2
    path = sys.argv[1]
    reader_cls, engine = None, None
    try:
        from pypdf import PdfReader
        reader_cls, engine = PdfReader, "pypdf"
    except ImportError:
        try:
            from PyPDF2 import PdfReader
            reader_cls, engine = PdfReader, "PyPDF2"
        except ImportError:
            print(json.dumps({
                "ok": False,
                "error": "pypdf/PyPDF2 installed nahi hai, isliye PDF padh nahi sakte. TXT/MD bina iske chalte hain.",
                "install": INSTALL,
            }))
            return 2
    try:
        reader = reader_cls(path)
        pages = []
        for i, page in enumerate(reader.pages):
            try:
                pages.append(page.extract_text() or "")
            except Exception:
                pages.append("")
        text = "\n\n".join(p.strip() for p in pages if p.strip())
        if not text:
            print(json.dumps({"ok": False, "engine": engine, "pages": len(pages),
                              "error": "PDF me text nahi mila (scanned/image PDF ho sakta hai — OCR alag phase hai)."}))
            return 2
        print(json.dumps({"ok": True, "text": text, "pages": len(pages), "engine": engine}, ensure_ascii=False))
        return 0
    except Exception as e:  # corrupt/encrypted PDF etc.
        print(json.dumps({"ok": False, "engine": engine, "error": f"PDF padhne me error: {e}"}))
        return 2


if __name__ == "__main__":
    sys.exit(main())
