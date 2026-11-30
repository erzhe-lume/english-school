#!/usr/bin/env python3
"""从资料包的「阅读专项」里抽选词填空与长篇阅读，补齐题库缺的两节。

来源（两套命名风格都要吃）：
  六级：…/六级阅读专项真题/1、英语六级选词填空/…/按年份分/2016.06六级选词填空真题.pdf   ← 一个文件 1–3 套，按标题切
        …/3、英语六级长篇阅读/2016年12月大学英语六级长篇阅读第1套.pdf                ← 一套一文件
  四级：…/四级阅读专项真题/1、英语四级选词填空/…/2016年12月大学英语四级选词填空真题第1套.pdf
        …/2、英语四级长篇阅读/2016年12月大学英语四级长篇阅读第1套.pdf

产出（纯标准库 + pymupdf）：
  data/source/extracted/reading-extras.json   [{level,year,month,set,kind,passage,bank,…}]
  .tmp/reading-extras-report.json             逐条 coverage 与问题

约定：
  · 只收 2016 年及以后的场次（更早的太旧，用户明确不要）。
  · 答案不在这里抽——答案统一由 data/source/extracted/answer-key.json 提供，
    本脚本只负责「题面」：空格段落、词库、匹配段落与陈述句。
  · 拿不到的字段留空，不编造。
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parent.parent
PACK = Path(r"D:\dsh-work\quark-dl\英语四六级资料合集（2026年最新）\【2】四六级专项题汇总（听力、阅读、翻译、作文）")
OUT = ROOT / "data" / "source" / "extracted" / "reading-extras.json"
REPORT = ROOT / ".tmp" / "reading-extras-report.json"
MIN_YEAR = 2016

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

MONTH_RE = re.compile(r"(20\d{2})\s*[.年]\s*(\d{1,2})\s*月?")
SET_RE = re.compile(r"第\s*(\d)\s*套")
HEADING_CLOZE = re.compile(r"(20\d{2})\s*年\s*(\d{1,2})\s*月.*?选词填空\s*第?\s*(\d)\s*套")
HEADING_MATCH = re.compile(r"(20\d{2})\s*年\s*(\d{1,2})\s*月.*?长篇阅读\s*第?\s*(\d)\s*套")
BANK_SCAN = re.compile(r"([A-O])\s*[)）.．、]\s*([A-Za-z][A-Za-z'\-]*)")
PARA_SCAN = re.compile(r"(?:^|\s)([A-O])\s*[)）]\s*")
STATEMENT_RE = re.compile(r"^(3[6-9]|4[0-5])\s*[.．、]?\s+(.{12,})$")


def pdf_text(path: Path) -> str:
    with pymupdf.open(path) as doc:
        return "\n".join(page.get_text() for page in doc)


def repair_digits(text: str) -> str:
    """把 OCR/排版拆开的空格号合回去：'2 6' → '26'，'3 5' → '35'。"""
    return re.sub(r"(?<!\d)([23])\s+(\d)(?!\d)", r"\1\2", text)


def clean_lines(text: str) -> list[str]:
    lines = []
    for raw in text.splitlines():
        line = raw.replace("\u3000", " ").strip()
        if not line:
            continue
        if re.fullmatch(r"第?\s*\d+\s*页.*", line):
            continue
        lines.append(line)
    return lines


def extract_bank(lines: list[str]) -> list[dict]:
    """词库可能在结尾、也可能两栏一行两个，按 A–O 收 15 个。"""
    found: dict[str, str] = {}
    for line in lines:
        for match in BANK_SCAN.finditer(line):
            letter, word = match.group(1), match.group(2)
            if letter not in found and word.lower() not in {"a", "an", "the"}:
                found[letter] = word
    if len(found) < 10:
        return []
    return [{"id": letter, "text": found[letter]} for letter in sorted(found)]


def split_passage_and_bank(lines: list[str]) -> tuple[str, list[dict]]:
    """词库一般整段在末尾；从第一次出现「连续两个 A)/B) 词条」的位置起算词库区。"""
    bank_start = None
    for index, line in enumerate(lines):
        hits = BANK_SCAN.findall(line)
        if len(hits) >= 2 and BANK_SCAN.match(line.strip()):
            bank_start = index
            break
        if re.search(r"Word\s*Bank|词库|备选词", line, re.I):
            bank_start = index
            break
        if len(hits) == 1 and BANK_SCAN.match(line.strip()):
            bank_start = index
            break
    if bank_start is None:
        return "", []
    passage_lines = lines[:bank_start]
    bank = extract_bank(lines[bank_start:])
    passage = "\n".join(passage_lines)
    passage = re.sub(r"[ \t]+", " ", passage)
    passage = re.sub(r"\n{3,}", "\n\n", passage)
    return passage.strip(), bank


def cloze_sets_from_text(text: str, level: str, fallback_name: str) -> list[dict]:
    """一个 PDF 里可能有 1–3 套，按「YYYY年MM月…选词填空第N套」切。"""
    lines = clean_lines(repair_digits(text))
    heads = [(i, HEADING_CLOZE.search(line)) for i, line in enumerate(lines)]
    heads = [(i, m) for i, m in heads if m]
    results: list[dict] = []
    if not heads:
        # 四级那种「一套一文件」，标题在文件名里
        name_match = MONTH_RE.search(fallback_name)
        set_match = SET_RE.search(fallback_name)
        if not name_match or not set_match:
            return results
        passage, bank = split_passage_and_bank(lines)
        results.append(
            {
                "level": level,
                "year": int(name_match.group(1)),
                "month": int(name_match.group(2)),
                "set": int(set_match.group(1)),
                "kind": "cloze",
                "passage": passage,
                "bank": bank,
                "source": fallback_name,
            }
        )
        return results
    for order, (start, match) in enumerate(heads):
        end = heads[order + 1][0] if order + 1 < len(heads) else len(lines)
        block = lines[start + 1 : end]
        passage, bank = split_passage_and_bank(block)
        results.append(
            {
                "level": level,
                "year": int(match.group(1)),
                "month": int(match.group(2)),
                "set": int(match.group(3)),
                "kind": "cloze",
                "passage": passage,
                "bank": bank,
                "source": fallback_name,
            }
        )
    return results


def matching_set_from_text(lines: list[str], level: str, year: int, month: int, set_no: int, filename: str) -> dict | None:
    # 第一行是标题（有时是 "YYYY年MM月…第N套"），其后一行是文章标题
    body = [line for line in lines if not HEADING_CLOZE.search(line) and not HEADING_MATCH.search(line)]
    intro = ""
    for index, line in enumerate(body[:3]):
        if re.search(r"选词填空|长篇阅读|Part|Section|^\d+$", line):
            continue
        if 8 <= len(line) <= 140:
            intro = line
            body = body[index + 1 :]
            break
    paragraphs: list[dict] = []
    statements: list[dict] = []
    para_lines: list[str] = []
    for line in body:
        statement = STATEMENT_RE.match(line)
        if statement:
            statements.append({"no": int(statement.group(1)), "text": statement.group(2).strip()})
            continue
        para_lines.append(line)
    joined = "\n".join(para_lines)
    marks = list(PARA_SCAN.finditer(" " + joined))
    if marks:
        for order, mark in enumerate(marks):
            letter = mark.group(1)
            end = marks[order + 1].start() if order + 1 < len(marks) else len(joined)
            chunk = joined[mark.end() : end]
            chunk = re.sub(r"[ \t]+", " ", chunk.replace("\n", " ")).strip(" —-")
            if chunk:
                paragraphs.append({"id": letter, "text": chunk})
    # 陈述句可能在段落之前，段落之前的部分再扫一遍
    if len(statements) < 5:
        pre = joined[: marks[0].start()] if marks else joined
        for line in pre.splitlines():
            statement = STATEMENT_RE.match(line.strip())
            if statement and all(item["no"] != int(statement.group(1)) for item in statements):
                statements.append({"no": int(statement.group(1)), "text": statement.group(2).strip()})
    statements.sort(key=lambda item: item["no"])
    return {
        "level": level,
        "year": year,
        "month": month,
        "set": set_no,
        "kind": "matching",
        "intro": intro,
        "paragraphs": paragraphs,
        "statements": statements,
        "source": filename,
    }


def collect() -> list[dict]:
    entries: list[dict] = []
    for path in sorted(PACK.rglob("*.pdf")):
        name = path.name
        if re.search(r"速查|答案|解析", name):
            continue
        # 注意「四六级」里含「六级」，所以必须先用「四级」判定
        level = "cet4" if "四级" in str(path) else "cet6"
        try:
            text = pdf_text(path)
        except Exception as error:  # noqa: BLE001 - 源文件损坏不应中断整批
            print(f"[warn] 打不开 {name}: {error}")
            continue
        if "选词填空" in name and "真题" in name:
            entries.extend(cloze_sets_from_text(text, level, name))
        elif "长篇阅读" in name:
            lines = clean_lines(repair_digits(text))
            heads = [(i, HEADING_MATCH.search(line)) for i, line in enumerate(lines)]
            heads = [(i, m) for i, m in heads if m]
            if heads:
                for order, (start, match) in enumerate(heads):
                    end = heads[order + 1][0] if order + 1 < len(heads) else len(lines)
                    entry = matching_set_from_text(
                        lines[start:end], level, int(match.group(1)), int(match.group(2)), int(match.group(3)), name
                    )
                    if entry:
                        entries.append(entry)
            else:
                name_match = MONTH_RE.search(name)
                set_match = SET_RE.search(name)
                if name_match and set_match:
                    entry = matching_set_from_text(
                        lines, level, int(name_match.group(1)), int(name_match.group(2)), int(set_match.group(1)), name
                    )
                    if entry:
                        entries.append(entry)
    return entries


def main() -> int:
    raw = [entry for entry in collect() if entry["year"] >= MIN_YEAR]
    # 同一 (级别, 年月, 套, 类型) 常被「真题合集」「按年份分」各印一遍，只留内容最全的一份
    best: dict[tuple, dict] = {}
    for entry in raw:
        key = (entry["level"], entry["year"], entry["month"], entry["set"], entry["kind"])
        weight = len(entry["passage"]) + len(entry["bank"]) * 40 if entry["kind"] == "cloze" else len(entry["paragraphs"]) * 40 + len(entry["statements"])
        previous = best.get(key)
        if previous is None or weight > previous[0]:
            best[key] = (weight, entry)
    entries = [entry for _weight, entry in best.values()]
    entries.sort(key=lambda item: (item["level"], item["year"], item["month"], item["set"], item["kind"]))
    print(f"去重：{len(raw)} → {len(entries)}")
    problems = []
    for entry in entries:
        if entry["kind"] == "cloze":
            if len(entry["bank"]) < 10:
                problems.append(f"{entry['level']} {entry['year']}-{entry['month']:02d} set{entry['set']} 词库只有 {len(entry['bank'])} 个")
            if len(entry["passage"]) < 400:
                problems.append(f"{entry['level']} {entry['year']}-{entry['month']:02d} set{entry['set']} 正文只有 {len(entry['passage'])} 字符")
        else:
            if len(entry["paragraphs"]) < 10:
                problems.append(f"{entry['level']} {entry['year']}-{entry['month']:02d} set{entry['set']} 段落只有 {len(entry['paragraphs'])} 段")
            if len(entry["statements"]) < 10:
                problems.append(f"{entry['level']} {entry['year']}-{entry['month']:02d} set{entry['set']} 陈述只有 {len(entry['statements'])} 条")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(entries, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="")
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(
        json.dumps(
            {
                "total": len(entries),
                "cloze": sum(1 for entry in entries if entry["kind"] == "cloze"),
                "matching": sum(1 for entry in entries if entry["kind"] == "matching"),
                "problems": problems,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
        newline="",
    )
    print(f"抽取 {len(entries)} 条（选词 {sum(1 for e in entries if e['kind'] == 'cloze')} / 长篇 {sum(1 for e in entries if e['kind'] == 'matching')}），问题 {len(problems)} 条")
    for problem in problems[:12]:
        print("  -", problem)
    print("→", OUT.relative_to(ROOT))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
