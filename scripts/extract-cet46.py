"""把 CET46-Resources 的真题整理成项目自己的题库 JSON。

为什么要两个来源拼：
  · 题干与选项 —— 用 `真题Word/*.doc`（Word 里的文字是干净的，选项按 A–D 顺序排；
    真题 PDF 的文字层是「双栏 + 双图层」，抽出来选项会交错成 A/C/B/D）。
  · 答案 / 范文 / 译文 / 听力原文 —— 只能用 `答案解析/*.pdf` 的 OCR 结果（那份 PDF 的文字层
    是自定义字体，抽出来是 `౽౻౼ಂᎠಁ` 之类乱码），OCR 文本由 `.tmp/ocr-cet46.py` 产出。

用法：
  python scripts/extract-cet46.py                     # 默认处理已 OCR 过的月份
  python scripts/extract-cet46.py 2016.06 2017.06     # 指定月份
  python scripts/extract-cet46.py --check             # 只自检，不写文件
输出：
  data/source/extracted/cet46-papers.json（schema 对齐 cet4-papers.json）
  .tmp/cet46-report.json（逐套覆盖率与问题）
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(os.environ.get("CET46_DIR") or ROOT / ".tmp" / "cet46-full")
OCR = Path(os.environ.get("CET46_OCR") or ROOT / ".tmp" / "cet46-ocr")
DOC_CACHE = ROOT / ".tmp" / "cet46-doc"
OUT = ROOT / "data" / "source" / "extracted" / "cet46-papers.json"
REPORT = ROOT / ".tmp" / "cet46-report.json"

LEVELS = {"cet6": "六级真题", "cet4": "四级真题"}
MONTH_RE = re.compile(r"^(\d{4})\.(\d{2})$")
PART_RE = re.compile(r"^Part\s*[ⅠⅡⅢⅣIVX]+\s*|^Part\s*\d+\s")
QUESTION_RE = re.compile(r"^(\d{1,2})\s*[.．、]\s*([A-D])\s*[.．、)）]?\s*(.+)$")
STEM_RE = re.compile(r"^(\d{1,2})\s*[.．、]\s*(?![A-D][.．、)）])(.+)$")
OPTION_RE = re.compile(r"^([A-D])\s*[.．、)）]\s*(.+)$")
BANK_RE = re.compile(r"^([A-O])\s*[.．、)）]\s*([A-Za-z][A-Za-z'\- ]*)$")
BANK_SCAN_RE = re.compile(r"([A-O])\s*[.．、)）]\s*([A-Za-z][A-Za-z'\-]*)")
PARA_RE = re.compile(r"^\[([A-O])\]\s*(.*)$")
# 有的月份写成 A) / A. / A．，与 [A] 两种都要认
PARA_ALT_RE = re.compile(r"^([A-O])\s*[)）.．、]\s*(.*)$")
STATEMENT_RE = re.compile(r"^(\d{2})\s*[.．、]\s*(.+)$")
ANSWER_RE = re.compile(r"^(\d{1,2})\s*[.．、]?\s*([A-O])$")
# 2026.06 那批「可搜索真题 PDF」把题号和选项拆成两行（`1.` 单独一行，四行 A)–D) 跟在后面），
# 词库/答案速查也是「裸题号 + 裸字母」交替，所以需要单独的裸行规则。
BARE_NO_RE = re.compile(r"^(\d{1,2})\s*[.．、]?$")
BARE_LETTER_RE = re.compile(r"^([A-O])$")
KEY_HEAD_RE = re.compile(r"^答案速查")
# 2025.12 那批 PDF 把选项拆成「`B)` 一行 + 正文下一行」，字母行也算选项头
OPTION_LETTER_RE = re.compile(r"^([A-D])\s*[.．、)）]\s*$")
PARA_LETTER_RE = re.compile(r"^([A-O])\s*[.．、)）]?\s*$")
# 陈述行只认 36–45（带可选序号前缀 `1. 36. …`），避免把正文里的数字当陈述
STATEMENT_ONLY_RE = re.compile(r"^(?:\d{1,2}\s*[.．、]\s*)?(3[6-9]|4[0-5])\s*[.．、]\s*(.+)$")

ANSWER_KEY = ROOT / "data" / "source" / "extracted" / "answer-key.json"


def load_answer_key() -> dict[str, dict[str, str]]:
    """人工抄录的答案表（scripts/build-answer-key.py 产出）。

    解析 PDF 的文字层是自定义字体，OCR 出来的「答案精析」既没有题号也不连续，
    所以答案以这份表为准，OCR 只用来取范文、译文、听力原文。
    """
    if not ANSWER_KEY.exists():
        print("[warn] 没有 answer-key.json，答案只能靠 OCR（先跑 python scripts/build-answer-key.py）", file=sys.stderr)
        return {}
    payload = json.loads(ANSWER_KEY.read_text(encoding="utf-8"))
    return {paper_id: table for paper_id, table in payload.get("papers", {}).items()}


KEY = load_answer_key()
CJK_RE = re.compile(r"[\u4e00-\u9fff]")

# 六级听力一套固定七段，解析 PDF 里的顺序就是「两段对话 → 两篇短文 → 三篇讲座」。
CET6_QUESTION_LABELS = (
    (22, "Recording Three"),
    (19, "Recording Two"),
    (16, "Recording One"),
    (12, "Passage Two"),
    (9, "Passage One"),
    (5, "Conversation Two"),
    (1, "Conversation One"),
)
CET6_LISTENING_LABELS = (
    "Conversation One",
    "Conversation Two",
    "Passage One",
    "Passage Two",
    "Recording One",
    "Recording Two",
    "Recording Three",
)

SECTION_TITLES = {
    "writing": "Writing",
    "listening": "Listening Comprehension",
    "cloze": "Reading · Section A",
    "matching": "Reading · Section B",
    "reading": "Reading · Section C",
    "translation": "Translation",
}


# --------------------------------------------------------------------------- 文本来源


def doc_text(path: Path) -> str:
    """用 Word COM 取 .doc/.docx/.rtf 的纯文本；结果缓存到 .tmp/cet46-doc。"""
    cache = DOC_CACHE / path.parent.parent.name / f"{path.stem}.txt"
    if cache.exists():
        cached = cache.read_text(encoding="utf-8")
        if len(cached) > 1000 or cached == "":
            return cached

    try:
        import win32com.client  # type: ignore[import-not-found]
    except ModuleNotFoundError:
        print("[warn] 没有 pywin32，跳过 Word 取文：pip install pywin32", file=sys.stderr)
        return ""

    app = win32com.client.DispatchEx("Word.Application")
    app.Visible = False
    try:
        try:
            doc = app.Documents.Open(str(path.resolve()), ReadOnly=True, AddToRecentFiles=False)
        except Exception as exc:  # Word 打不开的 .doc（源仓库里确有几份损坏）不能让整批断掉
            print(f"[warn] {path.name} 打不开：{exc}", file=sys.stderr)
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_text("", encoding="utf-8")
            return ""
        try:
            text = doc.Content.Text
        finally:
            doc.Close(0)
    finally:
        app.Quit()

    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(text, encoding="utf-8")
    return text


def ocr_text(level: str, month: str, set_no: int) -> str:
    folder = OCR / LEVELS[level] / month
    if not folder.exists():
        return ""
    for file in sorted(folder.glob("*.txt")):
        if set_of(file.name) == set_no:
            return file.read_text(encoding="utf-8")
    return ""


def set_of(name: str) -> int | None:
    cn = re.search(r"第\s*([123一二三])\s*套", name)
    if cn:
        digit = {"一": 1, "二": 2, "三": 3}.get(cn[1]) or int(cn[1]) if cn[1].isdigit() or cn[1] in "一二三" else None
        if digit:
            return digit
    # `cet6_2025_12_1.pdf` 与 `cet6_2025_12_1_ans.pdf` 都要认出「第 1 套」
    tail = re.search(r"[_\-](\d)(?=\D|$)", name)
    return int(tail.group(1)) if tail else None


ROMAN_FIX = str.maketrans({"Ⅰ": "I", "Ⅱ": "II", "Ⅲ": "III", "Ⅳ": "IV", "ⅰ": "i", "ⅱ": "ii", "ⅲ": "iii"})


def lines_of(text: str) -> list[str]:
    # 有几份 .doc 用全角罗马数字（Part Ⅱ / Part Ⅲ），不归一就切不出阅读部分
    return [line.translate(ROMAN_FIX).strip() for line in text.replace("\r", "\n").split("\n") if line.strip()]


def pdf_text(path: Path) -> str:
    """只有真题 PDF 的月份（2025.12 / 2026.06）：这些是可搜索 PDF，直接取文本层。"""
    try:
        import pymupdf
    except ImportError:  # pragma: no cover - 环境缺依赖时给出可执行的提示
        print("[fatal] 需要 pymupdf：pip install pymupdf", file=sys.stderr)
        return ""
    with pymupdf.open(path) as document:
        return "\n".join(page.get_text() for page in document)


def ans_pdf_text(level: str, month: str, set_no: int) -> str:
    """`答案解析/*_ans.pdf`（2025.12 / 2026.06 六级）：里面有答案、参考范文与参考译文。"""
    folder = SRC / LEVELS[level] / month / "答案解析"
    if not folder.exists():
        return ""
    for file in sorted(folder.glob("*.pdf")):
        if set_of(file.name) == set_no:
            return pdf_text(file)
    return ""


def md_answers(level: str, month: str) -> dict[int, dict]:
    """四级 2026.06 的答案在 markdown 表里（听力 1–25、阅读 26–55），另有逐套学习示例。

    返回 {套号: {"answers": {题号: 字母}, "model": 范文, "reference": 译文}}。
    """
    folder = SRC / LEVELS[level] / month / "答案解析"
    if not folder.exists():
        return {}
    files = sorted(folder.glob("*.md"))
    if not files:
        return {}
    out: dict[int, dict] = {}
    cursor: int | None = None
    mode: str | None = None
    current_set: int | None = None
    buffer: list[str] = []

    def flush() -> None:
        nonlocal buffer
        if mode and current_set and buffer:
            out.setdefault(current_set, {})[mode] = "\n".join(buffer).strip()
        buffer = []

    for line in files[0].read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            flush()
            mode = None
            hit = re.search(r"第\s*(\d)\s*套", line)
            if hit:
                current_set = int(hit.group(1))
                cursor = None
            elif line.startswith(("## 听力", "## 阅读")):
                cursor = 1 if line.startswith("## 听力") else 26
            else:
                cursor = None
            continue
        if line.startswith("### "):
            flush()
            cursor = None
            mode = "model" if "写作" in line else "reference" if "翻译" in line else None
            continue
        if mode is not None:
            if line.strip():
                buffer.append(line.strip())
            continue
        if cursor is None:
            continue
        row = re.match(r"^\|\s*第\s*(\d)\s*套\s*\|(.+)\|\s*$", line)
        if not row:
            continue
        letters = [item for group in row.group(2).split("|") for item in group.split()]
        table = out.setdefault(int(row.group(1)), {}).setdefault("answers", {})
        for offset, letter in enumerate(letters):
            if re.fullmatch(r"[A-O]", letter):
                table[cursor + offset] = letter
    flush()
    return out


def split_answer_key(lines: list[str]) -> tuple[list[str], dict[int, str]]:
    """把真题 PDF 末尾自带的「答案速查」从正文里切出来。

    2026.06 那批 PDF 把答案印在最后（`答案速查（第1套）` → 裸题号/裸字母交替），
    不切走的话这些行会当成题目进题库。
    """
    start = next((index for index, line in enumerate(lines) if KEY_HEAD_RE.match(line)), None)
    if start is None:
        return lines, {}
    answers: dict[int, str] = {}
    pending: int | None = None
    for line in lines[start + 1 :]:
        match = ANSWER_RE.match(line)
        if match:
            answers.setdefault(int(match.group(1)), match.group(2))
            pending = None
            continue
        bare = BARE_NO_RE.match(line)
        if bare:
            pending = int(bare.group(1))
            continue
        letter = BARE_LETTER_RE.match(line)
        if letter and pending is not None:
            answers.setdefault(pending, letter.group(1))
            pending = None
    return lines[:start], answers


# --------------------------------------------------------------------------- 题干与选项


def part_slices(lines: list[str]) -> dict[str, list[str]]:
    """按 Part Ⅰ/Ⅱ/Ⅲ/Ⅳ 切段。

    三种版式：`Part I Writing (30 minutes)`、`Part I · Writing`，以及 2026.06 里只写
    `Part I` / `Part II` 的（标题里没有题型字样）。后一种按出现顺序对应写/听/读/译。
    """
    order_names = ["writing", "listening", "reading", "translation"]
    marks: list[tuple[str, int]] = []
    for index, line in enumerate(lines):
        if not PART_RE.match(line):
            continue
        if "Writing" in line or "Ⅰ" in line[:8]:
            kind = "writing"
        elif "Listening" in line:
            kind = "listening"
        elif "Reading" in line:
            kind = "reading"
        elif "Translation" in line:
            kind = "translation"
        else:
            slot = len(marks)
            if slot >= len(order_names):
                continue
            kind = order_names[slot]
        marks.append((kind, index))
    slices: dict[str, list[str]] = {}
    for order, (name, start) in enumerate(marks):
        end = marks[order + 1][1] if order + 1 < len(marks) else len(lines)
        slices.setdefault(name, lines[start + 1 : end])
    return slices


def parse_choices(lines: list[str]) -> dict[int, dict]:
    """从一串行里抽「题号 + A–D 选项」。"""
    found: dict[int, dict] = {}
    current: int | None = None
    pending_option: tuple[int, str] | None = None
    for line in lines:
        head = QUESTION_RE.match(line)
        if head:
            no, letter, text = int(head.group(1)), head.group(2), head.group(3).strip()
            if not text or text.startswith((")", "）")) or "marked" in text:
                continue
            current = no
            pending_option = None
            found.setdefault(no, {"stem": "", "options": {}})
            found[no]["options"].setdefault(letter, text)
            continue
        stem = STEM_RE.match(line)
        if stem:
            no = int(stem.group(1))
            current = no
            pending_option = None
            found.setdefault(no, {"stem": stem.group(2).strip(), "options": {}})
            if not found[no]["stem"]:
                found[no]["stem"] = stem.group(2).strip()
            continue
        option = OPTION_RE.match(line)
        if option and current is not None:
            letter, text = option.group(1), option.group(2).strip()
            if len(text) < 2 or "marked" in text or text.startswith((")", "）")):
                continue
            pending_option = None
            found[current]["options"].setdefault(letter, text)
            continue
        lone = OPTION_LETTER_RE.match(line)
        if lone and current is not None:
            # `B)` 一行、正文下一行：先占位，正文到了再填
            pending_option = (current, lone.group(1))
            continue
        bare = BARE_NO_RE.match(line)
        if bare:
            # 只有题号、没有题干也没有选项：题号单独一行，四行选项跟在后面
            current = int(bare.group(1))
            pending_option = None
            found.setdefault(current, {"stem": "", "options": {}})
            continue
        if pending_option and len(line) > 1:
            pending_no, pending_letter = pending_option
            found[pending_no]["options"].setdefault(pending_letter, line.strip())
            pending_option = None
    return found


def to_options(options: dict[str, str]) -> list[dict]:
    return [{"id": letter, "text": options[letter]} for letter in sorted(options)]


def split_section(lines: list[str], label_re: str) -> dict[str, list[str]]:
    """把 listening/reading 的三段 Section A/B/C 分开。"""
    out: dict[str, list[str]] = {}
    current = None
    for line in lines:
        match = re.match(label_re, line)
        if match:
            current = match.group(1)
            out[current] = []
            continue
        if current:
            out[current].append(line)
    return out


def drop_directions(lines: list[str]) -> list[str]:
    kept = []
    for line in lines:
        if line.startswith(("Directions", "Questions ")) or re.match(r"^Section\s+[ABC]\s*$", line):
            continue
        kept.append(line)
    return kept


# --------------------------------------------------------------------------- 主流程


def build_sections(
    paper_id: str, level: str, month: str, set_no: int, paper: str, ocr: str, extra: dict | None = None
) -> tuple[list[dict], dict]:
    lines, paper_answers = split_answer_key(lines_of(paper))
    parts = part_slices(lines)
    answers, model, model_zh, reference, transcript, transcript_chunks = parse_ocr(ocr)
    # 真题 PDF 末尾自带的答案速查是官方口径，比 OCR 从解析页里猜出来的可靠，先覆盖
    answers.update(paper_answers)
    key_answers = KEY.get(paper_id, {})
    for number, letter in key_answers.items():
        answers[int(number)] = letter  # 人工抄录优先于 PDF 答案速查与 OCR
    extra = extra or {}
    for number, letter in (extra.get("answers") or {}).items():
        answers.setdefault(int(number), letter)  # 四级 2026.06：答案只在 markdown 表里
    model = extra.get("model") or model
    reference = extra.get("reference") or reference
    problems: list[str] = []
    sections: list[dict] = []

    def make(order: int, kind: str, payload: dict) -> dict:
        suffix = kind if kind != "reading" else f"reading-{order}"
        return {
            "id": f"{paper_id}-{suffix}",
            "type": kind,
            "orderNo": order,
            "title": SECTION_TITLES[kind],
            "passageTitle": payload.get("passageTitle", ""),
            "passage": payload.get("passage", ""),
            "translation": payload.get("translation", ""),
            "paragraphs": payload.get("paragraphs", []),
            "instructions": payload.get("instructions", ""),
            "audioFile": None,
            "durationMin": None,
            "meta": payload.get("meta", {}),
            "questions": payload.get("questions", []),
        }

    # —— Part I Writing
    writing = [line for line in parts.get("writing", []) if not line.startswith("Part ")]
    prompt = " ".join(writing).strip()[:1600]
    if not prompt:
        problems.append("writing 题干为空")
    sections.append(
        make(
            1,
            "writing",
            {
                "passage": prompt,
                "instructions": prompt,
                "meta": {"title": prompt[:80], "opening": "", "materials": [], "model": model, "modelZh": model_zh},
            },
        )
    )

    # —— Part II Listening（Section A 1–8 / B 9–15 / C 16–25）
    listening_lines = parts.get("listening", [])
    groups = split_section(listening_lines, r"^Section\s+([ABC])\b")
    ceiling = {no: "Section A" for no in range(1, 9)}
    ceiling.update({no: "Section B" for no in range(9, 16)})
    ceiling.update({no: "Section C" for no in range(16, 26)})
    choices = parse_choices(drop_directions(listening_lines))
    listening_questions = []
    for no in range(1, 26):
        item = choices.get(no)
        options = to_options(item["options"]) if item else []
        if len(options) != 4:
            problems.append(f"听力第 {no} 题选项 {len(options)} 个")
        listening_questions.append(
            {
                "no": str(no),
                "stem": "",
                "options": options,
                "answer": answers.get(no, ""),
                "explanation": {},
                "keyWords": [],
                "groupLabel": ceiling[no],
            }
        )
    sections.append(
        make(
            2,
            "listening",
            {
                "questions": listening_questions,
                "meta": {
                    "groups": [
                        {"label": "Section A", "from": "1", "to": "8"},
                        {"label": "Section B", "from": "9", "to": "15"},
                        {"label": "Section C", "from": "16", "to": "25"},
                    ],
                    "transcript": transcript,
                    # 前端听力原文卡按 meta.transcripts 分节渲染，逐块带 label；
                    # 六级一套固定七段（两段对话、两篇短文、三篇讲座），顺序与解析 PDF 一致。
                    "transcripts": [
                        {"label": label, "transcript": chunk}
                        for label, chunk in transcript_chunks
                    ],
            "transcriptNote": transcript_note(transcript_chunks),
                },
            },
        )
    )

    # —— Part III Section A 选词填空 26–35
    reading_lines = parts.get("reading", [])
    reading_groups = split_section(reading_lines, r"^Section\s+([ABC])\b")
    cloze_lines = reading_groups.get("A", [])
    bank: list[dict] = []
    passage_parts: list[str] = []
    # 词库区可能是「一行一个」「一行两个（两栏）」「整段一行」，而 2025.12 那批 PDF
    # 还会把「F)」与「disregard」拆在相邻两行——所以先把词库整段拼成一串再扫。
    cleaned = [line for line in cloze_lines if not line.startswith(("Directions", "Questions "))]
    bank_start = next(
        (
            index
            for index, line in enumerate(cleaned)
            # 2026.06 / 2025.12 四级这批 PDF 是「一行一个 A) anywhere」，
            # 所以单条匹配也算词库起点；`Word Bank` 字样与两栏一行继续兼容
            if re.search(r"Word\s*Bank", line)
            or len(BANK_SCAN_RE.findall(line)) >= 2
            or (len(BANK_SCAN_RE.findall(line)) == 1 and re.match(r"^[A-O]\s*[)）.．、]", line))
        ),
        None,
    )
    if bank_start is None:
        passage_parts = cleaned
    else:
        passage_parts = cleaned[:bank_start]
        joined = " ".join(cleaned[bank_start:])
        collected: dict[str, str] = {}
        for item in BANK_SCAN_RE.finditer(joined):
            collected.setdefault(item.group(1), item.group(2).strip())
        bank = [{"id": key, "text": collected[key]} for key in sorted(collected)]
    cloze_passage = "\n".join(passage_parts)
    if len(bank) != 15:
        problems.append(f"选词填空词库 {len(bank)} 个（应为 15）")
    bank_index = {item["text"].strip().lower(): item["id"] for item in bank}
    for index in range(26, 36):
        raw = answers.get(index, "")
        if raw and raw.lower() in bank_index:
            answers[index] = bank_index[raw.lower()]
    cloze_questions = [
        {
            "no": str(26 + index),
            "stem": f"第 {26 + index} 空",
            "options": [],
            "answer": answers.get(26 + index, ""),
            "explanation": {},
            "keyWords": [],
        }
        for index in range(10)
    ]
    sections.append(make(3, "cloze", {"passage": cloze_passage, "meta": {"bank": bank}, "questions": cloze_questions}))

    # —— Part III Section B 段落匹配 36–45
    matching_lines = reading_groups.get("B", [])
    paragraphs: list[dict] = []
    statements: dict[int, str] = {}
    heading = ""
    body_lines = [line for line in matching_lines if not line.startswith(("Directions", "Questions "))]
    # 两种版式都有：2026.06 把 A)–M) 段落放在 36–45 陈述之前，2025.12 反过来。
    # 所以不能按「第一条陈述」切，只能逐行分类：陈述行入 statements，字母行入段落区，
    # 其余行在有 current_stmt 时算上一条陈述的续行，否则算段落区的续行。
    paragraph_lines: list[str] = []
    current_stmt: int | None = None
    for line in body_lines:
        statement = STATEMENT_ONLY_RE.match(line)
        if statement:
            current_stmt = int(statement.group(1))
            statements[current_stmt] = statement.group(2).strip()
            continue
        if re.match(r"^[A-O]\s*[)）.．、]", line):
            current_stmt = None
            paragraph_lines.append(line)
            continue
        if current_stmt is not None and len(line) > 2:
            statements[current_stmt] = f"{statements[current_stmt]} {line}".strip()
            continue
        paragraph_lines.append(line)
    # 段落字母可能是行首（A) …）、单独一行、或粘在上一段末尾（… design. L)），
    # 所以整段拼成一串再按「字母 + )」切，切完的每一片就是一段正文
    joined = " ".join(paragraph_lines)
    marks = list(re.finditer(r"(?:^|\s)([A-O])\)\s*", joined))
    if marks:
        heading = joined[: marks[0].start()].strip()
    for order, mark in enumerate(marks):
        if len(paragraphs) >= 15:
            break
        end = marks[order + 1].start() if order + 1 < len(marks) else len(joined)
        paragraphs.append({"id": mark.group(1), "text": joined[mark.end() : end].strip()})
    if len(paragraphs) < 10:
        problems.append(f"匹配段落 {len(paragraphs)} 段（少于 10 段）")
    matching_questions = [
        {
            "no": str(36 + index),
            "stem": statements.get(36 + index, ""),
            "options": [],
            "answer": answers.get(36 + index, ""),
            "explanation": {},
            "keyWords": [],
        }
        for index in range(10)
    ]
    sections.append(
        make(
            4,
            "matching",
            {
                "passage": heading,
                "passageTitle": heading,
                "paragraphs": [{"en": item["text"], "zh": ""} for item in paragraphs],
                "meta": {"paragraphs": paragraphs, "intro": heading, "introZh": ""},
                "questions": matching_questions,
            },
        )
    )

    # —— Part III Section C 仔细阅读 46–55（两篇，各 5 题）
    raw_c = reading_groups.get("C", [])
    # 第二篇的标题常被并进正文（只有「Questions 51 to 55」这条线可靠），所以按题号区间切；
    # 注意标志行随后会被 drop_directions 删掉，必须在删之前定位。
    block_starts = [
        index for index, line in enumerate(raw_c) if re.match(r"^Questions\s+(46|51)\s+to\s+(50|55)", line)
    ]
    if len(block_starts) < 2:
        block_starts = [index for index, line in enumerate(raw_c) if line.startswith("Passage")]
    section_c = drop_directions(raw_c)
    if len(block_starts) < 2:
        problems.append(f"仔细阅读只找到 {len(block_starts)} 篇")
        block_starts = block_starts or [0]
        block_starts.append(len(section_c))
    for order, (first, base) in enumerate(zip([46, 51], range(len(block_starts)))):
        start = block_starts[base]
        end = block_starts[base + 1] if base + 1 < len(block_starts) else len(section_c)
        block = section_c[start + 1 : end]
        body: list[str] = []
        for line in block:
            if QUESTION_RE.match(line):
                break
            body.append(line)
        choices = parse_choices(block)
        questions = []
        for index in range(5):
            no = first + index
            item = choices.get(no)
            options = to_options(item["options"]) if item else []
            if len(options) != 4:
                problems.append(f"阅读第 {no} 题选项 {len(options)} 个")
            stem = ""
            for line in block:
                head = QUESTION_RE.match(line) or STEM_RE.match(line)
                if head and int(head.group(1)) == no:
                    stem = head.group(head.lastindex).strip()
                    break
            questions.append(
                {
                    "no": str(no),
                    "stem": stem,
                    "options": options,
                    "answer": answers.get(no, ""),
                    "explanation": {},
                    "keyWords": [],
                }
            )
        sections.append(
            make(
                5 + order,
                "reading",
                {"passage": "\n".join(body), "questions": questions},
            )
        )

    # —— Part IV Translation
    translation_lines = drop_directions(parts.get("translation", []))
    source_zh = "\n".join(line for line in translation_lines if CJK_RE.search(line)).strip()
    if not source_zh:
        problems.append("翻译中文原文为空")
    sections.append(make(7, "translation", {"passage": source_zh, "meta": {"reference": reference, "keyPoints": []}}))

    coverage = {
        "answers": sum(1 for section in sections for q in section["questions"] if q["answer"]),
        "answersFromKey": len(key_answers),
        "answersFromPdf": len(paper_answers),
        "questions": sum(len(section["questions"]) for section in sections),
        "model": len(model),
        "modelZh": len(model_zh),
        "reference": len(reference),
        "transcript": len(transcript),
        "bank": len(bank),
        "paragraphs": len(paragraphs),
    }
    return sections, {"coverage": coverage, "problems": problems}


def parse_ocr(text: str) -> tuple[dict[int, str], str, str, str, str, list[str]]:
    """从 OCR 解析文本里取答案、范文、范文译文、翻译参考译文、听力原文（含逐段）。"""
    if not text:
        return {}, "", "", "", "", []
    lines = lines_of(text)
    answers: dict[int, str] = {}
    pending: int | None = None
    for line in lines:
        match = ANSWER_RE.match(line)
        if match:
            answers.setdefault(int(match.group(1)), match.group(2))
            pending = None
            continue
        bare = BARE_NO_RE.match(line)
        if bare:
            pending = int(bare.group(1))
            continue
        letter = BARE_LETTER_RE.match(line)
        if letter and pending is not None:
            answers.setdefault(pending, letter.group(1))
            pending = None
            continue
        word = re.match(r"^(\d{1,2})\s*[.．、]\s*([0-9A-O])\s*[)）.．]?\s*([A-Za-z][A-Za-z'\- ]{1,20})$", line)
        if word:
            answers.setdefault(int(word.group(1)), word.group(3).strip())

    def block(start_pattern: str, stop_patterns: list[str], limit: int = 6000) -> str:
        collecting = False
        buffer: list[str] = []
        for line in lines:
            if not collecting:
                if re.search(start_pattern, line):
                    collecting = True
                continue
            if any(re.search(stop, line) for stop in stop_patterns):
                break
            buffer.append(line)
            if sum(len(item) for item in buffer) > limit:
                break
        return "\n".join(buffer).strip()

    model = block(r"【范文】|满分范文|参考范文", [r"【译文】|参考译文|范文译文"])
    model_zh = block(r"【译文】", [r"Part\s*[ⅡⅢⅣ]|听力原文"])
    reference = block(r"参考译文", [r"Part\s*[ⅠⅡⅢ]|听力原文"], limit=4000)

    # 听力原文：从第一处「听力原文」到下一处「解析」/文末
    transcripts: list[str] = []
    for index, line in enumerate(lines):
        if "听力原文" not in line:
            continue
        chunk: list[str] = []
        for follow in lines[index + 1 :]:
            if re.search(r"听力原文|【解析】|^Part\s", follow):
                break
            chunk.append(follow)
        if chunk:
            transcripts.append("\n".join(chunk).strip())

    # 标签不能按出现顺序硬套：解析册常常只印 Section B/C 的原文（Section A 对话没有），
    # 按顺序套就会把第一篇 Passage 标成 Conversation One。改为看每段开头方括号里的题号
    # （[9] = Passage One、[12] = Passage Two、[19] = Recording Two…），推不出来才顺延。
    usable: list[tuple[str, str]] = []
    used: set[str] = set()
    previous: str | None = None
    cursor = 0
    for item in transcripts:
        text_value = item.strip()
        if len(text_value) < 80:
            continue
        head = text_value[:140]
        match = re.search(r"\[\s*(\d{1,2})\s*\]", head)
        label = None
        if match:
            no = int(match.group(1))
            for start_no, name in CET6_QUESTION_LABELS:
                if no >= start_no:
                    label = name
                    break
        if label is None or label in used:
            # 没有方括号题号（或推断重复）：接在「上一段」之后取下一个标签。
            # 直接用「第一个没用过的」会把第 3 段（其实是 Recording One）
            # 标成 Conversation One——解析册的顺序是 9 → 12 → 16 → 19 → 22，
            # 只能顺着推。
            cursor = 0 if previous is None else CET6_LISTENING_LABELS.index(previous) + 1
            while cursor < len(CET6_LISTENING_LABELS) and CET6_LISTENING_LABELS[cursor] in used:
                cursor += 1
            if cursor >= len(CET6_LISTENING_LABELS):
                break
            label = CET6_LISTENING_LABELS[cursor]
        used.add(label)
        previous = label
        usable.append((label, text_value))
    usable.sort(key=lambda pair: CET6_LISTENING_LABELS.index(pair[0]))
    transcript = "\n\n".join(chunk for _, chunk in usable)
    return answers, model, model_zh, reference, transcript, usable


def transcript_note(pairs: list[tuple[str, str]]) -> str:
    """解析册常常只印 Section B/C 的原文，Section A 对话没有。

    前端据此提示「本篇原文不含对话部分」，而不是让用户以为全文都在。
    """
    if not pairs:
        return ""
    present = {label for label, _ in pairs}
    missing = [name for name in CET6_LISTENING_LABELS if name not in present]
    if not missing:
        return ""
    shown = "、".join(missing)
    return f"原始解析未印 {shown} 的原文；本节只收录其余段落的听力原文。"


def collect_targets(months: list[str]) -> list[tuple[str, str, list[Path]]]:
    targets = []
    for level, folder in LEVELS.items():
        base = SRC / folder
        if not base.exists():
            continue
        for entry in sorted(base.iterdir()):
            if not entry.is_dir() or not MONTH_RE.match(entry.name):
                continue
            if months and entry.name not in months:
                continue
            docs = sorted((entry / "真题Word").glob("*")) if (entry / "真题Word").exists() else []
            docs = [doc for doc in docs if doc.suffix.lower() in {".doc", ".docx", ".rtf"}]
            if docs:
                targets.append((level, entry.name, docs))
                continue
            # 2025.12 / 2026.06 只给了「可搜索真题 PDF」，没有 word 版；这类同样要抽
            pdf_dir = entry / "真题PDF"
            pdfs = sorted(pdf_dir.glob("*.pdf")) if pdf_dir.exists() else []
            pdfs = [item for item in pdfs if set_of(item.name)]
            if pdfs:
                targets.append((level, entry.name, pdfs))
    return targets


def main(argv: list[str]) -> int:
    check = "--check" in argv
    months = [arg for arg in argv if MONTH_RE.match(arg)]
    targets = collect_targets(months)
    if not targets:
        print("[fatal] 没有可处理的目标：先跑 node scripts/fetch-cet46.mjs", file=sys.stderr)
        return 2

    papers: list[dict] = []
    report: list[dict] = []
    for order, (level, month, docs) in enumerate(targets, start=1):
        year, month_no = month.split(".")
        md_sets = md_answers(level, month)
        for doc in docs:
            set_no = set_of(doc.name)
            if not set_no:
                continue
            paper_text = pdf_text(doc) if doc.suffix.lower() == ".pdf" else doc_text(doc)
            if len(paper_text) < 5000:
                print(f"[warn] {doc.name} 取文失败（{len(paper_text)} 字符）", file=sys.stderr)
                continue
            ocr = ocr_text(level, month, set_no) or ans_pdf_text(level, month, set_no)
            paper_id = f"{level}-{year}-{month_no}-set-0{set_no}"
            sections, info = build_sections(
                paper_id, level, month, set_no, paper_text, ocr, md_sets.get(set_no, {})
            )
            title = f"{year}年{int(month_no)}月 {'六级' if level == 'cet6' else '四级'}真题 · 第{set_no}套"
            papers.append(
                {
                    "id": paper_id,
                    "title": title,
                    "level": level,
                    "year": int(year),
                    "month": int(month_no),
                    "setNo": set_no,
                    "sourceNote": f"{title} · CET46-Resources 整理，仅作个人练习",
                    "durationMin": 130,
                    "orderNo": 0,
                    "sections": sections,
                }
            )
            report.append({"id": papers[-1]["id"], "hasOcr": bool(ocr), **info})
            print(
                f"[ok  ] {papers[-1]['id']} 题 {info['coverage']['questions']} 答案 {info['coverage']['answers']}"
                f" 范文 {info['coverage']['model']} 译文 {info['coverage']['reference']} 原文 {info['coverage']['transcript']}"
                f" 问题 {len(info['problems'])}",
                flush=True,
            )

    papers.sort(key=lambda item: (item["level"], item["year"], item["month"], item["setNo"]))
    for index, paper in enumerate(papers, start=1):
        paper["orderNo"] = index

    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    if check:
        print(f"\n[check] 未写入 {OUT.name}；{len(papers)} 套、问题 {sum(len(r['problems']) for r in report)} 条")
        return 0 if papers else 2
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(papers, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    total_problems = sum(len(item["problems"]) for item in report)
    print(f"\n输出 {OUT.relative_to(ROOT)}：{len(papers)} 套，问题 {total_problems} 条 → {REPORT.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
