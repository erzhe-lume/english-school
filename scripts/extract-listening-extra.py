"""
补最后 4 套缺原文的听力：从资料包的「听力原文第1套」PDF 里抽文本。

这几套（2016-12、2019-06）在站点与资料包里都没有结构化原文，只有 OCR 过的 PDF，
所以抽出来的文本会有 `fbr` 这类识别噪声 —— 只做保守订正，不猜内容。
"""
import glob
import json
import os
import re

import pymupdf

BASE = (
    r"D:\dsh-work\quark-dl\英语四六级资料合集（2026年最新）"
    r"\【2】四六级专项题汇总（听力、阅读、翻译、作文）"
    r"\六级专项真题（听力、阅读、翻译、作文）"
    r"\【1】六级听力真题专项真题（2015-2026.6）"
)
OUT = os.path.join("data", "source", "extracted", "listening-extra.json")

TARGETS = [
    {"file": "2016.12六级听力原文第1套.pdf", "paperId": "cet6-2016-12-set-01"},
    {"file": "2019.6六级听力原文第1套.pdf", "paperId": "cet6-2019-06-set-01"},
]

GROUP_RE = re.compile(
    r"^\s*(Conversation|Passage|Recording|Lecture|Talk|News Report)\s+(One|Two|Three|Four)\s*$",
    re.IGNORECASE,
)

NOISE = [
    (r"\bfbr\b", "for"),
    (r"\bname5s\b", "name's"),
    (r"\bTm\b", "I'm"),
    (r"\bT m\b", "I'm"),
    (r"\bW e5v\b", "We've"),
    (r"\bwe5re\b", "we're"),
    (r"\bdon5t\b", "don't"),
    (r"\bdoesn5t\b", "doesn't"),
    (r"\bisn5t\b", "isn't"),
    (r"\bcan5t\b", "can't"),
    (r"\bI5m\b", "I'm"),
    (r"\bI5ve\b", "I've"),
    (r"\bit5s\b", "it's"),
    (r"\bthat5s\b", "that's"),
    (r"\b5s\b", "'s"),
    (r"\b5t\b", "'t"),
    (r"\b5re\b", "'re"),
    (r"\b5ve\b", "'ve"),
    (r"\b5ll\b", "'ll"),
    (r"\b5d\b", "'d"),
    (r"\bIfs\b", "It's"),
    (r"\bLefs\b", "Let's"),
    (r"\bFve\b", "I've"),
    (r"\bFm\b", "I'm"),
    (r"\bIm\b", "I'm"),
    (r"\bdont\b", "don't"),
    (r"\bdoesnt\b", "doesn't"),
    (r"第\s*\d+\s*页\s*,\s*共\s*\d+\s*页", ""),
    (r"英语六级听力原文\s*第?\s*\d*\s*套?", ""),
    (r"[ \t]{2,}", " "),
]


def clean_text(text: str) -> str:
    for pattern, replacement in NOISE:
        text = re.sub(pattern, replacement, text)
    return text.strip()


def split_groups(text: str):
    """按 Conversation One / Passage Two 这类小标题切组。"""
    lines = [line.rstrip() for line in text.splitlines()]
    groups = []
    current = None
    for line in lines:
        match = GROUP_RE.match(line)
        if match:
            if current:
                groups.append(current)
            current = {"label": f"{match.group(1).title()} {match.group(2).title()}", "lines": []}
            continue
        if current is None:
            continue
        if re.match(r"^\s*(2016|2019)年|^\s*\d+\s*$", line):
            continue
        if line.strip():
            current["lines"].append(line.strip())
    if current:
        groups.append(current)

    result = []
    for group in groups:
        body = clean_text(" ".join(group["lines"]))
        body = re.sub(r"\s+([,.!?;:])", r"\1", body)
        if len(body) < 80:
            continue
        result.append({"label": group["label"], "transcript": body})
    return result


def main() -> None:
    payload = {}
    report = []
    for target in TARGETS:
        paths = glob.glob(os.path.join(BASE, "**", target["file"]), recursive=True)
        if not paths:
            report.append(f"缺文件：{target['file']}")
            continue
        document = pymupdf.open(paths[0])
        raw = "\n".join(page.get_text("text") for page in document)
        groups = split_groups(raw)
        payload[target["paperId"]] = groups
        report.append(f"{target['paperId']}：{len(groups)} 组 / {sum(len(g['transcript']) for g in groups)} 字符")

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
        handle.write("\n")

    for line in report:
        print(line)
    print(f"写出 {OUT}")


if __name__ == "__main__":
    main()
