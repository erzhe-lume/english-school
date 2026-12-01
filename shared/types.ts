export type Level = 'cet4' | 'cet6'
export type WordResult = 'known' | 'fuzzy' | 'unknown'
export type WordMode = 'spell' | 'recall'
export type OptionId = string
export type AnnotationTargetType = 'section' | 'question'
export type SectionType = 'reading' | 'cloze' | 'matching' | 'listening' | 'writing' | 'translation'
export type Scope = 'reading' | 'listening' | 'writing' | 'translation' | 'full'
export type AttemptStatus = 'in_progress' | 'finished'

/** 距考试还有多少天；没设日期时 dashboard 里是 null。 */
export interface ExamCountdown {
  date: string
  daysLeft: number
}

export interface UserSettings {
  dailyGoal: number
  activeBook: string
  /** 考试日期（YYYY-MM-DD），空串表示没设。 */
  examDate: string
  /** 复习日配额：到期词一天最多推这么多个，其余顺延到明天 */
  reviewCap: number
}

export interface User {
  id: string
  email: string | null
  nickname: string
  isGuest: boolean
}

export interface WordEntry {
  id: number
  headword: string
  phonetic: string
  pos: string
  meaningCn: string
  exampleEn: string
  exampleCn: string
  exampleForm: string
  /** 例句出处（真题卷号 + 题型），手写例句时为空串。 */
  exampleSource: string
  level: Level
  book: string
}

export interface LookupEntry {
  headword: string
  matchedForm: string
  phonetic: string
  pos: string
  meaningCn: string
  translation: string
  tags: string
  wordId: number | null
  inNotebook: boolean
  isCore: boolean
}

/** 中 → 英反查结果：写作/翻译时先有中文，再挑一个能用的词。 */
export interface ReverseEntry {
  headword: string
  pos: string
  meaningCn: string
  core: boolean
}

/** 词典页的一行。core = 这个词在核心词表里，能直接背、能看到例句。 */
/** 一个词只归一级：四级词书里有就是 cet4，只在六级词书里是 cet6，都没有是 general。 */
export type DictionaryLevel = 'cet4' | 'cet6' | 'general'

export interface DictionaryItem {
  headword: string
  phonetic: string
  pos: string
  meaningCn: string
  tags: string
  level: DictionaryLevel
  core: boolean
}

export interface DictionaryPageResult {
  items: DictionaryItem[]
  total: number
  offset: number
  limit: number
}

export interface DictionaryDetail extends DictionaryItem {
  exampleEn: string
  exampleCn: string
  exampleSource: string
}

export interface WordSessionItem extends WordEntry {
  box: number
  dueAt: string | null
  isNew: boolean
  inNotebook: boolean
}

export interface WordReviewResponse {
  box: number
  dueAt: string
  correctCount: number
  wrongCount: number
  /** 回忆耗时落在哪一档：快答多升一阶、慢答不升（前端据此换措辞）。 */
  recall: 'fast' | 'normal' | 'slow'
}

export interface NotebookItem extends WordEntry {
  contextEn: string
  sourceQuestionId: number | null
  sourceQuestionNo: number | null
  sourcePaperId: string | null
  sourcePaperTitle: string | null
  box: number
  dueAt: string | null
  createdAt: string
}

export interface QuestionOption {
  id: OptionId
  text: string
}

export interface QuestionExplanation {
  stemZh?: string
  locate?: string
  why?: string
  trap?: string
  /** 题干 → 原文 → 正确项 的同义替换拆解（来自第三方题库的 keywords 字段）。 */
  synonyms?: string
  /** 题型标签：细节题 / 推理题 / 词义题 / 主旨题 / 态度题 / 例证题。 */
  qtype?: string
  /** 由词面重合度自动定位（非人工解析），界面要如实标注 */
  auto?: boolean
}

export interface SectionScoring {
  cohesion?: string
  global?: string
  tense?: string
}

export interface SectionMeta {
  bank?: QuestionOption[]
  paragraphs?: Array<{ id: string; text: string }>
  intro?: string
  introZh?: string
  groups?: Array<{ label: string; from: number; to: number }>
  title?: string
  opening?: string
  materials?: string[]
  reference?: string
  /** 逐句讲评（在线题库的翻译点评，一段一条） */
  glossary?: string[]
  /** 三段评分要点：衔接 / 整体 / 时态 */
  scoring?: SectionScoring
  keyPoints?: string[]
  transcript?: string
  transcriptZh?: string
  transcripts?: TranscriptGroup[]
  /** 原文来源：源站给的不标，从 PDF 识别补出来的标 ocr，界面上会提醒可能有识别误差。 */
  transcriptSource?: 'ocr'
  /** 原始解析没印全时的说明（例如只印了 Section B/C 原文） */
  transcriptNote?: string
  model?: string
  modelZh?: string
  modelKeyWords?: string[]
}

/** 听力原文的逐句时间戳（毫秒，相对整卷音频） */
export interface TranscriptSegment {
  t0: number
  t1: number
  en: string
  zh: string
}

export interface TranscriptGroup {
  label: string
  transcript: string
  /** 本组在整卷音频里的起止毫秒；有组音频缓存才会写 */
  startMs?: number
  endMs?: number
  segments?: TranscriptSegment[]
}

export type WordBookKind = 'exam' | 'outline' | 'core'

export interface SystemWordBook {
  id: string
  title: string
  subtitle: string
  level: Level
  kind: WordBookKind
  sortOrder: number
  source: string
  wordCount: number
  dueCount: number
  newCount: number
  hidden: boolean
  active: boolean
}

export interface QuestionPractice {
  id: number
  no: number
  stem: string
  options: QuestionOption[]
  groupLabel?: string
  selected: OptionId | null
  uncertain: OptionId | null
  checked: boolean
  isCorrect: boolean | null
  timeMs: number | null
  correctAnswer?: OptionId
  explanation?: QuestionExplanation
  keyWords?: string[]
}

export interface SentencePair {
  en: string
  zh: string
  /** 译文来源：机器翻的句子标 mt，界面上会打「机器译」。 */
  zhSource?: 'mt' | 'llm'
}

export interface CustomWordBook {
  id: string
  title: string
  description: string
  source: string
  createdAt: string
  wordCount: number
  dueCount: number
  newCount: number
}

export interface MistakeItem {
  attemptId: string
  paperId: string
  paperTitle: string
  sectionId: string
  sectionTitle: string
  sectionType: SectionType
  questionId: number
  no: number
  stem: string
  selected: string | null
  correctAnswer: string
  uncertain: string | null
  checkedAt: string
  /** 订正状态：做对过一次就算掌握，也可手动标记。 */
  mastered: boolean
  retryCount: number
  /** 自己写的一句话笔记，≤500 字。 */
  note: string
  favorited: boolean
}

/** 错题册里的一道错题（只带自己的作答与正确答案，不带整卷）。 */
export interface MistakeUnitQuestion {
  questionId: number
  no: number
  stem: string
  selected: string | null
  correctAnswer: string
  mastered: boolean
  retryCount: number
  note: string
  favorited: boolean
}

/** 自定义错题册存下来的筛选条件（存条件而不是题目 id）。 */
export interface MistakeCollectionFilter {
  type?: string
  status?: 'all' | 'todo' | 'mastered' | 'favorited'
  paper?: string
}

export interface MistakeCollection {
  id: string
  title: string
  filter: MistakeCollectionFilter
  /** 按当前错题池算出来命中多少题；列表接口会填。 */
  count: number
  /** 置顶的排在册子条最前面。 */
  pinned: boolean
  updatedAt: string
}

/** 错题本的整体数字：掌握率 + 本周订正趋势。 */
export interface MistakeStats {
  total: number
  mastered: number
  todo: number
  /** 0–1 小数，只此一种量纲；渲染时再乘 100。 */
  masteredRate: number
  weekFixed: number
  weekSeries: Array<{ date: string; label: string; count: number }>
}

/** 可复习单元：一个小节的错题 + 它的原文/音频，聚合在一起才像复习册。 */
export interface MistakeUnit {
  sectionId: string
  sectionType: SectionType
  sectionTitle: string
  paperId: string
  paperTitle: string
  passageTitle: string
  passage: string
  paragraphs: ParagraphPair[]
  audioUrl: string
  total: number
  todo: number
  mastered: number
  masteredRate: number
  questions: MistakeUnitQuestion[]
}

/** 错题重做用的题面（不含答案）。 */
export interface DrillItem {
  questionId: number
  no: number
  stem: string
  options: Array<{ id: string; text: string }>
  sectionType: SectionType
  sectionTitle: string
  paperTitle: string
  passage: string
  passageTitle: string
}

export interface DrillVerdict {
  correct: boolean
  answer: string
  selected: string
  explanation: {
    why?: string
    locate?: string
    zh?: string
  zhSource?: 'mt' | 'llm'
    word?: string
    pos?: string
    mean?: string
  } | null
  mastered: boolean
  retryCount: number
}

export interface SelfAssessment {
  scores: Record<string, number>
  note: string
  updatedAt?: string
}

export interface ParagraphPair {
  en: string
  zh: string
  /** 译文来源：人工/源站给的不标，机器翻的统一标 mt，前端会如实标出来。 */
  zhSource?: 'mt' | 'llm'
  sentences?: SentencePair[]
}

export interface SectionPractice {
  id: string
  orderNo: number
  type: SectionType
  title: string
  passageTitle: string
  passage: string
  paragraphs: ParagraphPair[]
  translation?: string
  instructions: string
  audioFile?: string
  audioUrl?: string
  durationMin: number
  meta: SectionMeta
  submitted: boolean
  correctCount: number
  totalCount: number
  questions: QuestionPractice[]
  response?: string
  wordCount?: number
  selfAssessment?: SelfAssessment | null
}

export interface PaperSectionInfo {
  id: string
  orderNo: number
  type: SectionType
  title: string
  passageTitle: string
  passage: string
  instructions: string
  durationMin: number
  questionCount: number
}

export interface AttemptBrief {
  id: string
  status: AttemptStatus
  correctCount: number
  totalCount: number
  submittedSections: number
  sectionCount: number
  startedAt: string
  finishedAt: string | null
}

export interface PaperSummary {
  id: string
  title: string
  level: Level
  sourceNote: string
  durationMin: number
  questionCount: number
  sectionCount: number
  hasListening: boolean
  hasAudio: boolean
  lastAttempt: AttemptBrief | null
}

export interface PaperDetail extends PaperSummary {
  sections: PaperSectionInfo[]
}

export interface AttemptDetail {
  id: string
  paperId: string
  paperTitle: string
  level: Level
  scope: Scope
  durationMin: number
  status: AttemptStatus
  startedAt: string
  finishedAt: string | null
  sections: SectionPractice[]
}

export interface ResultSection {
  id: string
  orderNo: number
  type: SectionType
  title: string
  submitted: boolean
  correctCount: number
  totalCount: number
  questions: QuestionPractice[]
  response?: string
  wordCount?: number
  selfAssessment?: SelfAssessment | null
}

export interface Quadrants {
  confidentCorrect: number
  uncertainCorrect: number
  confidentWrong: number
  uncertainWrong: number
  unanswered: number
}

export interface ResultSummary {
  attemptId: string
  paperId: string
  paperTitle: string
  scope: Scope
  status: AttemptStatus
  startedAt: string
  finishedAt: string | null
  correctCount: number
  totalCount: number
  submittedSections: number
  sectionCount: number
  quadrants: Quadrants
  /** 710 分制估分（按本项正确率折算，写译取自评） */
  score: ScoreEstimate
  sections: ResultSection[]
}

/** 710 分制估分结果，见 server/score.ts */
export interface ScoreEstimate {
  listening: number
  reading: number
  writing: number
  total: number
  max: number
  passLine: number
  margin: number
  passed: boolean
  writingFallback: boolean
  hasData: boolean
}

/** 题型维度的正确率与配速（统计页的诊断表） */
export interface TypeStat {
  type: SectionType
  label: string
  total: number
  correct: number
  accuracy: number
  avgSeconds: number
}

export interface AttemptHistoryItem {
  id: string
  paperId: string
  paperTitle: string
  scope: Scope
  status: AttemptStatus
  correctCount: number
  totalCount: number
  submittedSections: number
  sectionCount: number
  startedAt: string
  finishedAt: string | null
}

/** 近 30 天的逐日趋势：正确率与累计学过的词数 */
export interface TrendPoint {
  date: string
  label: string
  questions: number
  correct: number
  accuracy: number
  learned: number
}

export interface WeekPoint {
  date: string
  label: string
  words: number
  questions: number
}

/** 组卷单元：一场考试的一套算一个单元，带上「哪几种题型齐了」。 */
export interface PaperGroup {
  key: string
  level: 'cet4' | 'cet6'
  year: number
  month: number
  setNo: number
  title: string
  paperIds: string[]
  types: SectionType[]
  sections: number
  questions: number
  complete: boolean
}

export interface DashboardData {
  /** 考试倒计时；没设日期时为 null。 */
  exam: ExamCountdown | null
  dueWords: number
  coreDueWords: number
  newWords: number
  notebookCount: number
  todayWords: number
  dailyGoal: number
  /** 到期复习的日配额：攒了几百个到期词时，界面要说清「今天先做多少、剩下排到明天」。 */
  reviewQuota: {
    cap: number
    reviewed: number
    remaining: number
    dueTotal: number
    deferred: number
  }
  wordBook: {
    id: string
    title: string
    total: number
    learned: number
    due: number
    fresh: number
  } | null
  streak: number
  mastery: number[]
  week: WeekPoint[]
  /** 近 30 天：正确率折线 + 词汇量增长曲线 */
  trend: TrendPoint[]
  lastAttempt: {
    id: string
    paperId: string
    paperTitle: string
    scope: Scope
    status: AttemptStatus
    correctCount: number
    totalCount: number
    answeredCount: number
    questionCount: number
    startedAt: string
    finishedAt: string | null
  } | null
  library: {
    total: number
    cet6: number
    cet4: number
  }
  papers: {
    finishedAttempts: number
    averageAccuracy: number
    quadrants: Quadrants
    /** 题型维度的正确率与平均用时（只统计已提交的题目） */
    byType: TypeStat[]
  }
}

export interface Stroke {
  id: string
  tool: 'pen' | 'highlighter' | 'eraser'
  color: string
  width: number
  points: number[][]
}

export interface AnnotationDoc {
  version: 1
  size: { w: number; h: number }
  strokes: Stroke[]
}

export interface AnnotationResponse {
  data: AnnotationDoc | null
  updatedAt: string | null
}
