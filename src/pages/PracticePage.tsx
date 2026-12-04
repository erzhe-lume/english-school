import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../api'
import { phoneticLabel } from '../lib/wordText'
import { useToast } from '../toast'
import type { AttemptDetail, OptionId, QuestionPractice, SectionPractice } from '../../shared/types'
import { KeyWordChips } from '../components/KeyWordChips'
import { PassageText, sentenceAround } from '../components/PassageReader'
import { PenCanvas } from '../components/PenCanvas'
import { OptionRow } from '../components/practice/OptionRow'
import { ListeningWorkspace } from '../components/practice/ListeningWorkspace'
import { ClozeWorkspace } from '../components/practice/ClozeWorkspace'
import { LookedUpChips } from '../components/practice/LookedUpChips'
import { MatchingWorkspace } from '../components/practice/MatchingWorkspace'
import { translationCoverage, translationHint } from '../lib/translationState'
import { SubjectiveWorkspace } from '../components/practice/SubjectiveWorkspace'
import { countWords, useResponseAutosave } from '../components/practice/useResponseAutosave'
import { useAttemptLoader } from '../components/practice/useAttemptLoader'
import { usePracticeNav } from '../components/practice/usePracticeNav'
import { useSectionSubmit } from '../components/practice/useSectionSubmit'
import { useAnswerSaver } from '../components/practice/useAnswerSaver'
import { PracticeTimer } from '../components/practice/PracticeTimer'
import { ReadingScaleControl } from '../components/practice/ReadingScaleControl'
import { useLookupPanel } from '../components/practice/useLookupPanel'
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

export function PracticePage() {
  const { attemptId = '' } = useParams()
  const { show } = useToast()
  const { attempt, setAttempt, loading, error, reload } = useAttemptLoader(attemptId)
  // 导航（当前节 / 当前题 / 手机 tab / URL 同步）收在 hook 里。
  // 换节前要先补存主观题草稿、收起译文、关掉查词面板 —— 用 ref 递进去，
  // 因为那些状态在文件更下面才算得出来。
  const sectionChangeRef = useRef<() => void>(() => {})
  // 手机上的小节标签是横滑的：切换小节后把当前项滚进视野，
  // 否则「长篇阅读」「翻译」这类靠右的小节被裁在屏幕外，看不出自己在哪一节。
  const sectionTabsRef = useRef<HTMLDivElement | null>(null)
  const {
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
  } = usePracticeNav({
    attempt,
    attemptId,
    reloadKey: reload,
    onSectionChange: () => sectionChangeRef.current(),
  })

  const [showTranslation, setShowTranslation] = useState(false)
  // 段落译文只在提交后可见。依赖必须从 attempt 里派生：section 在 early return 之后才算得出来，
  // 把 effect 放到那儿会让两次渲染的 hook 数量不一致（React 会直接报 hooks 顺序错误）。
  const [annotationActive, setAnnotationActive] = useState(false)
  // 只在整卷倒计时真的归零时置一次 true：秒级重绘交给 <PracticeTimer> 自己做，
  // 不能让整页（正文、题目、批注层）跟着每秒重渲染。
  const [timerExpired, setTimerExpired] = useState(false)
  const questionStart = useRef(Date.now())

  // 查词 / 句译 / 拖动这一整套状态本来长在页面里（5 个 state + 4 个 ref + 160 行），
  // 和作答没有关系，收进 hook 后这个文件只剩「作答怎么走」。
  const {
    lookup,
    lookedUp,
    sentenceLookup,
    lookupPos,
    draggingLookup,
  lookupBodyScrollable,
    lookupRef,
    lookupDragEndedAt,
    openLookup,
    closeLookup,
    showSentence,
    closeSentence,
    resetLookup,
    startLookupDrag,
    addLookup,
  } = useLookupPanel({
    questionId:
      attempt?.sections[activeSectionIndex]?.questions[questionIndex]?.id ??
      attempt?.sections[activeSectionIndex]?.questions[0]?.id ??
      null,
    notify: show,
  })

  useEffect(() => {
    resetLookup()
    setAnnotationActive(false)
    // resetLookup 只碰 setter，引用稳定；这里刻意只跟 key 走。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attemptId, activeSectionIndex])

  useEffect(() => {
    setShowTranslation(activeSectionSubmitted)
  }, [activeSectionId, activeSectionSubmitted])

  useEffect(() => {
    if (mobileTab === 'question' && section?.type === 'reading') setAnnotationActive(false)
  }, [mobileTab, section?.type])

  const allSubmitted = Boolean(attempt?.sections.every((item) => item.submitted))

  // 主观题草稿的自动保存单独收成一个 hook（防抖、409 竞态、离开页面补存都在里面）。
  const { responseDraft, responseStatus, changeResponse, flushResponse, flushOnLeave } =
    useResponseAutosave({
      attempt,
      section,
      setAttempt,
      show,
    })
  useEffect(() => {
    questionStart.current = Date.now()
  }, [activeSectionIndex, questionIndex, attemptId])

  // 客观题落库：去抖、代数守卫、卸载清理都在 hook 里。
  const { saveState, queueSave, markSaved, markSaving, clearPending } = useAnswerSaver({
    attemptId,
    questionStart,
    show,
  })

  // 会话过期时 AuthProvider 不会在这条路径上自动补游客（那会让这次作答变成别人的记录），
  // 只广播事件；这里用现有的 toast 告诉用户「写的还在页面上，但要重新登录才存得住」。
  useEffect(() => {
    const onExpired = () =>
      show('会话已过期，这次作答已无法保存，请重新登录后继续', 'error')
    window.addEventListener('es:session-expired', onExpired)
    return () => window.removeEventListener('es:session-expired', onExpired)
  }, [show])

  const applyAnswer = (target: QuestionPractice, selected: string | null, uncertain: string | null) => {
    if (!attempt || !section || section.submitted || target.checked) return
    // 时间到了就锁卷：横幅只是提示，真正拦住写入的是这一行（否则时间归零后
    // 还能继续改答案、还能把 time_ms 记成超过时限的值）。
    if (timerExpired) return
    const updated = updateQuestion(attempt, section.id, target.id, (item) => ({
      ...item,
      selected,
      uncertain,
    }))
    setAttempt(updated)
    const nextQuestion = updated.sections[activeSectionIndex].questions.find((item) => item.id === target.id)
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

  // 换节前要做的事：主观题还有没存的草稿就先补存，然后收起译文、关掉查词面板。
  useEffect(() => {
    sectionChangeRef.current = () => {
      if (section && (section.type === 'writing' || section.type === 'translation') && responseDraft) {
        // 失败已经在 hook 里收敛成 error 状态，这里只挡住未处理的 rejection。
        void flushResponse().catch(() => undefined)
      }
      setShowTranslation(false)
      resetLookup()
    }
  }, [section, responseDraft, flushResponse, resetLookup])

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
    clearPending()
    markSaving()
    await Promise.all(
      target.questions.map((item) =>
        api.attempts.saveAnswer(attempt.id, item.id, {
          selected: item.selected,
          uncertain: item.uncertain,
          timeMs: 0,
        }),
      ),
    )
    markSaved()
  }

  const { submitOpen, submitting, submitError, openSubmit, closeSubmit, submitSection } = useSectionSubmit({
    attempt,
    section,
    flushSection,
    flushResponse,
    onAttempt: setAttempt,
    onSaved: markSaved,
    notify: show,
  })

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

  // 句译卡的回调也要稳定：PassageText 的 memo 靠浅比较，内联箭头每次渲染都是新函数。
  const handleSentenceClick = useCallback(
    (sentence: { en: string; zh: string }) => showSentence(sentence.en, sentence.zh),
    [showSentence],
  )

  // 词高亮不进 React：正文里每个词都带 data-word，点词只改一遍 class。
  // 以前把 activeWord 当 props 传进 PassageText，点一次词就要把整棵正文（1257 个节点）
  // 重渲一遍 —— iPad 上看到的就是「点了这个单词，整个句子跟着跳一下」。
  useEffect(() => {
    const key = (lookup?.raw || '').trim().toLowerCase()
    for (const root of document.querySelectorAll('.passage-text, .cloze-passage, .matching-passage')) {
      for (const node of root.querySelectorAll('.word-token.active')) node.classList.remove('active')
      if (!key) continue
      for (const node of root.querySelectorAll<HTMLElement>('.word-token')) {
        if (node.dataset.word === key) node.classList.add('active')
      }
    }
  }, [lookup?.raw, showTranslation])

  const handlePassageSelection = useCallback(() => {
    window.setTimeout(() => {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed) return
      const text = selection.toString().trim().replace(/\s+/g, ' ')
      if (!/^[A-Za-z][A-Za-z'’-]*$/.test(text) || text.length > 40) return
      const anchor = selection.anchorNode
      const element = anchor instanceof Element ? anchor : anchor?.parentElement
      const paragraph = element?.closest('.paragraph-pair')?.querySelector('p')?.textContent || text
      openLookup(text, sentenceAround(paragraph, text))
    }, 0)
  }, [openLookup])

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
      if (
        element.closest(
          '.lookup-panel, input, textarea, select, .paragraph-translation, .cloze-sentence-zh, .matching-intro-translation',
        )
      )
        return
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
      showSentence(en || selected, zh)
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
              item.id === target.id ? { ...item, selfAssessment: result.selfAssessment } : item,
            ),
          }
        : current,
    )
  }

  // 同一节的段落数组必须稳定引用，否则 PassageText 的 memo 每次都被打破（整棵正文重渲染）。
  // 这个 hook 必须待在所有早返回之前（React 的 hook 顺序不能随渲染分支变化）。
  const paragraphs: Array<{ en: string; zh: string }> = useMemo(
    () =>
      section?.paragraphs?.length
        ? section.paragraphs
        : (section?.passage ?? '')
            .split(/\n{2,}/)
            .filter(Boolean)
            .map((en) => ({ en, zh: '' })),
    [section?.paragraphs, section?.passage],
  )

  useEffect(() => {
    const container = sectionTabsRef.current
    if (!container || container.scrollWidth <= container.clientWidth) return
    const active = container.querySelector<HTMLElement>('.section-tab.active')
    active?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [activeSectionIndex])

  if (loading) return <LoadingBlock lines={7} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!attempt || !section) {
    return <ErrorState message="这份作答记录没有可显示的小节" onRetry={reload} />
  }
  if ((section.type === 'reading' || section.type === 'listening') && !question) {
    return <ErrorState message="这一节缺少题目数据" onRetry={reload} />
  }

  const answeredCount = section.questions.filter((item) => item.selected).length
  const uncertainCount = section.questions.filter((item) => item.uncertain).length
  const unanswered = section.questions.length - answeredCount
  const isSubjective = section.type === 'writing' || section.type === 'translation'
  const responseWordCount = countWords(responseDraft)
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
  // 段级中文优先；段级不够时退回句子粒度（158 个阅读小节的译文只到句级）。
  const paragraphCoverage = translationCoverage(paragraphs, activeSectionSubmitted, 'paragraph')
  const sentenceCoverage = translationCoverage(paragraphs, activeSectionSubmitted, 'sentence')
  const paragraphUsable = paragraphCoverage.state === 'ready' || paragraphCoverage.state === 'partial'
  const translation = paragraphUsable || !sentenceCoverage.hasAny ? paragraphCoverage : sentenceCoverage
  const translationReady = translation.state === 'ready' || translation.state === 'partial'
  const translationNoun = translation === paragraphCoverage ? '段落译文' : '中文对照'
  const translationLabel =
    translation.state === 'partial' ? '部分译文' : translationNoun === '中文对照' ? '句译' : '段译'
  const hasPassageTranslation = translation.hasAny
  const resultStatus = !question
    ? '未作答'
    : !question.selected
      ? '未作答'
      : question.isCorrect
        ? '答对'
        : '答错'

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
          {/* 字号三档只影响正文 / 对照 / 释义的 --fs-passage；
              写作与翻译页没有这几块，按钮在那儿只是噪声。 */}
          {section.type === 'reading' || section.type === 'listening' ? <ReadingScaleControl /> : null}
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
            <Link
              className="btn btn-ghost small leave-link"
              to={`/papers?scope=${attempt.scope}`}
              // 「先离开」是路由跳转，不触发 pagehide；不在这里补一次写入，
              // 刚敲进去的草稿就只留在本地兜底里（下次进来会被当成没保存）。
              onClick={() => flushOnLeave()}
            >
              先离开
            </Link>
          )}
        </div>
      </header>

      {timerExpired && !allSubmitted ? (
        <div className="timeup-banner" role="status">
          <IconClock />
          <p>{attempt.durationMin} 分钟计时已到；计时停止，请手动提交各小节，全部提交后再看总结果。</p>
        </div>
      ) : null}

      {allSubmitted ? (
        <div className="completion-banner">
          <span className="banner-mark">
            <IconCheck />
          </span>
          <p>这套已经完成。答案、解析与批注都还在，可以回看或去结果页。</p>
          <Link className="text-link" to={`/result/${attempt.id}`}>
            去结果页 <IconArrowRight />
          </Link>
        </div>
      ) : null}

      <div className="practice-toolbar">
        <div className="section-tabs" role="tablist" aria-label="文章小节" ref={sectionTabsRef}>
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
                            : item.passageTitle || `仔细阅读 ${readingOrdinal.get(item.id) ?? 1}`}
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
              <span>
                {section.submitted
                  ? '已提交'
                  : responseDraft.trim()
                    ? `已写 ${responseWordCount} 词`
                    : '尚未开始'}
              </span>
              <span>{section.type === 'writing' ? '写作' : '翻译'}</span>
            </>
          ) : (
            <>
              <span>
                {section.submitted ? '本节已提交' : `已答 ${answeredCount} / ${section.questions.length}`}
              </span>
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
        <PenCanvas
          targetType="section"
          targetId={section.id}
          className="module-pen"
          requireActivation
          active={annotationActive}
          onActiveChange={setAnnotationActive}
          showTrigger={false}
        >
          <div className={`practice-grid view-${mobileTab}`}>
            <article className="passage-panel">
              <div className="passage-head">
                <div>
                  <span className="eyebrow">PASSAGE</span>
                  <h2>{section.passageTitle || `仔细阅读 ${readingOrdinal.get(section.id) ?? 1}`}</h2>
                </div>
                <div className="passage-head-tools">
                  {!section.submitted ? (
                    <span className="micro-note">提交本节后才能看段译</span>
                  ) : translationReady ? (
                    <button
                      className={`btn btn-ghost small${showTranslation ? ' active-toggle' : ''}`}
                      onClick={() => setShowTranslation((value) => !value)}
                    >
                      <IconEye /> {showTranslation ? `收起${translationLabel}` : `精读 · ${translationLabel}`}
                    </button>
                  ) : (
                    <span className="micro-note">{translationHint(translation, translationNoun)}</span>
                  )}
                </div>
              </div>

              <p className="passage-reading-hint">
                {hasPassageTranslation
                  ? '点击单词查义；划选整句看中文对照；提交本节后才能打开「精读」，中文会贴在对应段落下面。'
                  : '点击单词查义；这套卷子的正文没有提供中文对照，提交后也不会凭空多出译文。'}
              </p>

              <PassageText
                paragraphs={paragraphs}
                showTranslation={section.submitted && showTranslation}
                onWordClick={openLookup}
                onSelection={handlePassageSelection}
                onSentenceClick={handleSentenceClick}
              />

              <p className="passage-footnote">
                点击单词查词；在查词卡里点「加入生词本」，它才会进入你的复习队列。
                手写笔可直接在文章或题目上画；整节共用一张批注纸，换题不会丢。
              </p>

              <LookedUpChips lookedUp={lookedUp} onOpen={openLookup} />
            </article>

            <article className={`question-panel${section.submitted ? ' is-reviewed' : ''}`}>
              <div className="question-panel-head">
                <div>
                  <span className="eyebrow">
                    QUESTION {questionIndex + 1} / {section.questions.length}
                  </span>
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
                  {section.submitted && question.explanation?.qtype ? (
                    <span className="qtype-chip">{question.explanation.qtype}</span>
                  ) : null}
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
                      onWordClick={openLookup}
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
                    <span
                      className={`answer-result ${resultStatus === '答对' ? 'correct' : resultStatus === '答错' ? 'wrong' : 'blank'}`}
                    >
                      {resultStatus}
                      {question.correctAnswer ? <em>正确答案 {question.correctAnswer}</em> : null}
                    </span>
                  </div>

                  {question.explanation ? (
                    <div className="explanation-body">
                      {question.explanation.locate ? (
                        <div className="explain-block locate">
                          <span className="explain-label">
                            定位句
                            {question.explanation.auto ? (
                              <span className="explain-auto" title="由词面重合度自动匹配，仅供参考">
                                自动
                              </span>
                            ) : null}
                          </span>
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
                      {question.explanation.synonyms ? (
                        <div className="explain-block synonyms">
                          <span className="explain-label">同义替换</span>
                          <p>{question.explanation.synonyms}</p>
                        </div>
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
        </PenCanvas>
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
            onWordClick={openLookup}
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
            onWordClick={openLookup}
            onSelect={selectAnswer}
            onUncertain={toggleUncertain}
            onSubmit={openSubmit}
            lookedUp={lookedUp}
            onOpenLookup={openLookup}
            onSentenceClick={handleSentenceClick}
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
            onWordClick={openLookup}
            onSelect={selectAnswer}
            onUncertain={toggleUncertain}
            onSubmit={openSubmit}
            lookedUp={lookedUp}
            onOpenLookup={openLookup}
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
            onWordClick={openLookup}
            onSaveAssessment={(input) => saveSelfAssessment(section, input)}
            onSubmit={openSubmit}
            level={attempt.level === 'cet4' ? 'cet4' : 'cet6'}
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
          onPointerDown={startLookupDrag}
          style={
            lookupPos ? { left: lookupPos.x, top: lookupPos.y, right: 'auto', bottom: 'auto' } : undefined
          }
          role="dialog"
          aria-label="查词"
        >
          <div className="lookup-head">
            <span className="lookup-grip" aria-hidden="true" />
            <div className="lookup-title">
              <strong>{lookup.entry?.headword || lookup.raw}</strong>
              {lookup.entry?.phonetic ? (
                <span className="lookup-phonetic">{phoneticLabel(lookup.entry.phonetic)}</span>
              ) : null}
              {lookup.entry?.pos ? <span className="word-pos">{lookup.entry.pos}</span> : null}
              {lookup.entry ? <WordSpeaker word={lookup.entry.headword} size="small" /> : null}
            </div>
            <button className="icon-button" onClick={closeLookup} aria-label="关闭查词">
              <IconClose />
            </button>
          </div>

          {lookup.entry && lookup.raw.toLowerCase() !== lookup.entry.headword.toLowerCase() ? (
            <p className="lookup-matched">
              原文 {lookup.raw} · 词条 {lookup.entry.headword}
            </p>
          ) : null}

          <div
            className="lookup-body"
            style={{ touchAction: lookupBodyScrollable ? 'pan-y' : 'none' }}
          >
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
                {lookup.context ? <p className="lookup-context">{lookup.context}</p> : null}
              </>
            ) : (
              <p className="muted">
                {lookup.error ||
                  (lookup.raw
                    ? `「${lookup.raw}」词典里没有 —— 多半是人名、地名或生造词。`
                    : '词典暂未收录这个词')}
              </p>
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
                {lookup.entry.inNotebook ? '已在生词本' : lookup.adding ? '加入中…' : '加入生词本'}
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
          onPointerDown={startLookupDrag}
          style={
            lookupPos ? { left: lookupPos.x, top: lookupPos.y, right: 'auto', bottom: 'auto' } : undefined
          }
          role="dialog"
          aria-label="句子翻译"
        >
          <div className="lookup-head">
            <span className="lookup-grip" aria-hidden="true" />
            <div className="lookup-title">
              <strong>句译</strong>
              <span className="muted small">划选整句查看</span>
            </div>
            <button className="icon-button" onClick={closeSentence} aria-label="关闭句子翻译">
              <IconClose />
            </button>
          </div>
          <div
            className="lookup-body sentence-lookup-body"
            style={{ touchAction: lookupBodyScrollable ? 'pan-y' : 'none' }}
          >
            <p className="sentence-lookup-en">{sentenceLookup.en}</p>
            <div className={`sentence-lookup-zh${sentenceLookup.zh ? '' : ' is-empty'}`}>
              {sentenceLookup.zh || '这句还没有译文。可以先用点词查几个生词，或者把整段当泛读懂个大意。'}
            </div>
          </div>
        </div>
      ) : null}

      <Modal
        open={submitOpen}
        title={isSubjective ? (section.type === 'writing' ? '提交作文？' : '提交翻译？') : '提交本节？'}
        onClose={closeSubmit}
        footer={
          <>
            <button className="btn btn-ghost" onClick={closeSubmit} disabled={submitting}>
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
            <p className="muted">提交后本节会锁定，不能继续修改；草稿会保存在这次作答记录里。</p>
          </>
        ) : (
          <>
            <p>
              {unanswered > 0 ? `还有 ${unanswered} 题没有作答。` : '本节所有题目都已作答。'}
              {uncertainCount > 0 ? `有 ${uncertainCount} 个选项标了不确定。` : ''}
            </p>
            <p className="muted">提交后，本节的选择和不确定标记会锁定；本节的批注仍然保留。</p>
          </>
        )}
        {submitError ? (
          <p className="form-error" role="alert">
            {submitError}
          </p>
        ) : null}
      </Modal>
    </div>
  )
}
