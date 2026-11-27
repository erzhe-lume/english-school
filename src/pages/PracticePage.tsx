import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api, ApiError } from '../api'
import { useToast } from '../toast'
import type {
  AttemptDetail,
  LookupEntry,
  OptionId,
  QuestionPractice,
  SectionPractice,
} from '../../shared/types'
import { KeyWordChips } from '../components/KeyWordChips'
import { PassageText, sentenceAround } from '../components/PassageReader'
import { PenCanvas } from '../components/PenCanvas'
import { OptionRow } from '../components/practice/OptionRow'
import { ListeningWorkspace } from '../components/practice/ListeningWorkspace'
import { ClozeWorkspace } from '../components/practice/ClozeWorkspace'
import { MatchingWorkspace } from '../components/practice/MatchingWorkspace'
import { SubjectiveWorkspace } from '../components/practice/SubjectiveWorkspace'
import { WordSpeaker } from '../components/WordSpeaker'
import { ErrorState, LoadingBlock, Modal } from '../components/ui'
import {
  IconArrowRight,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconEye,
  IconPlus,
  IconPen,
  IconClock,
} from '../components/Icons'

function updateQuestion(
  attempt: AttemptDetail,
  sectionId: string,
  questionId: number,
  updater: (question: QuestionPractice) => QuestionPractice,
): AttemptDetail {
  return {
    ...attempt,
    sections: attempt.sections.map((section) =>
      section.id !== sectionId
        ? section
        : {
            ...section,
            questions: section.questions.map((question) =>
              question.id === questionId ? updater(question) : question,
            ),
          },
    ),
  }
}

interface LookupState {
  raw: string
  entry: LookupEntry | null
  context: string
  loading: boolean
  error: string | null
  adding: boolean
}

export function PracticePage() {
  const { attemptId = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const { show } = useToast()
  const [attempt, setAttempt] = useState<AttemptDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeSectionIndex, setActiveSectionIndex] = useState(0)
  const [questionIndex, setQuestionIndex] = useState(0)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('saved')
  const [submitOpen, setSubmitOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [showTranslation, setShowTranslation] = useState(false)
  const [mobileTab, setMobileTab] = useState<'passage' | 'question'>('passage')
  const [annotationActive, setAnnotationActive] = useState(false)
  const [lookup, setLookup] = useState<LookupState | null>(null)
  const [sentenceLookup, setSentenceLookup] = useState<{ en: string; zh: string } | null>(null)
  const [lookupPos, setLookupPos] = useState<{ x: number; y: number } | null>(null)
  const [draggingLookup, setDraggingLookup] = useState(false)
  const [responseDraft, setResponseDraft] = useState('')
  const [responseStatus, setResponseStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  // 只在整卷倒计时真的归零时置一次 true：秒级重绘交给 <PracticeTimer> 自己做，
  // 不能让整页（正文、题目、批注层）跟着每秒重渲染。
  const [timerExpired, setTimerExpired] = useState(false)
  const lookupRef = useRef<HTMLDivElement>(null)
  const lookupDrag = useRef<{ pointerId: number; offsetX: number; offsetY: number } | null>(null)
  const lookupDragMoved = useRef(false)
  const lookupDragEndedAt = useRef(0)
  const responseTimer = useRef<number | null>(null)
  const responseGeneration = useRef(0)
  const initialized = useRef(false)
  const questionStart = useRef(Date.now())
  const saveTimers = useRef(new Map<number, number>())
  const saveGeneration = useRef(0)

  const loadGeneration = useRef(0)

  const load = useCallback(async () => {
    // 连点不同作答 / 弱网重试时，先发后到的响应会把已切走的数据写回来
    // （表现为「切过去又跳回来」）。用代数守卫丢弃过期结果。
    const generation = ++loadGeneration.current
    setLoading(true)
    setError(null)
    try {
      const result = await api.attempts.get(attemptId)
      if (generation !== loadGeneration.current) return
      setAttempt(result.attempt)
    } catch (err) {
      if (generation !== loadGeneration.current) return
      setError(err instanceof Error ? err.message : '加载作答失败')
    } finally {
      if (generation === loadGeneration.current) setLoading(false)
    }
  }, [attemptId])

  useEffect(() => {
    initialized.current = false
    load()
  }, [load])

  useEffect(() => {
    setSentenceLookup(null)
    setAnnotationActive(false)
  }, [attemptId, activeSectionIndex])

  const section = attempt?.sections[activeSectionIndex] ?? null
  useEffect(() => {
    if (mobileTab === 'question' && section?.type === 'reading') setAnnotationActive(false)
  }, [mobileTab, section?.type])
  const question = section?.questions[questionIndex] ?? section?.questions[0] ?? null
  const allSubmitted = Boolean(attempt?.sections.every((item) => item.submitted))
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

  useEffect(() => {
    if (!attempt || !section || !question) return
    if (
      searchParams.get('section') === section.id &&
      searchParams.get('question') === String(question.id)
    ) {
      return
    }
    setSearchParams({ section: section.id, question: String(question.id) }, { replace: true })
  }, [attempt, section, question, searchParams, setSearchParams])

  useEffect(() => {
    questionStart.current = Date.now()
  }, [activeSectionIndex, questionIndex, attemptId])

  useEffect(() => {
    if (!section) return
    if (section.type === 'writing' || section.type === 'translation') {
      setResponseDraft(section.response || '')
      setResponseStatus(section.response ? 'saved' : 'idle')
    }
    if (responseTimer.current) {
      window.clearTimeout(responseTimer.current)
      responseTimer.current = null
    }
    // 只在换小节时清定时器；这里读的是 ref，不需要把 section 整个塞进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section?.id])

  useEffect(() => {
    // 卸载时统一清定时器。saveTimers 这个 ref 的 .current 从不被替换（只会 set/delete），
    // 所以 setup 阶段取到的就是卸载时那一份 Map。
    const timers = saveTimers.current
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const flushOnLeave = useCallback(() => {
    if (!attempt || !section || section.submitted) return
    if (section.type !== 'writing' && section.type !== 'translation') return
    const content = responseDraft.slice(0, 30000)
    if (!content || content === (section.response || '')) return
    // 草稿还没写完就离开页面时，用 keepalive 请求补一次保存；
    // 走 PUT 而不是 sendBeacon，因为 beacon 只能发 POST。
    void fetch(
      `/api/attempts/${encodeURIComponent(attempt.id)}/sections/${encodeURIComponent(section.id)}/response`,
      {
        method: 'PUT',
        keepalive: true,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      },
    ).catch(() => undefined)
  }, [attempt, section, responseDraft])

  useEffect(() => {
    window.addEventListener('pagehide', flushOnLeave)
    return () => window.removeEventListener('pagehide', flushOnLeave)
  }, [flushOnLeave])

  const queueSave = useCallback(
    (next: QuestionPractice) => {
      if (!attempt) return
      const generation = ++saveGeneration.current
      setSaveState('saving')
      const previous = saveTimers.current.get(next.id)
      if (previous) window.clearTimeout(previous)
      const timer = window.setTimeout(async () => {
        saveTimers.current.delete(next.id)
        try {
          await api.attempts.saveAnswer(attempt.id, next.id, {
            selected: next.selected,
            uncertain: next.uncertain,
            timeMs: Math.min(30 * 60 * 1000, Date.now() - questionStart.current),
          })
          if (generation === saveGeneration.current) setSaveState('saved')
        } catch (err) {
          if (generation === saveGeneration.current) setSaveState('error')
          show(err instanceof Error ? err.message : '自动保存失败', 'error')
        }
      }, 320)
      saveTimers.current.set(next.id, timer)
    },
    [attempt, show],
  )

  const applyAnswer = (target: QuestionPractice, selected: string | null, uncertain: string | null) => {
    if (!attempt || !section || section.submitted || target.checked) return
    const updated = updateQuestion(attempt, section.id, target.id, (item) => ({
      ...item,
      selected,
      uncertain,
    }))
    setAttempt(updated)
    const nextQuestion = updated.sections[activeSectionIndex].questions.find(
      (item) => item.id === target.id,
    )
    if (nextQuestion) queueSave(nextQuestion)
  }

  const selectAnswer = (target: QuestionPractice, option: string) => {
    const value = option || null
    const nextUncertain = target.selected === value ? target.uncertain : null
    applyAnswer(target, value, nextUncertain)
  }

  const toggleUncertain = (target: QuestionPractice, option: string) => {
    if (!option) return
    const isSame = target.selected === option && target.uncertain === option
    applyAnswer(target, option, isSame ? null : option)
  }

  const selectOption = (option: OptionId) => {
    if (question) selectAnswer(question, option)
  }

  const markUncertain = (option: OptionId) => {
    if (question) toggleUncertain(question, option)
  }

  const queueResponseSave = useCallback(
    (content: string) => {
      if (!attempt || !section || section.submitted) return
      const generation = ++responseGeneration.current
      setResponseStatus('saving')
      if (responseTimer.current) window.clearTimeout(responseTimer.current)
      responseTimer.current = window.setTimeout(async () => {
        responseTimer.current = null
        try {
          await api.attempts.saveResponse(attempt.id, section.id, content.slice(0, 30000))
          setAttempt((previous) =>
            previous
              ? {
                  ...previous,
                  sections: previous.sections.map((item) =>
                    item.id === section.id
                      ? { ...item, response: content.slice(0, 30000), wordCount: (content.match(/[A-Za-z]+(?:['-][A-Za-z]+)*/g) || []).length }
                      : item,
                  ),
                }
              : previous,
          )
          if (generation === responseGeneration.current) setResponseStatus('saved')
        } catch (err) {
          // 提交与自动保存天然会撞：这一节刚被提交，迟到的保存请求拿到 409。
          // 这是正常竞态，静默忽略即可，不该弹提示、也不该在控制台留下红色请求。
          if (err instanceof ApiError && err.status === 409) return
          if (generation === responseGeneration.current) setResponseStatus('error')
          show(err instanceof Error ? err.message : '草稿保存失败', 'error')
        }
      }, 600)
    },
    [attempt, section, show],
  )

  const changeResponse = (value: string) => {
    setResponseDraft(value)
    queueResponseSave(value)
  }

  const flushResponse = async () => {
    if (!attempt || !section) return
    // 已提交的小节不能再写入，接口会返回 409 SECTION_LOCKED；
    // 切小节时 goToSection 也会调这里，必须先挡掉，否则每次切换都发一次无效请求。
    if (section.submitted) return
    if (responseTimer.current) {
      window.clearTimeout(responseTimer.current)
      responseTimer.current = null
    }
    setResponseStatus('saving')
    try {
      await api.attempts.saveResponse(attempt.id, section.id, responseDraft.slice(0, 30000))
    } catch (err) {
      // 别的标签页/设备刚提交了这一节：本地再存是无效的，静默收尾即可。
      if (err instanceof ApiError && err.status === 409) {
        setResponseStatus('saved')
        return
      }
      throw err
    }
    setAttempt((previous) =>
      previous
        ? {
            ...previous,
            sections: previous.sections.map((item) =>
              item.id === section.id
                ? {
                    ...item,
                    response: responseDraft.slice(0, 30000),
                    wordCount: (responseDraft.match(/[A-Za-z]+(?:['-][A-Za-z]+)*/g) || []).length,
                  }
                : item,
            ),
          }
        : previous,
    )
    setResponseStatus('saved')
  }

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
    setMobileTab('question')
    scrollPracticeTop()
  }

  const goToSection = (index: number) => {
    if (section && (section.type === 'writing' || section.type === 'translation') && responseDraft) {
      void flushResponse()
    }
    setActiveSectionIndex(index)
    setQuestionIndex(0)
    setShowTranslation(false)
    setLookup(null)
    setMobileTab('passage')
    scrollPracticeTop()
  }

  const switchMobileTab = (tab: 'passage' | 'question') => {
    setMobileTab(tab)
    scrollPracticeTop()
  }

  const toggleAnnotation = () => {
    if (annotationActive) {
      setAnnotationActive(false)
      return
    }
    if (section?.type === 'reading' && mobileTab === 'question') {
      setMobileTab('passage')
      scrollPracticeTop()
    }
    setAnnotationActive(true)
  }

  const flushSection = async (target: SectionPractice) => {
    if (!attempt) return
    for (const timer of saveTimers.current.values()) window.clearTimeout(timer)
    saveTimers.current.clear()
    setSaveState('saving')
    await Promise.all(
      target.questions.map((item) =>
        api.attempts.saveAnswer(attempt.id, item.id, {
          selected: item.selected,
          uncertain: item.uncertain,
          timeMs: 0,
        }),
      ),
    )
    setSaveState('saved')
  }

  const openSubmit = () => {
    if (!section || section.submitted) return
    setSubmitError(null)
    setSubmitOpen(true)
  }

  const submitSection = async () => {
    if (!attempt || !section) return
    setSubmitting(true)
    setSubmitError(null)
    try {
      if (section.type === 'writing' || section.type === 'translation') {
        await flushResponse()
      } else {
        await flushSection(section)
      }
      await api.attempts.submitSection(attempt.id, section.id)
      const refreshed = await api.attempts.get(attempt.id)
      setAttempt(refreshed.attempt)
      setSubmitOpen(false)
      setSaveState('saved')
      setMobileTab('question')
      show(
        section.type === 'writing' || section.type === 'translation'
          ? '本节已保存并锁定'
          : '本节已提交，答案与不确定标记已锁定',
        'success',
      )
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '提交失败')
    } finally {
      setSubmitting(false)
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!section || !question) return
      if (section.type !== 'reading' && section.type !== 'listening') return
      const target = event.target as HTMLElement
      if (target.closest('input, textarea, select, [contenteditable="true"]')) return
      if (target.closest('[data-no-annotate]')) return
      if (submitOpen) return
      const key = event.key.toLowerCase()
      if (key === 'arrowleft') {
        event.preventDefault()
        goPrev()
        return
      }
      if (key === 'arrowright') {
        event.preventDefault()
        goNext()
        return
      }
      if ((event.ctrlKey || event.metaKey) && key === 'enter') {
        event.preventDefault()
        openSubmit()
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (['a', 'b', 'c', 'd'].includes(key)) {
        event.preventDefault()
        const option = key.toUpperCase() as OptionId
        if (event.shiftKey) markUncertain(option)
        else selectOption(option)
        return
      }
      if (key === 'enter' && !target.closest('[role="radio"], button, a')) {
        event.preventDefault()
        goNext()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, section, question, questionIndex, activeSectionIndex, submitOpen, showTranslation])

  const startLookupDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button, a')) return
    if (lookupDrag.current) return
    const panel = lookupRef.current
    if (!panel) return
    const rect = panel.getBoundingClientRect()
    const pointerId = event.pointerId
    const previousSelect = document.body.style.userSelect
    setLookupPos({ x: rect.left, y: rect.top })
    lookupDragMoved.current = false
    lookupDrag.current = {
      pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
    }
    setDraggingLookup(true)
    event.preventDefault()
    document.body.style.userSelect = 'none'

    const finish = (cancel = false) => {
      if (lookupDrag.current?.pointerId !== pointerId) return
      lookupDrag.current = null
      setDraggingLookup(false)
      document.body.style.userSelect = previousSelect
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      if (!cancel && lookupDragMoved.current) {
        lookupDragEndedAt.current = Date.now()
      }
      lookupDragMoved.current = false
    }

    const onMove = (native: PointerEvent) => {
      if (!lookupDrag.current || native.pointerId !== pointerId) return
      const currentPanel = lookupRef.current
      if (!currentPanel) return
      native.preventDefault()
      lookupDragMoved.current = true
      const currentRect = currentPanel.getBoundingClientRect()
      const maxX = Math.max(8, window.innerWidth - currentRect.width - 8)
      const maxY = Math.max(8, window.innerHeight - currentRect.height - 8)
      setLookupPos({
        x: Math.min(maxX, Math.max(8, native.clientX - lookupDrag.current.offsetX)),
        y: Math.min(maxY, Math.max(8, native.clientY - lookupDrag.current.offsetY)),
      })
    }

    const onUp = (native: PointerEvent) => {
      if (native.pointerId !== pointerId) return
      finish(false)
    }

    const onCancel = (native: PointerEvent) => {
      if (native.pointerId !== pointerId) return
      finish(true)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  const openLookup = (raw: string, context: string) => {
    setSentenceLookup(null)
    setLookup({ raw, entry: null, context, loading: true, error: null, adding: false })
    api.words
      .lookup(raw)
      .then((result) => {
        setLookup((current) =>
          current && current.raw === raw
            ? { ...current, entry: result.entry, loading: false }
            : current,
        )
      })
      .catch((err) => {
        setLookup((current) =>
          current && current.raw === raw
            ? {
                ...current,
                loading: false,
                error: err instanceof Error ? err.message : '词典暂未收录',
              }
            : current,
        )
      })
  }

  const handlePassageSelection = () => {
    window.setTimeout(() => {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed) return
      const text = selection.toString().trim().replace(/\s+/g, ' ')
      if (!/^[A-Za-z][A-Za-z'’-]*$/.test(text) || text.length > 40) return
      const anchor = selection.anchorNode
      const element = anchor instanceof Element ? anchor : anchor?.parentElement
      const paragraph =
        element?.closest('.paragraph-pair')?.querySelector('p')?.textContent || text
      openLookup(text, sentenceAround(paragraph, text))
    }, 0)
  }

  const handleArticleSelection = (
    event?: React.MouseEvent<HTMLDivElement> | React.TouchEvent<HTMLDivElement>,
  ) => {
    const target = event?.target
    if (!(target instanceof Element)) return
    if (!target.closest('.passage-text, .cloze-passage, .matching-passage')) return
    window.setTimeout(() => {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed) return
      const selected = selection.toString().trim().replace(/\s+/g, ' ')
      if (!selected || !selected.includes(' ')) return
      const anchor = selection.anchorNode
      const element = anchor instanceof Element ? anchor : anchor?.parentElement
      if (!element) return
      if (!element.closest('.passage-text, .cloze-passage, .matching-passage')) return
      if (element.closest('.lookup-panel, input, textarea, select, .paragraph-translation, .cloze-sentence-zh, .matching-intro-translation')) return
      if (!section) return
      if ((section.type === 'cloze' || section.type === 'matching') && !section.submitted) return
      const sentenceElement = element.closest('[data-sentence-zh]')
      let en = sentenceElement?.getAttribute('data-sentence-en') || ''
      let zh = sentenceElement?.getAttribute('data-sentence-zh') || ''
      if (!zh) {
        const paragraphElement = element.closest('[data-paragraph-zh]')
        zh = paragraphElement?.getAttribute('data-paragraph-zh') || ''
        en = selected
      }
      if (!zh) return
      setLookup(null)
      setSentenceLookup({ en: en || selected, zh })
    }, 0)
  }

  const saveSelfAssessment = async (
    target: SectionPractice,
    input: { scores: Record<string, number>; note: string },
  ) => {
    if (!attempt) throw new Error('作答还没有加载')
    const result = await api.attempts.saveSelfAssessment(attempt.id, target.id, input)
    setAttempt((current) =>
      current
        ? {
            ...current,
            sections: current.sections.map((item) =>
              item.id === target.id
                ? { ...item, selfAssessment: result.selfAssessment }
                : item,
            ),
          }
        : current,
    )
  }

  const addLookup = async () => {
    if (!lookup?.entry || lookup.adding || lookup.entry.inNotebook) return
    setLookup({ ...lookup, adding: true })
    try {
      await api.notebook.add({
        headword: lookup.entry.headword,
        form: lookup.raw,
        contextEn: lookup.context,
        questionId: question?.id ?? null,
      })
      setLookup(null)
      show(`已把 ${lookup.entry.headword} 放进生词本`, 'success')
    } catch (err) {
      setLookup({ ...lookup, adding: false })
      show(err instanceof Error ? err.message : '加入生词本失败', 'error')
    }
  }

  if (loading) return <LoadingBlock lines={7} />
  if (error) return <ErrorState message={error} onRetry={load} />
  if (!attempt || !section) {
    return <ErrorState message="这份作答记录没有可显示的小节" onRetry={load} />
  }
  if ((section.type === 'reading' || section.type === 'listening') && !question) {
    return <ErrorState message="这一节缺少题目数据" onRetry={load} />
  }

  const answeredCount = section.questions.filter((item) => item.selected).length
  const uncertainCount = section.questions.filter((item) => item.uncertain).length
  const unanswered = section.questions.length - answeredCount
  const isSubjective = section.type === 'writing' || section.type === 'translation'
  const responseWordCount = (responseDraft.match(/[A-Za-z]+(?:['-][A-Za-z]+)*/g) || []).length
  const displaySaveState = isSubjective ? responseStatus : saveState
  const saveLabel = section.submitted
    ? isSubjective
      ? '已提交'
      : '本节已锁定'
    : isSubjective
      ? responseStatus === 'saving'
        ? '草稿保存中…'
        : responseStatus === 'error'
          ? '草稿保存失败'
          : responseStatus === 'saved'
            ? '草稿已保存'
            : '自动保存'
      : saveState === 'saving'
        ? '保存中…'
        : saveState === 'error'
          ? '保存失败'
          : '已保存'
  const countdown = attempt.scope === 'full'
  const onTimerExpire = () => setTimerExpired(true)
  const paragraphs: Array<{ en: string; zh: string }> =
    section.paragraphs?.length
      ? section.paragraphs
      : section.passage
          .split(/\n{2,}/)
          .filter(Boolean)
          .map((en) => ({ en, zh: '' }))
  const resultStatus = !question ? '未作答' : !question.selected ? '未作答' : question.isCorrect ? '答对' : '答错'

  return (
    <div
      className="page practice-page"
      onMouseUp={handleArticleSelection}
      onTouchEnd={handleArticleSelection}
      onClickCapture={(event) => {
        if (Date.now() - lookupDragEndedAt.current >= 120) return
        if (lookupRef.current?.contains(event.target as Node)) return
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <header className="practice-header">
        <Link className="back-link" to={`/papers?scope=${attempt.scope}`}>
          <IconChevronLeft /> 真题
        </Link>
        <div className="practice-title">
          <span className="eyebrow">
            {attempt.scope === 'reading'
              ? 'READING PRACTICE'
              : attempt.scope === 'listening'
                ? 'LISTENING PRACTICE'
                : attempt.scope === 'writing'
                  ? 'WRITING PRACTICE'
                  : attempt.scope === 'translation'
                    ? 'TRANSLATION PRACTICE'
                    : 'FULL PAPER'}
          </span>
          <h1>{attempt.paperTitle}</h1>
        </div>
        <div className="practice-header-tools">
          <PracticeTimer
            startedAt={attempt.startedAt}
            finishedAt={attempt.finishedAt}
            durationMin={attempt.durationMin}
            countdown={countdown}
            onExpire={onTimerExpire}
          />
          <span className={`save-indicator ${displaySaveState}`}>
            <i />
            {saveLabel}
          </span>
          {allSubmitted ? (
            <Link className="btn btn-primary small" to={`/result/${attempt.id}`}>
              查看总结果 <IconArrowRight />
            </Link>
          ) : (
            <Link className="btn btn-ghost small leave-link" to={`/papers?scope=${attempt.scope}`}>
              先离开
            </Link>
          )}
        </div>
      </header>

      {timerExpired && !allSubmitted ? (
        <div className="timeup-banner" role="status">
          <IconClock />
          <p>
            {attempt.durationMin} 分钟计时已到；计时停止，请手动提交各小节，全部提交后再看总结果。
          </p>
        </div>
      ) : null}

      {allSubmitted ? (
        <div className="completion-banner">
          <span className="banner-mark"><IconCheck /></span>
          <p>这套已经完成。答案、解析与批注都还在，可以回看或去结果页。</p>
          <Link className="text-link" to={`/result/${attempt.id}`}>
            去结果页 <IconArrowRight />
          </Link>
        </div>
      ) : null}

      <div className="practice-toolbar">
        <div className="section-tabs" role="tablist" aria-label="文章小节">
          {attempt.sections.map((item, index) => {
            const answered = item.questions.filter((questionItem) => questionItem.selected).length
            return (
              <button
                key={item.id}
                className={`section-tab${index === activeSectionIndex ? ' active' : ''}${item.submitted ? ' submitted' : ''}`}
                onClick={() => goToSection(index)}
                role="tab"
                aria-selected={index === activeSectionIndex}
              >
                <span>
                  {item.type === 'cloze'
                    ? '选词填空'
                    : item.type === 'matching'
                      ? '长篇阅读'
                      : item.type === 'listening'
                        ? '听力'
                        : item.type === 'writing'
                          ? '写作'
                          : item.type === 'translation'
                            ? '翻译'
                            : item.passageTitle}
                </span>
                <small>
                  {item.type === 'writing' || item.type === 'translation'
                    ? item.submitted
                      ? '已提交'
                      : item.response
                        ? '草稿'
                        : '未开始'
                    : item.submitted
                      ? `${item.correctCount} / ${item.totalCount}`
                      : `${answered} / ${item.questions.length}`}
                </small>
              </button>
            )
          })}
        </div>
        <div className="practice-progress-copy">
          {isSubjective ? (
            <>
              <span>{section.submitted ? '已提交' : responseDraft.trim() ? `已写 ${responseWordCount} 词` : '尚未开始'}</span>
              <span>{section.type === 'writing' ? '写作' : '翻译'}</span>
            </>
          ) : (
            <>
              <span>{section.submitted ? '本节已提交' : `已答 ${answeredCount} / ${section.questions.length}`}</span>
              <span>{uncertainCount ? `${uncertainCount} 个不确定` : '未标不确定'}</span>
            </>
          )}
        </div>
        <div className="practice-toolbar-actions">
          <button
            type="button"
            className={`btn btn-ghost small annotation-entry${annotationActive ? ' active' : ''}`}
            onClick={toggleAnnotation}
            aria-pressed={annotationActive}
            title={annotationActive ? '结束批注' : '在文章上批注'}
          >
            <IconPen />
            {annotationActive ? '结束批注' : '批注'}
          </button>
          <button
            className="btn btn-primary small submit-desktop"
            onClick={openSubmit}
            disabled={section.submitted}
          >
            {section.submitted
              ? '本节已完成'
              : isSubjective
                ? section.type === 'writing'
                  ? '提交作文'
                  : '提交翻译'
                : '提交本节'}
          </button>
        </div>
      </div>

      {section.type === 'reading' && question ? (
      <div className={`practice-grid view-${mobileTab}`}>
        <article className="passage-panel">
          <div className="passage-head">
            <div>
              <span className="eyebrow">PASSAGE</span>
              <h2>{section.passageTitle}</h2>
            </div>
            <div className="passage-head-tools">
              <button
                className={`btn btn-ghost small${showTranslation ? ' active-toggle' : ''}`}
                onClick={() => setShowTranslation((value) => !value)}
              >
                <IconEye /> {showTranslation ? '收起段译' : '精读 · 段译'}
              </button>
            </div>
          </div>

          <p className="passage-reading-hint">
            点击单词查义；划选整句看中文对照；打开「精读」后，中文会贴在对应段落下面。
          </p>

          <PenCanvas
            targetType="section"
            targetId={section.id}
            className="passage-pen"
            requireActivation
            active={annotationActive}
            onActiveChange={setAnnotationActive}
            showTrigger={false}
          >
            <PassageText
              paragraphs={paragraphs}
              showTranslation={showTranslation}
              activeWord={lookup?.raw || ''}
              onWordClick={openLookup}
              onSelection={handlePassageSelection}
            />
          </PenCanvas>

          <p className="passage-footnote">
            点击单词查词；在查词卡里点「加入生词本」，它才会进入你的复习队列。
            手写笔可直接在文章上画；鼠标与手指默认保持点选。
          </p>
        </article>

        <article className={`question-panel${section.submitted ? ' is-reviewed' : ''}`}>
          <div className="question-panel-head">
            <div>
              <span className="eyebrow">QUESTION {questionIndex + 1} / {section.questions.length}</span>
              <h2>第 {question.no} 题</h2>
            </div>
            <div className="question-navigator" role="tablist" aria-label="题目导航">
              {section.questions.map((item, index) => {
                const state = item.checked
                  ? !item.selected
                    ? 'blank'
                    : item.isCorrect
                      ? 'correct'
                      : 'wrong'
                  : item.selected
                    ? item.uncertain
                      ? 'uncertain'
                      : 'answered'
                    : ''
                return (
                  <button
                    key={item.id}
                    className={`question-dot ${state}${index === questionIndex ? ' current' : ''}`}
                    onClick={() => goToQuestion(index)}
                    role="tab"
                    aria-selected={index === questionIndex}
                    aria-label={`第 ${item.no} 题${state ? `，${state}` : ''}`}
                  >
                    {index + 1}
                    {item.uncertain ? <i /> : null}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="question-content">
              <div className="question-meta">
                <span>仔细阅读 · 单选</span>
                {!section.submitted ? <span>点击选项作答，尾部可标不确定</span> : null}
              </div>
              <h3 className="question-stem">{question.stem}</h3>
              {section.submitted && question.explanation?.stemZh ? (
                <p className="question-stem-zh">{question.explanation.stemZh}</p>
              ) : null}
              <div className="option-list" role="radiogroup" aria-label={`第 ${question.no} 题选项`}>
                {question.options.map((option) => (
                  <OptionRow
                    key={option.id}
                    option={option}
                    selected={question.selected}
                    uncertain={question.uncertain}
                    checked={question.checked}
                    correctAnswer={question.correctAnswer}
                    locked={section.submitted}
                    onSelect={selectOption}
                    onUncertain={markUncertain}
                  />
                ))}
              </div>
          </div>

          {section.submitted ? (
            <div className="explanation-panel">
              <div className="explanation-head">
                <div>
                  <span className="eyebrow">EXPLANATION</span>
                  <h3>本题解析</h3>
                </div>
                <span className={`answer-result ${resultStatus === '答对' ? 'correct' : resultStatus === '答错' ? 'wrong' : 'blank'}`}>
                  {resultStatus}
                  {question.correctAnswer ? <em>正确答案 {question.correctAnswer}</em> : null}
                </span>
              </div>

              {question.explanation ? (
                <div className="explanation-body">
                  {question.explanation.locate ? (
                    <div className="explain-block locate">
                      <span className="explain-label">定位句</span>
                      <blockquote>{question.explanation.locate}</blockquote>
                    </div>
                  ) : null}
                  {question.explanation.why ? (
                    <div className="explain-block">
                      <span className="explain-label">为什么</span>
                      <p>{question.explanation.why}</p>
                    </div>
                  ) : null}
                  {question.explanation.trap ? (
                    <details className="explain-details">
                      <summary>干扰项为什么不对</summary>
                      <p>{question.explanation.trap}</p>
                    </details>
                  ) : null}
                  {question.uncertain ? (
                    <p className="uncertain-note">
                      作答时你把这个选项标为「不确定」。它不计分，只用来区分蒙对和稳对。
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="muted">本节已提交，暂无更多解析。</p>
              )}

              <KeyWordChips
                words={question.keyWords ?? []}
                questionId={question.id}
                contextEn={question.explanation?.locate || question.stem}
              />
            </div>
          ) : (
            <div className="question-tip">
              <span className="eyebrow">BEFORE SUBMIT</span>
              <p>
                选不出时，先选一个最接近的，再点选项尾部的「不确定」。
                提交本节后答案会锁定，解析与关键生词才会出现。
              </p>
            </div>
          )}

          <div className="question-footer">
            <div className="question-arrows">
              <button className="btn btn-ghost small" onClick={goPrev} disabled={questionIndex === 0}>
                <IconChevronLeft /> 上一题
              </button>
              <button
                className="btn btn-ghost small"
                onClick={goNext}
                disabled={questionIndex >= section.questions.length - 1}
              >
                下一题 <IconChevronRight />
              </button>
            </div>
            <span className="keyboard-mini-help">A–D 选择 · Shift+A–D 不确定 · ←/→ 切题</span>
            {!section.submitted ? (
              <button className="btn btn-primary small" onClick={openSubmit}>
                提交本节
              </button>
            ) : (
              <Link className="btn btn-ghost small" to={`/result/${attempt.id}`}>
                本节回顾结束 <IconArrowRight />
              </Link>
            )}
          </div>
        </article>
      </div>
      ) : section.type === 'listening' && question ? (
        <PenCanvas
          targetType="section"
          targetId={section.id}
          className="module-pen"
          requireActivation
          active={annotationActive}
          onActiveChange={setAnnotationActive}
          showTrigger={false}
        >
          <ListeningWorkspace
            section={section}
            question={question}
            questionIndex={questionIndex}
            onQuestionIndex={goToQuestion}
            onSelect={selectAnswer}
            onUncertain={toggleUncertain}
            onSubmit={openSubmit}
          />
        </PenCanvas>
      ) : section.type === 'cloze' ? (
        <PenCanvas
          targetType="section"
          targetId={section.id}
          className="module-pen"
          requireActivation
          active={annotationActive}
          onActiveChange={setAnnotationActive}
          showTrigger={false}
        >
          <ClozeWorkspace
            section={section}
            activeWord={lookup?.raw || ''}
            onWordClick={openLookup}
            onSelect={selectAnswer}
            onUncertain={toggleUncertain}
            onSubmit={openSubmit}
          />
        </PenCanvas>
      ) : section.type === 'matching' ? (
        <PenCanvas
          targetType="section"
          targetId={section.id}
          className="module-pen"
          requireActivation
          active={annotationActive}
          onActiveChange={setAnnotationActive}
          showTrigger={false}
        >
          <MatchingWorkspace
            section={section}
            activeWord={lookup?.raw || ''}
            onWordClick={openLookup}
            onSelect={selectAnswer}
            onUncertain={toggleUncertain}
            onSubmit={openSubmit}
          />
        </PenCanvas>
      ) : isSubjective ? (
        <PenCanvas
          targetType="section"
          targetId={section.id}
          className="module-pen"
          requireActivation
          active={annotationActive}
          onActiveChange={setAnnotationActive}
          showTrigger={false}
        >
          <SubjectiveWorkspace
            section={section}
            value={responseDraft}
            onChange={changeResponse}
            status={responseStatus}
            wordCount={responseWordCount}
            assessment={section.selfAssessment ?? null}
            onSaveAssessment={(input) => saveSelfAssessment(section, input)}
            onSubmit={openSubmit}
          />
        </PenCanvas>
      ) : null}

      {section.type === 'reading' ? (
      <div className="mobile-practice-bar">
        <button
          className={`mobile-tab${mobileTab === 'passage' ? ' active' : ''}`}
          onClick={() => switchMobileTab('passage')}
        >
          文章
        </button>
        <button
          className={`mobile-tab${mobileTab === 'question' ? ' active' : ''}`}
          onClick={() => switchMobileTab('question')}
        >
          题目 {answeredCount}/{section.questions.length}
        </button>
        <div className="mobile-bar-nav">
          <button onClick={goPrev} disabled={questionIndex === 0} aria-label="上一题">
            <IconChevronLeft />
          </button>
          <button
            onClick={goNext}
            disabled={questionIndex >= section.questions.length - 1}
            aria-label="下一题"
          >
            <IconChevronRight />
          </button>
          {!section.submitted ? (
            <button className="mobile-submit" onClick={openSubmit}>
              提交
            </button>
          ) : null}
        </div>
      </div>
      ) : null}

      {lookup ? (
        <div
          ref={lookupRef}
          className={`lookup-panel lookup-dictionary${draggingLookup ? ' dragging' : ''}`}
          style={
            lookupPos
              ? { left: lookupPos.x, top: lookupPos.y, right: 'auto', bottom: 'auto' }
              : undefined
          }
          role="dialog"
          aria-label="查词"
        >
          <div
            className="lookup-head"
            onPointerDown={startLookupDrag}
          >
            <span className="lookup-grip" aria-hidden="true" />
            <div className="lookup-title">
              <strong>{lookup.entry?.headword || lookup.raw}</strong>
              {lookup.entry?.phonetic ? (
                <span className="lookup-phonetic">{lookup.entry.phonetic}</span>
              ) : null}
              {lookup.entry?.pos ? <span className="word-pos">{lookup.entry.pos}</span> : null}
              {lookup.entry ? <WordSpeaker word={lookup.entry.headword} size="small" /> : null}
            </div>
            <button
              className="icon-button"
              onClick={() => setLookup(null)}
              aria-label="关闭查词"
            >
              <IconClose />
            </button>
          </div>

          {lookup.entry &&
          lookup.raw.toLowerCase() !== lookup.entry.headword.toLowerCase() ? (
            <p className="lookup-matched">
              原文 {lookup.raw} · 词条 {lookup.entry.headword}
            </p>
          ) : null}

          <div className="lookup-body">
            {lookup.loading ? (
              <p className="muted">查词中…</p>
            ) : lookup.entry ? (
              <>
                <div className="lookup-translation">
                  {lookup.entry.translation
                    .split('\n')
                    .filter(Boolean)
                    .map((line, index) => (
                      <p key={index}>{line}</p>
                    ))}
                </div>
                {lookup.context ? (
                  <p className="lookup-context">{lookup.context}</p>
                ) : null}
              </>
            ) : (
              <p className="muted">{lookup.error || '词典暂未收录这个词'}</p>
            )}
          </div>

          {lookup.entry ? (
            <div className="lookup-actions">
              <button
                className="btn btn-primary small lookup-add"
                onClick={addLookup}
                disabled={lookup.adding || lookup.entry.inNotebook}
              >
                {lookup.entry.inNotebook ? <IconCheck /> : <IconPlus />}
                {lookup.entry.inNotebook
                  ? '已在生词本'
                  : lookup.adding
                    ? '加入中…'
                    : '加入生词本'}
              </button>
              {lookup.entry.inNotebook ? (
                <Link className="text-link small" to="/notebook">
                  去复习
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {sentenceLookup ? (
        <div
          ref={lookupRef}
          className={`lookup-panel lookup-sentence${draggingLookup ? ' dragging' : ''}`}
          style={
            lookupPos
              ? { left: lookupPos.x, top: lookupPos.y, right: 'auto', bottom: 'auto' }
              : undefined
          }
          role="dialog"
          aria-label="句子翻译"
        >
          <div className="lookup-head" onPointerDown={startLookupDrag}>
            <span className="lookup-grip" aria-hidden="true" />
            <div className="lookup-title">
              <strong>句译</strong>
              <span className="muted small">划选整句查看</span>
            </div>
            <button
              className="icon-button"
              onClick={() => setSentenceLookup(null)}
              aria-label="关闭句子翻译"
            >
              <IconClose />
            </button>
          </div>
          <div className="lookup-body sentence-lookup-body">
            <p className="sentence-lookup-en">{sentenceLookup.en}</p>
            <div className="sentence-lookup-zh">{sentenceLookup.zh}</div>
          </div>
        </div>
      ) : null}

      <Modal
        open={submitOpen}
        title={isSubjective ? (section.type === 'writing' ? '提交作文？' : '提交翻译？') : '提交本节？'}
        onClose={() => (submitting ? null : setSubmitOpen(false))}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setSubmitOpen(false)} disabled={submitting}>
              再检查一下
            </button>
            <button className="btn btn-primary" onClick={submitSection} disabled={submitting}>
              {submitting ? '提交中…' : '确认提交'}
            </button>
          </>
        }
      >
        {isSubjective ? (
          <>
            <p>
              当前写了 {responseWordCount} 个英文词。
              {responseWordCount === 0 ? '还没有内容，确定提交空白吗？' : ''}
            </p>
            <p className="muted">
              提交后本节会锁定，不能继续修改；草稿会保存在这次作答记录里。
            </p>
          </>
        ) : (
          <>
            <p>
              {unanswered > 0
                ? `还有 ${unanswered} 题没有作答。`
                : '本节所有题目都已作答。'}
              {uncertainCount > 0 ? `有 ${uncertainCount} 个选项标了不确定。` : ''}
            </p>
            <p className="muted">
              提交后，本节的选择和不确定标记会锁定；本节的批注仍然保留。
            </p>
          </>
        )}
        {submitError ? <p className="form-error" role="alert">{submitError}</p> : null}
      </Modal>
    </div>
  )
}

function formatClock(seconds: number): string {
  if (seconds >= 3600) {
    return `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(
      Math.floor((seconds % 3600) / 60),
    ).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
  }
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

/**
 * 只让这一个小节点每秒重渲染。整页（正文、题目、批注层）跟秒针一起重绘
 * 会白白吃掉长文页面的帧时间，所以 clock 的 state 留在这里，不放到页面里。
 */
function PracticeTimer({
  startedAt,
  finishedAt,
  durationMin,
  countdown,
  onExpire,
}: {
  startedAt: string
  finishedAt: string | null
  durationMin: number
  countdown: boolean
  onExpire: () => void
}) {
  const [now, setNow] = useState(() => Date.now())
  const expireRef = useRef(onExpire)
  expireRef.current = onExpire

  useEffect(() => {
    if (finishedAt) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [finishedAt])

  const end = finishedAt ? Date.parse(finishedAt) : now
  const elapsedSeconds = Math.max(0, Math.floor((end - Date.parse(startedAt)) / 1000))
  const timerSeconds = countdown ? Math.max(0, durationMin * 60 - elapsedSeconds) : elapsedSeconds
  const expired = countdown && timerSeconds === 0

  useEffect(() => {
    if (expired) expireRef.current()
  }, [expired])

  return (
    <span className={`practice-timer${countdown && timerSeconds < 300 ? ' warning' : ''}`}>
      <IconClock />
      {expired ? '时间到' : `${countdown ? '剩余' : '用时'} ${formatClock(timerSeconds)}`}
    </span>
  )
}
