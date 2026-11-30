"""把来源仓库的「答案解析」PDF 逐页 OCR 成文本（这些 PDF 的文字层是自定义字体，抽取出来是乱码）。

用法：
  python scripts/ocr-cet46.py 六级真题/2016.06 [更多目录...]
输出：
  .tmp/cet46-ocr/<级别>/<月份>/<解析文件名>.txt
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

import pymupdf
from rapidocr_onnxruntime import RapidOCR

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / ".tmp" / "cet46-full"
OUT = ROOT / ".tmp" / "cet46-ocr"
DPI = 200


def set_no(name: str) -> int | None:
    match = re.search(r"第\s*([123一二三])\s*套", name)
    if match:
        digit = {"一": 1, "二": 2, "三": 3}.get(match.group(1))
        return digit if digit else int(match.group(1))
    match = re.search(r"_(\d)(?:_ans)?\.pdf$", name)
    return int(match.group(1)) if match else None


def ocr_pages(pdf: Path, engine: RapidOCR) -> str:
    doc = pymupdf.open(pdf)
    chunks: list[str] = []
    for index in range(doc.page_count):
        page = doc[index]
        pix = page.get_pixmap(dpi=DPI)
        result, _ = engine(pix.tobytes("png"))
        lines = [item[1] for item in (result or [])]
        chunks.append("\n".join(lines))
        print(f"    page {index + 1}/{doc.page_count}", flush=True)
    doc.close()
    return "\n=== PAGE BREAK ===\n".join(chunks)


def main(argv: list[str]) -> int:
    if not argv:
        print("用法: python scripts/ocr-cet46.py <月份目录> [更多…]", file=sys.stderr)
        print("例如: python scripts/ocr-cet46.py 六级真题/2016.06", file=sys.stderr)
        return 2

    engine = RapidOCR()
    manifest_path = OUT / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else []

    for rel in argv:
        base = SRC / rel
        if not base.exists():
            print(f"[fatal] 目录不存在: {base}", file=sys.stderr)
            return 2
        level_dir, month = base.parent.name, base.name
        answer_dir = base / "答案解析"
        pdfs = sorted(answer_dir.glob("*.pdf")) if answer_dir.exists() else []
        # 有的月份把「解析」直接放在月份目录下
        if not pdfs:
            pdfs = sorted(p for p in base.glob("*.pdf") if "解析" in p.name or "ans" in p.name.lower())
        if not pdfs:
            print(f"[warn] {rel} 没有找到解析 PDF，跳过", flush=True)
            continue
        target_dir = OUT / level_dir / month
        target_dir.mkdir(parents=True, exist_ok=True)
        for pdf in pdfs:
            out = target_dir / f"{pdf.stem}.txt"
            if out.exists() and out.stat().st_size > 2000:
                print(f"[skip] 已存在 {out.name}", flush=True)
                continue
            started = time.time()
            print(f"[ocr ] {rel} / {pdf.name}", flush=True)
            text = ocr_pages(pdf, engine)
            out.write_text(text, encoding="utf-8")
            elapsed = round(time.time() - started)
            manifest.append(
                {
                    "level": level_dir,
                    "month": month,
                    "set": set_no(pdf.name),
                    "file": pdf.name,
                    "text": str(out.relative_to(ROOT)),
                    "chars": len(text),
                    "pages": text.count("=== PAGE BREAK ===") + 1,
                    "seconds": elapsed,
                }
            )
            manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
            print(f"[done] {out.name} {len(text)} chars in {elapsed}s", flush=True)

    print(f"\n共 {len(manifest)} 份解析已 OCR，清单：{manifest_path}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
