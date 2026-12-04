import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  QuestionPractice,
  SectionPractice,
  TranscriptGroup,
  TranscriptSegment,
} from '../../../shared/types'
import { OptionRow } from './OptionRow'
import { CardHead } from '../ui'
import { WordTokens } from '../PassageReader'
import {
  buildUnits,
  cleanLabel,
  kindOf,
  splitTranscriptSentences,
  type ListeningUnit,
} from '../../lib/listening-units'

function formatTime(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '--:--'
  const seconds = Math.max(0, Math.floor(value))
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

/**
 * 原文栏单独成组件并 memo：一段听力原文有 900 多个词按钮（三段加起来 2,700+），
 * 而「点题号跳转」只会让当前题变，原文一个字都没变。
 * 之前整块跟着父组件重渲，点一次题号要重建 2,700 个按钮（实测 120ms 一帧）。
 */
const TranscriptPanel = memo(function TranscriptPanel({
  groups,
  loopA,
  loopB,
  showZh,
  onWordClick,
  onPlayLine,
}: {
  groups: TranscriptGroup[]
  loopA: number | null
  loopB: number | null
  showZh: boolean
  onWordClick?: (word: string, sentence: string, paragraph: string) => void
  onPlayLine: (line: TranscriptSegment, extend: boolean) => void
}) {
  const hasSegments = groups.some((group) => (group.segments?.length ?? 0) > 0)
  return (
    <div className="listen-script">
      {groups.map((group) => (
        <section key={group.label} className="transcript-group">
          {groups.length > 1 ? <h4>{cleanLabel(group.label)}</h4> : null}
          {group.segments?.length ? (
            <div className="transcript-lines">
              {group.segments.map((line, index) => {
                const active = loopA !== null && loopB !== null && Math.abs(loopA - line.t0 / 1000) < 0.01
                return (
                  // 这一行里还有逐词的按钮（点词查义），所以外壳不能是 <button>
                  // —— 按钮不能嵌套按钮，浏览器解析会错位，React 也会报警。
                  <div
                    key={`${line.t0}-${index}`}
                    role="button"
                    tabIndex={0}
                    className={`transcript-line${active ? ' active' : ''}`}
                    title={`${formatTime(line.t0 / 1000)} · 点一下循环这一句`}
                    onClick={(event) => onPlayLine(line, event.shiftKey)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      onPlayLine(line, event.shiftKey)
                    }}
                  >
                    <span className="transcript-time">{formatTime(line.t0 / 1000)}</span>
                    <span className="transcript-en">
                      {onWordClick ? (
                        <WordTokens
                          text={line.en}
                          context={line.en}
                          onWordClick={onWordClick}
                          keyPrefix={`seg-${line.t0}`}
                          stopPropagation
                        />
                      ) : (
                        line.en
                      )}
                    </span>
                    {showZh && line.zh ? <span className="transcript-line-zh">{line.zh}</span> : null}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="transcript-lines flat">
              {splitTranscriptSentences(group.transcript).map((sentence, index) => (
                <p key={`flat-${index}`} className="transcript-line static">
                  <span className="transcript-en">
                    {onWordClick ? (
                      <WordTokens
                        text={sentence}
                        context={sentence}
                        onWordClick={onWordClick}
                        keyPrefix={`flat-${index}`}
                      />
                    ) : (
                      sentence
                    )}
                  </span>
                </p>
              ))}
            </div>
          )}
        </section>
      ))}
      <p className="micro-note transcript-hint">
        {hasSegments
          ? '点一句就循环这一句；按住 Shift 再点后一句，两句连起来循环。'
          : '这套的音频是整段文件，句子按标点切好了：可以逐句读、点词查词，但不能逐句跳转。'}
      </p>
    </div>
  )
})

export function ListeningWorkspace({
  section,
  question,
  questionIndex,
  onQuestionIndex,
  onSelect,
  onUncertain,
  onSubmit,
  onWordClick,
}: {
  section: SectionPractice
  question: QuestionPractice | null
  questionIndex: number
  onQuestionIndex: (index: number) => void
  onSelect: (question: QuestionPractice, option: string) => void
  onUncertain: (question: QuestionPractice, option: string) => void
  onSubmit: () => void
  onWordClick?: (word: string, sentence: string, paragraph: string) => void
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
  // 服务端下发的是带短期票据的地址；没有票据时退回裸路径只是为了让老接口仍能报错提示
  const audioUrl =
    section.audioUrl || (section.audioFile ? `/api/media/listening/${encodeURIComponent(section.audioFile)}` : '')
  // 用 useMemo 固定引用：不然每次渲染都新建数组，会把 units 的 useMemo 全部作废。
  const transcripts = useMemo(() => section.meta.transcripts ?? [], [section.meta.transcripts])
  const transcriptZh = section.meta.transcriptZh || ''
  const [showZh, setShowZh] = useState(false)
  const [openScripts, setOpenScripts] = useState<Record<string, boolean>>({})
  const loopActive = loopA !== null && loopB !== null && loopB > loopA

  const units = useMemo(() => buildUnits(section, transcripts), [section, transcripts])
  const hasSegments = transcripts.some((group) => (group.segments?.length ?? 0) > 0)
  // 提交后的听力节默认把三段原文全展开，一进这一节就要一次性建 2,700 多个词按钮，
  // 切小节因此要 240ms 才出第一帧。改成一段一段挂：题目区先画，原文随后按段补齐。
  const [readyUnits, setReadyUnits] = useState(0)
  useEffect(() => {
    setReadyUnits(0)
    const timers: number[] = []
    for (let i = 1; i <= units.length; i += 1) {
      timers.push(window.setTimeout(() => setReadyUnits(i), 60 * i))
    }
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [section.id, units.length])
  // playSentence 依赖 loopA/loopB，身份每次都变；memo 的原文栏要一个稳定的入口。
  // 注意：赋值必须放在 playSentence 定义之后（const 有暂时性死区）。
  const playSentenceRef = useRef<(line: TranscriptSegment, extend: boolean) => void>(() => undefined)
  const onPlayLine = useCallback((line: TranscriptSegment, extend: boolean) => {
    playSentenceRef.current(line, extend)
  }, [])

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
    setOpenScripts({})
    // 换小节要把上一节的录音停掉：A/B 循环状态已经重置，声音还在播就会
    // 变成「看写作题时耳边还在放听力」。
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      audio.currentTime = 0
    }
  }, [section.id])

  useEffect(() => {
    // 提交后默认把每段原文展开：这时候答案已经定了，原文是用来看懂刚才听了什么的。
    if (!section.submitted) return
    setOpenScripts(Object.fromEntries(units.map((unit) => [unit.key, true])))
  }, [section.submitted, units])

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

  /** 点原文里的一句：把 A-B 循环收到这一句上（按住 Shift 则把终点延到这一句）。 */
  const playSentence = (line: TranscriptSegment, extend: boolean) => {
    const start = line.t0 / 1000
    const end = line.t1 / 1000
    setLoopError('')
    const audio = audioRef.current
    if (extend && loopA !== null && start > loopA + 0.05) {
      setLoopB(end)
    } else {
      setLoopA(start)
      setLoopB(end)
    }
    if (!audio) return
    audio.currentTime = start
    void audio.play().catch(() => undefined)
  }
  playSentenceRef.current = playSentence

  /** 播这一组：没有逐句时间轴时按组的起止毫秒兜住整段。 */
  const playUnit = (unit: ListeningUnit) => {
    const audio = audioRef.current
    if (!audio) return
    const start = (unit.startMs ?? 0) / 1000
    const end = unit.endMs ? unit.endMs / 1000 : null
    setLoopError('')
    setLoopA(start)
    setLoopB(end)
    audio.currentTime = start
    void audio.play().catch(() => undefined)
  }

  const jumpTo = (target: QuestionPractice) => {
    const index = section.questions.findIndex((item) => item.id === target.id)
    if (index >= 0) onQuestionIndex(index)
    document.getElementById(`listen-q-${target.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }

  if (!question) return null

  return (
    <div className="listening-workspace">
      <article className="card listening-audio-card">
        <CardHead eyebrow="LISTENING" aside={<span className="muted small">原始录音</span>} />
        <h2 className="listening-audio-title">
          {units.length} 段录音 · 共 {section.questions.length} 题
        </h2>        {audioUrl ? (
          <>
            <audio ref={audioRef} className="listening-audio" controls preload="metadata" src={audioUrl} />
            <div className="listening-audio-tools">
              <div className="listening-rate" role="group" aria-label="播放倍速">
                <span className="muted small">倍速</span>
                {[0.75, 1, 1.25, 1.5].map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`choice-chip${rate === value ? ' active' : ''}`}
                    onClick={() => setRate(value)}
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
                >
                  A
                </button>
                <button
                  type="button"
                  className={`choice-chip${loopB !== null ? ' active' : ''}`}
                  onClick={captureB}
                >
                  B
                </button>
                <button
                  className="choice-chip"
                  onClick={() => {
                    setLoopA(null)
                    setLoopB(null)
                    setLoopError('')
                  }}
                >
                  清除
                </button>
                {loopActive ? (
                  <span className="listening-loop-state">
                    {formatTime(loopA)}–{formatTime(loopB)}
                  </span>
                ) : null}
              </div>
              {transcriptZh ? (
                <button
                  type="button"
                  className="choice-chip"
                  aria-pressed={showZh}
                  onClick={() => setShowZh((value) => !value)}
                >
                  {showZh ? '收起中文' : '中文对照'}
                </button>
              ) : null}
            </div>
            {loopError ? <p className="form-error">{loopError}</p> : null}
            <p className="micro-note">
              倍速和 A-B 循环只影响本页录音；题目本身在音频里。原文默认收起，提交后按段展开。
            </p>
          </>
        ) : (
          <p className="micro-note listening-no-audio">
            {transcripts.length
              ? '这套卷子没有随附音频；提交本节后可以展开听力原文对照。'
              : '这套卷子没有随附音频，原始资料也没给听力原文，只能按选项作答。'}
          </p>
        )}
        <p className="listening-instructions">{section.instructions}</p>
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
                onClick={() => jumpTo(item)}
                aria-label={`第 ${item.no} 题${state ? `，${state}` : ''}`}
              >
                {item.no}
                {item.uncertain ? <i /> : null}
              </button>
            )
          })}
        </div>
      </article>

      {section.meta.transcriptSource === 'ocr' ? (
        <p className="micro-note transcript-source">
          原文由 PDF 识别补出，个别单词可能有识别误差；音频与原文对应关系不受影响。
        </p>
      ) : null}

      <div className="listening-units">
        {units.map((unit, unitIndex) => {
          const open = Boolean(openScripts[unit.key])
          const scriptable = unit.transcripts.length > 0
          const answered = unit.questions.filter((item) => item.selected).length
          // 3,096 道听力题的 explanation.why 就是本段原文的中文译文（why === zh）。
          // 原文栏已经逐句给过中文了，解析里再重复一遍等于同一段话读两遍 —— 内容一样就省掉。
          const scriptZh = new Set(
            unit.transcripts
              .flatMap((group) => (group.segments ?? []).map((segment) => segment.zh?.trim()))
              .filter((line): line is string => Boolean(line)),
          )
          return (
            <article key={unit.key} className="card listening-unit">
              <div className="listen-unit-head">
                <div className="listen-unit-text">
                  <span className="eyebrow">{kindOf(unit.label)}</span>
                  <h3 className="listen-unit-title">{unit.label}</h3>
                  <p className="listen-unit-meta">
                    第 {unit.from}–{unit.to} 题 · {unit.questions.length} 题 · 已答 {answered}
                    {unit.startMs !== undefined ? ` · ${formatTime((unit.startMs ?? 0) / 1000)} 起` : ''}
                  </p>
                </div>
                <div className="listen-unit-actions">
                  {audioUrl && unit.startMs !== undefined ? (
                    <button type="button" className="btn btn-ghost small" onClick={() => playUnit(unit)}>
                      播这一组
                    </button>
                  ) : null}
                  {scriptable ? (
                    <button
                      type="button"
                      className="btn btn-ghost small"
                      disabled={!section.submitted}
                      title={section.submitted ? '展开/收起这一段的原文' : '提交本节后可以对照原文'}
                      onClick={() => setOpenScripts((map) => ({ ...map, [unit.key]: !open }))}
                    >
                      {section.submitted ? (open ? '收起原文' : '看原文') : '原文待提交'}
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="listen-questions">
                {unit.questions.map((item) => (
                  <section
                    key={item.id}
                    id={`listen-q-${item.id}`}
                    className={`listen-question${item.id === question.id ? ' current' : ''}`}
                  >
                    <div className="listen-question-head">
                      <span className="listen-question-no">{item.no}</span>
                      <h4 className="listen-question-stem">
                        {item.stem || `第 ${item.no} 题 · 题目在录音中`}
                      </h4>
                    </div>
                    <div className="option-list" role="radiogroup" aria-label={`第 ${item.no} 题选项`}>
                      {item.options.map((option) => (
                        <OptionRow
                          key={option.id}
                          option={option}
                          selected={item.selected}
                          uncertain={item.uncertain}
                          checked={item.checked}
                          correctAnswer={item.correctAnswer}
                          locked={section.submitted}
                          onSelect={(id) => onSelect(item, id)}
                          onUncertain={(id) => onUncertain(item, id)}
                          onWordClick={onWordClick}
                        />
                      ))}
                    </div>
                    {item.checked ? (
                      <>
                        <p className={`listening-result ${item.isCorrect ? 'correct' : 'wrong'}`}>
                          正确答案 {item.correctAnswer}
                          {item.selected ? ` · 你选 ${item.selected}` : ' · 未作答'}
                        </p>
                        {(() => {
                          const why = item.explanation?.why?.trim() ?? ''
                          const showWhy = why.length > 0 && !scriptZh.has(why)
                          if (!showWhy && !item.explanation?.trap) return null
                          return (
                            <details className="listening-explanation">
                              <summary>解析</summary>
                              {showWhy ? <p>{item.explanation?.why}</p> : null}
                              {item.explanation?.trap ? <p>{item.explanation.trap}</p> : null}
                            </details>
                          )
                        })()}
                      </>
                    ) : null}
                  </section>
                ))}
              </div>

              {open && scriptable && unitIndex < readyUnits ? (
                <TranscriptPanel
                  groups={unit.transcripts}
                  loopA={loopA}
                  loopB={loopB}
                  showZh={showZh}
                  onWordClick={onWordClick}
                  onPlayLine={onPlayLine}
                />
              ) : null}
            </article>
          )
        })}
      </div>

      <div className="listening-actions">
        <span className="muted small">
          已答 {section.questions.filter((item) => item.selected).length} / {section.questions.length}
        </span>
        {!section.submitted ? (
          <button className="btn btn-primary small" onClick={onSubmit}>
            提交本节
          </button>
        ) : (
          <span className="muted small">本节已提交，原文可以按段展开对照。</span>
        )}
      </div>

      {showZh && transcriptZh && !hasSegments
        ? transcriptZh
            .split(/\n{2,}/)
            .filter(Boolean)
            .map((paragraph, index) => (
              <p key={`zh-${index}`} className="transcript-zh">
                {paragraph}
              </p>
            ))
        : null}
    </div>
  )
}
