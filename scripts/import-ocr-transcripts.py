#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
把 OCR 出来的听力原文（2025-06 两套、2026-06 第 1 套）整理成与
data/source/extracted/listening-transcripts.json 同构的条目。

输入：.tmp/ocr/<paperId>.txt（由 .tmp/ocr-transcripts.py 生成，页面之间用
      "=== PAGE BREAK ===" 分隔）
输出：data/source/extracted/listening-transcripts-ocr.json
      （只含这 3 条，由 scripts/import-extracted.mjs 合并进主文件与数据库）

为什么要有这一步：这三套的原文只存在于扫描件里，文本层是空的，只能 OCR。
OCR 结果需要清掉页脚、行内题号标记（[1]、[ 1J 这类）、修正 "W :" 这样的
空格错位，再按 Conversation / Passage / Recording 分组。
"""
from __future__ import annotations

import json
import os
import re
import sys

sys.stdout.reconfigure(encoding="utf-8")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OCR_DIR = os.path.join(ROOT, ".tmp", "ocr")
OUT = os.path.join(ROOT, "data", "source", "extracted", "listening-transcripts-ocr.json")

PAGE_BREAK = "=== PAGE BREAK ==="

# 每套的解析终点：这些标记之后就不是听力原文了
STOP_MARKERS = ("Part III", "Part III ", "Reading Comprehension", "Part IV")

GROUP_RE = re.compile(r"^(Conversation\s+(?:One|Two)|Passage\s+(?:One|Two)|Recording\s+(?:One|Two|Three))\s*$", re.I)
FOOTER_RE = re.compile(r"^(英语六级听力原文|2026年6月大学英语六级考试真题答案详解).*$")
PAGE_NO_RE = re.compile(r"第\s*\d+\s*页")
# 行内题号标记：[1] [ 1J [ 24 ] [22J 之类（OCR 把 ] 认成 J）
MARKER_RE = re.compile(r"\[\s*\d{1,2}\s*[J\]]?")
SPEAKER_RE = re.compile(r"^([MW])\s*:\s*")
SENTENCE_END = re.compile(r"[.!?]['\"”’]?$")
# 2026-06 的解析 PDF 把「原文」和「逐题解析」排在同一段里，
# 出现下列行就说明该组原文已经结束（后面是题目、选项、解析）。
ANALYSIS_START = (
    re.compile(r"^\d{1,2}\s*[.．]\s*[A-Z\"'“]"),
    re.compile(r"^Q\s*\d{1,2}\s*[.．]"),
    re.compile(r"^解析"),
    re.compile(r"^[ABCD]\s*[）)]"),
    re.compile(r"^干扰项"),
)


def normalize_lines(raw: str) -> list[str]:
    raw = raw.replace(PAGE_BREAK, "\n")
    lines: list[str] = []
    for line in raw.split("\n"):
        line = line.strip()
        if not line:
            continue
        if FOOTER_RE.match(line) or PAGE_NO_RE.search(line):
            continue
        line = MARKER_RE.sub("", line)
        # 兜底：OCR 有时只留下半个标记（"8] This week"、"o] That"），
        # 原文里不存在成对的方括号语义，直接抹掉。
        line = re.sub(r"[\[\]]", " ", line)
        line = SPEAKER_RE.sub(lambda m: f"{m.group(1)}: ", line)
        line = line.replace("“", '"').replace("”", '"')
        line = re.sub(r"\s{2,}", " ", line).strip()
        if line:
            lines.append(line)
    return lines


def split_groups(lines: list[str]) -> list[tuple[str, list[str]]]:
    groups: list[tuple[str, list[str]]] = []
    current: tuple[str, list[str]] | None = None
    stopped: set[int] = set()
    for line in lines:
        match = GROUP_RE.match(line)
        if match:
            label = re.sub(r"\s+", " ", match.group(1)).strip()
            label = " ".join(word.capitalize() if word.islower() else word for word in label.split())
            current = (label, [])
            groups.append(current)
            continue
        if any(line.startswith(marker) for marker in STOP_MARKERS):
            break
        if current is None:
            continue
        if id(current) in stopped:
            continue
        if any(pattern.match(line) for pattern in ANALYSIS_START):
            # 这一组的原文到此为止；后面的题目/选项/解析一律丢掉
            stopped.add(id(current))
            continue
        current[1].append(line)
    return groups


def build_transcript(label: str, body: list[str]) -> str:
    is_dialogue = label.lower().startswith("conversation")
    if is_dialogue:
        turns: list[str] = []
        for line in body:
            if SPEAKER_RE.match(line) or not turns:
                turns.append(line)
            else:
                # 上一句换行续写，接到同一段
                turns[-1] = f"{turns[-1]} {line}"
        return "\n\n".join(turns).strip()
    # 独白：整段合成一段（与现有 2024-06 Passage Two 的形态一致）
    return " ".join(body).strip()


def quality_problems(label: str, text: str) -> list[str]:
    problems: list[str] = []
    if len(text) < 700:
        problems.append(f"{label}: 太短（{len(text)} 字符）")
    if "PAGE BREAK" in text:
        problems.append(f"{label}: 残留分页标记")
    if re.search(r"\s{3,}", text):
        problems.append(f"{label}: 连续空白")
    if re.search(r"[\[\]]", text):
        problems.append(f"{label}: 残留方括号（可能是没清掉的题号）")
    sentences = len(re.findall(r"[.!?]", text))
    if sentences < 8:
        problems.append(f"{label}: 句末标点只有 {sentences} 个，疑似截断")
    return problems


def process(paper_id: str) -> tuple[dict, list[str]]:
    path = os.path.join(OCR_DIR, paper_id + ".txt")
    if not os.path.exists(path):
        raise SystemExit(f"缺少 OCR 结果：{path}")
    with open(path, encoding="utf-8") as handle:
        raw = handle.read()
    groups = split_groups(normalize_lines(raw))
    problems: list[str] = []
    if not groups:
        problems.append("没有识别出任何分组")
    payload_groups = []
    for label, body in groups:
        text = build_transcript(label, body)
        problems.extend(quality_problems(label, text))
        payload_groups.append({"label": label, "transcript": text})
    expected = {"Conversation One", "Conversation Two", "Passage One", "Passage Two", "Recording One", "Recording Two", "Recording Three"}
    got = {g["label"] for g in payload_groups}
    missing = expected - got
    if missing:
        problems.append(f"缺少分组：{sorted(missing)}")
    extra = got - expected
    if extra:
        problems.append(f"出现意外分组：{sorted(extra)}")
    return {"paperId": paper_id, "groups": payload_groups, "source": "ocr", "ocr": True}, problems


def main() -> int:
    papers = [arg for arg in sys.argv[1:] if not arg.startswith("-")]
    if not papers:
        papers = ["cet6-2025-06-set-01", "cet6-2025-06-set-02", "cet6-2026-06-set-01"]
    items = []
    all_problems: dict[str, list[str]] = {}
    for paper_id in papers:
        item, problems = process(paper_id)
        items.append(item)
        if problems:
            all_problems[paper_id] = problems
        total = sum(len(g["transcript"]) for g in item["groups"])
        print(f"{paper_id}: {len(item['groups'])} 组 / {total} 字符")
        for group in item["groups"]:
            print(f"    {group['label']:<18} {len(group['transcript']):>5} 字符")
    if "--check" in sys.argv:
        print("\n[check] 未写文件")
    else:
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        with open(OUT, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(items, handle, ensure_ascii=False, indent=1)
            handle.write("\n")
        print(f"\n已写入 {OUT}（{os.path.getsize(OUT)} 字节）")
    if all_problems:
        print("\n质量问题：")
        for paper_id, problems in all_problems.items():
            for problem in problems:
                print(f"  - {paper_id}: {problem}")
        return 1
    print("\n质量检查：全部通过")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
