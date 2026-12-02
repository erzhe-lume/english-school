import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { phoneticLabel } from '../lib/wordText'
import type { WordSessionQuota } from '../api'
import { useToast } from '../toast'
import { useAsync } from '../lib/useAsync'
import {
  getAccent,
  prefetchWordAudio,
  primeSpeech,
  setAccent,
  speak,
  speakOrPlay,
  speechAvailable,
  stopSpeaking,
  type Accent,
} from '../lib/speech'
import { playKeySound, primeSound } from '../lib/sound'
import { readSetting, writeSetting } from '../lib/storage'
import { backspace, hintLetter, typeLetter, typeText } from '../lib/spell'
import type { WordMode, WordResult, WordSessionItem } from '../../shared/types'
import { describeInterval } from '../../shared/srs'
import { ErrorState, LoadingBlock, Tag } from '../components/ui'
import { WordSpeaker } from '../components/WordSpeaker'
import {
  IconArrowRight,
  IconChevronLeft,
  IconClose,
  IconEye,
  IconSpeaker,
} from '../components/Icons'

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function ExampleLine({
  example,
  word,
  reveal,
  source,
  cn,
}: {
  example: string
  word: string
  reveal: boolean
  source?: string
  cn?: string
}) {
  if (!example) return null
  const regex = new RegExp(`(${escapeRegExp(word)})`, 'ig')
  // 出处自带性质前缀（非真题例句 / 资料原句）时原样显示，只有真题原句才加「真题原句 ·」。
  // 这样模板造的示范句不会被人当成考场原句。
  const tagged = Boolean(source) && /^(非真题|资料原句|词典例句)/.test(source as string)
  // 例句朗读：整句读一遍，比单独读词更接近考场语流。
  // 骨架句也能读 —— 这就是「示范句没有音频」的兜底，走浏览器 TTS，不额外存文件。
  const speakButton = speechAvailable() ? (
    <button
      type="button"
      className="example-speak"
      title="朗读这个例句"
      aria-label="朗读这个例句"
      onClick={() => void speakOrPlay(example.replace(regex, word))}
    >
      听例句
    </button>
  ) : null
  const caption = source ? (
    <span className={tagged ? 'example-source sample' : 'example-source'}>
      {tagged ? source : `真题原句 · ${source}`}
    </span>
  ) : null
  if (!reveal) {
    return (
      <>
        <p className="example-line">{example.replace(regex, '______')}</p>
        {cn ? <p className="example-line-cn">{cn}</p> : null}
        {caption}
        {speakButton}
      </>
    )
  }

  const parts = example.split(regex)
  return (
    <>
      <p className="example-line">
        {parts.map((part, index) =>
          part.toLowerCase() === word.toLowerCase() ? <mark key={index}>{part}</mark> : <span key={index}>{part}</span>,
        )}
      </p>
      {cn ? <p className="example-line-cn">{cn}</p> : null}
      {caption}
      {speakButton}
    </>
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
  const letters = chars.filter((char) => /[a-z]/i.test(char)).length
  const wrapRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(0)

  // 一行放下为准：长词自动收字号，宁可小一点，也不要折成两行把基线打断。
  // 量的是外层容器的宽度 —— 这一行本身是 max-content，量自己会越量越小。
  useEffect(() => {
    const el = wrapRef.current
    const host = el?.parentElement ?? el
    if (!host) return
    const fit = () => {
      const width = host.clientWidth
      if (!width || !letters) return
      const next = Math.floor((width - 2 * letters) / (0.96 * letters))
      setSize(Math.min(52, Math.max(18, next)))
    }
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(host)
    return () => observer.disconnect()
  }, [letters])

  return (
    <div
      ref={wrapRef}
      className={`spell-slots${shake ? ' shake' : ''}`}
      key={shake}
      style={size ? { fontSize: `${size}px` } : undefined}
      aria-label={`单词共 ${letters} 个字母`}
    >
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
            className={`spell-slot${letter ? ' filled' : ' pending'}${isCurrent ? ' current' : ''}`}
          >
            {letter}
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
  const [quota, setQuota] = useState<WordSessionQuota | null>(null)

  const [typed, setTyped] = useState('')
  const [errors, setErrors] = useState(0)
  const [hinted, setHinted] = useState(false)
  const [locked, setLocked] = useState(0)
  const [revealedAnswer, setRevealedAnswer] = useState(false)
  const [shake, setShake] = useState(0)
  const [feedback, setFeedback] = useState('')
  // 刚评完这一张时，阶梯标签要立刻反映服务端算出的新箱位（否则会一直停在进入时的阶数）
  const [reviewedBox, setReviewedBox] = useState<number | null>(null)
  const [recallRevealed, setRecallRevealed] = useState(false)
  // 口音跟着全站设置走：这里改了存 localStorage，与单词页、词典页共用同一个键。
  const [accent, setAccentState] = useState<Accent>(getAccent())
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
  // 输入法合成期间先别吃字符：合成中的字母只是候选，提交之后才算（见 onCompositionEnd）。
  const composing = useRef(false)
  const composeEndAt = useRef(0)

  useEffect(() => {
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const current = items?.[index] ?? null
  const isDone = Boolean(items && index >= items.length)
  const headword = current?.headword ?? ''

  const load = useCallback(
    (preserveStats = false) => {
      setLoading(true)
      setError(null)
      api.words
        .session('cet6', deck, undefined, book)
        .then((result) => {
          setItems(result.items)
          setCounts({ due: result.dueCount, new: result.newCount })
          setQuota(result.quota ?? null)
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
    setReviewedBox(null)
    reviewSent.current = false
    startedAt.current = Date.now()
    if (mode === 'spell') {
      const timer = window.setTimeout(() => focusSpellInput(), 80)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [index, mode, current?.id])

  // 「听例句」走系统合成，第一次出声要先把语音服务拉起来（实测多约 170ms）。
  // 卡片一出现就空念一句（音量 0）把这笔付掉，点按钮时才不用等引擎热身。
  useEffect(() => {
    if (speechAvailable()) primeSpeech()
  }, [])

  // 预取录音：当前词和后面两个词先拉进浏览器缓存，点播放时只剩一次 play()
  useEffect(() => {
    if (!items?.length) return
    for (let offset = 0; offset < 3; offset += 1) {
      const next = items[(index + offset) % items.length]
      if (next?.headword) prefetchWordAudio(next.headword)
    }
  }, [index, items])

  useEffect(() => {
    if (!soundOn || mode !== 'recall' || !current) return
    const timer = window.setTimeout(() => {
      if (speechAvailable()) void speakOrPlay(current.headword)
    }, 260)
    return () => window.clearTimeout(timer)
    // 播报只需要在换词时触发：依赖 id 而不是整个 current 对象
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, mode, soundOn])

  // 换口音：存设置，并立刻用新口音把当前这个词念一遍 —— 光切换不听，等于没切。
  // 有录音的词放的是录音（录音只有一种口音），没录音才走系统语音，所以切完没差别是正常的。
  const chooseAccent = (next: Accent) => {
    setAccentState(next)
    setAccent(next)
    // 录音只有一种口音，所以试听刻意走系统语音：点一下就该听见差别。
    if (soundOn && current && speechAvailable()) void speak(current.headword, next)
  }

  const toggleSound = () => {
    setSoundOn((value) => {
      const next = !value
      writeSetting('es:sound', next ? 'on' : 'off')
      if (next) {
        primeSound()
        playKeySound('key')
      } else if (speechAvailable()) {
        stopSpeaking()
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
        if (speechAvailable()) void speakOrPlay(current.headword)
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
      const review = await api.words.review(current.id, {
        result,
        mode,
        errors: errorCount,
        durationMs: Math.min(10 * 60 * 1000, Date.now() - startedAt.current),
      })
      reviewSent.current = true
      setReviewedBox(review.box)
      setCompleted(result)
      setStats((previous) => ({ ...previous, [result]: previous[result] + 1 }))
      if (soundOn) {
        playKeySound('done')
        window.setTimeout(() => {
          if (speechAvailable()) void speakOrPlay(current.headword)
        }, 160)
      }
      if (mode === 'spell') window.setTimeout(() => focusSpellInput(), 0)
      // 艾宾浩斯阶梯：间隔由服务端按箱位给出，这里只负责把它说成人话。
      // recall 是服务端对回忆耗时的判定：快答多升一阶、慢答这一阶不升，措辞要跟得上。
      const dueIn = Math.max(0, new Date(review.dueAt).getTime() - Date.now())
      const nextLabel = `下次复习：${describeInterval(dueIn)}`
      setFeedback(
        result === 'known'
          ? review.recall === 'fast'
            ? `答得很快，这一阶还额外跳了一步。${nextLabel}`
            : review.recall === 'slow'
              ? `答对了，但想得久了些，这一阶先不升。${nextLabel}`
              : `很好，一次通过。${nextLabel}`
          : result === 'fuzzy'
            ? `这次有提示或错误，这一阶不升。${nextLabel}`
            : `先看会，${describeInterval(dueIn)}再见到它。`,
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
    const step = typeLetter(headword, typed, letter)
    if (!step.expected) return
    if (step.ok) {
      if (soundOn) playKeySound('key')
      setTyped(step.typed)
      if (step.done) finishSpell(step.typed, errors, hinted)
      return
    }
    if (soundOn) playKeySound('error')
    const nextErrors = errors + 1
    setErrors(nextErrors)
    setShake((value) => value + 1)
    setFeedback(`这个字母不对，再试一次${nextErrors >= 3 ? '；已给一个提示' : ''}`)
    if (nextErrors >= 3 && !hinted) {
      const hint = hintLetter(headword, typed)
      if (hint.expected) {
        setTyped(hint.typed)
        setHinted(true)
        setLocked(hint.typed.length)
        if (hint.done) finishSpell(hint.typed, nextErrors, true)
      }
    }
  }

  const handleHint = () => {
    if (!current || completed || mode !== 'spell') return
    if (soundOn) playKeySound('key')
    const hint = hintLetter(headword, typed)
    if (!hint.expected) return
    setTyped(hint.typed)
    setHinted(true)
    setLocked(hint.typed.length)
    setFeedback(`提示：下一个字母是 ${hint.expected.toUpperCase()}`)
    if (hint.done) finishSpell(hint.typed, errors, true)
  }

  const handleBackspace = () => {
    if (!current || completed || mode !== 'spell') return
    const next = backspace(headword, typed, locked)
    if (next === typed) return
    if (soundOn) playKeySound('key')
    setTyped(next)
  }

  const revealSpelling = () => {
    if (!current || completed) return
    if (soundOn) playKeySound('key')
    setTyped(headword)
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

  /** 一次收到一串字符（粘贴、输入法提交、安卓键盘）：逐字对齐，声音与错误照常算。 */
  const applyText = (text: string) => {
    if (!current || completed || mode !== 'spell' || revealedAnswer) return
    const chars = Array.from(text).filter((char) => /[a-z]/i.test(char))
    if (chars.length === 0) return
    if (chars.length === 1) {
      // 单个字符走正常逻辑：有键声、有错误计数、有抖动。
      handleLetter(chars[0])
      return
    }
    const step = typeText(headword, typed, chars.join(''))
    if (step.typed !== typed) {
      if (soundOn) playKeySound('key')
      setTyped(step.typed)
    }
    if (step.mismatch !== null) {
      if (soundOn) playKeySound('error')
      const nextErrors = errors + 1
      setErrors(nextErrors)
      setShake((value) => value + 1)
      setFeedback(`整段输入里有一处对不上，从「${step.typed.length + 1}」位继续。`)
      return
    }
    if (step.done) finishSpell(step.typed, errors, hinted)
  }

  const onInput = (event: React.FormEvent<HTMLInputElement>) => {
    const target = event.currentTarget
    const value = target.value
    target.value = ''
    if (!value) return
    // 合成中间态（isComposing）只是候选，别急着吃；真提交由 onCompositionEnd 或
    // 随后的那次普通 input 事件处理（有的输入法/输入框只给 input，不给 compositionend）。
    if ((event.nativeEvent as InputEvent).isComposing) return
    composing.current = false
    if (Date.now() - composeEndAt.current < 60) return
    applyText(value)
  }

  const onCompositionStart = () => {
    composing.current = true
  }

  const onCompositionEnd = (event: React.CompositionEvent<HTMLInputElement>) => {
    composing.current = false
    event.currentTarget.value = ''
    const data = event.data ?? ''
    // 没有 data 的输入法：交给紧随其后的 input 事件，别在这里吞掉。
    if (!data) return
    composeEndAt.current = Date.now()
    applyText(data)
  }

  const onSpellKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // 输入法合成中的按键不要拦：让候选框正常工作，提交后由 onCompositionEnd 统一处理。
    if (event.nativeEvent.isComposing || composing.current) return
    if (event.altKey && event.key.toLowerCase() === 'r') {
      event.preventDefault()
      if (completed && speechAvailable()) void speakOrPlay(current?.headword || '')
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
    // 字母在 keydown 里就吃掉：比等 input 事件快一帧，也保证每次按键都有声音。
    if (!event.metaKey && !event.ctrlKey && /^[a-z]$/i.test(event.key)) {
      event.preventDefault()
      handleLetter(event.key)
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
          <span className="session-count">
            {index + 1} / {items.length}
          </span>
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
        <span style={{ width: `${(index + (completed ? 1 : 0)) / items.length * 100}%` }} />
      </div>
      {quota ? (
        <p className="session-quota">
          今日已复习 {quota.reviewed} / {quota.cap} 词
          {quota.deferred > 0 ? ` · 还有 ${quota.deferred} 个到期词排到明天` : ''}
          {quota.remaining === 0 ? ' · 今天的复习额度用完了，明天接着来' : ''}
        </p>
      ) : null}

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
                      : 'CORE'}
              {/* 手机上不摆这两段：模式已经由上面的 tab 说清楚了 */}
              <span className="study-eyebrow-mode"> · {mode === 'spell' ? 'SPELL' : 'RECALL'}</span>
            </span>
            <div className="study-word-meta">
              {current?.pos ? <span className="word-pos">{current.pos}</span> : null}
              {current?.phonetic ? (
                <span className="study-phonetic">{phoneticLabel(current.phonetic)}</span>
              ) : null}
              {current?.isNew && reviewedBox === null ? (
                <Tag tone="warm">新词</Tag>
              ) : current ? (
                <Tag>第 {(reviewedBox ?? current.box) + 1} 阶</Tag>
              ) : null}
            </div>
          </div>
          <div className="study-audio">
            <div className="accent-switch compact" role="group" aria-label="单词发音口音">
              <button
                type="button"
                className={accent === 'us' ? 'active' : ''}
                onClick={() => chooseAccent('us')}
                aria-pressed={accent === 'us'}
                title="美音：点喇叭试听；没有录音的词用系统美音"
              >
                美
              </button>
              <button
                type="button"
                className={accent === 'uk' ? 'active' : ''}
                onClick={() => chooseAccent('uk')}
                aria-pressed={accent === 'uk'}
                title="英音：点喇叭试听；没有录音的词用系统英音"
              >
                英
              </button>
            </div>
            {current ? <WordSpeaker word={current.headword} /> : null}
          </div>
        </div>

        {mode === 'spell' ? (
          <div className={`spell-study${completed ? ' is-revealed' : ''}`}>
            <div className="spell-prompt">
              <p className="study-meaning">{current.meaningCn}</p>
              {completed ? null : <p className="study-submeaning">把中文对应的英文敲出来。</p>}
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
                source={current.exampleSource}
                cn={current.exampleCn}
              />
            </div>

            {completed ? (
              <div className="revealed-word">
                <span className="eyebrow">THE WORD</span>
                <h1>{current.headword}</h1>
              </div>
            ) : (
              <div className="spell-answer">
                <span className="eyebrow spell-answer-label">SPELL IT</span>
                <div className="spell-slots-wrap" onClick={() => inputRef.current?.focus()}>
                  <SpellSlots
                    word={current.headword}
                    typed={typed}
                    shake={shake}
                    active={!revealedAnswer}
                  />
                </div>
                {/* 主行两个按钮决定「这一题怎么办」；提示、看词、屏幕键盘降一级，常驻在下面一行 */}
                <div className="spell-actions">
                  <button className="btn btn-primary" onClick={revealSpelling} disabled={Boolean(completed)}>
                    <IconEye /> 查看答案
                  </button>
                  <button className="btn btn-ghost" onClick={skipWord} disabled={Boolean(completed)}>
                    <IconClose /> 跳过
                  </button>
                  <div className="spell-aids">
                    <button className="btn btn-ghost small" onClick={handleHint} disabled={Boolean(completed)}>
                      提示一个字母
                    </button>
                    <button
                      className={`btn btn-ghost small${visualWord ? ' active-toggle' : ''}`}
                      onClick={() => setVisualWord((value) => !value)}
                      disabled={Boolean(completed)}
                    >
                      {visualWord ? '隐藏单词' : '看词拼写'}
                    </button>
                    <button className="btn btn-ghost small keypad-toggle" onClick={() => setShowKeypad((value) => !value)}>
                      {showKeypad ? '收起屏幕键盘' : '屏幕键盘'}
                    </button>
                  </div>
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
              </div>
            )}
            <input
              ref={inputRef}
              className="spell-capture"
              aria-label="输入单词拼写"
              inputMode="text"
              lang="en"
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              defaultValue=""
              onInput={onInput}
              onKeyDown={onSpellKeyDown}
              onCompositionStart={onCompositionStart}
              onCompositionEnd={onCompositionEnd}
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
                  source={current.exampleSource}
                  cn={current.exampleCn}
                />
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
          {`一次通过率 ${accuracy}% · 已过 ${stats.known + stats.fuzzy + stats.unknown} / ${items.length}`}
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
