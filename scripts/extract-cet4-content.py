#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从四级解析 PDF 的 OCR 文本中抽取三类缺失内容：听力原文 / 写作范文 / 翻译参考译文。

输入：.tmp/ocr4/<paperId>.txt（UTF-8，页间以 `=== PAGE BREAK ===` 分隔）
输出：
  data/source/extracted/cet4-listening-transcripts.json
  data/source/extracted/cet4-writing-models.json
  data/source/extracted/cet4-translation-references.json
  .tmp/cet4-content-report.json

只依赖标准库；除 --check 外都写文件；同一输入两次运行输出字节完全一致（无时间戳、无随机序）。

=== 抽取思路（为什么这样切） =====================================================

0) 这 18 套解析 PDF 其实有三种版式，实测确认，不能只按一种规则切：
   A. 教辅精析版（2022.06 / 2022.09 / 2022.12 / 2023.03 / 2023.06 的部分套）：
      `Part II Listening Comprehension` → `Section A/B/C` → 每组前有一行
      `Questions 8 to 11 are based on the conversation you have just heard.`，
      紧跟**真正的听力原文**（Section B 是 `M:` / `W:` 对话），原文后才是
      题号+选项+`答案详解`+中文精析。原文是双栏排版被 OCR 拍平的：左栏英文、
      右栏中文，因此英文行经常在行尾突然冒出汉字。
   B. 2024.06 三套：有 `·听力原文·` 小结标记 + `News Report One` 之类组标题，
      双栏"原文 | 中文点评"拼在同一行。
   C. 残缺解析（2~5KB：2022-06-set-03 / 2022-09-set-02/03 / 2023-03-set-02/03）：
      只有写作+翻译，没有 Part II/III。

1) 听力两种切法，优先级明确：
   ① 有 `·听力原文·` 标记 → 按组标题切（版式 B）。组内从标记行之后开始收，
      遇到下一组标题 / 题号行 / 选项行 / `答案详解` / `解析` / `参考译文` 立即截断，
      否则题号、选项、答案、中文解析会一路混进"原文"。
   ② 没有标记 → 按 `Questions a (and|to) b ... you have just heard` 切（版式 A）。
      **必须要求 heard 字样**：阅读部分的 `Questions 46 to 50 are based on the
      following passage` 不带 heard，这样就把阅读的 Passage 挡在外面了；
      光靠 `Part II..Part III` 夹一次不够（2022-09-set-01 的 PDF 根本没有 Part III 标题）。
      组的名字由题号区间决定（Q1-2→News One, Q3-4→News Two, Q5-7→News Three,
      Q8-11→Conv One, Q12-15→Conv Two, Q16-18→Passage One, Q19-21→Passage Two,
      Q22-25→Passage Three），这是四级卷面固定结构，不是猜；同时用 `Section A/B/C`
      行做硬边界，防止一组原文跨进下一节。

2) 双栏交错的通用切法：**只取每行第一个汉字之前的前缀**。中文栏本身以汉字开头，
   前缀为空 → 整行丢弃；英文行的中文尾巴被切掉。比"过滤汉字"更贴近真实版面，
   不会把解析文字硬凑进正文；汉字段落（点评/解析）也不会被当成英文正文。

3) 允许保留 OCR 的可疑拼写（`thepassage`、`ul am really`、`mav`），不做"猜词"修复 ——
   修不出来就变成编造。只做确定无害的整形：全角标点→ASCII、`[12]`/`【1】` 题号、
   句末上标数字、行内空白折叠、相邻重复行合并、正文末尾 OCR 残片（`... arrived. x (A`）。

4) 2024-06-set-03 的解析 PDF 自己写着"第三套听力与第二套一致，本套不再提供听力部分"
   （ocr4 文本第 70-71 行），该套 groups 为空是文档事实，报告里照原文说明。

5) 抽不到宁可留空：所有失败路径都写进 report 的 problems，绝不用解析里的中文/答案凑数。
"""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# ---------------------------------------------------------------- 路径与常量 ----

ROOT = Path(__file__).resolve().parent.parent          # ...\English
OCR_DIR = ROOT / ".tmp" / "ocr4"
OUT_DIR = ROOT / "data" / "source" / "extracted"
REPORT_PATH = ROOT / ".tmp" / "cet4-content-report.json"

LISTENING_OUT = OUT_DIR / "cet4-listening-transcripts.json"
WRITING_OUT = OUT_DIR / "cet4-writing-models.json"
TRANSLATION_OUT = OUT_DIR / "cet4-translation-references.json"

# 有文本层的 PDF（2022.06 三套 + 2022.09 三套），其余都是扫描件 OCR
TEXT_LAYER = {
    "cet4-2022-06-set-01", "cet4-2022-06-set-02", "cet4-2022-06-set-03",
    "cet4-2022-09-set-01", "cet4-2022-09-set-02", "cet4-2022-09-set-03",
}

MIN_TRANSCRIPT = 400     # 听力原文每组字符下限（四级各组比六级短，400 是硬门槛）
MAX_TRANSCRIPT = 2600    # 单组上限：超过基本是把相邻两组并了进来（四级单组 200~300 词）
MIN_MODEL = 500          # 写作范文下限
MIN_REFERENCE = 300      # 翻译参考译文下限
GARBLE_MAX = 0.08        # 脏词占比上限（实测：干净文本 ≤0.049，整篇 mojibake 达 0.118）

# ---------------------------------------------------------------- 文本整形 ----

# 全角/中文标点 → ASCII。只归一化标点，不动汉字（汉字是"右栏中文"的信号，必须留着）。
PUNCT_MAP = str.maketrans({
    "，": ",", "。": ".", "：": ":", "；": ";", "？": "?", "！": "!",
    "（": "(", "）": ")", "“": '"', "”": '"', "‘": "'", "’": "'",
    "、": ",", "—": "-", "–": "-", "～": "~", "％": "%",
    "《": '"', "》": '"', "〈": '"', "〉": '"',
    "【": "[", "】": "]", "〔": "[", "〕": "]",
    "－": "-", "　": " ",
})

# CJK 及其标点、假名、全角块 —— 用来判断"右栏中文从哪开始"
CJK_RE = re.compile(r"[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff"
                    r"\uf900-\ufaff\uff00-\uffef]")
CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

# 页脚 / 页码 / 装订线噪声
FOOTER_RES = [
    re.compile(r"^[\s\-—–=_.·]*\d{1,3}[\s\-—–=_.·]*$"),        # · 2 ·   /  - 12 -
    re.compile(r"第\s*\d+\s*页"),                               # 第1页，共14页
    re.compile(r"共\s*\d+\s*页"),
    re.compile(r"^\s*20\d{2}\s*[.年/]"),                        # 2022.6/ 14 （第 1 套）
    re.compile(r"四级\s*20\d{2}"),                              # 四级2024.6（第一套）3
    re.compile(r"^\s*===+\s*PAGE\s*BREAK\s*===+\s*$", re.I),
    re.compile(r"^\s*凹?答案速查\s*$"),
]

# --- 版式 B：`·听力原文·` + 组标题（2024.06 三套） ----------------------------
GROUP_LABEL_RE = re.compile(
    r"^\s*(News\s*Report\s+(?:One|Two|Three)|Conversation\s+(?:One|Two)|"
    r"Passage\s+(?:One|Two|Three))\s*[:：]?\s*$", re.I)
LISTEN_MARK_RE = re.compile(r"听\s*力\s*原\s*文")

# --- 版式 A：`Questions a to b ... you have just heard` ----------------------
QHEAD_RE = re.compile(
    r"^\s*Questions?\s*(\d{1,2})\s*(?:and|to|—|-|~)\s*(\d{1,2})\b(.*)$", re.I)
# `heard` 在这批扫描件里被 OCR 毁成 `heanl` / `he江d` / `he江1d` 等，不能只认 literal。
# 判据改成「you have just + h 开头的词」，同时排除阅读的 `based on the following passage`
# （后者没有 you have just）。这样既容忍 OCR 噪声，又不会把阅读的 Passage 头算成听力。
HEARD_RE = re.compile(r"you\s+have\s+just\s+h\w+", re.I)
NOT_LISTENING_RE = re.compile(r"following\s+(passage|questions)", re.I)
SECTION_RE = re.compile(r"^\s*Section\s*([ABC])\b", re.I)
# 题号区间 → 组名（四级卷面固定结构）
QMAP = {1: "News Report One", 3: "News Report Two", 5: "News Report Three",
        8: "Conversation One", 12: "Conversation Two",
        16: "Passage One", 19: "Passage Two", 22: "Passage Three"}
CANON_ORDER = ["News Report One", "News Report Two", "News Report Three",
               "Conversation One", "Conversation Two",
               "Passage One", "Passage Two", "Passage Three"]

# 原文的截断信号（题号 / 选项 / 解析 / 答案）
STOP_RES = [
    re.compile(r"答\s*案\s*详\s*解|【\s*解\s*析\s*】|干扰项|参考译文|译点精析|难词译注"),
    re.compile(r"^\s*解\s*析\s*[:：]?"),
    # 题号行：`19.` `Q19:` `1l.` `[11]`，后面紧跟大写/引号/括号/疑问词（避免误杀 `8:00 am`）
    re.compile(r"^\s*\[?\s*Q?\s*\d{1,2}\s*[.:、]\s*"
               r"(?=[A-Z\"'(\[]|What|Which|Why|How|Who|Where|When)"),
    re.compile(r"^\s*\[?\s*Q?\s*\d{1,2}\s*[.:、]\s*$"),
    # 选项行：`A) ...` `B）...` `C. ...`
    re.compile(r"^\s*[A-D]\s*[).、]"),
]

# Part 标题：`Part II` / `Part Ⅳ` / `Part N` / `Part][` / `Part I Writing`
# 注意 `Part\s*[IVX]` 会误吞 `Participation`（\s* 可为零），所以必须要求 Part 后有词边界。
PART_HEAD_RE = re.compile(
    r"^\s*Part\b\s*(?:[IVXLC]{1,4}|[0-9]{1,2}|[Nn]|[Hh]|[\[\]|]{1,3})", re.I)
PART_BROKEN_RE = re.compile(r"^\s*Part\s*[\[\]|]")     # `Part][ ` 这种 OCR 坏掉的 Part

# 写作：题目起点 / 范文起点 / 范文终点
WRITING_HEAD_RE = re.compile(r"^\s*Part\s*[I1l]\s*[.、]?\s*(Writing)?\s*$", re.I)
WRITING_HEAD2_RE = re.compile(r"Part\s*[I1l]\s*[.、]?\s*Writing", re.I)
MODEL_MARK_RE = re.compile(r"参考范文|范文点评|精彩点评|范文\s*&\s*点评")
# 范文终点：译文/词汇/句型/下一个大板块/听力标题/阅读标题
MODEL_END_RES = [
    re.compile(r"范文译文|话题词汇|写作句型|亮点词汇|词汇拓展|译点精析|答案速查"),
    re.compile(r"Listening\s*Comprehension", re.I),
    re.compile(r"^\s*Section\s*[ABC]\b", re.I),
    re.compile(r"^\s*Questions?\s*\d", re.I),
    re.compile(r"^\s*Passage\s+(?:One|Two|Three)\b", re.I),
    re.compile(r"^\s*Translation\s*$", re.I),
    re.compile(r"^\s*(Reading|Listening)\s+Comprehension\s*$", re.I),
]
TRANSLATION_HEAD_RE = re.compile(r"Part\s*[IVXN\d]{1,3}\s*[.、]?\s*Translation", re.I)
REF_MARK_RE = re.compile(r"参\s*考\s*译\s*文")
REF_END_RES = [
    re.compile(r"译点精析|难词译注|话题词汇|答案速查|听力原文|·\s*解析"),
    re.compile(r"^\s*Part\b\s*(?:[IVXLC]{1,4}|[0-9]{1,2}|[Nn]|[\[\]|]{1,3})", re.I),
]
DIRECTIONS_RE = re.compile(r"^\s*Directions\s*[:：]", re.I)


def norm(line: str) -> str:
    """单行归一化：标点、控制字符。不做空白折叠（由 clean_en 负责）。"""
    return CTRL_RE.sub("", line.translate(PUNCT_MAP))


def cjk_ratio(s: str) -> float:
    if not s:
        return 0.0
    cjk = len(CJK_RE.findall(s))
    body = len(re.sub(r"\s", "", s))
    return cjk / body if body else 0.0


def ascii_ratio(s: str) -> float:
    if not s:
        return 0.0
    return sum(1 for ch in s if ord(ch) < 128) / len(s)


def cut_at_cjk(s: str) -> str:
    """双栏交错的核心切法：只保留第一个汉字之前的前缀。"""
    m = CJK_RE.search(s)
    return s[: m.start()] if m else s


def is_part_head(s: str) -> bool:
    if PART_BROKEN_RE.match(s):
        return True
    m = PART_HEAD_RE.match(s)
    if not m:
        return False
    rest = s[m.end():].strip()
    # `Part II` / `Part Ⅳ Translation` / `Part III Reading Comprehension` 都算；
    # 但 `Participation ...` 因为 Part 后没有词边界，根本不会 match。
    return bool(rest == "" or re.match(r"^[A-Z][A-Za-z]+\b", rest))


def strip_inline_noise(s: str) -> str:
    """去掉题号方括号与 OCR 句末上标数字（只处理确实无害的形态）。"""
    s = re.sub(r"\[\s*\d{1,2}\s*\]", " ", s)          # [12]
    s = re.sub(r"\[\s*\d{1,2}(?!\])", " ", s)         # `[11` 右括号被 OCR 吃掉
    s = re.sub(r"\[\s*[^\]]{0,6}\]", " ", s)          # 【解析】残留
    # 句末上标：.1 .2 ,3 "4 —— 只匹配 1-9 单数字，避免毁掉 8:00 / 2024
    s = re.sub(r"(?<=[.,!?;:\"'])\s?[1-9](?=\s|$)", "", s)
    # 粘在单词后的上标：`students5 satisfaction` → `students satisfaction`
    s = re.sub(r"(?<=[A-Za-z]{3})[1-9](?=[\s.,;:!?]|$)", "", s)
    s = re.sub(r"^\s*[1-9]\s*[.、]\s*(?=[A-Z])", "", s)   # 行首 "1. " 序号
    return s


def is_footer(s: str) -> bool:
    return any(r.search(s) for r in FOOTER_RES)


def clean_en(s: str) -> str:
    """把一行 OCR 文本洗成"可能是英文正文"的一行；洗不出来就返回空串。"""
    s = norm(s)
    s = cut_at_cjk(s)                       # 砍掉右栏中文
    s = strip_inline_noise(s)
    s = re.sub(r"\s+", " ", s).strip()
    s = re.sub(r"^[\s\-—–=_.·:;,]+", "", s)  # 行首装饰线
    s = re.sub(r"[\s\-—–=_.·:;,]+$", "", s)  # 行尾装饰线
    if not re.search(r"[A-Za-z]", s):
        return ""
    if len(s) < 2:
        return ""
    return s


def join_parts(parts) -> str:
    """行拼接：英文断行处若以 '-' 或 "'" 结尾则不补空格（Well- / planned → Well-planned）。"""
    out = ""
    for p in parts:
        if not p:
            continue
        if not out:
            out = p
        elif out.endswith("-") or out.endswith("'") or out.endswith("/"):
            out += p
        else:
            out += " " + p
    return re.sub(r"\s+", " ", out).strip()


def dedupe_adjacent(lines):
    """相邻重复行合并（OCR 双栏会把同一句排两遍）。"""
    out, last = [], None
    for ln in lines:
        key = re.sub(r"[^a-z0-9]", "", ln.lower())
        if key and key == last:
            continue
        out.append(ln)
        last = key
    return out


# 上一板块的落款（信件类写作范文跨页溢出到听力页时会出现）
SIGNATURE_RE = re.compile(
    r"^\s*(?:yours\s*,?|yours\s+sincerely|sincerely\s*,?|sincerely\s+yours\s*,?|"
    r"truly\s+yours\s*,?|li\s*ming|best\s+wishes)\s*$", re.I)


def drop_lead_junk(parts):
    """砍掉每组开头混进来的上一板块残片。

    实测 cet4-2022-09-set-01：写作范文（求职信）跨页溢出，在
    `Questions 1 and 2 are based on the news report you have just heard.` 之后
    先出现 `Yours,` / `Li Ming`，紧接着才是新闻原文，且原文首行被粘上一个选项字母
    `O)White meat, such as chicken...`。落款行没有任何正文信息，丢掉是安全的；
    只丢"整行就是落款"的行，不做长度猜测，避免误杀 `M: Hi, Jane.` 这类短开场。
    """
    parts = list(parts)
    while parts and SIGNATURE_RE.match(parts[0]):
        parts.pop(0)
    if parts and len(parts) > 1:
        # 首行残留的选项字母：`O)` / `C)` / `D.`
        parts[0] = re.sub(r"^[A-DO]\s*[).]\s*", "", parts[0]).strip()
    return [p for p in parts if p]


def collapse_tail_repeat(text: str, window: int = 220) -> str:
    """合并双栏 OCR 造成的尾部半句重复。

    例（cet4-2022-12-set-01 参考译文）：
      `... and the harvest season is approaching season is approac`
    末尾那段是同一句被排了两遍、第二遍还被裁掉半个词。做法：在最后 window 个字符里
    找一个 ≥12 字符的尾段，它在前面紧邻处又出现过（允许第二遍被截断，因此用
    "尾段是前面某段的前缀"这种子串关系），命中就把第二遍整段砍掉。
    """
    if len(text) < 40:
        return text
    base = max(0, len(text) - window)
    tail = text[base:]
    n = len(tail)
    for m in range(min(n // 2, 90), 11, -1):
        seg = tail[n - m:]
        if seg.count(" ") < 2:           # 至少 3 个词，避免把 `the the` 之外的短片段当重复
            continue
        idx = tail.rfind(seg, 0, n - m)
        if idx < 1:
            continue
        # 两处必须相邻：第一遍的起点 + 长度 ≈ 第二遍的起点（容 6 字符对应被截断的词）
        if abs((idx + m) - (n - m)) <= 6:
            return text[:base + (n - m)].rstrip(" ,;:-—")
    return text


def trim_tail_junk(text: str) -> str:
    """砍掉正文末尾的 OCR 残片（`... arrived. x (A`、`... way C)`）。

    只认"独立成 token"的残片：`x` 前必须有空白，`(A)`/`C)` 必须是完整记号。
    早期版本用 `[A-Za-z]\\s*$` 直接吃行尾单个字母，会把 `death`、`government`、
    `relationships` 的真词尾一路啃掉（每次迭代吃一个字母），这类静默截断比留残片更糟。
    """
    junk_res = [
        re.compile(r"\s+\(\s*[A-Za-z]{0,3}\s*\)\s*$"),      # ` (A)` / ` ( )`
        re.compile(r"\s+\(\s*[A-Za-z]{0,3}\s*$"),           # 右括号被裁掉的 ` (A`
        re.compile(r"\s+[A-Za-z]\s*$"),                     # 孤立单字母 ` x`
        re.compile(r"\s*\[?\s*[A-D]\s*[)\].]\s*$"),         # 末尾选项记号 `C)`
        re.compile(r"\s+[0-9]\s*$"),                        # 孤立单数字（上标残留）
        # 双栏错序留下的尾巴：`(25)~tion of ideas, not the consum_p_tion of them`
        # （题号后面再接一段小写残句；题号后接大写正常句子时不匹配）
        re.compile(r"\s*\(\s*\d{1,2}\s*\)\s*~?\s*[^A-Z.]*$"),
    ]
    for _ in range(4):
        before = text
        for r in junk_res:
            text = r.sub("", text)
        if text == before:
            break
    return text.rstrip(" ,;:-—")


def drop_dangling_tail(text: str) -> str:
    """砍掉译文末尾「句号后只跟 1-4 个小写词」的残片。

    教辅是双栏：左栏英文译文、右栏中文难点注释，注释里夹英文术语。OCR 按视觉行
    拼行时，注释片段会粘到左栏句号之后，例如
      `... in the national development strategy. contributions to`
    （来自右栏「意译为 make greater contributions to」）。正常英文句子收尾不会
    以 1-4 个小写词独立成句，所以只在这两个条件同时成立时才动手。
    """
    m = re.search(r"\.\s+([a-z][^.]{0,40})$", text)
    if m and len(m.group(1).split()) <= 4:
        return text[:m.start() + 1]
    return text


# ---------------------------------------------------------------- 文件读写 ----

def load_lines(paper_id: str):
    p = OCR_DIR / f"{paper_id}.txt"
    if not p.exists():
        return None
    raw = p.read_text(encoding="utf-8", errors="replace")
    return raw.split("\n")


def dump_json(obj) -> str:
    """统一序列化：2 空格缩进、保留 Unicode、LF 结尾；顺序由调用方保证确定。"""
    return json.dumps(obj, ensure_ascii=False, indent=2) + "\n"


def write_text(path: Path, text: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


# ---------------------------------------------------------------- 抽取：听力 ----

def blocks_by_marker(lines):
    """版式 B：`·听力原文·` + 组标题。返回 [(label, [lines])]。"""
    groups = []
    label, buf = None, None
    for raw in lines:
        s = norm(raw).strip()
        if not s or is_footer(s):
            continue
        m = GROUP_LABEL_RE.match(s)
        if m:
            if label and buf is not None:
                groups.append((label, buf))
            label = re.sub(r"\s+", " ", m.group(1)).strip().title()
            if label not in CANON_ORDER:          # 只认 9 个标准组名，别的一律不认
                label = None
            buf = None
            continue
        if LISTEN_MARK_RE.search(s):
            if label and buf is None:
                buf = []
            continue
        if buf is None:
            continue
        if any(r.search(s) for r in STOP_RES):
            if label:
                groups.append((label, buf))
            buf, label = None, None
            continue
        c = clean_en(raw)
        if c:
            buf.append(c)
    if label and buf is not None:
        groups.append((label, buf))
    return groups


def blocks_by_question_head(lines):
    """版式 A：`Questions a to b ... you have just heard` 切组。

    heard 字样是关键过滤：阅读的 `Questions 46 to 50 are based on the following
    passage` 不带 heard；`Section A/B/C` 行是硬边界。
    返回 (groups, missing_notes)。
    """
    heads = []
    for i, ln in enumerate(lines):
        s = norm(ln).strip()
        m = QHEAD_RE.match(s)
        if m and HEARD_RE.search(m.group(3) or "") \
                and not NOT_LISTENING_RE.search(m.group(3) or ""):
            heads.append((i, int(m.group(1)), int(m.group(2))))
    groups, notes = [], []
    if not heads:
        return groups, notes

    for k, (i, a, b) in enumerate(heads):
        label = QMAP.get(a)
        if label is None:
            notes.append(f"听力：Questions {a}-{b} 不在四级标准题号区间内，跳过")
            continue
        # 块尾：下一个 Questions 头 / Section 行 / Part 标题 / 文件结束
        end = len(lines)
        for j in range(i + 1, len(lines)):
            s = norm(lines[j]).strip()
            if QHEAD_RE.match(s) or SECTION_RE.match(s) or is_part_head(s):
                end = j
                break
        buf = []
        for j in range(i + 1, end):
            s = norm(lines[j]).strip()
            if not s or is_footer(s):
                continue
            # 命中截断信号必须 break（不是 continue）：信号行之后紧跟的是该组
            # 题目与中文精析，继续往下读会把 `19.What ...?`、`A) ...`、`C)【精析】`
            # 的残片当成原文尾部。
            if any(r.search(s) for r in STOP_RES):
                break
            c = clean_en(lines[j])
            if c:
                buf.append(c)
        groups.append((label, buf))

    found = {lbl for lbl, _ in groups}
    for want in CANON_ORDER:
        if want in found:
            continue
        # 缺的组只在"这套卷子本该有听力"时才值得记一笔，是否有听力由调用方判断
        notes.append(f"听力：未找到 {want} 的原文块（OCR 未给出该组 `Questions …heard` 标题或原文缺失）")
    return groups, notes


def extract_listening(lines, paper_id):
    """先试 `·听力原文·` 版式，再试 Questions 头版式。"""
    problems = []

    # 2024-06-set-03 这类"官方不提供听力"的说明，原文照抄进报告
    note = ""
    for ln in lines:
        s = norm(ln)
        if re.search(r"不再提供听力|听力部分.*不提供|听力试题与第.套.*一致", s):
            note = s.strip()[:120]
            break

    groups = blocks_by_marker(lines)
    mode = "marker"
    if not groups:
        groups, notes = blocks_by_question_head(lines)
        mode = "questions"
        if not groups:
            problems.append("解析文本既无`听力原文`标记，也无 `Questions … you have just heard` 标题："
                            "该 PDF 未包含听力原文")
            if note:
                problems.append("原文说明：" + note)
            return [], problems
        problems.extend(n for n in notes if "未找到" not in n)

    out, missing = [], []
    for lbl, buf in groups:
        # 注意：这里**不**做 collapse_tail_repeat。听力原文本身常有重复句式
        # （`... the harvest to mature, and the harvest ...`），那个"尾部整段重复"
        # 启发式会把真句子当成双栏重排砍掉；它只用于范文/译文两条更规整的路径。
        text = trim_tail_junk(join_parts(dedupe_adjacent(drop_lead_junk(buf))))
        if not text:
            missing.append(lbl)
            continue
        if len(text) < MIN_TRANSCRIPT:
            problems.append(f"听力 {lbl} 原文仅 {len(text)} 字符（<{MIN_TRANSCRIPT}），已丢弃")
            missing.append(lbl)
            continue
        if len(text) > MAX_TRANSCRIPT:
            problems.append(f"听力 {lbl} 原文 {len(text)} 字符（>{MAX_TRANSCRIPT}），"
                            f"疑似把相邻两组并了进来，已丢弃")
            missing.append(lbl)
            continue
        out.append({"label": lbl, "transcript": text})

    if mode == "questions":
        found = {g["label"] for g in out}
        for want in CANON_ORDER:
            if want not in found:
                problems.append(f"听力：缺 {want}（OCR 无该组标题/原文）")
    if not out:
        problems.append("该 PDF 未包含可用的听力原文")
    if note and out:
        problems.append("原文说明：" + note)
    return out, problems


# ---------------------------------------------------------------- 抽取：写作 ----

def find_writing_head(lines):
    for i, ln in enumerate(lines):
        s = norm(ln).strip()
        if WRITING_HEAD2_RE.search(s) or WRITING_HEAD_RE.match(s):
            return i
    return None


def is_model_end(s: str) -> bool:
    if any(r.search(s) for r in MODEL_END_RES):
        return True
    return is_part_head(s)


def tidy_prompt(s: str) -> str:
    """清理写作题目区：去掉教辅结构框图的图符噪声。

    教辅版把真题的 Directions 换成了「结构框图」，OCR 会带出 `结构框图:`、
    `1X___ ____`、`r -© ;`、`A Prop`+`osal`（被右栏打断）之类的东西。这里只清
    图符与断行噪声，不改写任何实际内容；清完还不到 25 字符就当没抓到（留空）。
    """
    if not s:
        return ""
    s = re.sub(r"结构框图\s*[:：;]?", " ", s)
    s = re.sub(r"[_\-—–.⋯…©®|<>]{2,}", " ", s)
    if cjk_ratio(s) > 0.4:
        # 中文提纲里夹的英文全是框图碎片（`Writing` `r` `1X` `A Prop`），
        # 但范文标题（`A Proposal on Improving Library Service`）必须留着，
        # 所以只删 1-2 字符的孤立 token 与打头的板块名。
        s = re.sub(r"^\s*Writing\b\s*[:：;]?\s*", "", s, flags=re.I)
        keep = {"a", "an", "on", "of", "in", "to", "at", "by", "is", "it", "we",
                "no", "or", "as", "be", "do", "my", "up", "so", "if", "us"}
        s = " ".join(t for t in s.split()
                     if not (len(t) <= 2 and re.fullmatch(r"[A-Za-z0-9]+", t)
                             and t.lower() not in keep))
        # 粘连在汉字句号后的框图编号（`改进服务.1X A Proposal`）与孤立图符
        s = re.sub(r"(?<=[.。])\s*[0-9]{1,2}[A-Z]?\s+(?=[A-Z])", " ", s)
        s = s.replace("©", " ").replace("∶", ":")
        s = re.sub(r"\s+-\s+", " ", s)
    s = re.sub(r"\s+", " ", s).strip(" :;,、.")
    # 只剩一个板块标题（`Writing` / `Part I`）不算题目
    if len(s) < 25 or re.fullmatch(r"(?i)(part\s*[i1l]+\.?)?\s*writing", s):
        return ""
    return s


def extract_writing(lines):
    """题目（中文"作文要求…"或英文 Directions）+ 英文范文。

    范文区间：`参考范文&点评` 之类标记之后，到 `·范文译文·` / `话题词汇` /
    `Listening Comprehension` / `Section A` / 下一个 Part 之前。区间里仍夹着
    右栏中文点评行 —— 由 cut_at_cjk 丢掉，绝不把点评当范文。
    """
    problems = []
    head = find_writing_head(lines)
    scan_from = head + 1 if head is not None else 0

    model_mark = None
    for i in range(scan_from, len(lines)):
        if MODEL_MARK_RE.search(norm(lines[i])):
            model_mark = i
            break

    prompt = ""
    if model_mark is None:
        # 版式 C：真题卷 + 范文，题目就是 Directions 段
        d = None
        for i in range(scan_from, len(lines)):
            if DIRECTIONS_RE.match(norm(lines[i]).strip()):
                d = i
                break
        if d is None:
            return {"prompt": "", "model": ""}, \
                   ["写作：既无范文标记也无 `Directions:` 段，无法定位范文"]
        buf, j = [], d
        while j < len(lines):
            s = norm(lines[j]).strip()
            if j > d and is_part_head(s):
                break
            buf.append(s)
            j += 1
            if re.search(r"words?\.\s*$|Answer\s*Sheet", s, re.I):
                break
        prompt = re.sub(r"\s+", " ", " ".join(x for x in buf if x)).strip()
        model_start = j
    else:
        buf = []
        for i in range(scan_from, model_mark):
            s = norm(lines[i]).strip()
            if not s or s.startswith("·") or re.search(r"审题|参考范文|点评", s):
                continue
            buf.append(s)
        if buf:
            joined = "".join(buf)
            prompt = joined if cjk_ratio(joined) > 0.4 else join_parts(buf)
            prompt = re.sub(r"\s+", " ", prompt).strip()
        model_start = model_mark + 1

    prompt = tidy_prompt(prompt)

    model_end = len(lines)
    for i in range(model_start, len(lines)):
        if is_model_end(norm(lines[i]).strip()):
            model_end = i
            break

    body = []
    for i in range(model_start, model_end):
        c = clean_en(lines[i])
        if c:
            body.append(c)
    model = collapse_tail_repeat(trim_tail_junk(join_parts(dedupe_adjacent(body))))

    if not model:
        problems.append("写作：范文区间内没有可用英文行（可能该 PDF 未收录范文）")
    elif len(model) < MIN_MODEL:
        problems.append(f"写作：范文仅 {len(model)} 字符（<{MIN_MODEL}），正文疑被 OCR 截断")
    if not prompt:
        problems.append("写作：题目区没抓到中文要求或英文 Directions（题目留空）")
    elif re.match(r"^第\s*[1-9一二三]\s*段", prompt):
        # 教辅解析版把真题 Directions 换成了「结构框图/提纲」，抽到的是提纲摘要，
        # 内容真实但措辞不是真题原句，读者需要知道这点。
        problems.append("写作：该 PDF 用教辅结构框图代替真题 Directions，prompt 为提纲摘要（非真题原句）")
    return {"prompt": prompt, "model": model}, problems


# ---------------------------------------------------------------- 抽取：翻译 ----

def extract_translation(lines):
    """中文原文段（多数版式没有）+ 英文参考译文。

    起点取**最后一个** Translation 标题（前面 Part II/III 里也会出现 Translation 字样），
    译文从 `参考译文` 标记之后开始，到 `·译点精析·` / 话题词汇 / 下一个 Part 之前结束。
    """
    problems = []
    anchors = [i for i, ln in enumerate(lines)
               if TRANSLATION_HEAD_RE.search(norm(ln))
               or re.match(r"^\s*Translation\s*$", norm(ln).strip(), re.I)]
    if not anchors:
        return {"sourceZh": "", "reference": ""}, ["翻译：未找到 Translation 章节标题"]
    anchor = anchors[-1]

    ref_mark = None
    for i in range(anchor, len(lines)):
        if REF_MARK_RE.search(norm(lines[i])):
            ref_mark = i
            break
    if ref_mark is None:
        ref_mark = anchor

    # 中文原文：参考译文标记之前、且以汉字为主的段落
    zh_buf = []
    for i in range(anchor + 1, ref_mark):
        raw = lines[i].strip()
        s = norm(raw).strip()
        if not s or s.startswith("·") or is_footer(s):
            continue
        if re.search(r"难词|译注|注释|解析|参考译文", s):
            continue
        if cjk_ratio(s) > 0.5:
            zh_buf.append(s)
    source_zh = re.sub(r"\s+", "", "".join(zh_buf))

    ref_end = len(lines)
    for i in range(ref_mark + 1, len(lines)):
        s = norm(lines[i]).strip()
        if any(r.search(s) for r in REF_END_RES):
            ref_end = i
            break

    body = []
    for i in range(ref_mark + 1, ref_end):
        c = clean_en(lines[i])
        if c:
            body.append(c)
    reference = collapse_tail_repeat(trim_tail_junk(join_parts(dedupe_adjacent(body))))
    reference = drop_dangling_tail(reference)

    if not reference:
        problems.append("翻译：参考译文区间内没有可用英文行")
    elif len(reference) < MIN_REFERENCE:
        problems.append(f"翻译：参考译文仅 {len(reference)} 字符（<{MIN_REFERENCE}）")
    if not source_zh:
        problems.append("翻译：该解析 PDF 未给出中文原文段"
                        "（版式为「参考译文与难点注释」双栏，只印译文不印原文）")
    return {"sourceZh": source_zh, "reference": reference}, problems


# ---------------------------------------------------------------- 质量自检 ----

Q_LINE_RE = re.compile(r"(?m)^\s*\[?\s*Q?\s*\d{1,2}\s*[.:]\s*(?=[A-Z\"'(\[])")
OPT_LINE_RE = re.compile(r"(?m)^\s*[A-D]\s*[).、]")


def check_transcript(g: dict):
    t = g["transcript"]
    v = []
    if len(t) < MIN_TRANSCRIPT:
        v.append(f"{g['label']}: 长度 {len(t)} < {MIN_TRANSCRIPT}")
    if "PAGE BREAK" in t or "===" in t:
        v.append(f"{g['label']}: 残留 PAGE BREAK")
    if re.search(r" {3,}", t):
        v.append(f"{g['label']}: 连续 3 空格")
    if re.search(r"\[\s*\d{1,2}\s*\]", t):
        v.append(f"{g['label']}: 残留 [nn] 题号")
    if CJK_RE.search(t):
        v.append(f"{g['label']}: 含汉字")
    if Q_LINE_RE.search(t):
        v.append(f"{g['label']}: 含题号行")
    if OPT_LINE_RE.search(t):
        v.append(f"{g['label']}: 含选项行")
    if re.search(r"解析|干扰项|参考译文", t):
        v.append(f"{g['label']}: 含解析/参考译文字样")
    return v


def check_english(text: str, name: str, minimum: int, need_ascii: bool):
    v = []
    if len(text) < minimum:
        v.append(f"{name}: 长度 {len(text)} < {minimum}")
    if CJK_RE.search(text):
        v.append(f"{name}: 含汉字")
    if re.search(r" {3,}", text):
        v.append(f"{name}: 连续 3 空格")
    if need_ascii and ascii_ratio(text) <= 0.9:
        v.append(f"{name}: ASCII 占比 {ascii_ratio(text):.3f} ≤ 0.9")
    return v


def looks_mojibake(lines) -> bool:
    """整篇乱码判定：英文可读行占比极低、且满是稀奇古怪的符号。"""
    body = [ln for ln in lines if ln.strip()]
    if not body:
        return True
    bad = sum(1 for ln in body if cjk_ratio(ln) < 0.2 and
              re.search(r"[^\x00-\x7f]", ln) and
              not re.search(r"[A-Za-z]{3,}\s+[A-Za-z]{2,}", ln))
    return bad / len(body) > 0.5


def garble_ratio(text: str) -> float:
    """文本"脏词"占比：判断这一段英文是不是 OCR 乱码/双栏错序。

    脏词 = 含非 ASCII 字符（`Ď`、`Ŗ`）的 token、字母数字黏在一起（`ft1tl`、
    `iJ05itt`）、或 ≥4 个字母却一个元音都没有的 token。实测 18 套参考译文里
    干净文本 ≤0.049，cet4-2022-06-set-03（整篇 mojibake）为 0.118，可分离。
    """
    toks = re.findall(r"[A-Za-z0-9][A-Za-z0-9'\-.,;:?]*", text)
    if not toks:
        return 1.0
    bad = 0
    for k in toks:
        if re.search(r"[^\x00-\x7f]", k) \
                or re.search(r"[A-Za-z]\d|\d[A-Za-z]", k) \
                or (len(k) >= 4 and not re.search(r"[aeiouyAEIOUY]", k)):
            bad += 1
    return bad / len(toks)


# ---------------------------------------------------------------- 主流程 ----

def discover_papers():
    papers = []
    for p in sorted(OCR_DIR.glob("cet4-*.txt")):
        pid = p.stem
        if pid.startswith("cet4-2023-12-"):      # 题库没有 2023-12，忽略
            continue
        papers.append(pid)
    return papers


def run():
    listening, writing, translation, report = [], [], [], []
    for pid in discover_papers():
        lines = load_lines(pid)
        if lines is None:
            report.append({
                "paperId": pid, "textLayer": pid in TEXT_LAYER, "listeningMode": None,
                "transcripts": {"groups": 0, "labels": [], "chars": []},
                "writing": {"prompt": 0, "model": 0, "hasPrompt": False},
                "translation": {"sourceZh": 0, "reference": 0},
                "problems": ["OCR 文本尚未生成（.tmp/ocr4 下缺文件），已跳过"],
                "violations": [], "ok": False,
            })
            continue

        groups, p1 = extract_listening(lines, pid)
        w, p2 = extract_writing(lines)
        t, p3 = extract_translation(lines)
        problems = p1 + p2 + p3
        garbled = False
        if looks_mojibake(lines):
            problems.append("整篇 OCR 文本为乱码（mojibake），本套抽取结果不可信")
            garbled = True
        for name, key, holder in (("写作范文", "model", w), ("参考译文", "reference", t)):
            seg = holder[key]
            if not seg:
                continue
            gr = garble_ratio(seg)
            if gr > GARBLE_MAX:
                problems.append(f"{name}：脏词占比 {gr:.3f}（>{GARBLE_MAX}），"
                                f"该段是 OCR 乱码/双栏错序，已整段丢弃（留空好过喂垃圾）")
                holder[key] = ""      # 不写进结果文件：宁缺勿滥
                garbled = True

        violations = []
        for g in groups:
            violations += check_transcript(g)
        if w["model"]:
            violations += check_english(w["model"], f"写作 {pid}", MIN_MODEL, True)
        if t["reference"]:
            violations += check_english(t["reference"], f"翻译 {pid}", MIN_REFERENCE, False)

        if groups:
            listening.append({
                "paperId": pid,
                "groups": [{"label": g["label"], "transcript": g["transcript"]} for g in groups],
                "source": "pdf-text" if pid in TEXT_LAYER else "ocr",
                "ocr": pid not in TEXT_LAYER,
            })
        if w["model"]:
            writing.append({"paperId": pid, "prompt": w["prompt"], "model": w["model"]})
        if t["reference"]:
            translation.append({"paperId": pid, "sourceZh": t["sourceZh"],
                                "reference": t["reference"]})

        report.append({
            "paperId": pid,
            "textLayer": pid in TEXT_LAYER,
            "transcripts": {
                "groups": len(groups),
                "labels": [g["label"] for g in groups],
                "chars": [len(g["transcript"]) for g in groups],
            },
            "writing": {"prompt": len(w["prompt"]), "model": len(w["model"]),
                        "hasPrompt": bool(w["prompt"])},
            "translation": {"sourceZh": len(t["sourceZh"]),
                            "reference": len(t["reference"])},
            "problems": problems,
            "violations": violations,
            # ok 的含义：这一套没有硬性质量违规、没有乱码、且三类里至少抽到一类。
            "ok": (not violations) and (not garbled) and bool(groups or w["model"] or t["reference"]),
        })

    return {"listening": listening, "writing": writing,
            "translation": translation, "report": report}


def human_report(data, papers_total):
    rep = data["report"]
    tr_ok = sum(1 for r in rep if r["transcripts"]["groups"] > 0)
    full = sum(1 for r in rep if r["transcripts"]["groups"] >= 7)
    w_ok = sum(1 for r in rep if r["writing"]["model"] > 0)
    t_ok = sum(1 for r in rep if r["translation"]["reference"] > 0)
    zh_ok = sum(1 for r in rep if r["translation"]["sourceZh"] > 0)
    pr_ok = sum(1 for r in rep if r["writing"]["hasPrompt"])
    v_total = sum(len(r["violations"]) for r in rep)
    group_total = sum(r["transcripts"]["groups"] for r in rep)

    out = ["=" * 84,
           f"四级内容抽取覆盖率（共 {papers_total} 套）",
           "=" * 84,
           f"听力原文    {tr_ok}/{papers_total} 套（合计 {group_total} 组，其中组数≥7 的 {full} 套）",
           f"写作范文    {w_ok}/{papers_total} 套（其中带题目 {pr_ok} 套）",
           f"参考译文    {t_ok}/{papers_total} 套（其中带中文原文 {zh_ok} 套）",
           f"硬性质量违规 {v_total} 条",
           "",
           f"{'':3}{'paperId':24}{'层':5}{'听力':>8}{'范文':>7}{'译文':>7}  说明",
           "-" * 84]
    for r in rep:
        flag = "OK " if r["ok"] else "!! "
        layers = "文本" if r["textLayer"] else "OCR"
        g = f"{r['transcripts']['groups']}组"
        out.append(f"{flag}{r['paperId']:24} {layers:4} {g:>8} "
                   f"{r['writing']['model']:>7} {r['translation']['reference']:>7}  "
                   f"{'；'.join(r['problems'])[:100]}")
    out.append("")
    gaps = [r for r in rep if r["problems"] or r["violations"]]
    if gaps:
        out.append("缺口 / 说明：")
        for r in gaps:
            for msg in r["problems"] + r["violations"]:
                out.append(f"  - {r['paperId']}: {msg}")
        out.append("")
    bad = [r["paperId"] for r in rep if not r["ok"]]
    out.append("不可信 / 未达标：" + ("、".join(bad) if bad else "无"))
    return "\n".join(out)


def main():
    ap = argparse.ArgumentParser(description="抽取四级听力原文/写作范文/翻译参考译文")
    ap.add_argument("--check", action="store_true",
                    help="只读自检：不写文件，打印覆盖率、质量违规与磁盘一致性")
    args = ap.parse_args()

    data = run()
    papers_total = len(data["report"])

    targets = [
        (LISTENING_OUT, dump_json(data["listening"])),
        (WRITING_OUT, dump_json(data["writing"])),
        (TRANSLATION_OUT, dump_json(data["translation"])),
        (REPORT_PATH, dump_json(data["report"])),
    ]

    print(human_report(data, papers_total))
    v_total = sum(len(r["violations"]) for r in data["report"])

    if args.check:
        print("自检模式（不写文件）：")
        drift = 0
        for path, text in targets:
            want = hashlib.sha256(text.encode("utf-8")).hexdigest()
            if path.exists():
                have = hashlib.sha256(path.read_bytes()).hexdigest()
                same = have == want
                state = "一致" if same else "不一致（磁盘内容 ≠ 本次抽取结果）"
                drift += 0 if same else 1
                have_s = have[:16] + "…"
            else:
                have_s, state = "-", "文件不存在"
                drift += 1
            print(f"  {path.name:34} sha256={want[:16]}… 磁盘={have_s:20} {state}")
        print(f"  质量违规 {v_total} 条；与磁盘不一致的文件 {drift} 个")
        ok = drift == 0 and v_total == 0
        print("  --check 结论：" + ("通过" if ok else "未通过"))
        return 0 if ok else 1

    for path, text in targets:
        write_text(path, text)
        print(f"写入 {path}  sha256={hashlib.sha256(text.encode('utf-8')).hexdigest()[:16]}…")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
