import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import type { AttemptDetail, QuestionPractice, SectionPractice } from '../../../shared/types'

/**
 * 练习页的「节 / 题」导航：当前节、当前题、手机端 tab，以及 URL 的双向同步。
 *
 * 抽出来之前这段逻辑和作答、提交、查词混在同一个组件里（1114 行），
 * 而它其实只关心一件事：**此刻在看哪一节的哪道题**。分开之后
 * 「刷新后回到上次的位置」这个行为只有一个实现点。
 *
 * 注意两个易错点（都保留在原来的写法里）：
 * 1. 首屏用 initialized ref 只灌一次 URL 参数，否则用户点下一题时
 *    这个 effect 会把索引又拽回 URL 里的旧值；
 * 2. 段落译文依赖「当前节」，而 section 要等 attempt 到位才算得出来，
 *    所以派生值放这里、不放到 early return 之后。
 */
export function usePracticeNav(options: {
  attempt: AttemptDetail | null
  attemptId: string
  /** attempt 重新加载时（useAttemptLoader 的 reload）允许再灌一次 URL 参数 */
  reloadKey: unknown
  /** 换节前要做的事：主观题补存草稿、收起译文、清掉查词面板 */
  onSectionChange: () => void
}) {
  const { attempt, attemptId, reloadKey, onSectionChange } = options
  const [searchParams, setSearchParams] = useSearchParams()
  const [activeSectionIndex, setActiveSectionIndex] = useState(0)
  const [questionIndex, setQuestionIndex] = useState(0)
  const [mobileTab, setMobileTabState] = useState<'passage' | 'question'>('passage')
  const initialized = useRef(false)

  const section: SectionPractice | null = attempt?.sections[activeSectionIndex] ?? null
  const activeSectionId = section?.id ?? ''
  const activeSectionSubmitted = section?.submitted ?? false
  const question: QuestionPractice | null = section?.questions[questionIndex] ?? section?.questions[0] ?? null

  // 仔细阅读有两小节，passageTitle 缺失时按卷内顺序编号，别让 tab 只剩一个 "0 / 5"。
  const readingOrdinal = new Map<string, number>()
  if (attempt) {
    let seen = 0
    for (const item of attempt.sections) {
      if (item.type !== 'reading') continue
      seen += 1
      readingOrdinal.set(item.id, seen)
    }
  }

  useEffect(() => {
    initialized.current = false
  }, [reloadKey])

  useEffect(() => {
    if (!attempt || initialized.current) return
    const wantedSection = searchParams.get('section')
    const wantedQuestion = searchParams.get('question')
    let nextSection = attempt.sections.findIndex((item) => item.id === wantedSection)
    if (nextSection < 0) {
      nextSection = attempt.sections.findIndex((item) => !item.submitted)
    }
    if (nextSection < 0) nextSection = 0
    const targetSection = attempt.sections[nextSection]
    let nextQuestion = 0
    if (targetSection && wantedQuestion) {
      const found = targetSection.questions.findIndex(
        (item) => String(item.id) === wantedQuestion || String(item.no) === wantedQuestion,
      )
      if (found >= 0) nextQuestion = found
    }
    setActiveSectionIndex(nextSection)
    setQuestionIndex(nextQuestion)
    initialized.current = true
  }, [attempt, searchParams])

  // 只要求「有当前节」：写作 / 翻译这种小节没有题号，早先的写法在这里直接 return，
  // 于是 URL 会一直停在上一个带题号的小节上 —— 刷新后又被拽回去，看着像「换节没生效」。
  useEffect(() => {
    if (!attempt || !section) return
    const questionParam = question ? String(question.id) : ''
    if (searchParams.get('section') === section.id && (searchParams.get('question') || '') === questionParam) {
      return
    }
    setSearchParams(
      { section: section.id, ...(questionParam ? { question: questionParam } : {}) },
      { replace: true },
    )
  }, [attempt, section, question, searchParams, setSearchParams])

  const scrollPracticeTop = () => {
    if (window.matchMedia('(max-width: 900px)').matches) {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    }
  }

  const goPrev = () => {
    if (!section) return
    setQuestionIndex((value) => Math.max(0, value - 1))
    scrollPracticeTop()
  }

  const goNext = () => {
    if (!section) return
    setQuestionIndex((value) => Math.min(section.questions.length - 1, value + 1))
    scrollPracticeTop()
  }

  const goToQuestion = (index: number) => {
    setQuestionIndex(index)
    setMobileTabState('question')
    scrollPracticeTop()
  }

  const goToSection = (index: number) => {
    onSectionChange()
    setActiveSectionIndex(index)
    setQuestionIndex(0)
    setMobileTabState('passage')
    scrollPracticeTop()
  }

  const setMobileTab = (tab: 'passage' | 'question') => setMobileTabState(tab)

  const switchMobileTab = (tab: 'passage' | 'question') => {
    setMobileTabState(tab)
    scrollPracticeTop()
  }

  return {
    activeSectionIndex,
    activeSectionId,
    activeSectionSubmitted,
    section,
    question,
    questionIndex,
    readingOrdinal,
    mobileTab,
    setMobileTab,
    switchMobileTab,
    goPrev,
    goNext,
    goToQuestion,
    goToSection,
    scrollPracticeTop,
    attemptId,
  }
}
