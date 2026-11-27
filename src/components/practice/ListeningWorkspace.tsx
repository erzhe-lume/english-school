import { useEffect, useRef, useState } from 'react'
import type { QuestionPractice, SectionPractice } from '../../../shared/types'
import { OptionRow } from './OptionRow'
import { IconChevronLeft, IconChevronRight } from '../Icons'
import { CardHead } from '../ui'

function formatTime(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '--:--'
  const seconds = Math.max(0, Math.floor(value))
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

export function ListeningWorkspace({
  section,
  question,
  questionIndex,
  onQuestionIndex,
  onSelect,
  onUncertain,
  onSubmit,
}: {
  section: SectionPractice
  question: QuestionPractice | null
  questionIndex: number
  onQuestionIndex: (index: number) => void
  onSelect: (question: QuestionPractice, option: string) => void
  onUncertain: (question: QuestionPractice, option: string) => void
  onSubmit: () => void
}) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [rate, setRate] = useState(() => {
    try {
      const stored = Number(localStorage.getItem('es:listeningRate'))
      return [0.75, 1, 1.25, 1.5].includes(stored) ? stored : 1
    } catch {
      return 1
    }
  })
  const [loopA, setLoopA] = useState<number | null>(null)
  const [loopB, setLoopB] = useState<number | null>(null)
  const [loopError, setLoopError] = useState('')
  const audioUrl = section.audioFile
    ? `/api/media/listening/${encodeURIComponent(section.audioFile)}`
    : ''
  const groups = section.meta.groups || []
  const transcripts = section.meta.transcripts || []
  const loopActive = loopA !== null && loopB !== null && loopB > loopA

  useEffect(() => {
    const audio = audioRef.current
    if (audio) audio.playbackRate = rate
    try {
      localStorage.setItem('es:listeningRate', String(rate))
    } catch {
      // Local storage may be unavailable; the current rate still applies.
    }
  }, [rate])

  useEffect(() => {
    setLoopA(null)
    setLoopB(null)
    setLoopError('')
    // 换小节要把上一节的录音停掉：A/B 循环状态已经重置，声音还在播就会
    // 变成「看写作题时耳边还在放听力」。
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      audio.currentTime = 0
    }
  }, [section.id])

  useEffect(() => {
    // 离开页面（组件卸载）时也要停：从练习页跳到 /words、/result 时
    // <audio> 节点被移除，但播放状态在部分浏览器里会延续，用户会听到
    // 词库页继续放听力。上面那个 effect 只管「换小节」，管不到卸载。
    const audio = audioRef.current
    return () => {
      audio?.pause()
      if (audio) audio.currentTime = 0
    }
  }, [])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !loopActive || loopA === null || loopB === null) return
    const onTimeUpdate = () => {
      if (audio.currentTime >= loopB - 0.02) {
        audio.currentTime = loopA
        if (audio.paused) void audio.play().catch(() => undefined)
      }
    }
    audio.addEventListener('timeupdate', onTimeUpdate)
    return () => audio.removeEventListener('timeupdate', onTimeUpdate)
  }, [loopActive, loopA, loopB])

  const captureA = () => {
    const audio = audioRef.current
    const value = audio?.currentTime ?? 0
    setLoopA(value)
    setLoopError('')
    if (loopB !== null && loopB <= value) setLoopB(null)
  }

  const captureB = () => {
    const audio = audioRef.current
    const value = audio?.currentTime ?? 0
    if (loopA === null) {
      setLoopError('先点 A 设定起点，再点 B 设定终点。')
      return
    }
    if (value <= loopA) {
      setLoopError('B 需要在 A 之后。')
      return
    }
    setLoopB(value)
    setLoopError('')
  }

  if (!question) return null

  return (
    <div className="listening-workspace">
      <article className="card listening-audio-card">
        <CardHead
          eyebrow={<>LISTENING · {section.questions.length} QUESTIONS</>}
          aside={<span className="muted small">原始录音</span>}
        />
        {audioUrl ? (
          <>
            <audio
              ref={audioRef}
              className="listening-audio"
              controls
              preload="metadata"
              src={audioUrl}
            >
              您的浏览器不支持音频播放。
            </audio>
            <div className="listening-audio-tools">
              <div className="listening-rate" role="group" aria-label="播放倍速">
                <span className="muted small">倍速</span>
                {[0.75, 1, 1.25, 1.5].map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`choice-chip${rate === value ? ' active' : ''}`}
                    onClick={() => setRate(value)}
                    aria-pressed={rate === value}
                  >
                    {value}×
                  </button>
                ))}
              </div>
              <div className="listening-loop" role="group" aria-label="A-B 循环">
                <span className="muted small">A-B 循环</span>
                <button
                  type="button"
                  className={`choice-chip${loopA !== null ? ' active' : ''}`}
                  onClick={captureA}
                  aria-pressed={loopA !== null}
                >
                  A {loopA !== null ? formatTime(loopA) : '起点'}
                </button>
                <button
                  type="button"
                  className={`choice-chip${loopB !== null ? ' active' : ''}`}
                  onClick={captureB}
                  aria-pressed={loopB !== null}
                >
                  B {loopB !== null ? formatTime(loopB) : '终点'}
                </button>
                <button
                  type="button"
                  className="choice-chip"
                  onClick={() => {
                    setLoopA(null)
                    setLoopB(null)
                    setLoopError('')
                  }}
                  disabled={loopA === null && loopB === null}
                >
                  清除
                </button>
                {loopActive ? <span className="listening-loop-state">循环中</span> : null}
              </div>
            </div>
            {loopError ? <p className="form-error">{loopError}</p> : null}
            <p className="micro-note">倍速和 A-B 循环只影响本页录音；题目本身仍在音频里。</p>
          </>
        ) : (
          <p className="form-error">这套卷子的音频暂未找到。</p>
        )}
        <p className="listening-instructions">{section.instructions}</p>
        {section.submitted && !section.questions.some((item) => item.explanation?.why || item.explanation?.trap) ? (
          <p className="micro-note">原始资料未提供听力原文与解析；本节只显示答案和你的选择。</p>
        ) : null}
        <div className="listening-groups">
          {groups.map((group) => (
            <button
              key={group.label}
              className={`group-chip${question.groupLabel === group.label ? ' active' : ''}`}
              onClick={() => {
                const target = section.questions.find((item) => item.groupLabel === group.label)
                if (target) onQuestionIndex(section.questions.indexOf(target))
              }}
            >
              {group.label}
              <small>{group.from}–{group.to}</small>
            </button>
          ))}
        </div>
        <p className="micro-note">题目本身在录音中播放；页面只显示选项。可以暂停、回放和拖动进度。</p>
      </article>

      <article className="card listening-question-card">
        <div className="question-panel-head listening-head">
          <div>
            <span className="eyebrow">QUESTION {questionIndex + 1} / {section.questions.length}</span>
            <h2>第 {question.no} 题</h2>
          </div>
          <div className="listening-nav" aria-label="听力题目导航">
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
                  onClick={() => onQuestionIndex(index)}
                  aria-label={`第 ${item.no} 题${state ? `，${state}` : ''}`}
                >
                  {item.no}
                  {item.uncertain ? <i /> : null}
                </button>
              )
            })}
          </div>
        </div>

        <div className="listening-question-body">
          <div className="question-meta">
            <span>{question.groupLabel || '听力理解'}</span>
            <span>{section.submitted ? '已提交' : '先听录音，再选择'}</span>
          </div>
          <h3 className="question-stem">
            {question.stem || `第 ${question.no} 题 · 题目在录音中`}
          </h3>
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
                onSelect={(id) => onSelect(question, id)}
                onUncertain={(id) => onUncertain(question, id)}
              />
            ))}
          </div>
          {question.checked ? (
            <>
              <p className={`listening-result ${question.isCorrect ? 'correct' : 'wrong'}`}>
                正确答案 {question.correctAnswer}
                {question.selected ? ` · 你选 ${question.selected}` : ' · 未作答'}
              </p>
              {question.explanation?.why || question.explanation?.trap ? (
                <details className="listening-explanation">
                  <summary>解析</summary>
                  {question.explanation?.why ? <p>{question.explanation.why}</p> : null}
                  {question.explanation?.trap ? <p>{question.explanation.trap}</p> : null}
                </details>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="question-footer">
          <div className="question-arrows">
            <button
              className="btn btn-ghost small"
              onClick={() => onQuestionIndex(Math.max(0, questionIndex - 1))}
              disabled={questionIndex === 0}
            >
              <IconChevronLeft /> 上一题
            </button>
            <button
              className="btn btn-ghost small"
              onClick={() => onQuestionIndex(Math.min(section.questions.length - 1, questionIndex + 1))}
              disabled={questionIndex >= section.questions.length - 1}
            >
              下一题 <IconChevronRight />
            </button>
          </div>
          <span className="keyboard-mini-help">←/→ 切题</span>
          {!section.submitted ? (
            <button className="btn btn-primary small" onClick={onSubmit}>
              提交本节
            </button>
          ) : null}
        </div>
      </article>

      {section.submitted && transcripts.length ? (
        <article className="card listening-transcript-card">
          <CardHead eyebrow="LISTENING SCRIPT" aside={<span className="muted small">提交后可对照原文</span>} />
          <details>
            <summary>展开听力原文</summary>
            {transcripts.map((group) => (
              <section key={group.label} className="transcript-group">
                <h4>{group.label}</h4>
                {group.transcript
                  .split(/\n{2,}/)
                  .map((paragraph, index) => (
                    <p key={index}>{paragraph}</p>
                  ))}
              </section>
            ))}
          </details>
        </article>
      ) : null}
    </div>
  )
}
