import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { useToast } from '../toast'
import { useAsync } from '../lib/useAsync'
import { speak, speechAvailable } from '../lib/speech'
import { playKeySound, primeSound } from '../lib/sound'
import { readSetting, writeSetting } from '../lib/storage'
import type { WordMode, WordResult, WordSessionItem } from '../../shared/types'
import { ErrorState, LoadingBlock, Tag } from '../components/ui'
import { WordSpeaker } from '../components/WordSpeaker'
import {
  IconArrowRight,
  IconChevronLeft,
  IconClose,
  IconEye,
  IconKeyboard,
  IconSpeaker,
} from '../components/Icons'

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function ExampleLine({
  example,
  word,
  reveal,
}: {
  example: string
  word: string
  reveal: boolean
}) {
  if (!example) return null
  const regex = new RegExp(`(${escapeRegExp(word)})`, 'ig')
  if (!reveal) {
    return <p className="example-line">{example.replace(regex, '______')}</p>
  }
  const parts = example.split(regex)
  return (
    <p className="example-line">
      {parts.map((part, index) =>
        part.toLowerCase() === word.toLowerCase() ? <mark key={index}>{part}</mark> : <span key={index}>{part}</span>,
      )}
    </p>
  )
}

function SpellSlots({
  word,
  typed,
  shake,
  active,
}: {
  word: string
  typed: string
  shake: number
  active: boolean
}) {
  const chars = Array.from(word)
  return (
    <div className={`spell-slots${shake ? ' shake' : ''}`} key={shake} aria-label={`单词共 ${chars.filter((char) => /[a-z]/i.test(char)).length} 个字母`}>
      {chars.map((char, index) => {
        if (!/[a-z]/i.test(char)) {
          return (
            <span className="spell-slot fixed" key={index}>
              {char}
            </span>
          )
        }
        const letter = typed[index] ?? ''
        const isCurrent = active && index === typed.length
        return (
          <span
            key={index}
            className={`spell-slot${letter ? ' filled' : ''}${isCurrent ? ' current' : ''}`}
          >
            {letter || (isCurrent ? '·' : '')}
          </span>
        )
      })}
    </div>
  )
}

export function WordSessionPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { show } = useToast()
  const deckParam = params.get('deck')
  const deck: 'core' | 'notebook' | 'all' =
    deckParam === 'notebook' ? 'notebook' : deckParam === 'all' ? 'all' : 'core'
  const mode: WordMode = params.get('mode') === 'recall' ? 'recall' : 'spell'
  const book = params.get('book') || ''
  const bookListState = useAsync(() => api.wordbooks.system().then((result) => result.items), [])
  const bookTitle = book
    ? (bookListState.data?.find((row) => row.id === book)?.title ?? '')
    : ''
  const bookLabel =
    params.get('label')?.trim() || bookTitle || (book ? book : '核心词')

  const [items, setItems] = useState<WordSessionItem[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [index, setIndex] = useState(0)
  const [completed, setCompleted] = useState<WordResult | null>(null)
  const [saving, setSaving] = useState(false)
  const [stats, setStats] = useState({ known: 0, fuzzy: 0, unknown: 0 })
  const [counts, setCounts] = useState({ due: 0, new: 0 })

  const [typed, setTyped] = useState('')
  const [errors, setErrors] = useState(0)
  const [hinted, setHinted] = useState(false)
  const [locked, setLocked] = useState(0)
  const [revealedAnswer, setRevealedAnswer] = useState(false)
  const [shake, setShake] = useState(0)
  const [feedback, setFeedback] = useState('')
  const [recallRevealed, setRecallRevealed] = useState(false)
  const [showKeypad, setShowKeypad] = useState(() =>
    typeof window === 'undefined'
      ? false
      : window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 640,
  )
  const [soundOn, setSoundOn] = useState(() => readSetting('es:sound') !== 'off')
  const [visualWord, setVisualWord] = useState(false)
  const [elapsed, setElapsed] = useState(0)

  const inputRef = useRef<HTMLInputElement>(null)
  const startedAt = useRef(Date.now())
  const reviewSent = useRef(false)
  const inFlight = useRef(false)

  useEffect(() => {
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const current = items?.[index] ?? null
  const isDone = Boolean(items && index >= items.length)
  const wordLower = current?.headword.toLowerCase() ?? ''

  const load = useCallback(
    (preserveStats = false) => {
      setLoading(true)
      setError(null)
      api.words
        .session('cet6', deck, undefined, book)
        .then((result) => {
          setItems(result.items)
          setCounts({ due: result.dueCount, new: result.newCount })
          setIndex(0)
          setElapsed(0)
          if (!preserveStats) setStats({ known: 0, fuzzy: 0, unknown: 0 })
        })
        .catch((err) => setError(err instanceof Error ? err.message : '加载单词失败'))
        .finally(() => setLoading(false))
    },
    [deck, book],
  )

  useEffect(() => {
    load()
  }, [load, mode])

  useEffect(() => {
    setCompleted(null)
    setTyped('')
    setErrors(0)
    setHinted(false)
    setLocked(0)
    setRevealedAnswer(false)
    setRecallRevealed(false)
    setFeedback('')
    reviewSent.current = false
    startedAt.current = Date.now()
    if (mode === 'spell') {
      const timer = window.setTimeout(() => focusSpellInput(), 80)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [index, mode, current?.id])

  useEffect(() => {
    if (!soundOn || mode !== 'recall' || !current) return
    const timer = window.setTimeout(() => {
      if (speechAvailable()) speak(current.headword)
    }, 260)
    return () => window.clearTimeout(timer)
    // 播报只需要在换词时触发：依赖 id 而不是整个 current 对象
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, mode, soundOn])

  const toggleSound = () => {
    setSoundOn((value) => {
      const next = !value
      writeSetting('es:sound', next ? 'on' : 'off')
      if (next) {
        primeSound()
        playKeySound('key')
      } else if (speechAvailable()) {
        window.speechSynthesis.cancel()
      }
      return next
    })
  }

  const focusSpellInput = () => {
    if (typeof window === 'undefined') return
    if (window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 640) return
    inputRef.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (mode !== 'recall' || !current || isDone) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === ' ' && !recallRevealed && !completed) {
        event.preventDefault()
        setRecallRevealed(true)
        setFeedback('释义已展开')
        return
      }
      if (!recallRevealed || completed) {
        if (completed && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          advance()
        }
        return
      }
      if (event.key === '1' || event.key === '2' || event.key === '3') {
        event.preventDefault()
        const result: WordResult = event.key === '1' ? 'known' : event.key === '2' ? 'fuzzy' : 'unknown'
        completeWord(result)
      } else if (event.key.toLowerCase() === 'r') {
        event.preventDefault()
        if (speechAvailable()) speak(current.headword)
        else show('当前浏览器没有可用的语音合成', 'error')
      } else if (event.key.toLowerCase() === 's') {
        event.preventDefault()
        completeWord('unknown')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, recallRevealed, completed, current, isDone])

  async function completeWord(result: WordResult, errorCount = errors) {
    // inFlight 拦住连点；reviewSent 只在服务端确认后才置位 ——
    // 否则请求失败时这个词会被永久锁死、按钮消失、统计已经 +1，
    // 而库里没有这次复习记录，两边永久不一致。
    if (!current || completed || reviewSent.current || inFlight.current) return
    inFlight.current = true
    setSaving(true)
    try {
      await api.words.review(current.id, {
        result,
        mode,
        errors: errorCount,
        durationMs: Math.min(10 * 60 * 1000, Date.now() - startedAt.current),
      })
      reviewSent.current = true
      setCompleted(result)
      setStats((previous) => ({ ...previous, [result]: previous[result] + 1 }))
      if (soundOn) {
        playKeySound('done')
        window.setTimeout(() => {
          if (speechAvailable()) speak(current.headword)
        }, 160)
      }
      if (mode === 'spell') window.setTimeout(() => focusSpellInput(), 0)
      setFeedback(
        result === 'known'
          ? '很好，一次通过。'
          : result === 'fuzzy'
            ? '这次有提示或错误，明天再来一次。'
            : '先看会，稍后会再出现。',
      )
    } catch (err) {
      // 状态一律不动：completed 没置位、统计没加、reviewSent 仍是 false，用户可以再点一次
      show(err instanceof Error ? err.message : '复习结果保存失败', 'error')
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  function finishSpell(value: string, errorCount: number, usedHint: boolean) {
    if (!current || completed) return
    setTyped(value)
    const result: WordResult = errorCount === 0 && !usedHint && !visualWord ? 'known' : 'fuzzy'
    completeWord(result, errorCount)
  }

  const handleLetter = (letter: string) => {
    if (!current || completed || mode !== 'spell' || revealedAnswer) return
    const expected = wordLower[typed.length]
    if (!expected) return
    if (letter.toLowerCase() === expected) {
      if (soundOn) playKeySound('key')
      const next = typed + expected
      setTyped(next)
      if (next.length === wordLower.length) finishSpell(next, errors, hinted)
      return
    }
    if (soundOn) playKeySound('error')
    const nextErrors = errors + 1
    setErrors(nextErrors)
    setShake((value) => value + 1)
    setFeedback(`这个字母不对，再试一次${nextErrors >= 3 ? '；已给一个提示' : ''}`)
    if (nextErrors >= 3 && !hinted) {
      const next = wordLower[typed.length]
      if (next) {
        const nextTyped = typed + next
        setTyped(nextTyped)
        setHinted(true)
        setLocked((value) => value + 1)
        if (nextTyped.length === wordLower.length) finishSpell(nextTyped, nextErrors, true)
      }
    }
  }

  const handleHint = () => {
    if (!current || completed || mode !== 'spell') return
    if (soundOn) playKeySound('key')
    const next = wordLower[typed.length]
    if (!next) return
    const nextTyped = typed + next
    setTyped(nextTyped)
    setHinted(true)
    setLocked((value) => value + 1)
    setFeedback(`提示：下一个字母是 ${next.toUpperCase()}`)
    if (nextTyped.length === wordLower.length) finishSpell(nextTyped, errors, true)
  }

  const handleBackspace = () => {
    if (!current || completed || typed.length <= locked) return
    if (soundOn) playKeySound('key')
    setTyped(typed.slice(0, -1))
  }

  const revealSpelling = () => {
    if (!current || completed) return
    if (soundOn) playKeySound('key')
    setTyped(wordLower)
    setHinted(true)
    setRevealedAnswer(true)
    setFeedback('已查看答案，这个词回到待复习。')
    completeWord('unknown', errors)
  }

  const skipWord = () => {
    if (!current || completed) return
    if (soundOn) playKeySound('key')
    completeWord('unknown', errors)
  }

  const onInput = (event: React.FormEvent<HTMLInputElement>) => {
    const target = event.currentTarget
    const value = target.value
    target.value = ''
    if (!value) return
    // 输入框是隐藏的收字符器：正常敲键一次一个字符，但系统输入法、粘贴、
    // 以及部分安卓键盘会一次塞进多个字符。以前只取最后一个，粘贴 "hello"
    // 只会输入 o，看起来像「粘贴没反应」。
    const chars = Array.from(value).filter((ch) => /[a-z]/i.test(ch))
    if (chars.length === 0) return
    if (chars.length === 1) {
      handleLetter(chars[0])
      return
    }
    // 多字符：先在本地缓冲里按顺序对齐，能对上的都算输入，
    // 第一个对不上的交给 handleLetter 走正常的三次提示逻辑。
    let buffer = typed
    let mismatch: string | null = null
    for (const ch of chars) {
      const expected = wordLower[buffer.length]
      if (!expected) break
      if (ch.toLowerCase() === expected) {
        buffer += expected
        continue
      }
      mismatch = ch
      break
    }
    if (buffer !== typed) setTyped(buffer)
    if (mismatch !== null) {
      setFeedback(`整段粘贴里有一处对不上，从「${buffer.length + 1}」位继续。`)
      return
    }
    if (buffer.length === wordLower.length) finishSpell(buffer, errors, hinted)
  }

  const onSpellKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey && event.key.toLowerCase() === 'r') {
      event.preventDefault()
      if (completed && speechAvailable()) speak(current?.headword || '')
      else show('拼出单词后再听发音，发音会当成提示', 'info')
      return
    }
    if (completed) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        advance()
      }
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      handleHint()
    } else if (event.key === 'Backspace') {
      event.preventDefault()
      handleBackspace()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      navigate('/words')
    }
  }

  function advance() {
    if (!items) return
    setIndex((value) => value + 1)
  }

  const retry = () => load(true)

  const accuracy = useMemo(() => {
    const total = stats.known + stats.fuzzy + stats.unknown
    return total ? Math.round((stats.known / total) * 100) : 0
  }, [stats])

  const clock = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(
    elapsed % 60,
  ).padStart(2, '0')}`

  const modeLink = (nextMode: WordMode) =>
    `/words/session?deck=${deck}${book ? `&book=${encodeURIComponent(book)}` : ''}&mode=${nextMode}`

  if (loading) return <LoadingBlock lines={6} />
  if (error) return <ErrorState message={error} onRetry={retry} />

  if (!items || items.length === 0) {
    return (
      <div className="page word-session-page">
        <div className="session-topbar">
          <Link className="back-link" to="/words">
            <IconChevronLeft /> 单词
          </Link>
        </div>
        <div className="state-panel empty-state">
          <p className="eyebrow">ALL CLEAR</p>
          <h2>这一组没有到期的词。</h2>
          <p>
            {deck === 'notebook'
              ? '生词本里的词都已经安排到未来。去真题解析里再捡几个，或者复习核心词。'
              : '今天的复习已经清空，可以去读一篇真题。'}
          </p>
          <div className="state-action">
            <Link className="btn btn-primary" to="/papers">
              去刷真题 <IconArrowRight />
            </Link>
            <Link className="btn btn-ghost" to="/words">
              回单词页
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (isDone) {
    const total = stats.known + stats.fuzzy + stats.unknown
    return (
      <div className="page word-session-page">
        <div className="session-topbar">
          <Link className="back-link" to="/words">
            <IconChevronLeft /> 单词
          </Link>
          <Tag tone="warm">
            {deck === 'notebook' ? '真题生词' : deck === 'all' ? '今日复习' : bookLabel}
          </Tag>
        </div>
        <div className="session-summary">
          <p className="eyebrow">SESSION COMPLETE</p>
          <h1>{total} 个词，过了一遍。</h1>
          <p className="muted">不追求全对，先把“没记住”的找出来。</p>
          <div className="summary-numbers">
            <div><strong>{stats.known}</strong><span>一次通过</span></div>
            <div><strong>{stats.fuzzy}</strong><span>有提示</span></div>
            <div><strong>{stats.unknown}</strong><span>看答案</span></div>
            <div><strong>{accuracy}%</strong><span>一次通过率</span></div>
          </div>
          <div className="button-row center">
            <button className="btn btn-primary" onClick={() => { load(); }}>
              再来一轮 <IconArrowRight />
            </button>
            <Link className="btn btn-ghost" to="/words">
              回单词页
            </Link>
          </div>
          <p className="micro-note">
            {deck === 'notebook'
              ? `本轮来源：真题生词 ${items.length} 个`
              : deck === 'all'
                ? `本轮来源：到期 ${counts.due} 个 · 新词 ${counts.new} 个`
                : `${bookLabel} · 到期 ${counts.due} 个 · 新词 ${counts.new} 个`}
          </p>
        </div>
      </div>
    )
  }

  if (!current) return null

  return (
    <div className="page word-session-page">
      <div className="session-topbar">
        <Link className="back-link" to="/words">
          <IconChevronLeft /> 单词
        </Link>
        {deck === 'core' && book ? <Tag tone="warm">{bookLabel}</Tag> : null}
        <div className="segmented">
          <Link className={mode === 'spell' ? 'active' : ''} to={modeLink('spell')}>
            键盘拼写
          </Link>
          <Link className={mode === 'recall' ? 'active' : ''} to={modeLink('recall')}>
            认词
          </Link>
        </div>
        <div className="session-meta">
          <span className="session-count">{index + 1} / {items.length}</span>
          <span className="session-timer">{clock}</span>
          <button
            type="button"
            className={`sound-toggle${soundOn ? ' on' : ''}`}
            onClick={toggleSound}
            aria-pressed={soundOn}
            title="键盘音效与自动发音"
          >
            <IconSpeaker />
            <span>键声</span>
          </button>
        </div>
      </div>

      <div className="session-progress">
        <span style={{ width: `${((index + 1) / items.length) * 100}%` }} />
      </div>

      <article className="card study-card">
        <div className="study-head">
          <div>
            <span className="eyebrow">
              {deck === 'notebook'
                ? 'FROM PAPERS'
                : deck === 'all'
                  ? 'TODAY REVIEW'
                  : book === '2026-06'
                    ? 'CORE'
                    : book
                      ? 'WORD BOOK'
                      : 'CORE'} ·{' '}
              {mode === 'spell' ? 'SPELL' : 'RECALL'}
            </span>
            <div className="study-word-meta">
              {current.pos ? <span className="word-pos">{current.pos}</span> : null}
              {current.phonetic ? <span className="study-phonetic">{current.phonetic}</span> : null}
              {current.isNew ? <Tag tone="warm">新词</Tag> : <Tag>第 {current.box + 1} 盒</Tag>}
            </div>
          </div>
          <div className="study-audio">
            <WordSpeaker word={current.headword} />
          </div>
        </div>

        {mode === 'spell' ? (
          <div className="spell-study">
            <p className="study-meaning">{current.meaningCn}</p>
            <p className="study-submeaning">把中文对应的英文敲出来。</p>
            {visualWord && !completed ? (
              <div className="spell-visible-word">
                <span className="eyebrow">COPY SPELLING</span>
                <strong>{current.headword}</strong>
                <small>看词拼写会按「模糊」记录，最后再用默写复习一次。</small>
              </div>
            ) : null}
            <ExampleLine
              example={current.exampleEn}
              word={current.exampleForm || current.headword}
              reveal={Boolean(completed)}
            />
            {completed ? (
              <div className="revealed-word">
                <span className="eyebrow">THE WORD</span>
                <h1>{current.headword}</h1>
                {current.exampleCn ? <p className="study-example-cn">{current.exampleCn}</p> : null}
              </div>
            ) : (
              <>
                <div className="spell-slots-wrap" onClick={() => inputRef.current?.focus()}>
                  <SpellSlots
                    word={current.headword}
                    typed={typed}
                    shake={shake}
                    active={!revealedAnswer}
                  />
                </div>
                <div className="spell-actions">
                  <button className="btn btn-ghost" onClick={handleHint} disabled={Boolean(completed)}>
                    <IconEye /> 提示一个字母
                  </button>
                  <button className="btn btn-ghost" onClick={revealSpelling} disabled={Boolean(completed)}>
                    <IconClose /> 查看答案
                  </button>
                  <button className="btn btn-ghost" onClick={skipWord} disabled={Boolean(completed)}>
                    跳过
                  </button>
                  <button
                    className={`btn btn-ghost${visualWord ? ' active-toggle' : ''}`}
                    onClick={() => setVisualWord((value) => !value)}
                    disabled={Boolean(completed)}
                  >
                    <IconEye /> {visualWord ? '隐藏单词' : '看词拼写'}
                  </button>
                  <button
                    className="btn btn-ghost keypad-toggle"
                    onClick={() => setShowKeypad((value) => !value)}
                  >
                    <IconKeyboard /> {showKeypad ? '收起屏幕键盘' : '屏幕键盘'}
                  </button>
                </div>
                {showKeypad ? (
                  <div className="keypad" role="group" aria-label="屏幕键盘">
                    {Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ').map((letter) => (
                      <button
                        key={letter}
                        className="keypad-key"
                        onClick={() => handleLetter(letter)}
                        disabled={Boolean(completed)}
                      >
                        {letter}
                      </button>
                    ))}
                    <button className="keypad-key wide" onClick={handleBackspace}>
                      退格
                    </button>
                  </div>
                ) : null}
              </>
            )}
            <input
              ref={inputRef}
              className="spell-capture"
              aria-label="输入单词拼写"
              inputMode="text"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              defaultValue=""
              onInput={onInput}
              onKeyDown={onSpellKeyDown}
            />
          </div>
        ) : (
          <div className="recall-study">
            {!recallRevealed && !completed ? (
              <>
                <span className="eyebrow">DO YOU KNOW IT?</span>
                <h1 className="recall-word">{current.headword}</h1>
                <p className="study-submeaning">先在心里说一遍中文，再展开。</p>
                <div className="button-row center">
                  <button className="btn btn-primary" onClick={() => setRecallRevealed(true)}>
                    <IconEye /> 看释义
                  </button>
                </div>
                <p className="keyboard-help">空格看释义 · R 听发音 · S 跳过</p>
              </>
            ) : (
              <>
                <div className="recall-revealed-head">
                  <h1 className="recall-word">{current.headword}</h1>
                </div>
                <p className="study-meaning">{current.meaningCn}</p>
                <ExampleLine
                  example={current.exampleEn}
                  word={current.exampleForm || current.headword}
                  reveal
                />
                {current.exampleCn ? <p className="study-example-cn">{current.exampleCn}</p> : null}
                {!completed ? (
                  <div className="rating-row">
                    <button className="rating-button known" onClick={() => completeWord('known')} disabled={saving}>
                      <strong>认识</strong><span>1 · 直接想起</span>
                    </button>
                    <button className="rating-button fuzzy" onClick={() => completeWord('fuzzy')} disabled={saving}>
                      <strong>模糊</strong><span>2 · 想了一会儿</span>
                    </button>
                    <button className="rating-button unknown" onClick={() => completeWord('unknown')} disabled={saving}>
                      <strong>不认识</strong><span>3 · 没想起来</span>
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        )}

        {feedback ? <p className="study-feedback" aria-live="polite">{feedback}</p> : null}

        {completed ? (
          <div className="completed-bar">
            <span className={`result-badge ${completed}`}>
              {completed === 'known' ? '一次通过' : completed === 'fuzzy' ? '有提示 / 有错误' : '看了答案'}
            </span>
            {saving ? <span className="muted small">保存中…</span> : null}
            <button className="btn btn-primary" onClick={advance}>
              {index + 1 >= items.length ? '完成本轮' : '下一个'} <IconArrowRight />
            </button>
          </div>
        ) : null}
      </article>

      <div className="session-footer">
        <span className="muted small">
          一次通过率 {accuracy}% · 已过 {stats.known + stats.fuzzy + stats.unknown} / {items.length}
        </span>
        <span className="keyboard-help">
          {mode === 'spell'
            ? '字母键输入 · Tab 提示 · 回车在完成后继续 · Esc 退出'
            : '空格展开 · 1/2/3 评价 · R 发音 · S 跳过'}
        </span>
      </div>
    </div>
  )
}
