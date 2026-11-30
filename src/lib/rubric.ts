/**
 * 写译的「评分锚点」与「能说清的反馈」。
 *
 * 自评滑块最怕没有参照：学生看到 1–5 只能瞎点。这里给每一档写一句
 * 「这一档长什么样」，评完分就能对上号；再配合 writingCheck 的统计，
 * 把「我写了多少句」翻译成「阅卷老师会怎么看」。
 */

export type CriterionKey = 'content' | 'organization' | 'language' | 'accuracy' | 'fluency'

export interface Anchor {
  score: number
  text: string
}

export interface CriterionMeta {
  label: string
  anchors: Anchor[]
}

export const CRITERIA: Record<CriterionKey, CriterionMeta> = {
  content: {
    label: '内容完成',
    anchors: [
      { score: 1, text: '只沾到题目的边，主要信息缺失，字数明显不够。' },
      { score: 2, text: '回应了题目，但有一两个要点没写到，或例子太空。' },
      { score: 3, text: '要点基本齐全，有观点也有例子，但展开不够。' },
      { score: 4, text: '完整回应题目，论点清楚，例子具体，字数达标。' },
      { score: 5, text: '不仅写全，还能对准读者：开头点题、结尾收束有力。' },
    ],
  },
  organization: {
    label: '结构连贯',
    anchors: [
      { score: 1, text: '没有分段，句子之间没有连接，读着像词条堆砌。' },
      { score: 2, text: '分了段但层次乱，段与段之间没有过渡。' },
      { score: 3, text: '三段式有了，但每段开头没有主题句，衔接靠 and / but 硬接。' },
      { score: 4, text: '每段有主题句，however / therefore / moreover 用得准，段落顺序合理。' },
      { score: 5, text: '结构本身就帮你表达：先让步再转折，结尾回扣开头。' },
    ],
  },
  language: {
    label: '语言表达',
    anchors: [
      { score: 1, text: '语法与拼写错误密集，读的人得猜你的意思。' },
      { score: 2, text: '意思能懂，但时态、单复数、搭配错得比较多。' },
      { score: 3, text: '基本正确，句子偏短、用词偏「安全」，缺变化。' },
      { score: 4, text: '偶有小错，有从句与分词结构，用词准确。' },
      { score: 5, text: '错误极少，句式有节奏，能用地道搭配。' },
    ],
  },
  accuracy: {
    label: '准确',
    anchors: [
      { score: 1, text: '多处漏译、错译，原文信息损失明显。' },
      { score: 2, text: '大意在，但数字、时态、主被动有错。' },
      { score: 3, text: '信息基本完整，个别词译得生硬。' },
      { score: 4, text: '信息完整，术语与数字准确，只有小瑕疵。' },
      { score: 5, text: '几乎无误差，专有名词与语气都照顾到了。' },
    ],
  },
  fluency: {
    label: '通顺',
    anchors: [
      { score: 1, text: '逐词直译，句子读不通。' },
      { score: 2, text: '能读，但明显的翻译腔，语序不自然。' },
      { score: 3, text: '语句通顺，偏书面，缺少节奏变化。' },
      { score: 4, text: '符合汉语表达习惯，长短句交替。' },
      { score: 5, text: '读起来像中文原文，几乎没有翻译痕迹。' },
    ],
  },
}

/** 取某个标准某一档的锚点文字；没填分就返回空串。 */
export function anchorFor(key: string, score: number): string {
  const meta = CRITERIA[key as CriterionKey]
  if (!meta || !score) return ''
  return meta.anchors.find((anchor) => anchor.score === score)?.text ?? ''
}

export interface Feedback {
  tone: 'good' | 'todo'
  text: string
}

interface CheckLike {
  words: number
  sentences: number
  paragraphs: number
  avgSentence: number
  longSentences: number
  repeated: Array<{ word: string; count: number }>
  connectives: string[]
}

const TARGET_WORDS = { cet4: 120, cet6: 150 }

/**
 * 把体检数字翻译成「阅卷视角」的反馈：先说能不能拿分，再说哪里能补。
 * 只报能确定的事，不猜观点、不假装打分。
 */
export function writingFeedback(check: CheckLike, level: 'cet4' | 'cet6'): Feedback[] {
  const out: Feedback[] = []
  const target = TARGET_WORDS[level]

  if (check.words < target) {
    const gap = target - check.words
    out.push({
      tone: 'todo',
      text: `只有 ${check.words} 词，${level === 'cet6' ? '六级' : '四级'}作文一般要 ${target} 词以上，还差 ${gap} 词 —— 字数不够会按「内容不完整」扣档。`,
    })
  } else if (check.words > target * 1.8) {
    out.push({
      tone: 'todo',
      text: `${check.words} 词偏长了：写得多不等于写得好，超长容易在结尾跑题，也更容易出错。`,
    })
  } else {
    out.push({ tone: 'good', text: `${check.words} 词，长度达标（${target} 词以上）。` })
  }

  if (check.paragraphs < 3) {
    out.push({
      tone: 'todo',
      text: `只有 ${check.paragraphs} 段。三段式（引入—论证—收束）是阅卷最容易识别的结构，缺段会显得没有层次。`,
    })
  } else {
    out.push({ tone: 'good', text: `${check.paragraphs} 段，段落层次清楚。` })
  }

  if (check.sentences >= 4 && check.longSentences === 0) {
    out.push({
      tone: 'todo',
      text: '没有一句超过 34 词的长句：全是短句会读得碎，试着用一个定语从句或分词结构把两句并起来。',
    })
  } else if (check.longSentences > Math.max(1, Math.round(check.sentences / 3))) {
    out.push({
      tone: 'todo',
      text: `长句有 ${check.longSentences} 句，占得偏多 —— 长句一多就容易时态错、主谓不一致，长短交替更稳。`,
    })
  } else if (check.avgSentence > 0) {
    out.push({ tone: 'good', text: `平均句长 ${check.avgSentence} 词，长短搭配正常。` })
  }

  if (check.connectives.length === 0) {
    out.push({
      tone: 'todo',
      text: '一个衔接词都没用上。至少要有 however / therefore / moreover 这类标记，让阅卷人一眼看到逻辑。',
    })
  } else if (check.connectives.length < 2) {
    out.push({
      tone: 'todo',
      text: `只用了 ${check.connectives.join('、')}。转折、因果、递进各来一个，逻辑才立得住。`,
    })
  } else {
    out.push({ tone: 'good', text: `用上了 ${check.connectives.slice(0, 4).join('、')}。` })
  }

  const top = check.repeated[0]
  if (top && top.count >= 4) {
    out.push({
      tone: 'todo',
      text: `「${top.word}」出现了 ${top.count} 次。换成近义表达或换个说法，重复是最容易被扣分的用词问题。`,
    })
  }

  return out
}

/** 三维（内容 / 结构 / 语言）的规则估算结果。 */
export interface DimensionScore {
  key: 'content' | 'organization' | 'language'
  label: string
  score: number
  anchor: string
  evidence: string[]
}

export interface WritingScore {
  dimensions: DimensionScore[]
  total: number
  max: number
  /** 只能当自评校准用的说明，界面上必须原样显示 */
  disclaimer: string
}

const clampScore = (value: number) => Math.max(1, Math.min(5, Math.round(value)))

/**
 * 按规则给写作估一个三维参考分。
 *
 * 说明白：这**不是**阅卷，也不调用任何模型 —— 它只把 `checkWriting` 已经算出来的
 * 字数、段数、衔接词、长句、实词重复这些「能数出来的东西」映射到 1–5 档，
 * 让学生自评时有个起点，而不是对着 1–5 瞎点。
 */
/**
 * 跑题信号：题干里除了「Directions: For this part …」这套模板话，通常还夹着
 * 主题词（多在被引号包起来的那句里）。作文里一个主题词都不出现，多半是写偏了。
 * 只做「零重合」这一条最保守的判断：命中 1 个词就放过，交给分数去体现。
 */
const PROMPT_BOILERPLATE = new Set(
  `directions part allowed minutes write essay begins begin sentence following comment should
   your about words word based outline given below according statement quotation composition must
   within least less more this that with from which when what who whom whose topic title reason
   example examples opinion view views discuss describe explain illustrate`
    .split(/\s+/)
    .filter(Boolean),
)

export function topicOverlap(
  essay: string,
  prompt: string,
): { topicWords: string[]; hits: string[]; offTopic: boolean } {
  const collect = (text: string) =>
    (text.toLowerCase().match(/[a-z][a-z'-]{3,}/g) || []).filter((word) => !PROMPT_BOILERPLATE.has(word))
  const topicWords = Array.from(new Set(collect(prompt)))
  const inEssay = new Set(collect(essay))
  const hits = topicWords.filter((word) => inEssay.has(word))
  return { topicWords, hits, offTopic: topicWords.length >= 5 && hits.length === 0 }
}

export function scoreWriting(
  check: CheckLike,
  level: 'cet4' | 'cet6',
  prompt = '',
  essay = '',
): WritingScore {
  const target = TARGET_WORDS[level]
  const ratio = target > 0 ? check.words / target : 0

  /* 内容完成：先看字数够不够，再看有没有分段把要点展开 */
  let content = 5
  const contentEvidence: string[] = []
  if (ratio < 0.7) {
    content = 2
    contentEvidence.push(`只有 ${Math.round(ratio * 100)}% 的目标字数，主要信息容易缺失`)
  } else if (ratio < 0.9) {
    content = 3
    contentEvidence.push(`字数约 ${Math.round(ratio * 100)}% 目标，展开还不够充分`)
  } else if (ratio > 1.8) {
    content = 3
    contentEvidence.push(`字数超出目标 ${Math.round(ratio * 100)}%，容易在结尾跑题`)
  } else {
    content = 4
    contentEvidence.push(`${check.words} 词，长度落在 ${target}–${Math.round(target * 1.8)} 的稳当区间`)
  }
  if (check.paragraphs < 3) {
    content -= 1
    const current = content
    contentEvidence.push(`只有 ${check.paragraphs} 段，要点没有分开铺开（按此再降一档到 ${clampScore(current)}）`)
  }
  if (check.words >= target && check.paragraphs >= 3) content = 5
  // 跑题是最贵的一种错：字数、段数、衔接词都能好看，内容和题目却没关系。
  const overlap = prompt && essay ? topicOverlap(essay, prompt) : null
  if (overlap?.offTopic) {
    content = Math.min(content, 2)
    contentEvidence.push('题干里的主题词一个都没出现，先确认是不是写偏题了')
  }

  /* 结构连贯：段数 + 衔接词种类 */
  const connectiveKinds = new Set(
    check.connectives.map((word) => word.trim().toLowerCase()).filter(Boolean),
  ).size
  let organization = 5
  const organizationEvidence: string[] = []
  if (check.paragraphs < 2) {
    organization = 1
    organizationEvidence.push('完全没分段，读起来像词条堆砌')
  } else if (check.paragraphs < 3) {
    organization = 3
    organizationEvidence.push(`${check.paragraphs} 段，三段式还没立起来`)
  } else if (connectiveKinds === 0) {
    organization = 3
    organizationEvidence.push('分了段，但句与句之间没有 however / therefore 这类衔接词')
  } else if (connectiveKinds < 2) {
    organization = 4
    organizationEvidence.push(`只有 ${connectiveKinds} 类衔接词，过渡手段偏单一`)
  } else {
    organizationEvidence.push(`${check.paragraphs} 段、${connectiveKinds} 类衔接词，结构立得住`)
  }

  /* 语言表达：句子长短 + 实词重复 + 末句标点 */
  let language = 5
  const languageEvidence: string[] = []
  const longRatio = check.sentences > 0 ? check.longSentences / check.sentences : 0
  if (longRatio > 0.4) {
    language -= 1
    languageEvidence.push(`${check.longSentences}/${check.sentences} 句超过 34 词，长句太多容易失控`)
  }
  if (check.avgSentence > 0 && check.avgSentence < 9) {
    language -= 1
    languageEvidence.push(`平均句长 ${check.avgSentence.toFixed(1)} 词，句子偏短，缺从句与分词结构`)
  } else if (check.sentences >= 5 && check.longSentences === 0) {
    // 全篇没有一句超过 34 词：句式偏平，阅卷时「语言多样性」这一项拿不到顶档
    language -= 1
    languageEvidence.push(`${check.sentences} 句里没有一句超过 34 词，句式偏平（可加从句或分词结构）`)
  }
  const topRepeat = check.repeated[0]
  if (topRepeat && topRepeat.count >= 4) {
    language -= 1
    languageEvidence.push(`「${topRepeat.word}」用了 ${topRepeat.count} 次，用词重复`)
  }
  if (!languageEvidence.length) {
    languageEvidence.push(`平均句长 ${check.avgSentence.toFixed(1)} 词，长句比例 ${Math.round(longRatio * 100)}%，没有明显重复`)
  }

  const dimensions: DimensionScore[] = (
    [
      ['content', content, contentEvidence],
      ['organization', organization, organizationEvidence],
      ['language', language, languageEvidence],
    ] as Array<['content' | 'organization' | 'language', number, string[]]>
  ).map(([key, raw, evidence]) => {
    const score = clampScore(raw)
    return {
      key,
      label: CRITERIA[key].label,
      score,
      anchor: anchorFor(key, score),
      evidence,
    }
  })

  const total = dimensions.reduce((sum, item) => sum + item.score, 0)
  return {
    dimensions,
    total,
    max: dimensions.length * 5,
    disclaimer: '这是按字数、分段、衔接词、句长这些「能数出来的东西」估的参考档，不是阅卷结论；请对照上面的锚点文字自行校准。',
  }
}
