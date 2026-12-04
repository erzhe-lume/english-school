import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import type { ToastTone } from '../../toast'
import type { LookupEntry } from '../../../shared/types'

/** 查词卡片的完整状态（加载中、失败、加入生词本中都在这里）。 */
export interface LookupState {
  raw: string
  entry: LookupEntry | null
  context: string
  loading: boolean
  error: string | null
  adding: boolean
}

export interface LookedUpWord {
  raw: string
  context: string
}

export interface SentenceLookup {
  en: string
  zh: string
}

export type Notify = (message: string, tone?: ToastTone) => void

interface Options {
  /** 当前题目 id：加入生词本时一并记下来源题目。 */
  questionId: number | null
  notify: Notify
}

/**
 * 查词 / 句译 / 拖动这三件事的全部状态。
 *
 * 抽出来的理由：它们和「作答」没有关系，但原先占着 PracticePage 里 5 个 state、4 个
 * ref、约 160 行代码，任何一次作答相关的改动都要在这一堆里穿行。
 */
export function useLookupPanel({ questionId, notify }: Options) {
  const [lookup, setLookup] = useState<LookupState | null>(null)
  // 本篇查过的词：正文里点一下、回头想再看一遍时不用重新找位置。
  const [lookedUp, setLookedUp] = useState<LookedUpWord[]>([])
  const [sentenceLookup, setSentenceLookup] = useState<SentenceLookup | null>(null)
  const [lookupPos, setLookupPos] = useState<{ x: number; y: number } | null>(null)
  const [draggingLookup, setDraggingLookup] = useState(false)
  // 正文区能不能滚：能滚的时候手势归它，不能滚的时候手势归卡片（拖动）。
  // 浏览器是按「手势起点元素的 touch-action」给手势定性的，所以这个结论要落到内联样式上。
  const [lookupBodyScrollable, setLookupBodyScrollable] = useState(false)

  const lookupRef = useRef<HTMLDivElement>(null)
  const lookupDrag = useRef<{ pointerId: number; offsetX: number; offsetY: number } | null>(null)
  const lookupDragMoved = useRef(false)
  const lookupDragEndedAt = useRef(0)

  useEffect(() => {
    const body = lookupRef.current?.querySelector('.lookup-body')
    setLookupBodyScrollable(Boolean(body && body.scrollHeight > body.clientHeight + 2))
  }, [lookup?.entry, lookup?.loading, lookup?.error, sentenceLookup])

  const openLookup = useCallback((raw: string, context: string) => {
    setSentenceLookup(null)
    setLookup({ raw, entry: null, context, loading: true, error: null, adding: false })
    setLookedUp((list) => {
      const key = raw.toLowerCase()
      if (list.some((item) => item.raw.toLowerCase() === key)) return list
      return [...list, { raw, context }].slice(-24)
    })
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
  }, [])

  const closeLookup = useCallback(() => setLookup(null), [])

  const showSentence = useCallback((en: string, zh: string) => {
    setLookup(null)
    setSentenceLookup({ en, zh })
  }, [])

  const closeSentence = useCallback(() => setSentenceLookup(null), [])

  /** 换小节 / 换作答时把这一篇临时收着的词清掉。 */
  const resetLookup = () => {
    setLookup(null)
    setLookedUp([])
    setSentenceLookup(null)
  }

  const startLookupDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    // 只放开关闭按钮与真正的输入控件；喇叭按钮也允许起拖 ——
    // 拖动之后那一下 click 会被 lookupDragEndedAt 吞掉，不会误触播放。
    if (target.closest('a, input, textarea, .icon-button')) return
    // 内容区自己还能滚的时候，让手势去滚它 —— 卡片只在「按在空白/标题上」时才跟着走。
    const body = target.closest('.lookup-body')
    if (body && body.scrollHeight > body.clientHeight + 2) return
    if (lookupDrag.current) return
    const panel = lookupRef.current
    if (!panel) return
    // 进场动画还在演的时候抓起来拖：动画会压住内联 transform，先把动画停掉。
    panel.style.animation = 'none'
    const rect = panel.getBoundingClientRect()
    const pointerId = event.pointerId
    const previousSelect = document.body.style.userSelect
    // 先把卡片夹回视口：上次拖到边缘、这次内容更长的卡片，起点可能已经在屏幕外。
    const startX = Math.min(Math.max(8, window.innerWidth - rect.width - 8), Math.max(8, rect.left))
    const startY = Math.min(Math.max(8, window.innerHeight - rect.height - 8), Math.max(8, rect.top))
    setLookupPos({ x: startX, y: startY })
    lookupDragMoved.current = false
    lookupDrag.current = {
      pointerId,
      offsetX: event.clientX - startX,
      offsetY: event.clientY - startY,
    }
    setDraggingLookup(true)
    event.preventDefault()
    // 抓住指针：手指划出卡片边界之后 pointermove 仍然回到这张卡片，不会中途丢手势。
    try {
      panel.setPointerCapture(pointerId)
    } catch {
      /* Safari 少数情况下会拒绝，丢了也无妨 —— window 上的监听还在 */
    }
    document.body.style.userSelect = 'none'

    const finish = (cancel = false) => {
      if (lookupDrag.current?.pointerId !== pointerId) return
      lookupDrag.current = null
      setDraggingLookup(false)
      document.body.style.userSelect = previousSelect
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      if (frame) {
        cancelAnimationFrame(frame)
        frame = 0
      }
      setLookupPos((previous) =>
        previous && previous.x === dragPoint.x && previous.y === dragPoint.y ? previous : dragPoint,
      )
      // React 在离散事件里提交完这一次更新之后才轮到 rAF：那时 left/top 已经是终点，
      // 清掉 transform 不会闪回旧位置。
      requestAnimationFrame(() => {
        const node = lookupRef.current
        if (node) node.style.transform = ''
      })
      try {
        panel.releasePointerCapture(pointerId)
      } catch {
        /* 已经自动释放 */
      }
      if (!cancel && lookupDragMoved.current) {
        lookupDragEndedAt.current = Date.now()
      }
      lookupDragMoved.current = false
    }

    // 拖动期间不碰 state：每个 pointermove 都 setLookupPos 会把整棵练习页重渲一遍，
    // iPad 上表现就是「卡片跟着手指走，但一顿一顿的」。这里只写 transform，
    // 抬手时再把最终坐标交给 React；尺寸在按下时量一次就够（拖动不会改宽高）。
    const panelWidth = rect.width
    const panelHeight = rect.height
    let dragPoint = { x: startX, y: startY }
    let frame = 0
    const applyFrame = () => {
      frame = 0
      const node = lookupRef.current
      if (!node) return
      node.style.transform = `translate3d(${dragPoint.x - startX}px, ${dragPoint.y - startY}px, 0)`
    }
    const onMove = (native: PointerEvent) => {
      if (!lookupDrag.current || native.pointerId !== pointerId) return
      native.preventDefault()
      lookupDragMoved.current = true
      const maxX = Math.max(8, window.innerWidth - panelWidth - 8)
      const maxY = Math.max(8, window.innerHeight - panelHeight - 8)
      dragPoint = {
        x: Math.min(maxX, Math.max(8, native.clientX - lookupDrag.current.offsetX)),
        y: Math.min(maxY, Math.max(8, native.clientY - lookupDrag.current.offsetY)),
      }
      if (!frame) frame = requestAnimationFrame(applyFrame)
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

  const addLookup = async () => {
    if (!lookup?.entry || lookup.adding || lookup.entry.inNotebook) return
    setLookup({ ...lookup, adding: true })
    try {
      await api.notebook.add({
        headword: lookup.entry.headword,
        form: lookup.raw,
        contextEn: lookup.context,
        questionId,
      })
      setLookup(null)
      notify(`已把 ${lookup.entry.headword} 放进生词本`, 'success')
    } catch (err) {
      setLookup({ ...lookup, adding: false })
      notify(err instanceof Error ? err.message : '加入生词本失败', 'error')
    }
  }

  return {
    lookup,
    lookedUp,
    lookupDragEndedAt,
    sentenceLookup,
    lookupPos,
    draggingLookup,
    lookupBodyScrollable,
    lookupRef,
    openLookup,
    closeLookup,
    showSentence,
    closeSentence,
    resetLookup,
    startLookupDrag,
    addLookup,
  }
}
