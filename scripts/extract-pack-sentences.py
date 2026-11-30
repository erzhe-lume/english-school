"""从资料包的 PDF 里抽句子，专门给「题库 128 套里没出现的词」找例句。

这些 PDF 是四六级真题与答案解析，文本层完整（少量扫描件会抽不出字，跳过即可）。
输出只保留命中目标词的句子，避免把整包 PDF 文本（几十 MB）塞进仓库。

用法：
    python scripts/extract-pack-sentences.py --words words.txt --out data/source/extracted/pack-sentences.json
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PACK = Path(r"D:\dsh-work\quark-dl\英语四六级资料合集（2026年最新）")

SPLIT_RE = re.compile(r"(?<=[.!?])\s+(?=[A-Z\"'“(])")
WORD_RE = re.compile(r"[A-Za-z][A-Za-z'’-]*")
CJK_RE = re.compile(r"[\u4e00-\u9fff]")
PAGE_NO_RE = re.compile(r"第\s*\d+\s*页\s*[,，]?\s*共\s*\d+\s*页")


def sentences_of(text: str):
    text = PAGE_NO_RE.sub(" ", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    for piece in SPLIT_RE.split(text):
        piece = piece.strip()
        if not piece or CJK_RE.search(piece):
            continue
        if not 30 <= len(piece) <= 220:
            continue
        if not re.search(r"[a-z]{3}", piece):
            continue
        yield piece


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--words", required=True, help="每行一个目标词")
    ap.add_argument("--out", required=True)
    ap.add_argument("--pack", default=str(DEFAULT_PACK))
    ap.add_argument("--limit", type=int, default=0, help="只扫前 N 份 PDF，调试用")
    args = ap.parse_args()

    targets = {
        line.strip().lower() for line in Path(args.words).read_text("utf-8").splitlines() if line.strip()
    }
    if not targets:
        print("目标词表为空", file=sys.stderr)
        return 2
    print(f"目标词 {len(targets)} 个")

    pack = Path(args.pack)
    if not pack.exists():
        print(f"资料包不存在：{pack}", file=sys.stderr)
        return 2
    pdfs = sorted(pack.rglob("*.pdf"))
    if args.limit:
        pdfs = pdfs[: args.limit]
    print(f"PDF {len(pdfs)} 份")

    # 词形：目标词本身 + 常见屈折，避免 "abide" 只认 abide 而漏掉 abiding
    def forms(word: str):
        out = {word, word + "s", word + "es", word + "ed", word + "d", word + "ing"}
        if word.endswith("y"):
            out.add(word[:-1] + "ies")
            out.add(word[:-1] + "ied")
        if word.endswith("e"):
            out.add(word[:-1] + "ing")
        return out

    lookup = {}
    for word in targets:
        for form in forms(word):
            lookup.setdefault(form, set()).add(word)

    found: dict[str, list[dict]] = {}
    scanned = 0
    for path in pdfs:
        try:
            doc = pymupdf.open(path)
        except Exception as error:  # noqa: BLE001 - 坏 PDF 直接跳过
            print(f"skip {path.name}: {error}")
            continue
        scanned += 1
        title = path.stem
        try:
            text = "\n".join(page.get_text("text") for page in doc)
        finally:
            doc.close()
        if len(text) < 400:
            continue
        for sentence in sentences_of(text):
            tokens = {token.lower().strip("'’-") for token in WORD_RE.findall(sentence)}
            hits = set()
            for token in tokens:
                hits |= lookup.get(token, set())
            for word in hits:
                bucket = found.setdefault(word, [])
                if len(bucket) >= 4:
                    continue
                if any(item["en"] == sentence for item in bucket):
                    continue
                bucket.append({"en": sentence, "source": title})
        if scanned % 50 == 0:
            print(f"  已扫 {scanned}/{len(pdfs)}，命中 {len(found)} 词")

    print(f"扫完 {scanned} 份，命中 {len(found)}/{len(targets)} 词")
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(found, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"写出 {out.relative_to(ROOT) if out.is_relative_to(ROOT) else out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
