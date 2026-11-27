export type Level = 'cet4' | 'cet6'
export type WordResult = 'known' | 'fuzzy' | 'unknown'
export type WordMode = 'spell' | 'recall'
export type OptionId = string
export type AnnotationTargetType = 'section' | 'question'
export type SectionType = 'reading' | 'cloze' | 'matching' | 'listening' | 'writing' | 'translation'
export type Scope = 'reading' | 'listening' | 'writing' | 'translation' | 'full'
export type AttemptStatus = 'in_progress' | 'finished'

export interface UserSettings {
  dailyGoal: number
  activeBook: string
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
  keyPoints?: string[]
  transcript?: string
  transcriptZh?: string
  transcripts?: Array<{ label: string; transcript: string }>
  model?: string
  modelZh?: string
  modelKeyWords?: string[]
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
}

export interface SelfAssessment {
  scores: Record<string, number>
  note: string
  updatedAt?: string
}

export interface ParagraphPair {
  en: string
  zh: string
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
  sections: ResultSection[]
}

export interface AttemptHistoryItem {
  id: string
  paperId: string
  paperTitle: string
  status: AttemptStatus
  correctCount: number
  totalCount: number
  startedAt: string
  finishedAt: string | null
}

export interface WeekPoint {
  date: string
  label: string
  words: number
  questions: number
}

export interface DashboardData {
  dueWords: number
  coreDueWords: number
  newWords: number
  notebookCount: number
  todayWords: number
  dailyGoal: number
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
