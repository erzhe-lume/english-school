#!/usr/bin/env python3
"""把资料包里的「答案速查」整理成机器可用的答案表。

为什么单独做这一步：CET46-Resources 仓库里只有真题与解析，没有独立答案表；
解析 PDF 的文字层是自定义字体（抽出来是乱码），只能 OCR，而 OCR 出来的
「答案精析」段落既没有题号也不连续。反过来，原始资料包里 2015-2025 的
听力/选词填空/长篇阅读/仔细阅读**答案速查**是人工抄录的，格式规整，
是唯一可靠的答案来源。

产出 `data/source/extracted/answer-key.json`：

    {"papers": {"cet6-2017-06-set-01": {"1": "A", "26": "H", ...}},
     "sources": [...],
     "coverage": {"papers": 0, "answers": 0}}

用法：
    python scripts/build-answer-key.py [--check]

`--check` 只报告不写盘。资料目录可用环境变量 ANSWER_PACK 覆盖。
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]

ROOT = Path(__file__).resolve().parent.parent
PACK = Path(
    os.environ.get("ANSWER_PACK")
    or r"D:\dsh-work\quark-dl\英语四六级资料合集（2026年最新）\【2】四六级专项题汇总（听力、阅读、翻译、作文）"
)
OUT = ROOT / "data" / "source" / "extracted" / "answer-key.json"

# 六级写「2025 年 12 月第 1 套」，四级写「2025.12第1套」，两种都要认
HEADING_RE = re.compile(r"(\d{4})\s*(?:年\s*(\d{1,2})\s*月|[.．]\s*(\d{1,2})).*?第\s*(\d)\s*套")
PAIR_RE = re.compile(r"(\d{1,2})\s*[.．、]\s*([A-O])(?![A-Za-z])")

# 四个题型分册：docx 用段落，pdf 用整页文本
SOURCES = [
    ("cet6", "listening", "docx", "六级专项真题（听力、阅读、翻译、作文）/【1】六级听力真题专项真题（2015-2026.6）/2016-2025.12听力参考答案速查.docx", (1, 25)),
    ("cet6", "cloze", "pdf", "六级专项真题（听力、阅读、翻译、作文）/【2】六级阅读专项真题（2015-2026.6）/1、英语六级选词填空/六级选词填空真题2015-2025.12/2015-2025.12六级选词填空答案速查.pdf", (26, 35)),
    ("cet6", "matching", "docx", "六级专项真题（听力、阅读、翻译、作文）/【2】六级阅读专项真题（2015-2026.6）/3、英语六级长篇阅读/六级长篇阅读真题2015-2025.12/2015-2025.12六级长篇阅读答案速查.docx", (36, 45)),
    ("cet6", "reading", "docx", "六级专项真题（听力、阅读、翻译、作文）/【2】六级阅读专项真题（2015-2026.6）/2、英语六级仔细阅读/六级仔细阅读真题2015-2025.12/2015-2025.12六级仔细阅读答案速查.docx", (46, 55)),
    ("cet4", "listening", "docx", "四级专项真题（听力、阅读、翻译、作文）/【1】四级听力真题专项资料（2015-2026.6）/2016-2025.12四级听力参考答案速查.docx", (1, 25)),
    ("cet4", "cloze", "docx", "四级专项真题（听力、阅读、翻译、作文）/【2】四级阅读专项真题（2015-2026.6）/1、英语四级选词填空/四级选词填空真题2015-2025.12/四级选词填空答案速查.docx", (26, 35)),
    ("cet4", "matching", "docx", "四级专项真题（听力、阅读、翻译、作文）/【2】四级阅读专项真题（2015-2026.6）/2、英语四级长篇阅读/四级长篇阅读真题2015-2025.12/四级长篇阅读答案速查.docx", (36, 45)),
    ("cet4", "reading", "docx", "四级专项真题（听力、阅读、翻译、作文）/【2】四级阅读专项真题（2015-2026.6）/3、英语四级仔细阅读/四级仔细阅读真题2015-2025.12/四级仔细阅读答案速查.docx", (46, 55)),
]


def docx_paragraphs(path: Path) -> list[str]:
    from docx import Document

    return [paragraph.text.strip() for paragraph in Document(str(path)).paragraphs]


def pdf_text(path: Path) -> str:
    import pymupdf

    with pymupdf.open(path) as doc:
        return "\n".join(page.get_text() for page in doc)


def blocks(paragraphs: list[str]) -> list[tuple[tuple[int, int, int], str]]:
    """把「标题段 + 后续答案段」切成 (year, month, set) → 该套的整段文本。"""
    result: list[tuple[tuple[int, int, int], str]] = []
    current: tuple[int, int, int] | None = None
    buffer: list[str] = []
    for line in paragraphs:
        match = HEADING_RE.search(line)
        if match:
            if current is not None:
                result.append((current, " ".join(buffer)))
            month = int(match.group(2) or match.group(3))
            current = (int(match.group(1)), month, int(match.group(4)))
            buffer = [line[match.end() :]]
            continue
        if current is not None:
            buffer.append(line)
    if current is not None:
        result.append((current, " ".join(buffer)))
    return result


def pdf_blocks(text: str) -> list[tuple[tuple[int, int, int], str]]:
    flat = re.sub(r"\s+", " ", text)
    result: list[tuple[tuple[int, int, int], str]] = []
    marks = list(HEADING_RE.finditer(flat))
    for index, mark in enumerate(marks):
        end = marks[index + 1].start() if index + 1 < len(marks) else len(flat)
        month = int(mark.group(2) or mark.group(3))
        key = (int(mark.group(1)), month, int(mark.group(4)))
        result.append((key, flat[mark.end() : end]))
    return result


def collect() -> tuple[dict[str, dict[str, str]], list[dict], list[str]]:
    papers: dict[str, dict[str, str]] = {}
    sources: list[dict] = []
    warnings: list[str] = []

    for level, name, kind, relative, (low, high) in SOURCES:
        path = PACK / relative
        if not path.exists():
            warnings.append(f"缺少 {level}/{name} 答案表：{path}")
            continue
        raw = docx_paragraphs(path) if kind == "docx" else pdf_text(path).split("\n")
        pairs = blocks(raw) if kind == "docx" else pdf_blocks("\n".join(raw))
        kept = 0
        for (year, month, set_no), body in pairs:
            paper_id = f"{level}-{year}-{month:02d}-set-0{set_no}"
            found = {}
            for match in PAIR_RE.finditer(body):
                number = int(match.group(1))
                if low <= number <= high:
                    found[str(number)] = match.group(2)
            if not found:
                warnings.append(f"{level}/{name} {paper_id}：没解析出答案")
                continue
            papers.setdefault(paper_id, {}).update(found)
            kept += 1
        sources.append({"level": level, "kind": name, "file": relative, "sets": kept})

    return papers, sources, warnings


def main(argv: list[str]) -> int:
    check = "--check" in argv
    if not PACK.exists():
        print(f"[fatal] 资料目录不存在：{PACK}（可用环境变量 ANSWER_PACK 指定）", file=sys.stderr)
        return 2

    papers, sources, warnings = collect()
    if not papers:
        print("[fatal] 一份答案都没解析出来，拒绝覆盖已有产出", file=sys.stderr)
        return 2

    complete = [pid for pid, table in papers.items() if len(table) >= 55]
    payload = {
        "sources": sources,
        "coverage": {
            "papers": len(papers),
            "answers": sum(len(table) for table in papers.values()),
            "complete55": len(complete),
        },
        "papers": dict(sorted(papers.items())),
    }

    for warning in warnings:
        print(f"[warn] {warning}", file=sys.stderr)
    print(f"[ok] {len(papers)} 套 / {payload['coverage']['answers']} 条答案（满 55 题的 {len(complete)} 套）")
    for source in sources:
        print(f"     {source['kind']:<9} {source['sets']:>3} 套  {source['file']}")

    if check:
        print("[check] 未写入 answer-key.json")
        return 0

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"[write] {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
