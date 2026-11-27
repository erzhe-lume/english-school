"""从资料包抽取词表 -> data/seed/vocab/*.json

数据源：
  1. 【4】大纲词 xls（OLE2/BIFF8，xlrd 读取）：六级 5523 / 四级 4428，列 = 序号/单词/音标/释义
  2. 2026年12月英语六级/四级 1500 核心词 PDF（PyMuPDF 文本层干净）：行格式 "1. forehead /'fɔ: hed/ n.前额"
"""
import json
import os
import re
import sys

import fitz
import xlrd

# 资料包与产出目录都不该写死：换机器时用 VOCAB_PACK / VOCAB_OUT 覆盖
ROOT = os.environ.get('VOCAB_PACK') or os.environ.get('PACK_ROOT') or \
    r'D:\dsh-work\quark-dl\英语四六级资料合集（2026年最新）'
OUT_DIR = os.environ.get('VOCAB_OUT') or str(
    Path(__file__).resolve().parent.parent / 'data' / 'seed' / 'vocab'
)

XLS = {
    'cet6-outline': r'【4】四六级大纲词及核心词\四六级大纲词\2026年英语六级大纲词汇\六级大纲词汇—正序版\大学英语六级词汇完整带音标-可打印-可编辑-正序版.xls',
    'cet4-outline': r'【4】四六级大纲词及核心词\四六级大纲词\2026年英语四级大纲词汇\【1】英语四级大纲词汇—正序版\01.大学英语四级词汇完整带音标-可打印-可编辑-正序版.xls',
}
PDF_CORE = {
    'cet6-core1500': '2026年12月英语六级1500核心词.pdf',
    'cet4-core1500': '2026年12月英语四级1500核心词.pdf',
}

POS_RE = re.compile(r'^(n|v|vt|vi|adj|adv|prep|pron|conj|num|art|int|aux)\b\.?', re.I)
HEAD_RE = re.compile(r"^[A-Za-z][A-Za-z\-' ]*$")


def norm_head(raw: str) -> str:
    return re.sub(r'\s+', ' ', raw.replace('\u00a0', ' ')).strip()


def split_pos(meaning: str):
    m = POS_RE.match(meaning.strip())
    if not m:
        return ''
    pos = m.group(1).lower()
    if pos == 'vt':
        pos = 'v.'
    elif pos in ('vi',):
        pos = 'v.'
    elif pos == 'aux':
        pos = 'aux.'
    else:
        pos = pos + '.'
    return pos


def clean_meaning(meaning: str) -> str:
    return re.sub(r'\s+', ' ', meaning.replace('\u00a0', ' ')).strip()


def read_xls(path):
    wb = xlrd.open_workbook(path)
    sh = wb.sheet_by_index(0)
    header = [str(sh.cell_value(0, c)).strip() for c in range(sh.ncols)]
    idx = {name: i for i, name in enumerate(header)}
    ci_word = idx.get('单词', 1)
    ci_phon = idx.get('音标', 2)
    ci_mean = idx.get('释义', 3)
    out, skipped = [], []
    for r in range(1, sh.nrows):
        word = norm_head(str(sh.cell_value(r, ci_word)))
        phon = clean_meaning(str(sh.cell_value(r, ci_phon)))
        mean = clean_meaning(str(sh.cell_value(r, ci_mean)))
        if not word or not mean or not HEAD_RE.match(word):
            skipped.append((r, word, mean[:30]))
            continue
        out.append({
            'headword': word,
            'phonetic': phon,
            'pos': split_pos(mean),
            'meaningCn': mean,
        })
    return out, skipped


def read_core_pdf(path):
    doc = fitz.open(path)
    lines = []
    for page in doc:
        lines.extend(page.get_text().split('\n'))
    doc.close()
    out, skipped = [], []
    for raw in lines:
        line = clean_meaning(raw)
        if not line or line.startswith('【'):
            continue
        m = re.match(r'^\d+\.\s*(.+)$', line)
        if not m:
            continue
        body = m.group(1).strip()
        # word /phonetic/ meaning   （音标可选）
        pm = re.match(r"^([A-Za-z][A-Za-z\-' ]*?)\s*([/\[][^/\]]{1,60}[/\]])\s*(.*)$", body)
        if pm:
            head, phon, mean = pm.group(1), pm.group(2), pm.group(3)
        else:
            hm = re.match(r"^([A-Za-z][A-Za-z\-' ]*?)\s+(.*)$", body)
            if not hm:
                skipped.append(body[:40])
                continue
            head, phon, mean = hm.group(1), '', hm.group(2)
        head = norm_head(head)
        mean = clean_meaning(mean)
        if not head or not HEAD_RE.match(head) or not mean:
            skipped.append(body[:40])
            continue
        out.append({
            'headword': head,
            'phonetic': phon.strip(),
            'pos': split_pos(mean),
            'meaningCn': mean,
        })
    return out, skipped


def dedupe(items):
    seen, out, dup = {}, [], 0
    for it in items:
        key = it['headword'].lower()
        if key in seen:
            dup += 1
            prev = seen[key]
            # 保留释义更长的那条
            if len(it['meaningCn']) > len(prev['meaningCn']):
                out[out.index(prev)] = it
                seen[key] = it
            continue
        seen[key] = it
        out.append(it)
    return out, dup


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    report = []
    for book, rel in XLS.items():
        path = os.path.join(ROOT, rel)
        items, skipped = read_xls(path)
        items, dup = dedupe(items)
        payload = {'book': book, 'level': 'cet4' if book.startswith('cet4') else 'cet6', 'words': items}
        with open(os.path.join(OUT_DIR, book + '.json'), 'w', encoding='utf-8') as f:
            json.dump(payload, f, ensure_ascii=False, indent=0)
        report.append(f'{book}: rows={len(items)+dup} unique={len(items)} dup={dup} skipped={len(skipped)} sample_skip={skipped[:5]}')
    for book, name in PDF_CORE.items():
        path = os.path.join(ROOT, name)
        items, skipped = read_core_pdf(path)
        items, dup = dedupe(items)
        payload = {'book': book, 'level': 'cet4' if book.startswith('cet4') else 'cet6', 'words': items}
        with open(os.path.join(OUT_DIR, book + '.json'), 'w', encoding='utf-8') as f:
            json.dump(payload, f, ensure_ascii=False, indent=0)
        report.append(f'{book}: unique={len(items)} dup={dup} skipped={len(skipped)} sample_skip={skipped[:5]}')
    report_path = Path(__file__).resolve().parent.parent / '.tmp' / 'vocab-report.txt'
    report_path.parent.mkdir(parents=True, exist_ok=True)
    with open(report_path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(report))
    print('ok')


if __name__ == '__main__':
    main()
