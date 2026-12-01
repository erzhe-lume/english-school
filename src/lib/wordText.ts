/**
 * 词条的显示清洗：音标与释义。
 *
 * 数据来源有两套写法：
 * - `words` / `dictionary_index` 的 `phonetic` 有的自带斜杠（`/əˈbændən/`），
 *   有的不带（`ә'bændәn`）；模板统一包一层斜杠，就要先把自带的剥掉，
 *   不然界面上会出现 `//əˈbændən//`。
 * - `meaning_cn` 来自 ECDICT，开头常重复一遍词性（`v. 遗弃；…`），
 *   而界面上已经单独渲染了词性，直接拼就是 `v.. v. 遗弃；…`。
 */

const POS_FAMILY: Record<string, string[]> = {
  n: ['n'],
  v: ['v', 'vt', 'vi'],
  adj: ['adj', 'a'],
  adv: ['adv', 'ad'],
  prep: ['prep'],
  conj: ['conj'],
  pron: ['pron'],
  int: ['int', 'interj'],
  num: ['num'],
  art: ['art'],
  aux: ['aux'],
}

/** 剥掉音标自带的斜杠、方括号与多余空白 */
export function normalizePhonetic(value: string): string {
  return (value || '')
    // 数据里有把次重音符写成句点的（`.kɒrә'leiʃәn`），也有写成西里尔 schwa 的
    .replace(/ә/g, 'ə')
    // 首尾的斜杠、方括号、句点、逗号、分号都当分隔符去掉：`/əˈbændən/` 与 `.kɒr…` 都回到裸音标
    .replace(/^[\s/[\].·,;:]+|[\s/[\].·,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 词性统一带一个句点：pos 本身可能已经是 `v.`，再拼一个点就成了 `v..` */
export function posLabel(pos: string): string {
  const text = (pos || '').trim()
  if (!text) return ''
  return /[.．]$/.test(text) ? text : `${text}.`
}

/** 音标统一显示成 /.../；没有音标就返回空串 */
export function phoneticLabel(value: string): string {
  const text = normalizePhonetic(value)
  return text ? `/${text}/` : ''
}

function family(pos: string): string[] {
  const head = (pos || '').replace(/[.\s]+$/g, '').replace(/\./g, '').toLowerCase()
  if (!head) return []
  return POS_FAMILY[head] ?? [head]
}

/**
 * 去掉释义开头重复的词性标记，并把夹在中文里的义项标记隔开。
 * `cleanMeaning('v.', 'v. 遗弃；…陷入n. 放任')` → `遗弃；…陷入；n. 放任`
 */
export function cleanMeaning(pos: string, meaningCn: string): string {
  const original = (meaningCn || '').replace(/\s+/g, ' ').trim()
  if (!original) return ''
  let text = original
  const known = family(pos)

  // 开头可能连着写好几次（`v.. v. 遗弃`），最多剥四层
  for (let guard = 0; guard < 4; guard += 1) {
    const match = text.match(/^([A-Za-z]{1,5})\.{1,2}\s*/)
    if (!match) break
    const token = match[1].toLowerCase()
    if (!known.includes(token)) break
    text = text.slice(match[0].length)
  }

  // ECDICT 里两个义项常常粘在一起：`…陷入n. 放任`，读起来是错的
  text = text.replace(/([\u4e00-\u9fa5])((?:n|v|vt|vi|adj|adv|prep|conj|pron|int)\.)/g, '$1；$2')
  // 剩下的 `v..` 一律收成一个点
  text = text.replace(/([A-Za-z]{1,5})\.{2,}/g, '$1.').trim()

  const trimmed = dropDomainSenses(text)
  return trimmed || text || original
}

/**
 * ECDICT 的义项里混着专业词典的条目，比如字母 A 会带上
 * `[计] 累加器,加法器,地址,振幅,模拟,区域,面积,汇编,组件,异步`。
 * 对备考的人来说这是纯噪声，会把一行的释义撑成一整段。
 * 只认方括号/中文方头括号里的领域标记（`[计]` `〔医〕`），
 * 圆括号里的「（尤指…）」「（英）」属于正常解释，保留。
 */
const DOMAIN_TAG = /[[〔【][\u4e00-\u9fa5]{1,3}[\]〕】]/

function dropDomainSenses(text: string): string {
  if (!DOMAIN_TAG.test(text)) return text
  const kept = text
    .split(/[；;]/)
    .map((part) => part.trim())
    .filter((part) => part && !DOMAIN_TAG.test(part))
  return kept.join('；')
}

const EXAM_TAG_LABEL: Record<string, string> = {
  ky: '考研',
  ielts: '雅思',
  toefl: '托福',
}

/**
 * ECDICT 的 tag 里 `cet4 cet6` 与「一词一级」的级别徽章会互相打架
 * （abandon 标四级、tag 里却有 cet6），所以这里只留考试类标记。
 */
export function examTags(tags: string): Array<{ key: string; label: string }> {
  return (tags || '')
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((tag) => {
      const label = EXAM_TAG_LABEL[tag.toLowerCase()]
      return label ? [{ key: tag, label }] : []
    })
}
