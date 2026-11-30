export interface ImportedWord {
  headword: string
  meaningCn: string
  phonetic: string
  pos: string
  exampleEn: string
  exampleCn: string
}

export interface ImportedWordBook {
  title: string
  description: string
  words: ImportedWord[]
}

const WORD_KEYS = ['word', 'headword', 'term', '单词', '词汇']
const MEANING_KEYS = ['meaning', 'meaningcn', 'translation', 'definition', '释义', '中文', '词义']
const PHONETIC_KEYS = ['phonetic', 'ipa', '音标']
const POS_KEYS = ['pos', 'partofspeech', '词性']
const EXAMPLE_KEYS = ['example', 'exampleen', '例句']
const EXAMPLE_CN_KEYS = ['examplecn', '例句翻译', '例句中文']

function normalizeKey(value: string) {
  return value.trim().toLowerCase().replace(/[\s_-]/g, '')
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim()
}

function headerIndex(headers: string[], keys: string[]): number {
  return headers.findIndex((header) => keys.includes(normalizeKey(header)))
}

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        field += char
      }
      continue
    }
    if (char === '"') {
      quoted = true
    } else if (char === delimiter) {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (char !== '\r') {
      field += char
    }
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim()))
}

function fromRows(rows: string[][]): ImportedWord[] {
  if (!rows.length) return []
  const headers = rows[0]
  const wordIndex = headerIndex(headers, WORD_KEYS)
  const hasHeader = wordIndex >= 0
  const indexes = hasHeader
    ? {
        word: wordIndex,
        meaning: headerIndex(headers, MEANING_KEYS),
        phonetic: headerIndex(headers, PHONETIC_KEYS),
        pos: headerIndex(headers, POS_KEYS),
        example: headerIndex(headers, EXAMPLE_KEYS),
        exampleCn: headerIndex(headers, EXAMPLE_CN_KEYS),
      }
    : { word: 0, meaning: 1, phonetic: 2, pos: 3, example: 4, exampleCn: 5 }
  return rows
    .slice(hasHeader ? 1 : 0)
    .map((cells) => ({
      headword: clean(cells[indexes.word]),
      meaningCn: clean(cells[indexes.meaning]),
      phonetic: clean(cells[indexes.phonetic]),
      pos: clean(cells[indexes.pos]),
      exampleEn: clean(cells[indexes.example]),
      exampleCn: clean(cells[indexes.exampleCn]),
    }))
    .filter((word) => /[A-Za-z]/.test(word.headword))
}

function fromJson(value: unknown, fileName: string): ImportedWordBook | null {
  let title = fileName.replace(/\.[^.]+$/, '').trim()
  let description = ''
  let items: unknown[] = []
  if (Array.isArray(value)) {
    items = value
  } else if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>
    title = clean(object.title) || title
    description = clean(object.description)
    items = Array.isArray(object.words) ? object.words : []
  } else {
    return null
  }
  const words = items
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const object = item as Record<string, unknown>
      const word = clean(object.headword || object.word || object.term)
      if (!/[A-Za-z]/.test(word)) return null
      return {
        headword: word,
        meaningCn: clean(object.meaningCn || object.meaning || object.translation || object.meaning_cn),
        phonetic: clean(object.phonetic),
        pos: clean(object.pos),
        exampleEn: clean(object.exampleEn || object.example),
        exampleCn: clean(object.exampleCn),
      }
    })
    .filter((word): word is ImportedWord => Boolean(word))
  return { title, description, words }
}

export function parseWordbookFile(text: string, fileName: string): ImportedWordBook {
  const fallbackTitle = fileName.replace(/\.[^.]+$/, '').trim() || '导入词书'
  const trimmed = text.replace(/^\uFEFF/, '').trim()
  if (!trimmed) return { title: fallbackTitle, description: '', words: [] }
  if (fileName.toLowerCase().endsWith('.json') || /^[[{]/.test(trimmed)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch (err) {
      // 文件像 JSON 但结构坏了：给出能定位的提示，别让它退化成一个泛化的「导入失败」。
      throw new Error(`JSON 解析失败：${err instanceof Error ? err.message : '格式不正确'}`)
    }
    const json = fromJson(parsed, fileName)
    if (json) return { ...json, title: json.title || fallbackTitle }
  }
  const firstLine = trimmed.split(/\r?\n/, 1)[0] || ''
  const delimiter = (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length ? '\t' : ','
  return { title: fallbackTitle, description: '', words: fromRows(parseDelimited(trimmed, delimiter)) }
}
