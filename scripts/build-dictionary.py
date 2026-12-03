#!/usr/bin/env python3
"""Build a compact EN→ZH dictionary seed from ECDICT (MIT).

Usage:
  python scripts/build-dictionary.py path/to/ecdict.csv path/to/lemma.en.txt

The generated data/seed/dictionary.json is committed; the 63 MB source CSV is not.
"""
import csv
import datetime
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CSV_PATH = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '.tmp-dict', 'package', 'assets', 'ecdict.csv')
LEMMA_PATH = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, '.tmp-dict', 'package', 'assets', 'lemma.en.txt')
PAPERS_PATH = os.path.join(ROOT, 'data', 'seed', 'papers.json')
WORDBANK_PATH = os.path.join(ROOT, 'data', 'wordbank.json')
OUT_PATH = os.path.join(ROOT, 'data', 'seed', 'dictionary.json')
LICENSE_PATH = os.path.join(ROOT, 'data', 'ECDICT-LICENSE.txt')

ARTICLE_RE = re.compile(r"[A-Za-z][A-Za-z'’-]*")
SELECTED_TAGS = {'cet4', 'cet6', 'ky', 'ielts', 'toefl'}
POS_RE = re.compile(r'^(?:(?:n|v|vt|vi|adj|adv|prep|pron|conj|num|art|int|aux)\.\s*)+', re.I)
FORM_RE = re.compile(r"^[a-z][a-z'’-]*$")


def normalize(word: str) -> str:
    return word.lower().replace('’', "'").strip()


def clean_translation(raw: str):
    lines = []
    normalized = (
        (raw or '')
        .replace('\\r', '')
        .replace('\\n', '\n')
        .replace('\r', '')
    )
    for line in normalized.split('\n'):
        line = re.sub(r'\s+', ' ', line).strip()
        if not line:
            continue
        if line.startswith('[') and len(lines):
            continue
        if line.startswith('[网络]'):
            continue
        lines.append(line[:260])
        if len(lines) >= 4:
            break
    if not lines:
        return '', ''
    meaning = '；'.join(lines[:2])[:180]
    return '\n'.join(lines), meaning


def extract_pos(row, translation: str) -> str:
    pos = (row.get('pos') or '').strip()
    if pos:
        return pos[:20]
    match = POS_RE.match(translation or '')
    if match:
        return match.group(0).strip().rstrip('.')[:20]
    return ''


def main():
    papers = json.load(open(PAPERS_PATH, encoding='utf-8'))
    article_words = set()
    for paper in papers:
        for section in paper['sections']:
            for paragraph in section.get('paragraphs', []):
                for word in ARTICLE_RE.findall(paragraph.get('en', '')):
                    article_words.add(normalize(word))
            for word in ARTICLE_RE.findall(section.get('passage', '')):
                article_words.add(normalize(word))
            # 题干、选项、解析、听力原文里出现的词同样要能查到 —— 用户点的是正文里任一个词，
            # 只收段落会让 help / woman / heard 这类高频词查不到（见交接文档 §110）。
            texts = [section.get('title') or '']
            blocks = list(section.get('questions', []) or [])
            for group in section.get('groups', []) or []:
                blocks.extend(group.get('questions', []) or [])
            for block in blocks:
                texts.append(block.get('stem') or '')
                texts.append(block.get('explanation') or '')
                for option in block.get('options', []) or []:
                    texts.append(option if isinstance(option, str) else (option.get('text') or ''))
                for line in block.get('transcript', []) or []:
                    texts.append(line if isinstance(line, str) else (line.get('en') or ''))
            meta = section.get('meta') or {}
            for group in meta.get('transcripts', []) or []:
                texts.append(group.get('transcript') or '')
                for line in group.get('lines', []) or []:
                    texts.append(line.get('en') or '')
            for statement in meta.get('statements', []) or []:
                texts.append(statement.get('en') or '')
            for text in texts:
                if not isinstance(text, str):
                    continue
                for word in ARTICLE_RE.findall(text):
                    article_words.add(normalize(word))

    lemma_map = {}
    with open(LEMMA_PATH, encoding='utf-8', errors='ignore') as f:
        for line in f:
            if line.startswith(';') or '->' not in line:
                continue
            left, right = line.split('->', 1)
            base = normalize(left.split('/', 1)[0])
            if not base:
                continue
            for form in right.split(','):
                form = normalize(form)
                if form and form != base:
                    lemma_map[form] = base

    needed_bases = {lemma_map[word] for word in article_words if word in lemma_map}
    selected = {}

    with open(CSV_PATH, encoding='utf-8', newline='') as f:
        reader = csv.DictReader(f)
        for row in reader:
            word = normalize(row.get('word') or '')
            if not word or ' ' in word and word not in article_words:
                # Keep multi-word phrases only when they are explicitly in the article.
                continue
            tags = set((row.get('tag') or '').split())
            if word not in article_words and word not in needed_bases and not (tags & SELECTED_TAGS):
                continue
            translation, meaning = clean_translation(row.get('translation') or '')
            if not translation:
                continue
            entry = {
                'word': row.get('word', '').strip(),
                'phonetic': (row.get('phonetic') or '').strip()[:80],
                'pos': extract_pos(row, translation),
                'translation': translation,
                'meaning': meaning,
                'tag': ' '.join(sorted(tags & SELECTED_TAGS)) or row.get('tag', '').strip()[:80],
                'exchange': (row.get('exchange') or '').strip()[:200],
            }
            previous = selected.get(word)
            if previous is None or (len(entry['translation']) > len(previous['translation']) and tags & SELECTED_TAGS):
                selected[word] = entry

    forms = {}
    for word in article_words:
        base = lemma_map.get(word)
        if base and base in selected:
            forms[word] = base
    for word, entry in selected.items():
        exchange = entry.get('exchange', '')
        for segment in exchange.split('/'):
            if ':' not in segment:
                continue
            _, raw_forms = segment.split(':', 1)
            for form in raw_forms.split(','):
                form = normalize(form)
                if form and form != word and FORM_RE.match(form):
                    forms.setdefault(form, word)

    # Trim exchange from the output; the forms map already carries the useful part.
    entries = []
    for word, entry in sorted(selected.items()):
        entries.append({
            'word': entry['word'],
            'phonetic': entry['phonetic'],
            'pos': entry['pos'],
            'meaning': entry['meaning'],
            'translation': entry['translation'],
            'tag': entry['tag'],
        })

    out = {
        'source': 'ECDICT (npm package ecdict 0.0.4; https://github.com/skywind3000/ECDICT)',
        'license': 'MIT',
        # 写死的日期会让产物看起来永远同一天；用环境变量固定构建时间，缺省取当天
        'generatedAt': os.environ.get('ECDICT_DATE') or datetime.date.today().isoformat(),
        'entries': entries,
        'forms': dict(sorted(forms.items())),
    }
    with open(OUT_PATH, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))

    # Enrich the curated core words with ECDICT phonetics.
    wordbank = json.load(open(WORDBANK_PATH, encoding='utf-8'))
    enriched = 0
    for item in wordbank:
        word = normalize(item['headword'])
        entry = selected.get(word)
        if entry:
            item['phonetic'] = entry['phonetic']
            enriched += 1
        else:
            item.setdefault('phonetic', '')
        item['exampleForm'] = item['headword']
    with open(WORDBANK_PATH, 'w', encoding='utf-8') as f:
        json.dump(wordbank, f, ensure_ascii=False, indent=2)
        f.write('\n')

    with open(LICENSE_PATH, 'w', encoding='utf-8') as f:
        f.write('Dictionary data source: ECDICT (MIT License)\n')
        f.write('Upstream: https://github.com/skywind3000/ECDICT\n')
        f.write('npm wrapper: https://www.npmjs.com/package/ecdict (MIT)\n')
        f.write('Packed for this project on 2026-11-27; subset: CET-4/CET-6/KY/IELTS/TOEFL + article vocabulary.\n')
        f.write('MIT License text: https://github.com/skywind3000/ECDICT/blob/master/LICENSE\n')

    print(f'article words: {len(article_words)}')
    print(f'dictionary entries: {len(entries)}')
    print(f'forms: {len(forms)}')
    print(f'core words enriched: {enriched}/{len(wordbank)}')
    print(f'output bytes: {os.path.getsize(OUT_PATH)}')


if __name__ == '__main__':
    main()
