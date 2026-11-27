#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""extract-content.py —— 从六级真题解析资料中抽取三类内容，产出站点可直接消费的 JSON。

产物（UTF-8、无 BOM、ensure_ascii=False）：
  data/source/extracted/listening-transcripts.json   听力原文
  data/source/extracted/writing-models.json          写作题目 + 范文
  data/source/extracted/translation-references.json  翻译原文 + 参考译文

数据源（只读）：
  A. 听力原文 PDF（唯一可靠来源，全部有正常文本层）
     <SRC>/【2】…/【1】六级听力真题专项真题（2015-2026.6）/2016-2025.12听力原文/按年份分/*.pdf
  B. 写作/翻译聚合 PDF（按 “年份+月份+套” 分节，均有文本层）
     <SRC>/【2】…/【4】六级写作真题专项（2015-2026.6）/六级写作真题 2015-2026.pdf
                                  …/六级写作范文 2015-2026.pdf
     <SRC>/【2】…/【3】六级翻译真题专项（2015-2026.6）/六级翻译真题 2015-2026.pdf
                                  …/六级翻译范文 2015-2026.pdf
  说明：各期 “03、答案解析” PDF 几乎全是扫描图（0 字符/页），2026.06 三本解析亦为纯图像，
        故不使用；2025.06 / 2026.06 的听力原文 PDF 同样是扫描件（<300 字符），跳过。

对齐策略：只输出 papers 表里存在的 paperId；源文件多出来的期次（2022-09、2023-03 等）
         仅在报告中列出，不生成 id。

幂等：每次都从源文件重建 JSON（先删后写），重复运行结果一致。

用法：
  python scripts/extract-content.py                # 全量抽取 + 自检
  python scripts/extract-content.py --check        # 只跑自检，不写文件
  python scripts/extract-content.py --out DIR      # 换输出目录
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
from pathlib import Path

import pymupdf

# MuPDF 在缺 xref 的扫描件上会刷几百行噪声，关掉
pymupdf.TOOLS.mupdf_display_errors(False)
pymupdf.TOOLS.mupdf_display_warnings(False)

# 中文控制台（GBK）会 UnicodeEncodeError，统一转 UTF-8
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:  # pragma: no cover
    pass

# --------------------------------------------------------------------------- #
# 路径
# --------------------------------------------------------------------------- #
REPO = Path(__file__).resolve().parents[1]
DB_PATH = REPO / "server" / "data" / "app.db"
OUT_DIR = REPO / "data" / "source" / "extracted"
QA_PATH = REPO / ".tmp" / "extract-qa.json"

SRC_ROOT = Path(
    os.environ.get(
        "CET6_SRC",
        r"D:\dsh-work\quark-dl\英语四六级资料合集（2026年最新）",
    )
)
ZHUNXIANG = SRC_ROOT / "【2】四六级专项题汇总（听力、阅读、翻译、作文）" / "六级专项真题（听力、阅读、翻译、作文）"
LT_DIR = ZHUNXIANG / "【1】六级听力真题专项真题（2015-2026.6）" / "2016-2025.12听力原文" / "按年份分"
WR_PROMPT_PDF = ZHUNXIANG / "【4】六级写作真题专项（2015-2026.6）" / "六级写作真题 2015-2026.pdf"
WR_MODEL_PDF = ZHUNXIANG / "【4】六级写作真题专项（2015-2026.6）" / "六级写作范文 2015-2026.pdf"
TR_SRC_PDF = ZHUNXIANG / "【3】六级翻译真题专项（2015-2026.6）" / "六级翻译真题 2015-2026.pdf"
TR_REF_PDF = ZHUNXIANG / "【3】六级翻译真题专项（2015-2026.6）" / "六级翻译范文 2015-2026.pdf"

# --------------------------------------------------------------------------- #
# 文本清洗
# --------------------------------------------------------------------------- #
# 这批 PDF 出自同一套 OCR，错误高度固定、成词率极低，故按“整词替换”修掉。
# 逐条都可核对：源文件里 fbr/Thafs/bom/o f ... 从不作为正常英文出现。
FIXES: list[tuple[str, str]] = [
    # --- 整词错认 -------------------------------------------------------------- #
    (r"\bThafs\b", "That's"),
    (r"\bthafs\b", "that's"),
    (r"\bWhafs\b", "What's"),
    (r"\bwhafs\b", "what's"),
    (r"\bThaf s\b", "That's"),
    (r"\bfbr\b", "for"),
    (r"\bbom\b", "born"),
    (r"\bo f\b", "of"),
    (r"\bm aster\b", "master"),
    (r"\ball owing\b", "allowing"),
    (r"\bMore over\b", "Moreover"),
    (r"\byvith\b", "with"),
    (r"\byvrite\b", "write"),
    (r"\byv(?=[aeiou])", "w"),          # yvords → words（OCR 把 w 认成 yv）
    (r"(?<=\s)-(?=[a-z])", ""),         # to -write → to write；200 -words → 200 words
    (r"\bY ou\b", "You"),
    (r"\bChinas\b", "China's"),
    (r"\bw\s+ell\b", "well"),
    (r"\s-\s?write\b", " write"),
    # --- I / It 被认成 F / T（Fve=Tve=I've, Ifs=It's, Til=Fil=I'll …） ---------- #
    (r"\bTve\b", "I've"),
    (r"\bFve\b", "I've"),
    (r"\bTil\b", "I'll"),
    (r"\bFil\b", "I'll"),
    (r"\bTl\b", "I'll"),
    (r"\bTm\b", "I'm"),
    (r"\bIfs\b", "It's"),
    (r"\bifs\b", "it's"),
    (r"\bril\b", "I'll"),
    # --- 撇号被认成数字 5 / 7 / 9 --------------------------------------------- #
    # 例：Britain5 66,000 species → Britain's ；participants9 income → participants'
    (r"(?<=[a-z])5(?=(?:re|s|ve|ll|d|m|t)\b)", "'"),      # don5t → don't
    (r"(?<=s)[579](?=[\s.,;:!?]|$)", "'"),                # students5 → students'
    (r"(?<=[a-z])[579](?=[\s.,;:!?]|$)", "'s"),           # Britain5 → Britain's
    (r"(?<=[a-z])s7\b", "s'"),                            # students7 → students'
    (r"(\w)\s+'(s|t|re|ve|ll|d|m)\b", r"\1'\2"),          # Gregory 's → Gregory's
    # --- 引号 / 标点 ---------------------------------------------------------- #
    (r"\"'", "“"),         # 起始引号被认成 "'（6 处）
    (r"\$\s+(?=\d)", "$"), # $ 4,000 → $4,000
    (r"；(?=\s|$)", ";"),  # 全角分号出现在英文里
    (r"：(?=\s|$)", ":"),  # 全角冒号出现在英文里
    (r"\s+([,.;!?])(?=\s|$)", r"\1"),   # Oh , → Oh,
    (r"(?<=[A-Za-z]),(?=[A-Za-z])", ", "),      # Paula,what → Paula, what（数字 1,000 不动）
    # 句号被 OCR 成逗号：…resourcefully, When challenged → …resourcefully. When challenged
    # （只对明显的句首功能词生效，避开 “In his book, The Self Delusion” 这类书名/专名）
    (r",\s+(When|We|By|So|They|She|He|It|But|However|Therefore|This|These|Many|Most|Some)\b",
     r". \1"),
    (r"(?<=[A-Za-z0-9.,])\s*一\s*(?=[A-Za-z])", " — "),  # OCR 把破折号打成“一”
    (r"(?<=[a-z]{2}\.)(?=[A-Z][a-z])", " "),    # crucial.These → crucial. These
]

# 写作题目里的引号 OCR 花样（((  ^^  .M  n You can）
PROMPT_FIXES: list[tuple[str, str]] = [
    (r"\(\((?=[A-Za-z])", "“"),
    (r"\^\^", "”"),
    (r"(?<=[a-z\.,])\.M\b", ".”"),
    (r"(?<=[a-z\.,])n\s+(?=You can\b)", "” "),
    # 2023.06 第3套：OCR 把 `sentence “It` 的引号与 It 一起吞了，`. M You can` 的收尾引号被打成 M
    (r"sentence\s+is widely accepted", "sentence “It is widely accepted"),
    (r"\.\s*M\s+(?=You can\b)", ". ” You can"),
    # 2021.12 第1套：below 后面漏了句号（源为 `given below In your essay`）
    (r"below\s+In your essay", "below. In your essay"),
    (r"write,\s*an essay", "write an essay"),
]

CJK_GARBAGE = re.compile(r"[^\x00-\x7f]")

# `/5`、`/9` = “收尾引号+逗号”被 OCR 打坏；后面的词若是“某某说”则判为 `,"`
SLASH_Q_RE = re.compile(r"(?<=[a-z.,!?\"”])/\d(?=\s)")
ATTR_RE = re.compile(
    r"^(?:he|she|they|we|it|[A-Z][a-z]+)\s+"
    r"(?:said|says|told|tel ls|explain(s|ed)?|add(s|ed)?|note(s|d)?|recall(s|ed)?|ask(s|ed)?)\b"
)


def squash(s: str) -> str:
    """折叠所有空白为单空格。"""
    return re.sub(r"\s+", " ", s).strip()


def apply_fixes(s: str, extra: list[tuple[str, str]] | None = None) -> str:
    for pat, rep in FIXES + (extra or []):
        s = re.sub(pat, rep, s)
    return s


def fix_slash_quote(s: str) -> str:
    """修 `/5`、`/9` 这种“收尾引号+逗号”被 OCR 打成的乱码（共 4 处，2/3 这类真分数不算）。

    `ways/5 he said`   → `ways," he said`
    `possible/5 What…` → `possible." What…`（后面不是“某某说”，说明引语整句结束）
    """
    def repl(m: re.Match) -> str:
        return '," ' if ATTR_RE.match(s[m.end():]) else '.” '

    return SLASH_Q_RE.sub(repl, s)


def apply_all_fixes(s: str) -> str:
    """给英文正文用：整词纠错 → 引号/^乱码 → /5 乱码。"""
    return fix_slash_quote(fix_caret(apply_fixes(s)))


def fix_caret(s: str) -> str:
    """修 OCR 把引号/所有格打成 ^ 的地方（共 9 处，全在听力原文与 2021.12 译文）。

    `^^` = 收尾引号；单个 `^` 则看同一段内未配对的 `"` 数：
    奇数说明它其实是 “……”，的收尾引号，否则是所有格 's（father^ → father's）。
    """
    s = s.replace("^^", "”")
    if "^" not in s:
        return s
    paras: list[str] = []
    for para in s.split("\n\n"):
        buf: list[str] = []
        quotes = 0
        for ch in para:
            if ch == '"':
                quotes += 1
                buf.append(ch)
            elif ch == "^":
                buf.append(',"' if quotes % 2 else "'s")
            else:
                buf.append(ch)
        paras.append("".join(buf))
    return "\n\n".join(paras)


def hdr_key(line: str) -> str:
    """把 “2023年0 6 月…第1 套” 这类被 OCR 打散的标题压成无空格形式，便于正则。"""
    return re.sub(r"\s+", "", line)


# --------------------------------------------------------------------------- #
# papers 表
# --------------------------------------------------------------------------- #
def load_papers() -> list[dict]:
    con = sqlite3.connect(f"file:{DB_PATH.as_posix()}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    try:
        rows = con.execute(
            "SELECT id, year, month, set_no, order_no FROM papers ORDER BY order_no"
        ).fetchall()
    finally:
        con.close()
    return [dict(r) for r in rows]


def load_listening_papers() -> list[dict]:
    """只取 DB 里真正有 listening section 的 paper（= 需要原文的那批）。"""
    con = sqlite3.connect(f"file:{DB_PATH.as_posix()}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    try:
        rows = con.execute(
            "SELECT DISTINCT paper_id FROM sections WHERE type = 'listening'"
        ).fetchall()
    finally:
        con.close()
    return {r["paper_id"] for r in rows}


# --------------------------------------------------------------------------- #
# PDF 行提取（带 bbox，用于还原段落）
# --------------------------------------------------------------------------- #
def pdf_rows(path: Path) -> list[tuple[int, float, float, str]]:
    """返回 [(页码, x0, y0, 文本)]，按阅读顺序排序。"""
    doc = pymupdf.open(path)
    rows: list[tuple[int, float, float, str]] = []
    try:
        for pno in range(doc.page_count):
            d = doc[pno].get_text("dict")
            for blk in d["blocks"]:
                for ln in blk.get("lines", []):
                    txt = "".join(sp["text"] for sp in ln["spans"])
                    if txt.strip():
                        rows.append((pno, ln["bbox"][0], ln["bbox"][1], txt))
    finally:
        doc.close()
    rows.sort(key=lambda r: (r[0], round(r[2], 1), r[1]))
    return rows


def pdf_pages_text(path: Path) -> str:
    """整页纯文本 + 页分隔标记，供写作/翻译按标题切段。"""
    doc = pymupdf.open(path)
    try:
        return "\n".join(
            f"<<<PAGE {i + 1}>>>\n" + doc[i].get_text("text") for i in range(doc.page_count)
        )
    finally:
        doc.close()


# --------------------------------------------------------------------------- #
# 一、听力原文
# --------------------------------------------------------------------------- #
HEAD_RE = re.compile(r"^\s*(Conversation|Passage|Recording)\s+(One|Two|Three)\s*$", re.I)
SECTION_RE = re.compile(r"^\s*Section\s*[ABC]\s*$", re.I)
FOOTER_RE = re.compile(r"共\s*\d+\s*页")          # 页脚：英语六级听力原文 第111页,共271页
TITLE_RE = re.compile(r"听力原文")                 # 套标题：2021年06月英语六级听力原文第1套
# 题号：Q1./QI:/Q 9:/Q ll./l. What/1 l .What —— 先压掉空白再匹配，OCR 变体都能吃下
QI_RE = re.compile(r"^(?:[Qq]?[QI1l]{0,3}\d{0,2}|[lI1]\d{0,2}|\d{1,2})[.．,:：]")
ASKDIG = re.compile(
    r"^(What|Why|How|Which|Who|Whom|Whose|When|Where|According|Inwhat|Forwhat)", re.I
)
# 2025.12 那份原文 PDF 把题干与 A)/B)/C)/D) 选项也一起排进来了，必须整行丢掉
OPT_RE = re.compile(r"^\d{0,2}[A-D]\)")
BARE_NUM_RE = re.compile(r"^\d{1,2}\s*[.．]?\s*$")
SPEAKER_RE = re.compile(r"^([MWN]|[A-Z][a-z]{1,12})\s*[:：]")
ASCII_RE = re.compile(r"[A-Za-z]")
QNUM_RE = re.compile(r"\[\s*\d{1,2}\s*\]")          # 题号标记 [1] [2]
PAGE_MARK_RE = re.compile(r"^<<<PAGE \d+>>>$")


def is_question_line(s: str) -> bool:
    """判断该行是否听力题干（源里写作 Q1./QI:/Q 9:/Q ll./l. What/1 l .What 等变体）。"""
    c = re.sub(r"\s+", "", s)
    m = QI_RE.match(c)
    if not m:
        return False
    if c[:1] in "Qq":
        return True
    return bool(ASKDIG.match(c[m.end():]))


def is_option_line(s: str) -> bool:
    """判断该行是否为选择题选项（2025.12 原文 PDF 内嵌了整套选项）。"""
    c = re.sub(r"\s+", "", s)
    if OPT_RE.match(c):
        return True
    return len(re.findall(r"[A-D]\)", c)) >= 2


def parse_listening_pdf(path: Path) -> list[dict]:
    """解析一份听力原文 PDF → [{title, groups:[{label, transcript}]}]。"""
    rows = pdf_rows(path)

    # 1) 逐行归类；页脚必须先判，否则被当成新套标题把内容切碎
    items: list[tuple[str, float, float, str]] = []
    for pno, x0, y0, txt in rows:
        s = txt.strip()
        if FOOTER_RE.search(s):
            continue
        if TITLE_RE.search(s):
            items.append(("TITLE", x0, y0, squash(s)))
        elif SECTION_RE.match(s):
            items.append(("SECT", x0, y0, squash(s)))
        elif HEAD_RE.match(s):
            items.append(("HEAD", x0, y0, squash(s)))
        elif BARE_NUM_RE.match(s) or is_option_line(s):
            continue   # 2025.12 内嵌的 “9.” / “A) …” / “10. A) … C) …” 选项行
        elif is_question_line(s):
            # 题干跨行时，续行不以 Q 开头；统一在下面用 in_q 状态吃掉
            items.append(("Q", x0, y0, s))
        elif not ASCII_RE.search(s):
            continue   # 整行无英文字母 → 中文讲解/页眉
        else:
            items.append(("TXT", x0, y0, s))

    # 题干可能折行：吞掉后续行直到出现 '?'（最多 3 行）
    cleaned: list[tuple[str, float, float, str]] = []
    in_q = 0
    for kind, x0, y0, s in items:
        if kind == "Q":
            in_q = 3 if not s.rstrip().endswith("?") else 0
            continue
        if in_q and kind == "TXT":
            in_q -= 1
            if s.rstrip().endswith("?") or in_q == 0:
                in_q = 0
            continue
        cleaned.append((kind, x0, y0, s))
    items = cleaned

    # 2) 正文左边距（对话轮次/独白续行都贴它）
    xs = [x0 for k, x0, y0, s in items if k == "TXT"]
    left = min(xs) if xs else 0.0

    # 3) 按 TITLE / HEAD 切套、切组
    sets: list[dict] = []
    cur_set: dict | None = None
    cur_group: dict | None = None
    for kind, x0, y0, s in items:
        if kind == "TITLE":
            if cur_group and cur_set:
                cur_set["groups"].append(cur_group)
                cur_group = None
            if cur_set and cur_set["groups"]:
                sets.append(cur_set)
            cur_set = {"title": s, "groups": []}
            continue
        if kind == "HEAD":
            if cur_set is None:
                cur_set = {"title": None, "groups": []}
            if cur_group:
                cur_set["groups"].append(cur_group)
            cur_group = {"label": s, "lines": []}
            continue
        if kind == "TXT" and cur_group is not None:
            cur_group["lines"].append((x0, y0, s))
    if cur_group and cur_set:
        cur_set["groups"].append(cur_group)
    if cur_set and cur_set["groups"]:
        sets.append(cur_set)

    # 4) 组内还原段落：对话按说话人换行，独白按首行缩进换段
    for st in sets:
        for g in st["groups"]:
            lines = g.pop("lines")
            dialogue = any(SPEAKER_RE.match(QNUM_RE.sub("", s)) for _, _, s in lines)
            paras: list[str] = []
            buf: list[str] = []
            for x0, _y, raw in lines:
                s = squash(QNUM_RE.sub("", raw))
                if not s or not ASCII_RE.search(s):
                    continue
                starts = bool(SPEAKER_RE.match(s)) if dialogue else (x0 > left + 8)
                if starts and buf:
                    paras.append(" ".join(buf))
                    buf = [s]
                else:
                    buf.append(s)
            if buf:
                paras.append(" ".join(buf))
            text = "\n\n".join(paras)
            text = re.sub(r"^([MWN])\s*[:：]\s*", r"\1: ", text, flags=re.M)
            text = apply_all_fixes(text)
            text = re.sub(r"[ \t]+", " ", text).strip()
            g["transcript"] = text
    return sets


LT_STEM_RE = re.compile(r"^(\d{4})\.(\d{1,2})六级听力原文(.+)\.pdf$")


def listening_index() -> dict[tuple[int, int, int], tuple[Path, int]]:
    """(year, month, set) -> (pdf 路径, 该文件内第几套 0-based)。"""
    idx: dict[tuple[int, int, int], tuple[Path, int]] = {}
    for p in sorted(LT_DIR.glob("*.pdf")):
        m = LT_STEM_RE.match(p.name)
        if not m:
            continue
        y, mo, rest = int(m.group(1)), int(m.group(2)), m.group(3)
        rest = rest.replace(" ", "")
        if rest in ("第1套", "全1套"):
            idx[(y, mo, 1)] = (p, 0)
        elif rest == "第2套":
            idx[(y, mo, 2)] = (p, 0)
        elif rest == "2套":                      # 单文件含两套（2025.12）
            idx[(y, mo, 1)] = (p, 0)
            idx[(y, mo, 2)] = (p, 1)
        else:
            print(f"[warn] 无法识别的听力原文件名：{p.name}", file=sys.stderr)
    return idx


def build_transcripts(papers: list[dict], want: set[str]) -> tuple[list[dict], list[dict]]:
    idx = listening_index()
    cache: dict[Path, list[dict]] = {}
    out: list[dict] = []
    misses: list[dict] = []
    for p in papers:
        pid = p["id"]
        if pid not in want:
            misses.append({"paperId": pid, "reason": "DB 无 listening section（与该期另一套共用音频）"})
            continue
        key = (p["year"], p["month"], p["set_no"])
        if key not in idx:
            misses.append({"paperId": pid, "reason": "源目录无对应听力原文 PDF（扫描件/缺失）"})
            continue
        path, inner = idx[key]
        if path not in cache:
            cache[path] = parse_listening_pdf(path)
        sets = cache[path]
        if inner >= len(sets):
            misses.append({"paperId": pid, "reason": f"{path.name} 内只解析到 {len(sets)} 套"})
            continue
        groups = [{"label": g["label"], "transcript": g["transcript"]} for g in sets[inner]["groups"]]
        total = sum(len(g["transcript"]) for g in groups)
        if not groups or total < 1200:
            misses.append({"paperId": pid, "reason": f"解析结果过短（{total} 字符），疑似扫描件"})
            continue
        out.append({"paperId": pid, "groups": groups})
    return out, misses


# --------------------------------------------------------------------------- #
# 二/三、写作与翻译：按标题切块的通用工具
# --------------------------------------------------------------------------- #
PAGE_FURNITURE = [
    re.compile(r"^<<<PAGE \d+>>>$"),
    re.compile(r"^英语六级写作参考范文$"),
    re.compile(r"^英语六级写作真题$"),
    re.compile(r"^英语六级翻译真题$"),
    re.compile(r"^英语六级翻译译文$"),
    re.compile(r"^淘宝店"),
    re.compile(r"^第$"),
    re.compile(r"^页$"),
    re.compile(r"^\d{1,3}$"),
]

# 页眉页脚常被 OCR 拼成一整行：“英语六级写作参考范文   第 9 页   淘宝店：叮当助考”
# ← 所以不能只按整行等值判断，必须从命中处截断
FURNITURE_CUT = re.compile(
    r"(淘宝店|英语六级写作参考范文|英语六级写作真题|英语六级翻译真题|英语六级翻译译文"
    r"|六级写作真题专项|<<<PAGE \d+>>>|第\s*\d+\s*页)"
)


def strip_furniture(line: str) -> str:
    """把一行里的页眉页脚尾巴切掉，保留其前可能存在的正文。"""
    return FURNITURE_CUT.split(line.strip())[0].strip()


def is_furniture(line: str) -> bool:
    s = strip_furniture(line)
    if not s:
        return True
    return any(rx.match(s) for rx in PAGE_FURNITURE)


def split_blocks(text: str, keyword: str) -> list[dict]:
    """把聚合 PDF 文本按 “YYYY年M月…keyword…第N套” 标题切成块。

    返回 [{key:(y,m,s), header:原标题行, lines:[...]}]，保持源文件顺序。
    """
    out: list[dict] = []
    cur: dict | None = None
    gen = re.compile(r"(\d{4})年(\d{1,2})月")
    setr = re.compile(r"第(\d)套")
    for raw in text.split("\n"):
        n = hdr_key(raw)
        if len(n) <= 60 and keyword in n and gen.search(n) and setr.search(n):
            gm, sm = gen.search(n), setr.search(n)
            key = (int(gm.group(1)), int(gm.group(2)), int(sm.group(1)))
            cur = {"key": key, "header": raw.strip(), "lines": []}
            out.append(cur)
            continue
        if cur is not None:
            cur["lines"].append(raw)
    return out


def block_text(lines: list[str], joiner: str = " ") -> str:
    """块内正文：丢掉页眉页脚/页码，按空行分段。"""
    paras: list[list[str]] = [[]]
    for raw in lines:
        if not raw.strip():
            if paras[-1]:
                paras.append([])
            continue
        if is_furniture(raw):
            continue
        s = strip_furniture(raw)
        if s:
            paras[-1].append(s)
    return "\n\n".join(joiner.join(p) for p in paras if p).strip()


def dedupe_keep_first(blocks: list[dict]) -> tuple[list[dict], list[dict]]:
    """范文 PDF 里 2023.12→2015.06 整段重复了一次，只留首次出现。"""
    seen: dict[tuple[int, int, int], dict] = {}
    dups: list[dict] = []
    for b in blocks:
        if b["key"] in seen:
            dups.append(b)
            continue
        seen[b["key"]] = b
    return list(seen.values()), dups


def resolve_dup_headers(blocks: list[dict]) -> list[dict]:
    """写作真题 PDF 把 2023.06 第3套 的标题误写成 “第1套”。

    规则：同一 (年,月) 下若标题套号已被占用，则认领该月尚未出现的最小套号。
    """
    used: dict[tuple[int, int], set[int]] = {}
    for b in blocks:
        y, mo, s = b["key"]
        taken = used.setdefault((y, mo), set())
        if s in taken:
            for cand in (1, 2, 3):
                if cand not in taken:
                    b["orig_set"] = s
                    b["key"] = (y, mo, cand)
                    s = cand
                    break
        taken.add(s)
    return blocks

# --------------------------------------------------------------------------- #
PROMPT_START = re.compile(r"(Directions\s*:|For this part\b)", re.I)
PROMPT_END = re.compile(r"(no more than\s*200\s*words\.|at least\s*150\s*words\.)", re.I)


def extract_prompt(raw: str) -> str:
    """截出 Directions 段，切到 “…200 words.” 为止，并保留尾部的 “You should copy …”。"""
    s = apply_fixes(squash(raw))       # 先纠错，否则 yvords / 200 -words 会让终点正则失配
    m = PROMPT_START.search(s)
    if not m:
        return ""
    s = s[m.start():]
    e = PROMPT_END.search(s)
    if e:
        s = s[: e.end()]
        # 尾部固定句 “You should copy the sentence …” 紧跟在下一行，用整块兜底补回
        copy_m = re.search(r"(You should copy the sentence[^.]*\.)", squash(raw), re.I)
        if copy_m and "copy the sentence" not in s:
            s = s + " " + copy_m.group(1)
    s = apply_fixes(s, PROMPT_FIXES)
    s = re.sub(r"\s+([,.;:])", r"\1", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def build_writing(papers: list[dict]) -> tuple[list[dict], dict]:
    info: dict = {}
    pblocks = resolve_dup_headers(split_blocks(pdf_pages_text(WR_PROMPT_PDF), "写作真题"))
    mblocks_all = split_blocks(pdf_pages_text(WR_MODEL_PDF), "写作")
    mblocks, dups = dedupe_keep_first(mblocks_all)
    info["prompt_blocks"] = len(pblocks)
    info["model_blocks_total"] = len(mblocks_all)
    info["model_blocks_deduped"] = len(mblocks)
    info["model_dups"] = [f"{y}-{mo:02d}-set{s}" for (y, mo, s) in [b["key"] for b in dups]]

    pmap = {b["key"]: b for b in pblocks}
    mmap = {b["key"]: b for b in mblocks}
    out: list[dict] = []
    for p in papers:
        key = (p["year"], p["month"], p["set_no"])
        pb, mb = pmap.get(key), mmap.get(key)
        if not pb or not mb:
            continue
        prompt = extract_prompt(block_text(pb["lines"]))
        model = apply_all_fixes(block_text(mb["lines"]))
        model = re.sub(r"[ \t]+", " ", model)
        model = re.sub(r" *\n *", "\n", model).strip()
        if len(model) < 400:
            continue
        out.append({"paperId": p["id"], "prompt": prompt, "model": model})
    return out, info


def build_translation(papers: list[dict]) -> tuple[list[dict], dict]:
    sblocks = split_blocks(pdf_pages_text(TR_SRC_PDF), "翻译真题")
    rblocks = split_blocks(pdf_pages_text(TR_REF_PDF), "翻译参考译文")
    smap = {b["key"]: b for b in sblocks}
    rmap = {b["key"]: b for b in rblocks}
    out: list[dict] = []
    for p in papers:
        key = (p["year"], p["month"], p["set_no"])
        sb, rb = smap.get(key), rmap.get(key)
        if not sb or not rb:
            continue
        zh = block_text(sb["lines"], joiner="")
        zh = re.sub(r"\(\s+", "(", zh)
        zh = re.sub(r"\s+\)", ")", zh)
        zh = re.sub(r"[ \t]+", " ", zh).strip()
        ref = apply_all_fixes(block_text(rb["lines"]))
        ref = re.sub(r"[ \t]+", " ", ref).strip()
        if len(ref) < 100:
            continue
        out.append({"paperId": p["id"], "sourceZh": zh, "reference": ref})
    return out, {"src_blocks": len(sblocks), "ref_blocks": len(rblocks)}


# --------------------------------------------------------------------------- #
# 自检
# --------------------------------------------------------------------------- #
def dup_groups(groups: list[dict]) -> int:
    """组间 60 字符窗口重复计数（判断是否粘连）。"""
    wins: dict[str, str] = {}
    dup = 0
    for g in groups:
        t = g["transcript"]
        for i in range(0, len(t) - 60, 30):
            w = t[i : i + 60]
            if w in wins and wins[w] != g["label"]:
                dup += 1
            wins[w] = g["label"]
    return dup


def ascii_ratio(s: str) -> float:
    if not s:
        return 0.0
    return sum(1 for c in s if ord(c) < 128) / len(s)


def qa(transcripts: list[dict], models: list[dict], refs: list[dict]) -> dict:
    rep: dict = {"transcripts": [], "models": [], "refs": [], "violations": []}
    for t in transcripts:
        chars = sum(len(g["transcript"]) for g in t["groups"])
        mins = min(len(g["transcript"]) for g in t["groups"])
        d = dup_groups(t["groups"])
        brack = sum(len(re.findall(r"\[\s*\d{1,2}\s*\]", g["transcript"])) for g in t["groups"])
        cjk = sum(len(CJK_GARBAGE.findall(g["transcript"])) for g in t["groups"])
        rep["transcripts"].append(
            {"paperId": t["paperId"], "groups": len(t["groups"]), "chars": chars,
             "minGroup": mins, "dupWindows": d, "brackets": brack, "nonAscii": cjk}
        )
        if mins < 1200:
            rep["violations"].append(f"{t['paperId']}: 某组仅 {mins} 字符 (<1200)")
        if d:
            rep["violations"].append(f"{t['paperId']}: 组间重复窗口 {d}")
        if brack:
            rep["violations"].append(f"{t['paperId']}: 残留题号标记 {brack} 处")
    for m in models:
        wc = len(re.findall(r"[A-Za-z']+", m["model"]))
        rep["models"].append(
            {"paperId": m["paperId"], "chars": len(m["model"]), "words": wc,
             "promptChars": len(m["prompt"]), "ascii": round(ascii_ratio(m["model"]), 3)}
        )
        if len(m["model"]) < 400:
            rep["violations"].append(f"{m['paperId']}: 范文仅 {len(m['model'])} 字符 (<400)")
        if not m["prompt"]:
            rep["violations"].append(f"{m['paperId']}: prompt 为空")
    for r in refs:
        rep["refs"].append(
            {"paperId": r["paperId"], "zhChars": len(r["sourceZh"]),
             "refChars": len(r["reference"]), "ascii": round(ascii_ratio(r["reference"]), 3)}
        )
        if len(r["reference"]) < 100:
            rep["violations"].append(f"{r['paperId']}: 译文仅 {len(r['reference'])} 字符 (<100)")
        if ascii_ratio(r["reference"]) <= 0.8:
            rep["violations"].append(f"{r['paperId']}: 译文 ASCII 占比过低")
    return rep


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")


# --------------------------------------------------------------------------- #
def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="只自检不写文件")
    ap.add_argument("--out", default=str(OUT_DIR))
    args = ap.parse_args()
    out_dir = Path(args.out)

    for p in (DB_PATH, LT_DIR, WR_PROMPT_PDF, WR_MODEL_PDF, TR_SRC_PDF, TR_REF_PDF):
        if not p.exists():
            print(f"[fatal] 缺少输入：{p}", file=sys.stderr)
            return 2

    papers = load_papers()
    want = load_listening_papers()
    print(f"papers={len(papers)} 需听力原文={len(want)}")

    transcripts, tmiss = build_transcripts(papers, want)
    models, winfo = build_writing(papers)
    refs, rinfo = build_translation(papers)

    report = qa(transcripts, models, refs)
    report["writing"] = winfo
    report["translation"] = rinfo
    report["transcriptMisses"] = tmiss
    report["coverage"] = {
        "papers": len(papers),
        "transcripts": len(transcripts),
        "models": len(models),
        "refs": len(refs),
        "transcript_total_chars": sum(
            len(g["transcript"]) for t in transcripts for g in t["groups"]
        ),
    }
    missing_models = [p["id"] for p in papers if p["id"] not in {m["paperId"] for m in models}]
    missing_refs = [p["id"] for p in papers if p["id"] not in {r["paperId"] for r in refs}]
    report["missingModels"] = missing_models
    report["missingRefs"] = missing_refs

    print(json.dumps(report["coverage"], ensure_ascii=False))
    print(f"violations={len(report['violations'])}")
    for v in report["violations"][:20]:
        print("  !", v)
    if report["missingModels"]:
        print("missing models:", report["missingModels"])
    if report["missingRefs"]:
        print("missing refs:", report["missingRefs"])

    if not args.check:
        write_json(out_dir / "listening-transcripts.json", transcripts)
        write_json(out_dir / "writing-models.json", models)
        write_json(out_dir / "translation-references.json", refs)
        QA_PATH.parent.mkdir(parents=True, exist_ok=True)
        write_json(QA_PATH, report)
        print(f"written -> {out_dir}")
        print(f"qa     -> {QA_PATH}")
    # 校验结果必须影响退出码，否则「比对选项/校验题号」的成本一点收益都没有。
    # violations 是硬失败；缺范文/缺译文是源侧缺口，只告警不拦（已在上方列出）。
    return 0 if not report["violations"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
