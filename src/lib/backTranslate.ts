const STOPWORDS = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'as', 'and', 'or', 'but',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its', 'this', 'that', 'these', 'those', 'we',
  'i', 'you', 'he', 'she', 'they', 'them', 'his', 'her', 'their', 'our', 'my', 'me', 'us', 'not', 'no',
  'do', 'does', 'did', 'have', 'has', 'had', 'will', 'would', 'can', 'could', 'should', 'may', 'might',
  'there', 'here', 'so', 'than', 'then', 'also', 'more', 'most', 'much', 'many', 'some', 'any', 'all',
])

/** 粗略归一：复数/过去式/进行时都收一下，比对时不至于因为变形全判错。 */
function normalize(word: string): string {
  const lower = word.toLowerCase().replace(/[^a-z']/g, '')
  if (lower.length <= 3) return lower
  if (lower.endsWith('ies')) return `${lower.slice(0, -3)}y`
  if (lower.endsWith('ing')) return lower.slice(0, -3)
  if (lower.endsWith('ed')) return lower.slice(0, -2)
  if (lower.endsWith('es')) return lower.slice(0, -2)
  if (lower.endsWith('s') && !lower.endsWith('ss')) return lower.slice(0, -1)
  return lower
}

function keywords(text: string): string[] {
  return text
    .split(/[^A-Za-z']+/)
    .filter(Boolean)
    .map(normalize)
    .filter((word) => word.length > 1 && !STOPWORDS.has(word))
}

export interface BackTranslation {
  /** 参考句里的关键词，你写到了几成（0–1）。 */
  score: number
  /** 参考句里有、你没写到的关键词。 */
  missing: string[]
  /** 你写了、参考句里没有的关键词（可能同义替换，不当错）。 */
  extra: string[]
}

/**
 * 逐句回译比对：只看关键词重合，不比语序和语法。
 * 它不是评分，只回答「这一句的实词你漏了哪些」。
 */
export function compareBackTranslation(mine: string, reference: string): BackTranslation {
  const refWords = keywords(reference)
  const mineWords = new Set(keywords(mine))
  if (!refWords.length) return { score: 0, missing: [], extra: [] }
  const missing: string[] = []
  let hit = 0
  for (const word of refWords) {
    if (mineWords.has(word)) hit += 1
    else if (!missing.includes(word)) missing.push(word)
  }
  const extra = [...mineWords].filter((word) => !refWords.includes(word)).slice(0, 6)
  return { score: hit / refWords.length, missing: missing.slice(0, 6), extra }
}
