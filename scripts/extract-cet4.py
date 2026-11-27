#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""extract-cet4.py — 从本地四级真题资料包抽取 18 套 CET-4 试卷为 papers JSON。

产出与 data/seed/papers.json 中 cet6 条目同构的数组：
    data/source/extracted/cet4-papers.json
机器可读报告：
    .tmp/cet4-report.json

设计原则
--------
1. 只搬运资料包里 docx 的原文：题干、选项、词库、段落、听力分组全部来自 docx；
   答案全部来自四份「答案速查」docx。抽不到就留空，并在报告里列缺口。
2. 幂等：同样的输入必然产出同样的字节（输出里没有任何时间戳/随机量）。
3. `--check` 只做解析与自检，把将要写入的内容序列化到内存里算 SHA256，不落盘。

用法
----
    python scripts/extract-cet4.py            # 抽取并写文件
    python scripts/extract-cet4.py --check    # 只自检，不写文件
    python scripts/extract-cet4.py --debug cet4-2024-06-set-01   # 打印解析中间结果
"""

from __future__ import annotations

import argparse
import hashlib
import os
import json
import re
import sys
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph

# ---------------------------------------------------------------------------
# 路径
# ---------------------------------------------------------------------------

PROJECT_ROOT = Path(__file__).resolve().parents[1]
OUT_PATH = PROJECT_ROOT / "data" / "source" / "extracted" / "cet4-papers.json"
REPORT_PATH = PROJECT_ROOT / ".tmp" / "cet4-report.json"
DEBUG_PATH = PROJECT_ROOT / ".tmp" / "cet4-debug.txt"

# 资料包不在仓库里，换机器必须换路径：优先读环境变量 CET4_PACK，
# 缺失就立刻退出（exit 2）。写死本机 D: 盘只会让 18 套 docx 逐个被
# 静默跳过，然后照常写出一个空数组覆盖上一份好数据。
PACK_ROOT = Path(
    os.environ.get("CET4_PACK")
    or r"D:\dsh-work\quark-dl\英语四六级资料合集（2026年最新）"
)
D4 = (
    PACK_ROOT
    / "【1】四六级真题及答案（2015.6-2026.6）"
    / "四级真题及答案（2015.6-2026.6）"
    / "【1】2015-2025年12月四级真题+听力+答案合集"
)
SPEC = (
    PACK_ROOT
    / "【2】四六级专项题汇总（听力、阅读、翻译、作文）"
    / "四级专项真题（听力、阅读、翻译、作文）"
)

KEY_FILES = {
    "listening": SPEC / "【1】四级听力真题专项资料（2015-2026.6）" / "2016-2025.12四级听力参考答案速查.docx",
    "cloze": SPEC / "【2】四级阅读专项真题（2015-2026.6）" / "1、英语四级选词填空" / "四级选词填空真题2015-2025.12" / "四级选词填空答案速查.docx",
    "matching": SPEC / "【2】四级阅读专项真题（2015-2026.6）" / "2、英语四级长篇阅读" / "四级长篇阅读真题2015-2025.12" / "四级长篇阅读答案速查.docx",
    "reading": SPEC / "【2】四级阅读专项真题（2015-2026.6）" / "3、英语四级仔细阅读" / "四级仔细阅读真题2015-2025.12" / "四级仔细阅读答案速查.docx",
}

# 18 套真题 docx（题干与选项的唯一可信来源）
SET_SOURCES = [
    (2022, 6, 1, D4 / "2022年06月CET4真题+解析+听力" / "02、真题word版" / "2022年6月英语四级真题 第一套.docx"),
    (2022, 6, 2, D4 / "2022年06月CET4真题+解析+听力" / "02、真题word版" / "2022年6月英语四级真题 第二套.docx"),
    (2022, 6, 3, D4 / "2022年06月CET4真题+解析+听力" / "02、真题word版" / "2022年6月英语四级真题 第三套.docx"),
    (2022, 9, 1, D4 / "2022年09月CET4真题+解析+听力" / "02、真题word版" / "2022.09英语四级真题第1套.docx"),
    (2022, 9, 2, D4 / "2022年09月CET4真题+解析+听力" / "02、真题word版" / "2022.09英语四级真题第2套.docx"),
    (2022, 9, 3, D4 / "2022年09月CET4真题+解析+听力" / "02、真题word版" / "2022.09英语四级真题第3套.docx"),
    (2022, 12, 1, D4 / "2022年12月CET4真题+解析+听力" / "02、真题word版" / "2022.12四级真题第1套.docx"),
    (2022, 12, 2, D4 / "2022年12月CET4真题+解析+听力" / "02、真题word版" / "2022.12四级真题第2套.docx"),
    (2022, 12, 3, D4 / "2022年12月CET4真题+解析+听力" / "02、真题word版" / "2022.12四级真题第3套.docx"),
    (2023, 3, 1, D4 / "2023年03月CET真题+解析+听力" / "02、真题word版" / "2023.03英语四级真题第1套.docx"),
    (2023, 3, 2, D4 / "2023年03月CET真题+解析+听力" / "02、真题word版" / "2023.03英语四级真题第2套.docx"),
    (2023, 3, 3, D4 / "2023年03月CET真题+解析+听力" / "02、真题word版" / "2023.03英语四级真题第3套.docx"),
    (2023, 6, 1, D4 / "2023年06月CET4真题+解析+听力" / "02、真题word版" / "2023.06英语四级真题第1套.docx"),
    (2023, 6, 2, D4 / "2023年06月CET4真题+解析+听力" / "02、真题word版" / "2023.06英语四级真题第2套.docx"),
    (2023, 6, 3, D4 / "2023年06月CET4真题+解析+听力" / "02、真题word版" / "2023.06英语四级真题第3套.docx"),
    (2024, 6, 1, D4 / "2024年06月CET4真题+解析+听力" / "2024年06月CET4" / "2024年6月四级真题-原题" / "大学英语四级考试2024年6月真题【第一套】.docx"),
    (2024, 6, 2, D4 / "2024年06月CET4真题+解析+听力" / "2024年06月CET4" / "2024年6月四级真题-原题" / "大学英语四级考试2024年6月真题【第二套】.docx"),
    (2024, 6, 3, D4 / "2024年06月CET4真题+解析+听力" / "2024年06月CET4" / "2024年6月四级真题-原题" / "大学英语四级考试2024年6月真题【第三套】.docx"),
]

# 与 ces6 数据完全一致的固定文案（App 展示层用语，不是试卷内容）
FIXED = {
    "writing": {
        "title": "写作",
        "passageTitle": "Writing",
        "instructions": "按题目要求写一篇短文，完成后提交。",
        "durationMin": 30,
    },
    "listening": {"title": "听力理解", "passageTitle": "Listening", "durationMin": 30},
    "cloze": {
        "title": "选词填空",
        "passageTitle": "Section A",
        "instructions": "从词库中为每个空选择最合适的单词。",
        "durationMin": 10,
    },
    "matching": {
        "title": "长篇阅读",
        "passageTitle": "Section B",
        "instructions": "为每句陈述选出对应的段落字母。",
        "durationMin": 15,
    },
    "reading1": {
        "title": "仔细阅读 · Passage One",
        "passageTitle": "Passage One",
        "instructions": "阅读文章，回答第 46\u201350 题。",
        "durationMin": 8,
    },
    "reading2": {
        "title": "仔细阅读 · Passage Two",
        "passageTitle": "Passage Two",
        "instructions": "阅读文章，回答第 51\u201355 题。",
        "durationMin": 7,
    },
    "translation": {
        "title": "翻译",
        "passageTitle": "Translation",
        "instructions": "把下面的中文段落翻译成英文，完成后提交。",
        "durationMin": 30,
    },
}

EXPECTED_ORDER = [
    "writing",
    "listening",
    "cloze",
    "matching",
    "reading1",
    "reading2",
    "translation",
]

SECTION_PREFIX = {
    "writing": "writing",
    "listening": "listening",
    "cloze": "cloze",
    "matching": "matching",
    "reading1": "reading1",
    "reading2": "reading2",
    "translation": "translation",
}

LETTERS4 = ["A", "B", "C", "D"]
LETTERS_UPTO = [chr(ord("A") + i) for i in range(15)]  # A..O

# ---------------------------------------------------------------------------
# 通用文本工具
# ---------------------------------------------------------------------------

CJK_RE = re.compile(r"[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]")
SPACE_RE = re.compile(r"[ \t\u00a0\u3000\u200b\u2002\u2003]+")


def is_cjk(ch: str) -> bool:
    return bool(ch) and bool(CJK_RE.match(ch))


def norm_ws(text: str) -> str:
    return SPACE_RE.sub(" ", text.replace("\u3000", " ")).strip()


def join_fragments(parts):
    """把硬换行切碎的片段拼回整段；中文之间不加空格。"""
    out = ""
    for part in parts:
        if not part:
            continue
        if not out:
            out = part
            continue
        if is_cjk(out[-1]) or is_cjk(part[0]):
            out += part
        else:
            out += " " + part
    return out.strip()


SENT_END_RE = re.compile(r"[.!?\u3002\uff01\uff1f:\uff1a;\"\u201d\u2019)\uff09]\s*$")
NEW_PARA_START_RE = re.compile(r"^[A-Z\"\u201c\u2018(\uff08\u4e00-\u9fff]")


def reflow(lines):
    """把被硬换行切开的段落合并；空行、句末标点+大写起首作为段落边界。"""
    paras = []
    buf = []

    def flush():
        if buf:
            text = join_fragments(buf)
            if text:
                paras.append(text)
            buf.clear()

    for raw in lines:
        line = norm_ws(raw)
        if not line:
            flush()
            continue
        if buf and SENT_END_RE.search(buf[-1]) and NEW_PARA_START_RE.match(line):
            flush()
        buf.append(line)
    flush()
    return paras


# ---------------------------------------------------------------------------
# docx → 视觉行序列（段落与表格单元格按阅读顺序交织）
# ---------------------------------------------------------------------------


def table_visual_lines(table: Table):
    """表格按「视觉行」展开：同一行内多个单元格的段落逐行交错（左→右，上→下）。

    四级真题里大量选项是两栏排版（A|C 一行、B|D 一行）或词库表（A-G|H-O），
    只有按视觉行交错才能还原真实阅读顺序。
    """
    out = []
    for row in table.rows:
        cells = []
        for cell in row.cells:
            key = id(cell._tc)
            if any(key == k for k, _ in cells):
                continue
            lines = []
            for part in (p.text for p in cell.paragraphs):
                lines.extend(part.split("\n"))
            cells.append((key, lines))
        if not cells:
            continue
        depth = max(len(lines) for _, lines in cells)
        for idx in range(depth):
            for _, lines in cells:
                if idx < len(lines):
                    out.append(lines[idx])
    return out


def read_visual_lines(docx_path: Path):
    """返回 [(text, src)]，src='p' 表示普通段落，src='t' 表示来自表格。"""
    doc = Document(str(docx_path))
    body = doc.element.body
    lines = []
    for child in body.iterchildren():
        if child.tag == qn("w:p"):
            for part in Paragraph(child, doc).text.split("\n"):
                lines.append((part, "p"))
        elif child.tag == qn("w:tbl"):
            for text in table_visual_lines(Table(child, doc)):
                lines.append((text, "t"))
        elif child.tag == qn("w:sdt"):
            for para in child.iter(qn("w:p")):
                for part in Paragraph(para, doc).text.split("\n"):
                    lines.append((part, "p"))
    return lines


# ---------------------------------------------------------------------------
# 清洗 / 分节
# ---------------------------------------------------------------------------

TITLE_NOISE_RE = re.compile(r"(大学英语四级|英语四级|四级真题|四级考试|CET-?4)", re.I)
PAGE_NOISE_RE = re.compile(r"第\s*\d+\s*页|共\s*\d+\s*页")
RUNNING_HEAD_RE = re.compile(r"^[·•]\s*.*\s*[·•]$")
NOTE_RE = re.compile(r"^\s*(温馨提示|提示|特别说明)\s*[:：]?")
NOTE_SEARCH_RE = re.compile(r"(温馨提示|特别说明)\s*[:：]")

PART_RE = re.compile(
    r"^\s*Part\s*[IVX\u2160-\u2163\u2164-\u2173\u2174-\u217f\d]{1,4}\s*"
    r"(Writing|Listening|Reading|Translation)\b",
    re.I,
)
SECTION_RE = re.compile(r"^\s*Section\s*([ABC])\s*$", re.I)
QBLOCK_RE = re.compile(r"^\s*Questions?\s+(\d{1,2})\s*(?:and|to)\s*(\d{1,2})\b", re.I)
DIRECTIONS_RE = re.compile(r"^\s*Directions?\s*[:：]", re.I)
QNUM_RE = re.compile(r"^\s*(\d{1,2})\s*[.．、]\s*(.*)$")
OPT_MARK_RE = re.compile(r"([A-O])\s*[)）]")
MULTI_QNUM_RE = re.compile(r"(?:^|\s)(\d{1,2})[.．、](?=[A-Z\u201c(\u4e00-\u9fff])")


def part_kind(line: str):
    m = PART_RE.match(line)
    if not m:
        return None
    return m.group(1).lower()


def clean_lines(raw_lines, notes):
    """去掉页眉页脚/标题/页码噪音；把「温馨提示」抽到 notes；保留空行作为段落边界。"""
    out = []
    for text, src in raw_lines:
        line = text.replace("\u00a0", " ").replace("\u3000", " ")
        stripped = line.strip()
        if not stripped:
            out.append(("", src))
            continue
        if NOTE_RE.match(stripped) or NOTE_SEARCH_RE.search(stripped):
            notes.append(norm_ws(stripped))
            continue
        if PAGE_NOISE_RE.search(stripped):
            continue
        if RUNNING_HEAD_RE.match(stripped) or RUNNING_HEAD_RE.match(norm_ws(stripped)):
            continue
        tight = norm_ws(stripped)
        if len(tight) <= 70 and "真题" in tight and TITLE_NOISE_RE.search(tight) and re.search(r"20\d\d", tight):
            continue
        if re.fullmatch(r"\d{1,3}", stripped):
            value = int(stripped)
            # 单独成行的数字只可能是页码或页眉残留；题号永远带 "." 或与选项同行
            if value > 55 or value < 1:
                continue
            notes.append("dropped-solo-digit:" + stripped)
            continue
        if re.fullmatch(r"(?:19|20)\d\d", stripped):
            # 年份残留（OCR 噪声），不是正文
            notes.append("dropped-year:" + stripped)
            continue
        if re.fullmatch(r"[_\-—·•.\s]+", stripped):
            continue
        out.append((line, src))
    return out


def split_embedded_qnums(lines):
    """把「... productive. 44.Many of ...」这种一行两题拆成两行。"""
    out = []
    for text, src in lines:
        hits = [m for m in MULTI_QNUM_RE.finditer(text)]
        if len(hits) >= 1 and (len(hits) > 1 or hits[0].start() > 0):
            cut_points = [m.start(1) - 1 if text[m.start(1) - 1] == " " else m.start(1) for m in hits]
            cut_points = [c for c in cut_points if c > 0]
            if not cut_points:
                out.append((text, src))
                continue
            prev = 0
            for cut in cut_points:
                chunk = text[prev:cut]
                if chunk.strip():
                    out.append((chunk, src))
                prev = cut
            out.append((text[prev:], src))
        else:
            out.append((text, src))
    return out


def find_parts(lines):
    """返回 {'writing': (start,end), 'listening': (...), 'reading': (...), 'translation': (...)}"""
    marks = []
    for idx, (text, _src) in enumerate(lines):
        kind = part_kind(text)
        if kind:
            marks.append((kind, idx))
    regions = {}
    for k, (kind, idx) in enumerate(marks):
        end = len(lines)
        for kind2, idx2 in marks[k + 1:]:
            if idx2 > idx and kind2 != kind:
                end = idx2
                break
            if idx2 > idx and kind2 == kind:
                end = idx2
                break
        # 同名 part 重复出现时以第一次为准
        if kind not in regions:
            regions[kind] = (idx, end)
    return regions


def skip_directions(lines, idx, limit=16):
    """跳过 Directions 段落（以提到 Answer Sheet 且句号收尾为界）。"""
    if idx >= len(lines) or not DIRECTIONS_RE.match(lines[idx][0]):
        return idx
    acc = ""
    steps = 0
    while idx < len(lines) and steps < limit:
        text = norm_ws(lines[idx][0])
        acc += " " + text
        idx += 1
        steps += 1
        if len(acc) > 70 and "Answer Sheet" in acc and SENT_END_RE.search(text):
            break
    return idx


# ---------------------------------------------------------------------------
# 选项解析
# ---------------------------------------------------------------------------


OPT_ALLOWED_PREV = set(".!?;:,\"\u201d\u2019)\uff09]\u3002\uff1a")


def split_option_marks(text: str):
    """把一行拆成 (行首残余, [(letter, text), ...])。

    四级 PDF 转 Word 的产物里，同一行的选项常常紧贴在一起：
    `A)…permanently.C)By enabling…`、`…expenses.C)The delight…`。因此字母标记
    除了行首/空白之后，也允许紧跟在句末标点之后；跟在字母/数字后面则不算标记。
    """
    marks = []
    for m in OPT_MARK_RE.finditer(text):
        start = m.start()
        prev = text[start - 1] if start > 0 else ""
        if start == 0 or prev.isspace() or prev in OPT_ALLOWED_PREV:
            marks.append((start, m.group(1), m.end()))
    if not marks:
        return text.strip(), []
    head = text[: marks[0][0]].strip()
    items = []
    for i, (start, letter, end) in enumerate(marks):
        nxt = marks[i + 1][0] if i + 1 < len(marks) else len(text)
        items.append((letter, norm_ws(text[end:nxt])))
    return head, items


def collect_items(lines, qnos):
    """把一段选项区解析成 [(decl_no, letter, text)]。"""
    items = []
    for text, _src in lines:
        body = norm_ws(text)
        if not body:
            continue
        decl_no = None
        m = QNUM_RE.match(body)
        if m:
            candidate = int(m.group(1))
            if candidate in qnos:
                decl_no = candidate
                body = m.group(2).strip()
        head, marks = split_option_marks(body)
        if head and re.fullmatch(r"[.．,，、;；:：'\"\u201c\u201d\u2018\u2019\-—_·]+", head):
            head = ""
        if marks:
            if head:
                items.append((decl_no, None, head))
            for letter, opt_text in marks:
                if opt_text:
                    items.append((decl_no, letter, opt_text))
        elif body:
            items.append((decl_no, None, body))
    return items


def assign_options(items, qnos, problems, label):
    """把选项条目落到具体题号/字母。

    规则（覆盖资料包里三种排版）：
      1. 带题号的条目 → 落到该题；
      2. 带字母无题号的条目 → 落到「最早一个缺该字母的题」；
      3. 无题号无字母的条目 → 先按题目顺序填空位；若条目数多于空位数，视为上一选项的续行。
    """
    qnos = list(qnos)
    opts = {n: {} for n in qnos}
    bare = []
    last_ref = None  # (qno, letter)

    # 无题号的排版（OCR 丢题号）：每个 A) 视作一道新题的开头，按出现顺序对应题号
    if len(qnos) > 1 and all(d is None for d, _l, _t in items):
        starts = [i for i, (_d, letter, _t) in enumerate(items) if letter == "A"]
        if len(starts) == len(qnos) and starts[0] == 0:
            groups = []
            for k, s in enumerate(starts):
                e = starts[k + 1] if k + 1 < len(starts) else len(items)
                groups.append(items[s:e])
            merged = {}
            for qno, grp in zip(qnos, groups):
                merged.update(assign_options(grp, [qno], problems, f"{label} 第 {qno} 题"))
            return merged

    def next_free(qno):
        for letter in LETTERS4:
            if letter not in opts[qno]:
                return letter
        return None

    for decl_no, letter, text in items:
        if decl_no is not None and decl_no in opts:
            target = decl_no
            if letter and letter in LETTERS4 and letter not in opts[target]:
                opts[target][letter] = text
                last_ref = (target, letter)
            elif letter and letter in LETTERS4:
                problems.append(f"{label}: 题 {target} 选项 {letter} 重复，后者已并入前文")
                prev = opts[target].get(letter, "")
                opts[target][letter] = (prev + " " + text).strip()
            else:
                slot = next_free(target)
                if slot:
                    opts[target][slot] = text
                    last_ref = (target, slot)
                else:
                    problems.append(f"{label}: 题 {target} 出现第 5 个选项，已丢弃")
            continue
        if letter and letter in LETTERS4:
            for qno in qnos:
                if letter not in opts[qno]:
                    opts[qno][letter] = text
                    last_ref = (qno, letter)
                    break
            else:
                problems.append(f"{label}: 无处安放的选项 {letter}（所有题都有该字母）")
            continue
        bare.append(text)

    missing = [(qno, letter) for qno in qnos for letter in LETTERS4 if letter not in opts[qno]]
    if bare:
        if len(bare) <= len(missing):
            for (qno, letter), text in zip(missing, bare):
                opts[qno][letter] = text
                last_ref = (qno, letter)
            if len(bare) < len(missing):
                problems.append(
                    f"{label}: 无字母选项 {len(bare)} 个 < 空位 {len(missing)} 个，缺 "
                    + ",".join(f"{q}/{l}" for q, l in missing[len(bare):])
                )
        else:
            for (qno, letter), text in zip(missing, bare[: len(missing)]):
                opts[qno][letter] = text
                last_ref = (qno, letter)
            extra = bare[len(missing):]
            problems.append(
                f"{label}: 无字母片段 {len(bare)} 个 > 空位 {len(missing)} 个，多出的 {len(extra)} 段按续行处理"
            )
            if last_ref:
                qno, letter = last_ref
                opts[qno][letter] = (opts[qno][letter] + " " + join_fragments(extra)).strip()
    return opts


def options_to_list(opts):
    return [{"id": letter, "text": opts[letter]} for letter in LETTERS4 if letter in opts]


# ---------------------------------------------------------------------------
# 答案速查
# ---------------------------------------------------------------------------

KEY_TITLE_RE = re.compile(
    r"^(\d{4})[.．](\d{1,2})\s*(?:四级)?[^\d第全]{0,10}\s*"
    r"(?:第\s*(\d)\s*套|全\s*(\d)?\s*套)\s*$"
)
KEY_ANSWER_RE = re.compile(r"(\d{1,2})\s*[.．]\s*([A-O])(?![A-Za-z])")


def parse_answer_key(path: Path, kind: str, log):
    """解析一个答案速查 docx → {(year, month, setNo|None): {题号: 字母}}。"""
    doc = Document(str(path))
    lines = [norm_ws(p.text) for p in doc.paragraphs if norm_ws(p.text)]
    table_lines = []
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                for extra in cell.paragraphs:
                    if norm_ws(extra.text):
                        table_lines.append(norm_ws(extra.text))
    entries = {}
    duplicates = []
    conflicts = []
    current = None
    for line in lines + table_lines:
        m = KEY_TITLE_RE.match(line)
        if m:
            year, month = int(m.group(1)), int(m.group(2))
            set_no = int(m.group(3)) if m.group(3) else None
            key = (year, month, set_no)
            if key in entries:
                duplicates.append(key)
            entries.setdefault(key, {})
            current = key
            continue
        if current is None:
            continue
        for no, letter in KEY_ANSWER_RE.findall(line):
            no = int(no)
            if no in entries[current] and entries[current][no] != letter:
                conflicts.append(
                    "%04d.%02d%s 第 %d 题出现两个不同答案 %s / %s（保留前者）"
                    % (current[0], current[1], "全" if current[2] is None else "#%d" % current[2], no, entries[current][no], letter)
                )
            entries[current].setdefault(no, letter)
    log[kind] = {
        "file": str(path),
        "entries": len(entries),
        "titles": ["%04d.%02d%s" % (y, mo, "全" if s is None else f"#{s}") for (y, mo, s) in sorted(entries, key=lambda k: (k[0], k[1], k[2] or 0))],
        "duplicateTitles": ["%04d.%02d%s" % (y, mo, "全" if s is None else f"#{s}") for (y, mo, s) in duplicates],
        "conflicts": conflicts,
        "answerCounts": {
            "%04d.%02d%s" % (y, mo, "全" if s is None else f"#{s}"): len(v)
            for (y, mo, s), v in entries.items()
        },
    }
    return entries


def lookup_answer(keys, year, month, set_no, kind, no):
    bucket = keys.get(kind, {})
    for candidate in ((year, month, set_no), (year, month, None)):
        table = bucket.get(candidate)
        if table and no in table:
            return table[no], candidate
    return None, None


# ---------------------------------------------------------------------------
# 各题型解析
# ---------------------------------------------------------------------------


def parse_listening(lines, region, problems):
    """返回 (section_dict|None, meta_notes)。"""
    start, end = region
    body = lines[start + 1:end]
    instructions = ""
    idx = 0
    # 找第一段 Directions 作为 instructions
    for i, (text, _src) in enumerate(body):
        if DIRECTIONS_RE.match(text):
            idx = i
            break
    if idx:
        acc = []
        j = idx
        while j < len(body) and not QBLOCK_RE.match(body[j][0]) and not SECTION_RE.match(body[j][0]):
            acc.append(body[j][0])
            j += 1
        instructions = join_fragments([norm_ws(x) for x in acc if norm_ws(x)])

    blocks = []
    current_section = "Section A"
    current = None
    for text, _src in body:
        sm = SECTION_RE.match(text)
        if sm:
            current_section = "Section " + sm.group(1).upper()
            current = None
            continue
        qm = QBLOCK_RE.match(text)
        if qm:
            lo, hi = int(qm.group(1)), int(qm.group(2))
            current = {"label": current_section, "from": lo, "to": hi, "lines": []}
            blocks.append(current)
            continue
        if current is not None:
            current["lines"].append((text, _src))

    if not blocks:
        return None, {"problems": ["听力区未找到 Questions N..M 分组标记"]}

    all_opts = {}
    labels = {}
    for block in blocks:
        qnos = list(range(block["from"], block["to"] + 1))
        items = collect_items(block["lines"], set(qnos))
        opts = assign_options(items, qnos, problems, f"听力 {block['label']} {block['from']}-{block['to']}")
        for qno in qnos:
            all_opts[qno] = opts[qno]
            labels[qno] = block["label"]

    groups = []
    for qno in sorted(all_opts):
        label = labels[qno]
        if groups and groups[-1]["label"] == label and groups[-1]["to"] == qno - 1:
            groups[-1]["to"] = qno
        else:
            groups.append({"label": label, "from": qno, "to": qno})

    section = {
        "kind": "listening",
        "instructions": instructions,
        "groups": groups,
        "questions": [
            {
                "no": qno,
                "stem": "",
                "options": options_to_list(all_opts[qno]),
                "groupLabel": labels[qno],
            }
            for qno in sorted(all_opts)
        ],
    }
    return section, {"problems": problems}


def parse_writing(lines, region):
    start, end = region
    body = [t for t, _s in lines[start + 1:end]]
    text = join_fragments(reflow(body))
    return text


BANK_MARK_RE = re.compile(r"(?:^|(?<=\s))([A-O0-9])\s*[)）]\s*")
BANK_LETTER_FIX = {"0": "O", "1": "I"}


def parse_bank_line(text):
    """从词库行解析 (字母, 单词) 列表；OCR 把 O 认成 0、I 认成 1 时做归一化。"""
    marks = list(BANK_MARK_RE.finditer(text))
    pairs = []
    for i, mark in enumerate(marks):
        letter = mark.group(1)
        if letter.isdigit():
            letter = BANK_LETTER_FIX.get(letter, "")
        end = marks[i + 1].start() if i + 1 < len(marks) else len(text)
        word = norm_ws(text[mark.end():end])
        if letter in LETTERS_UPTO and word:
            pairs.append((letter, word))
    return pairs


def parse_cloze(lines, region, problems):
    start, end = region
    body = lines[start + 1:end]
    # 1) 词库：含 ≥2 个「字母+右括号」的行（词库是单词表，不含句子）
    bank = {}
    bank_line_idx = set()
    for i, (text, _src) in enumerate(body):
        pairs = parse_bank_line(norm_ws(text))
        if len(pairs) >= 2 or (_src == "t" and len(pairs) >= 1):
            if not all(len(w) <= 40 for _l, w in pairs):
                continue
            bank_line_idx.add(i)
            for letter, word in pairs:
                bank.setdefault(letter, word)
    bank_items = [{"id": letter, "text": bank[letter]} for letter in LETTERS_UPTO if letter in bank]

    # 2) 正文：去掉 Directions / Questions 提示行 / 词库行
    content = []
    idx = skip_directions(lines, start + 1) - (start + 1)
    for i, (text, _src) in enumerate(body):
        if i < idx or i in bank_line_idx:
            continue
        if re.match(r"^\s*Questions?\s+26\s*(?:and|to)\s*35\b", text, re.I):
            continue
        content.append(text)

    raw = "\n".join(content)
    raw = normalize_blanks(raw, 26, 35, problems)
    paras = reflow(raw.split("\n"))
    if not paras:
        return None
    blank_hits = sorted({int(n) for n in re.findall(r"(?<![\d])(2[6-9]|3[0-5])(?![\d])", " ".join(paras))})
    missing_blank = [n for n in range(26, 36) if n not in blank_hits]
    if missing_blank:
        problems.append(f"选词填空: 正文未找到空位 {missing_blank}")
    return {"paragraphs": paras, "bank": bank_items}


def normalize_blanks(text, lo, hi, problems):
    """把 OCR 里形态各异的空位（'   26   ' / '3 4' / '___26___'）统一成 ' 26 '。"""
    text = text.replace("\u00a0", " ")
    text = re.sub(r"_{2,}\s*(\d{1,2})\s*_{2,}", r" \1 ", text)
    for n in range(lo, hi + 1):
        pattern = r"(?<![\d])" + r"\s*".join(str(n)) + r"(?![\d])"
        text = re.sub(pattern, f" {n} ", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    return text


SENT_END_RE = re.compile(r"[.!?。！？][\"'\u201d\u2019)\]]*$")


def ends_sentence(text: str) -> bool:
    return bool(SENT_END_RE.search(text.rstrip()))


def starts_continuation(text: str) -> bool:
    """下一行以小写字母开头 → 视为上一行句子的续行。"""
    return bool(text) and text[0].islower()


def merge_unfinished(texts):
    """把未以句末标点结尾、且下一行以小写开头的行拼接（硬换行 / OCR 断行）。"""
    out = []
    for text in texts:
        if out and not ends_sentence(out[-1]) and starts_continuation(text):
            out[-1] = join_fragments([out[-1], text])
        else:
            out.append(text)
    return out


def is_stmt_no(text: str) -> bool:
    m = QNUM_RE.match(text)
    return bool(m) and 36 <= int(m.group(1)) <= 45


def parse_matching(lines, region, problems, notes=None):
    start, end = region
    notes = notes if notes is not None else []
    idx = skip_directions(lines, start + 1)
    par_re = re.compile(r"^\s*([A-O])\s*[)）]\s*(.*)$")
    body = [norm_ws(t) for t, _s in lines[idx:end]]
    body = [t for t in body if t]
    if not body:
        problems.append("长篇阅读: 段落区为空")
        return None

    # 1) 陈述句起点：优先用 36–45 的题号；缺失时按「尾部 10 条」定位
    numbered = [i for i, t in enumerate(body) if is_stmt_no(t)]
    if numbered:
        stmt_start = min(numbered)
        stmt_mode = "numbered"
    elif len(body) >= 14:
        stmt_start = len(body) - 10
        stmt_mode = "positional"
        notes.append("长篇阅读: 陈述句在 docx 中无题号，按出现顺序对应 36–45")
    else:
        stmt_start = len(body)
        stmt_mode = "none"

    # 2) 标题：开头连续的短行；若更早出现显式段落字母，则以其为界
    letter_pos = [i for i, t in enumerate(body[:stmt_start]) if par_re.match(t)]
    title_end = 0
    while title_end < min(3, stmt_start):
        cand = body[title_end]
        if par_re.match(cand) or len(cand) >= 120:
            break
        looks_like_title = (not ends_sentence(cand)) or cand.endswith("?") or cand.endswith("？")
        if not looks_like_title:
            break
        # 只有后面还有足够多的正文行时才把它当标题（避免把唯一一段正文当标题）
        if stmt_start - title_end <= 6:
            break
        title_end += 1
    if letter_pos:
        title_end = min(title_end, min(letter_pos))
    intro = join_fragments(body[:title_end])

    # 3) 段落：按显式字母分组；字母几乎全丢时退化为「每行一段」，后续再拼续行
    grouped = []
    split_each_line = len(letter_pos) <= 1 and (stmt_start - title_end) > 2
    if split_each_line:
        for text in body[title_end:stmt_start]:
            pm = par_re.match(text)
            grouped.append({"id": pm.group(1) if pm else None, "parts": [(pm.group(2).strip() if pm else text)]})
    else:
        current = None
        for text in body[title_end:stmt_start]:
            pm = par_re.match(text)
            if pm:
                current = {"id": pm.group(1), "parts": [pm.group(2).strip()]}
                grouped.append(current)
            elif current is None:
                current = {"id": None, "parts": [text]}
                grouped.append(current)
            else:
                current["parts"].append(text)

    merged = []
    for p in grouped:
        text = join_fragments([x for x in p["parts"] if x])
        if not text:
            continue
        if merged and not ends_sentence(merged[-1]["text"]) and starts_continuation(text):
            notes.append(f"长篇阅读: 段落续行并入上一段（{p['id'] or '无字母'}）")
            merged[-1]["text"] = join_fragments([merged[-1]["text"], text])
        else:
            merged.append({"id": p["id"], "text": text})

    # 4) 段落字母：显式字母优先；缺失按顺序补；重复则顺延到下一个未用字母
    used = set()
    next_i = 0
    para_items = []
    flagged_missing = flagged_dup = False
    for p in merged:
        pid = p["id"]
        if pid and pid not in used:
            chosen = pid
        else:
            chosen = None
            while next_i < len(LETTERS_UPTO) and LETTERS_UPTO[next_i] in used:
                next_i += 1
            if next_i < len(LETTERS_UPTO):
                chosen = LETTERS_UPTO[next_i]
            if chosen:
                if pid and not flagged_dup:
                    notes.append(f"长篇阅读: 段落字母重复（{pid}），按顺序改用 {chosen}")
                    flagged_dup = True
                elif not pid and not flagged_missing:
                    notes.append("长篇阅读: 段落字母在 docx 中缺失，按出现顺序编号 A…")
                    flagged_missing = True
        if not chosen:
            problems.append(f"长篇阅读: 段落数超过 15，无法分配字母（{p['text'][:30]!r}）")
            break
        used.add(chosen)
        next_i = LETTERS_UPTO.index(chosen) + 1
        para_items.append({"id": chosen, "text": p["text"]})

    # 5) 陈述句
    questions = []
    if stmt_mode == "numbered":
        cur = None
        for text in body[stmt_start:]:
            qm = QNUM_RE.match(text)
            if qm:
                cur = {"no": int(qm.group(1)), "parts": [qm.group(2).strip()]}
                questions.append(cur)
            elif cur is not None:
                cur["parts"].append(text)
        questions = [{"no": q["no"], "stem": join_fragments(q["parts"])} for q in questions]
    else:
        stmt_texts = merge_unfinished(body[stmt_start:])
        questions = [{"no": 36 + k, "stem": t} for k, t in enumerate(stmt_texts)]

    if not para_items:
        problems.append("长篇阅读: 未解析出任何段落")
    if len(questions) != 10:
        problems.append(f"长篇阅读: 陈述句 {len(questions)} 条（应为 10）")

    return {"intro": intro, "paragraphs": para_items, "questions": questions}


def parse_reading_passage(lines, region, q_from, q_to, problems, tag, notes=None):
    start, end = region
    notes = notes if notes is not None else []
    body = lines[start:end]
    # 去掉 "Questions 46 to 50 are based on the following passage."
    body = [
        (t, s)
        for t, s in body
        if not re.match(r"^\s*Questions?\s+\d{1,2}\s*(?:and|to)\s*\d{1,2}\b", t, re.I)
    ]
    texts = [norm_ws(t) for t, _s in body]
    qstart = None
    for i, text in enumerate(texts):
        m = QNUM_RE.match(text)
        if m and q_from <= int(m.group(1)) <= q_to:
            qstart = i
            break
    fallback = False
    cands = []
    if qstart is None:
        # 退化路径：docx 里题号全部丢失，题干以问号结尾、后接 4 行（无字母）选项
        expected = q_to - q_from + 1
        cands = [i for i, t in enumerate(texts) if t.endswith("?") or t.endswith("？")]
        if len(cands) != expected:
            problems.append(
                f"{tag}: 未找到第 {q_from} 题题干起点（无题号，问号题干候选 {len(cands)} 个，应为 {expected}）"
            )
            return None
        qstart = cands[0]
        fallback = True
        notes.append(f"{tag}: docx 题号全部丢失，按「问号题干 + 紧随选项行」顺序编号 {q_from}–{q_to}")
    passage_lines = [t for t in texts[:qstart] if t]
    # 去掉 "Section C" 标题行与 Reading Comprehension 的 Directions 段落
    passage_lines = [
        t for t in passage_lines if not re.fullmatch(r"Section\s+[ABC]\s*", t, re.I)
    ]
    if passage_lines and DIRECTIONS_RE.match(re.sub(r"^Section\s+[ABC]\b\s*", "", passage_lines[0])):
        acc = ""
        cut = 0
        for k, t in enumerate(passage_lines):
            acc += " " + t
            if len(acc) > 70 and "Answer Sheet" in acc and ends_sentence(t):
                cut = k + 1
                break
        if cut:
            notes.append(f"{tag}: 已剔除 docx 中的 Directions 段落（{cut} 行）")
        passage_lines = passage_lines[cut:]
    # 去掉 "Passage One/Two" 标签（可能独占一行，也可能与正文同一行）
    passage_lines = [
        t
        for t in passage_lines
        if not re.fullmatch(r"Passage\s+(?:One|Two|Three|1|2|3)\s*", t, re.I)
    ]
    if passage_lines:
        stripped = norm_ws(
            re.sub(r"^Section\s+[ABC]\b\s*", "", passage_lines[0]).lstrip()
        )
        stripped = norm_ws(re.sub(r"^Passage\s+(?:One|Two|Three|1|2|3)\b\s*", "", stripped))
        passage_lines[0] = stripped
        if not stripped:
            passage_lines = passage_lines[1:]
    paras = reflow(passage_lines)

    questions = []
    if fallback:
        bounds = cands + [len(texts)]
        for k, lo in enumerate(cands):
            no = q_from + k
            items = []
            for j in range(lo + 1, bounds[k + 1]):
                t = texts[j]
                if not t:
                    continue
                head, marks = split_option_marks(t)
                if marks:
                    for letter, opt_text in marks:
                        items.append((None, letter, opt_text))
                else:
                    items.append((None, None, head or t))
            opts = assign_options(items, [no], problems, f"{tag} 第 {no} 题")
            questions.append({"no": no, "stem": texts[lo], "options": options_to_list(opts[no])})
    else:
        current = None
        for text, _src in body[qstart:]:
            body_text = norm_ws(text)
            if not body_text:
                continue
            qm = QNUM_RE.match(body_text)
            if qm and q_from <= int(qm.group(1)) <= q_to:
                current = {"no": int(qm.group(1)), "stem_parts": [], "items": []}
                questions.append(current)
                rest = qm.group(2)
                head, marks = split_option_marks(rest)
                if head:
                    current["stem_parts"].append(head)
                for letter, opt_text in marks:
                    current["items"].append((None, letter, opt_text))
                continue
            if current is None:
                continue
            head, marks = split_option_marks(body_text)
            if marks:
                for letter, opt_text in marks:
                    current["items"].append((None, letter, opt_text))
            elif current["items"]:
                # 已有选项后出现的孤立行 → 视为上一选项的续行
                letter = current["items"][-1][1]
                qno = current["no"]
                current["items"][-1] = (None, letter, (current["items"][-1][2] + " " + body_text).strip())
                problems.append(f"{tag}: 题 {qno} 选项 {letter} 出现续行，已拼接")
            else:
                current["stem_parts"].append(body_text)

        out = []
        for q in questions:
            opts = assign_options(q["items"], [q["no"]], problems, f"{tag} 第 {q['no']} 题")
            out.append(
                {
                    "no": q["no"],
                    "stem": join_fragments(q["stem_parts"]),
                    "options": options_to_list(opts[q["no"]]),
                }
            )
        questions = out

    return {"paragraphs": paras, "questions": questions}


def parse_translation(lines, region):
    start, end = region
    body = [t for t, _s in lines[start + 1:end]]
    idx = 0
    if body and DIRECTIONS_RE.match(body[0]):
        # 跳过 Directions（可能有多行）
        acc = ""
        for i, text in enumerate(body):
            acc += " " + norm_ws(text)
            idx = i + 1
            if SENT_END_RE.search(norm_ws(text)) and ("Answer Sheet" in acc or len(acc) > 70):
                break
    content = [t for t in body[idx:] if norm_ws(t)]
    paras = reflow(content)
    return paras


# ---------------------------------------------------------------------------
# 整合
# ---------------------------------------------------------------------------


def build_section(sid, kind, section_data, answers, coverage):
    meta_cfg = FIXED[kind]
    section = {
        "id": sid,
        "type": "reading" if kind.startswith("reading") else kind,
        "orderNo": 0,
        "title": meta_cfg["title"],
        "passageTitle": meta_cfg["passageTitle"],
        "passage": "",
        "translation": "",
        "paragraphs": [],
        "instructions": "",
        "audioFile": "",
        "durationMin": meta_cfg["durationMin"],
        "meta": {},
        "questions": [],
    }
    if kind == "writing":
        section["instructions"] = meta_cfg["instructions"]
        section["meta"] = {"title": "", "opening": "", "materials": [], "model": ""}
        return section
    if kind == "listening":
        section["instructions"] = section_data.get("instructions", "")
        # 音频不复制，只按六级命名规范落一个文件名，后续由 scripts/import-audio.mjs 处理
        paper_id = sid[: -len("-listening")]
        section["audioFile"] = f"{paper_id}.mp3"
        section["meta"] = {
            "groups": section_data.get("groups", []),
            "transcripts": [],
            "transcript": "",
        }
        return section
    if kind == "cloze":
        section["instructions"] = meta_cfg["instructions"]
        section["paragraphs"] = [{"en": p, "zh": ""} for p in section_data["paragraphs"]]
        section["passage"] = "\n\n".join(section_data["paragraphs"])
        section["meta"] = {"bank": section_data["bank"]}
        return section
    if kind == "matching":
        section["instructions"] = meta_cfg["instructions"]
        section["paragraphs"] = [{"en": p["text"], "zh": ""} for p in section_data["paragraphs"]]
        section["passage"] = section_data["intro"]
        section["meta"] = {
            "paragraphs": [{"id": p["id"], "text": p["text"]} for p in section_data["paragraphs"]],
            "intro": section_data["intro"],
            "introZh": "",
        }
        return section
    if kind in ("reading1", "reading2"):
        section["instructions"] = meta_cfg["instructions"]
        section["paragraphs"] = [{"en": p, "zh": ""} for p in section_data["paragraphs"]]
        section["passage"] = "\n\n".join(section_data["paragraphs"])
        section["meta"] = {}
        return section
    if kind == "translation":
        section["instructions"] = meta_cfg["instructions"]
        section["passage"] = "\n\n".join(section_data["paragraphs"])
        section["meta"] = {"reference": "", "keyPoints": []}
        return section
    raise ValueError(kind)


def build_questions(kind, section_data, answers, problems, coverage):
    out = []
    data_kind = "listening" if kind == "listening" else ("cloze" if kind == "cloze" else ("matching" if kind == "matching" else "reading"))
    total = 0
    filled = 0
    for q in section_data["questions"]:
        no = q["no"]
        total += 1
        answer = answers.get(no, "")
        if answer:
            filled += 1
        question = {
            "no": no,
            "stem": q.get("stem", ""),
            "options": q.get("options", []),
            "answer": answer,
            "explanation": {},
            "keyWords": [],
        }
        if kind == "listening":
            question["groupLabel"] = q.get("groupLabel", "")
        out.append(question)
        # 校验
        if not answer:
            problems.append(f"{data_kind}: 第 {no} 题无答案（速查表缺该套或该题）")
        if kind in ("listening", "reading1", "reading2"):
            letters = [o["id"] for o in question["options"]]
            if sorted(letters) != LETTERS4:
                missing = [l for l in LETTERS4 if l not in letters]
                extra = [l for l in letters if l not in LETTERS4]
                msg = f"{data_kind}: 第 {no} 题选项字母异常"
                if missing:
                    msg += f" 缺 {''.join(missing)}"
                if extra:
                    msg += f" 多 {''.join(extra)}"
                problems.append(msg)
            if answer and answer not in letters:
                problems.append(f"{data_kind}: 第 {no} 题答案 {answer} 不在选项 {letters} 内")
            if not question["stem"] and kind != "listening":
                problems.append(f"{data_kind}: 第 {no} 题题干为空")
    prev = coverage.get(data_kind, (0, 0))
    coverage[data_kind] = (prev[0] + filled, prev[1] + total)
    return out

def validate_numbering(questions, expected_from, expected_to, problems, tag):
    nos = [q["no"] for q in questions]
    if not nos:
        problems.append(f"{tag}: 无题目")
        return
    if nos != sorted(nos):
        problems.append(f"{tag}: 题号非升序")
    dup = {n for n in nos if nos.count(n) > 1}
    if dup:
        problems.append(f"{tag}: 题号重复 {sorted(dup)}")
    expected = list(range(expected_from, expected_to + 1))
    missing = [n for n in expected if n not in nos]
    extra = [n for n in nos if n not in expected]
    if missing:
        problems.append(f"{tag}: 缺题号 {missing}")
    if extra:
        problems.append(f"{tag}: 多出题号 {extra}")


def extract_paper(year, month, set_no, docx_path, answer_keys):
    paper_id = f"cet4-{year:04d}-{month:02d}-set-{set_no:02d}"
    notes = []
    problems = []
    coverage = {}
    raw = read_visual_lines(docx_path)
    lines = clean_lines(raw, notes)
    lines = split_embedded_qnums(lines)
    regions = find_parts(lines)

    sections = []
    section_kinds = []

    # ---- writing
    if "writing" in regions:
        prompt = parse_writing(lines, regions["writing"])
        if prompt:
            section = build_section(f"{paper_id}-writing", "writing", None, answer_keys, coverage)
            section["meta"]["materials"] = [prompt]
            sections.append(section)
            section_kinds.append("writing")
        else:
            problems.append("写作: docx 中未解析出写作要求")

    # ---- listening
    if "listening" in regions:
        data, _meta = parse_listening(lines, regions["listening"], problems)
        if data:
            section = build_section(f"{paper_id}-listening", "listening", data, answer_keys, coverage)
            section["questions"] = build_questions("listening", data, answer_keys.get("listening", {}), problems, coverage)
            validate_numbering(section["questions"], 1, 25, problems, "听力")
            sections.append(section)
            section_kinds.append("listening")

    # ---- reading 三节
    if "reading" in regions:
        r_start, r_end = regions["reading"]
        # 切 Section A / B / C
        sec_marks = []
        for i in range(r_start, r_end):
            m = SECTION_RE.match(lines[i][0])
            if m:
                sec_marks.append((m.group(1).upper(), i))
        sec_regions = {}
        for k, (letter, idx) in enumerate(sec_marks):
            stop = r_end
            if k + 1 < len(sec_marks):
                stop = sec_marks[k + 1][1]
            sec_regions.setdefault(letter, (idx, stop))

        # Section A → cloze
        if "A" in sec_regions:
            data = parse_cloze(lines, sec_regions["A"], problems)
            if data:
                section = build_section(f"{paper_id}-cloze", "cloze", data, answer_keys, coverage)
                section["questions"] = []
                cloze_ans = answer_keys.get("cloze", {})
                for no in range(26, 36):
                    answer = cloze_ans.get(no, "")
                    section["questions"].append(
                        {
                            "no": no,
                            "stem": f"第 {no} 空",
                            "options": [],
                            "answer": answer,
                            "explanation": {},
                            "keyWords": [],
                        }
                    )
                coverage["cloze"] = (sum(1 for q in section["questions"] if q["answer"]), 10)
                for q in section["questions"]:
                    if not q["answer"]:
                        problems.append(f"选词填空: 第 {q['no']} 题无答案")
                    elif q["answer"] not in {b["id"] for b in data["bank"]}:
                        problems.append(f"选词填空: 第 {q['no']} 答案 {q['answer']} 不在词库字母内")
                if len(data["bank"]) != 15:
                    problems.append(f"选词填空: 词库 {len(data['bank'])} 个（应为 15）")
                sections.append(section)
                section_kinds.append("cloze")
        else:
            problems.append("选词填空: 未找到 Section A")

        # Section B → matching
        if "B" in sec_regions:
            data = parse_matching(lines, sec_regions["B"], problems, notes)
            if data and data["paragraphs"]:
                section = build_section(f"{paper_id}-matching", "matching", data, answer_keys, coverage)
                section["questions"] = build_questions(
                    "matching",
                    {"questions": data["questions"]},
                    answer_keys.get("matching", {}),
                    problems,
                    coverage,
                )
                for q in section["questions"]:
                    if q["answer"] and q["answer"] not in {p["id"] for p in data["paragraphs"]}:
                        problems.append(f"长篇阅读: 第 {q['no']} 答案 {q['answer']} 不在段落字母内")
                validate_numbering(section["questions"], 36, 45, problems, "长篇阅读")
                sections.append(section)
                section_kinds.append("matching")
        else:
            problems.append("长篇阅读: 未找到 Section B")

        # Section C → 两篇仔细阅读
        if "C" in sec_regions:
            c_start, c_end = sec_regions["C"]
            body = lines[c_start:c_end]
            split_idx = None
            for i, (text, _src) in enumerate(body):
                if re.match(r"^\s*Passage\s+(Two|2)\b", text, re.I):
                    split_idx = i
                    break
            halves = []
            if split_idx is None:
                # 退化：用第 51 题定位
                for i, (text, _src) in enumerate(body):
                    m = QNUM_RE.match(norm_ws(text))
                    if m and int(m.group(1)) == 51:
                        split_idx = i
                        break
            if split_idx is not None:
                halves = [(c_start, c_start + split_idx), (c_start + split_idx, c_end)]
            else:
                problems.append("仔细阅读: 未能切分 Passage One / Two")
            for tag, q_from, q_to, half in (
                ("reading1", 46, 50, halves[0] if len(halves) > 0 else None),
                ("reading2", 51, 55, halves[1] if len(halves) > 1 else None),
            ):
                if half is None:
                    continue
                data = parse_reading_passage(lines, half, q_from, q_to, problems, tag, notes)
                if not data:
                    continue
                section = build_section(f"{paper_id}-{tag}", tag, data, answer_keys, coverage)
                section["questions"] = build_questions(
                    tag, {"questions": data["questions"]}, answer_keys.get("reading", {}), problems, coverage
                )
                validate_numbering(section["questions"], q_from, q_to, problems, tag)
                sections.append(section)
                section_kinds.append(tag)
        else:
            problems.append("仔细阅读: 未找到 Section C")

    # ---- translation
    if "translation" in regions:
        paras = parse_translation(lines, regions["translation"])
        if paras:
            section = build_section(f"{paper_id}-translation", "translation", {"paragraphs": paras}, answer_keys, coverage)
            sections.append(section)
            section_kinds.append("translation")
        else:
            problems.append("翻译: docx 中未解析出中文原文")

    # ---- 全局校验
    ids = [s["id"] for s in sections]
    if len(ids) != len(set(ids)):
        problems.append(f"section id 重复: {ids}")
    for order, section in enumerate(sections, start=1):
        section["orderNo"] = order

    missing_sections = [k for k in EXPECTED_ORDER if k not in section_kinds]
    paper = {
        "id": paper_id,
        "title": f"{year}年{month}月 四级真题 · 第{set_no}套",
        "level": "cet4",
        "year": year,
        "month": month,
        "setNo": set_no,
        "sourceNote": f"{year}年{month}月大学英语四级真题（第{set_no}套）· 本地资料，仅作个人练习",
        "durationMin": 130,
        "sections": sections,
        "orderNo": 0,
    }
    return paper, {
        "id": paper_id,
        "sourceFile": str(docx_path),
        "ok": not problems and not missing_sections,
        "sections": section_kinds,
        "missingSections": missing_sections,
        "coverage": {k: f"{v[0]}/{v[1]}" for k, v in sorted(coverage.items())},
        "problems": problems,
        "notes": notes,
    }


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------


def serialize(papers):
    return json.dumps(papers, ensure_ascii=False, indent=1)


def main(argv=None):
    ap = argparse.ArgumentParser(description="抽取 CET-4 真题为 papers JSON")
    ap.add_argument("--check", action="store_true", help="只解析与自检，不写文件")
    ap.add_argument("--debug", default="", help="打印指定套的解析中间结果")
    args = ap.parse_args(argv)

    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass

    if not PACK_ROOT.exists():
        print(
            f"[fatal] 资料目录不存在：{PACK_ROOT}\n"
            "        设置环境变量 CET4_PACK 指向「英语四六级资料合集」的根目录后重试。",
            file=sys.stderr,
        )
        return 2

    report = {
        "output": {"path": str(OUT_PATH)},
        "answerKeys": {},
        "papers": [],
        "totals": {},
        "missingSources": [],
    }

    key_log = {}
    answer_keys = {}
    for kind, path in KEY_FILES.items():
        if not path.exists():
            report["missingSources"].append(str(path))
            answer_keys[kind] = {}
            continue
        answer_keys[kind] = parse_answer_key(path, kind, key_log)
    report["answerKeys"] = key_log

    def keys_for(year, month, set_no):
        out = {}
        for kind in ("listening", "cloze", "matching", "reading"):
            table, matched = lookup_answer_by_sitting(answer_keys, year, month, set_no, kind)
            out[kind] = table
        return out

    papers = []
    for year, month, set_no, path in SET_SOURCES:
        if not path.exists():
            report["missingSources"].append(str(path))
            continue
        paper, info = extract_paper(year, month, set_no, path, keys_for(year, month, set_no))
        papers.append(paper)
        report["papers"].append(info)

    # 按考试时间倒序（与 papers.json 中 cet6 的顺序一致），orderNo 从 1 起
    papers.sort(key=lambda p: (p["year"], p["month"], -p["setNo"]), reverse=True)
    for index, paper in enumerate(papers, start=1):
        paper["orderNo"] = index
        for info in report["papers"]:
            if info["id"] == paper["id"]:
                info["orderNo"] = index
    # 报告也按同样顺序
    order_map = {p["id"]: p["orderNo"] for p in papers}
    report["papers"].sort(key=lambda i: order_map.get(i["id"], 99))

    content = serialize(papers)
    data_bytes = content.encode("utf-8")
    digest = hashlib.sha256(data_bytes).hexdigest()
    report["output"].update({"bytes": len(data_bytes), "sha256": digest, "paperCount": len(papers)})
    report["totals"] = {
        "papers": len(papers),
        "expected": len(SET_SOURCES),
        "ok": sum(1 for i in report["papers"] if i["ok"]),
        "notOk": sum(1 for i in report["papers"] if not i["ok"]),
    }

    if args.debug:
        lines = []
        for info in report["papers"]:
            if info["id"] != args.debug:
                continue
            lines.append(json.dumps(info, ensure_ascii=False, indent=2))
        DEBUG_PATH.parent.mkdir(parents=True, exist_ok=True)
        DEBUG_PATH.write_text("\n".join(lines), encoding="utf-8")
        print(f"[debug] {DEBUG_PATH}")

    # ---- 控制台报告
    print_load = [
        "CET-4 抽取报告",
        "=" * 78,
        f"资料根目录 : {PACK_ROOT}",
        f"答案速查   : " + ", ".join(f"{k}={v.get('entries', 0)} 组" for k, v in report["answerKeys"].items()),
        "",
    ]
    for info in report["papers"]:
        status = "ok" if info["ok"] else "FAIL"
        print_load.append(
            f"{info['id']:<24} sections=[{','.join(info['sections'])}]  {status}"
        )
        print_load.append(
            "    coverage: " + " ".join(f"{k}={v}" for k, v in info["coverage"].items())
        )
        if info["missingSections"]:
            print_load.append("    missing: " + ",".join(info["missingSections"]))
        for problem in info["problems"]:
            print_load.append(f"    ! {problem}")
        for note in info["notes"][:4]:
            print_load.append(f"    · {note[:110]}")
    print_load.append("")
    print_load.append(f"合计: {report['totals']['ok']}/{report['totals']['papers']} ok")
    print_load.append(f"输出: {OUT_PATH}")
    print_load.append(f"      {len(data_bytes)} bytes  sha256={digest}")

    text = "\n".join(print_load)
    print(text)

    report["consoleReport"] = text

    if args.check:
        # --check 只做自检：不写 papers JSON，也不落盘报告
        print("[check] 未写入 papers JSON")
        if OUT_PATH.exists():
            old = OUT_PATH.read_bytes()
            same = hashlib.sha256(old).hexdigest() == digest
            print(f"[check] 现有文件 sha256={hashlib.sha256(old).hexdigest()} 一致={same}")
        # 自检就是门：有卷没达标就以非 0 退出，别让 CI/脚本链误以为一切正常。
        return 0 if report["totals"]["notOk"] == 0 else 1

    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\n报告已写入: {REPORT_PATH}")

    if not papers:
        # 空结果绝不落盘：覆盖掉上一份抽好的数据比不写更糟。
        print("[fatal] 一套都没抽到，拒绝用空数组覆盖已有产出", file=sys.stderr)
        if report["missingSources"]:
            print(f"[fatal] 缺失源文件 {len(report['missingSources'])} 个，例如：", file=sys.stderr)
            for item in report["missingSources"][:5]:
                print(f"        {item}", file=sys.stderr)
        return 2

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUT_PATH.open("w", encoding="utf-8", newline="\n") as fh:
        fh.write(content)
    print(f"已写入: {OUT_PATH} ({len(data_bytes)} bytes)")
    # 源文件缺失 / 有卷不达标 → 非 0，让 `python ... && node import` 真正起到门禁作用
    if report["missingSources"]:
        return 2
    return 0 if report["totals"]["notOk"] == 0 else 1


def lookup_answer_by_sitting(keys, year, month, set_no, kind):
    bucket = keys.get(kind, {})
    for candidate in ((year, month, set_no), (year, month, None)):
        if candidate in bucket:
            return bucket[candidate], candidate
    return {}, None


if __name__ == "__main__":
    raise SystemExit(main())
