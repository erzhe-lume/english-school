import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { api } from '../api'
import { watchDeviceMode, type DeviceMode } from '../lib/device'
import { clampPoint, strokeNear } from '../lib/pen-geometry'
import type { AnnotationDoc, AnnotationTargetType, Stroke } from '../../shared/types'
import {
  IconEraser,
  IconHighlighter,
  IconPen,
  IconRedo,
  IconTrash,
  IconUndo,
} from './Icons'

type Tool = 'pen' | 'highlighter' | 'eraser'
type SaveStatus = 'idle' | 'loading' | 'saving' | 'saved' | 'offline'
type PenColorMode = 'vermilion' | 'ink'

const PEN_WIDTHS = [2, 3, 5] as const
const PEN_WIDTH_LABELS: Record<number, string> = { 2: '细', 3: '中', 5: '粗' }

const TOOL_META: Record<Exclude<Tool, 'eraser'>, { color: string; width: number }> = {
  pen: { color: '#b4432f', width: 2.4 },
  highlighter: { color: '#c08a2e', width: 16 },
}

function readPenColor(): PenColorMode {
  try {
    return localStorage.getItem('es:penColor') === 'ink' ? 'ink' : 'vermilion'
  } catch {
    return 'vermilion'
  }
}

function readPenWidth(): number {
  try {
    const stored = Number(localStorage.getItem('es:penWidth'))
    return PEN_WIDTHS.includes(stored as (typeof PEN_WIDTHS)[number]) ? stored : 2
  } catch {
    return 2
  }
}

function penColorValue(mode: PenColorMode): string {
  if (mode === 'ink') {
    return document.documentElement.dataset.theme === 'night' ? '#e6ddce' : '#1e1b17'
  }
  return '#b4432f'
}

interface PenStyleState {
  colorMode: PenColorMode
  width: number
}

let penStyleState: PenStyleState = {
  colorMode: readPenColor(),
  width: readPenWidth(),
}
const penStyleListeners = new Set<() => void>()

function subscribePenStyle(listener: () => void) {
  penStyleListeners.add(listener)
  return () => {
    penStyleListeners.delete(listener)
  }
}

function getPenStyle(): PenStyleState {
  return penStyleState
}

function updatePenStyle(next: Partial<PenStyleState>) {
  penStyleState = { ...penStyleState, ...next }
  if (next.colorMode) {
    try {
      localStorage.setItem('es:penColor', next.colorMode)
    } catch {
      // The current session still uses the new choice.
    }
  }
  if (next.width) {
    try {
      localStorage.setItem('es:penWidth', String(next.width))
    } catch {
      // The current session still uses the new choice.
    }
  }
  penStyleListeners.forEach((listener) => listener())
}


function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, width: number, height: number) {
  if (!stroke.points.length) return
  const points = stroke.points
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = stroke.tool === 'highlighter' ? 'rgba(192, 138, 46, 0.26)' : stroke.color
  ctx.fillStyle = stroke.tool === 'highlighter' ? 'rgba(192, 138, 46, 0.26)' : stroke.color
  ctx.lineWidth = stroke.tool === 'highlighter' ? Math.max(10, stroke.width) : Math.max(1.2, stroke.width)
  if (stroke.tool === 'highlighter') ctx.globalCompositeOperation = 'multiply'

  const pointAt = (point: number[]) => [point[0] * width, point[1] * height] as const

  if (points.length === 1) {
    const [x, y] = pointAt(points[0])
    ctx.beginPath()
    ctx.arc(x, y, ctx.lineWidth / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    return
  }

  ctx.beginPath()
  const [startX, startY] = pointAt(points[0])
  ctx.moveTo(startX, startY)
  for (let index = 1; index < points.length - 1; index += 1) {
    const [x, y] = pointAt(points[index])
    const [nextX, nextY] = pointAt(points[index + 1])
    ctx.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2)
  }
  const [lastX, lastY] = pointAt(points[points.length - 1])
  ctx.lineTo(lastX, lastY)
  ctx.stroke()
  ctx.restore()
}

// iPad Safari 对单张 canvas 的可分配像素有上限（约 1670 万），越过这条线就分不到显存，
// 之后每一笔都退化成软件光栅：笔迹延迟、发灰、甚至整张空白。长篇阅读在 1024 宽、DPR 2 下
// 是 1920×15252 ≈ 2900 万像素 —— 这正是「除了仔细阅读，其它几节写字都不流畅」的原因。
// 封顶 650 万像素（配 DPR 上限），画布尺寸一变大就等比降采样，笔迹仍在原位。
const MAX_BACKING_PIXELS = 6_500_000

function backingScale(width: number, height: number, dpr: number) {
  if (!width || !height) return dpr
  const byArea = Math.sqrt(MAX_BACKING_PIXELS / (width * height))
  return Math.max(0.5, Math.min(dpr, byArea))
}

function localKey(targetType: AnnotationTargetType, targetId: string) {
  return `es:annotation:${targetType}:${targetId}`
}

// 批注工具条被拖到的位置：只记绝对值，读的时候还要按视口再夹一次（横竖屏切换后
// 旧坐标可能已经落在屏幕外）。
const TOOLBAR_POS_KEY = 'es:penToolbar'

function readToolbarPos(): { x: number; y: number } | null {
  try {
    const raw = localStorage.getItem(TOOLBAR_POS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown }
    if (typeof parsed.x !== 'number' || typeof parsed.y !== 'number') return null
    return { x: parsed.x, y: parsed.y }
  } catch {
    return null
  }
}

interface StoredAnnotation {
  savedAt: number
  data: AnnotationDoc
}

export function PenCanvas({
  targetType,
  targetId,
  className = '',
  requireActivation = false,
  active: controlledActive,
  onActiveChange,
  showTrigger = true,
  children,
}: {
  targetType: AnnotationTargetType
  targetId: string
  className?: string
  requireActivation?: boolean
  active?: boolean
  onActiveChange?: (active: boolean) => void
  showTrigger?: boolean
  children: ReactNode
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const toolbarWrapRef = useRef<HTMLDivElement>(null)
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const strokesRef = useRef<Stroke[]>([])
  const liveRef = useRef<Stroke | null>(null)
  // 已经画到画布上的活笔画点数：抬手前只补新线段，不再每帧清空整张重画。
  const liveDrawnRef = useRef(0)
  const liveRectRef = useRef<DOMRect | null>(null)
  const undoRef = useRef<Stroke[][]>([])
  const redoRef = useRef<Stroke[][]>([])
  const [undoDepth, setUndoDepth] = useState(0)
  const [redoDepth, setRedoDepth] = useState(0)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [internalActive, setInternalActive] = useState(false)
  // 平板上默认让手指滚页、笔写字：手指落下去就画画的话，整页都滚不动（用户原话
  // 「后面页面往下滑这个没有跟着下来」）。要纯手指写字，工具条里有「手写」开关。
  const [device, setDevice] = useState<DeviceMode>('desktop')
  const [fingerDraw, setFingerDraw] = useState(false)
  // 工具条的自由位置：null = 用样式表里那个角落（平板右下 / 手机右下 / 桌面右上）。
  const [toolbarPos, setToolbarPos] = useState<{ x: number; y: number } | null>(() => readToolbarPos())
  const toolbarDragRef = useRef<{
    pointerId: number
    dx: number
    dy: number
    x: number
    y: number
    baseX: number
    baseY: number
    moved: boolean
  } | null>(null)
  const toolbarFrameRef = useRef(0)
  const touchTablet = device === 'tablet'
  const active = controlledActive ?? internalActive
  const changeActive = (next: boolean) => {
    if (controlledActive === undefined) setInternalActive(next)
    onActiveChange?.(next)
  }
  const [tool, setTool] = useState<Tool>('pen')
  const [status, setStatus] = useState<SaveStatus>('loading')
  const [hasLocal, setHasLocal] = useState(false)
  const { colorMode: penColorMode, width: penWidth } = useSyncExternalStore(
    subscribePenStyle,
    getPenStyle,
    getPenStyle,
  )
  const [penOptionsOpen, setPenOptionsOpen] = useState(false)
  const drawingRef = useRef<{
    pointerId: number
    eraser: boolean
    changed: boolean
    snapshot: Stroke[]
  } | null>(null)
  const rafRef = useRef(false)
  const saveTimerRef = useRef<number | null>(null)
  const suppressClickRef = useRef(false)
  // 手指点一下会留一个点，很难看；但「手指书写」又要支持拖动。折中：手指按下先记成
  // 待定点，位移超过阈值才真正起笔。笔（pointerType === 'pen'）仍然按下去就落墨。
  const pendingRef = useRef<{
    pointerId: number
    cx: number
    cy: number
    x: number
    y: number
    tool: Exclude<Tool, 'eraser'>
    meta: { color: string; width: number }
  } | null>(null)
  const key = useMemo(() => localKey(targetType, targetId), [targetType, targetId])

  useEffect(() => {
    if (!penOptionsOpen) return
    const closeOnOutside = (event: PointerEvent) => {
      if (!toolbarWrapRef.current?.contains(event.target as Node)) setPenOptionsOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPenOptionsOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [penOptionsOpen])

  useEffect(() => {
    if (!active) setPenOptionsOpen(false)
  }, [active])

  useEffect(() => watchDeviceMode(setDevice), [])

  // 平板：手指落下去先当滚动，只有笔才落墨；开了「手写」才让手指也画。
  const fingerDraws = !touchTablet || fingerDraw

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || !size.w || !size.h) return
    const dpr = backingScale(size.w, size.h, window.devicePixelRatio || 1)
    const pixelWidth = Math.max(1, Math.round(size.w * dpr))
    const pixelHeight = Math.max(1, Math.round(size.h * dpr))
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size.w, size.h)
    for (const stroke of strokesRef.current) drawStroke(ctx, stroke, size.w, size.h)
    if (liveRef.current) drawStroke(ctx, liveRef.current, size.w, size.h)
    liveDrawnRef.current = liveRef.current ? liveRef.current.points.length : 0
  }, [size])

  // 只补画活笔画末尾的新线段。荧光笔是 multiply + 半透明，重复叠同一段会变深，
  // 所以它仍然走整张重画；钢笔线宽 2–5px，增量画和整张重画肉眼没有差别。
  const paintLiveTail = useCallback(() => {
    const canvas = canvasRef.current
    const stroke = liveRef.current
    if (!canvas || !stroke || !size.w || !size.h) return
    const dpr = backingScale(size.w, size.h, window.devicePixelRatio || 1)
    const pixelWidth = Math.max(1, Math.round(size.w * dpr))
    const pixelHeight = Math.max(1, Math.round(size.h * dpr))
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      redraw()
      return
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const points = stroke.points
    const from = liveDrawnRef.current
    if (points.length <= from) return
    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = stroke.color
    ctx.fillStyle = stroke.color
    ctx.lineWidth = Math.max(1.2, stroke.width)
    if (from === 0) {
      const [x, y] = points[0]
      ctx.beginPath()
      ctx.arc(x * size.w, y * size.h, ctx.lineWidth / 2, 0, Math.PI * 2)
      ctx.fill()
      if (points.length === 1) {
        liveDrawnRef.current = 1
        ctx.restore()
        return
      }
    }
    const start = Math.max(1, from)
    const [sx, sy] = points[start - 1]
    ctx.beginPath()
    ctx.moveTo(sx * size.w, sy * size.h)
    // 和整张重画用同一套二次曲线：以相邻两点的中点为拐点、原顶点为控制点，
    // 抬手时不会出现「直线忽然变圆」的跳变。
    for (let index = start; index < points.length; index += 1) {
      const [cx, cy] = points[index - 1]
      const [px, py] = points[index]
      ctx.quadraticCurveTo(cx * size.w, cy * size.h, ((cx + px) / 2) * size.w, ((cy + py) / 2) * size.h)
    }
    ctx.stroke()
    ctx.restore()
    liveDrawnRef.current = points.length
  }, [redraw, size])

  const scheduleRedraw = useCallback(() => {
    if (rafRef.current) return
    rafRef.current = true
    requestAnimationFrame(() => {
      rafRef.current = false
      const live = liveRef.current
      if (live && live.tool === 'pen' && live.points.length > liveDrawnRef.current) {
        paintLiveTail()
        return
      }
      redraw()
    })
  }, [paintLiveTail, redraw])

  const applyStrokes = useCallback(
    (next: Stroke[]) => {
      strokesRef.current = next
      setStrokes(next)
      setHasLocal(next.length > 0)
      scheduleRedraw()
    },
    [scheduleRedraw],
  )

  // 用 ref 持有最新的 applyStrokes，加载 effect 就不必把 size 相关的依赖算进去，
  // 否则窗口一 resize（redraw→scheduleRedraw→applyStrokes 身份变化）就会重跑加载、
  // 清空笔画、清空撤销栈，还可能丢掉刚画的未保存内容。
  const applyStrokesRef = useRef(applyStrokes)
  useEffect(() => {
    applyStrokesRef.current = applyStrokes
  }, [applyStrokes])

  const pendingSaveRef = useRef<AnnotationDoc | null>(null)

  const scheduleSave = useCallback(
    (next: Stroke[]) => {
      const data: AnnotationDoc = {
        version: 1,
        size: { w: Math.max(1, Math.round(size.w)), h: Math.max(1, Math.round(size.h)) },
        strokes: next,
      }
      setHasLocal(next.length > 0)
      setStatus('saving')
      pendingSaveRef.current = data
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = window.setTimeout(() => {
        pendingSaveRef.current = null
        // localStorage 也放到防抖里：每落一笔就把整份文档 stringify 一次，
        // 笔画一多就是 O(n²) 的主线程开销（写的是同一个 key，早写没有额外价值）。
        try {
          const stored: StoredAnnotation = { savedAt: Date.now(), data }
          localStorage.setItem(key, JSON.stringify(stored))
        } catch {
          // 隐私模式可能拒绝写入；服务端同步不受影响。
        }
        api.annotations
          .save(targetType, targetId, data)
          .then(() => setStatus('saved'))
          .catch(() => setStatus('offline'))
      }, 650)
    },
    [key, size.h, size.w, targetId, targetType],
  )

  const pushUndo = useCallback((snapshot: Stroke[]) => {
    undoRef.current.push(snapshot)
    if (undoRef.current.length > 40) undoRef.current.shift()
    redoRef.current = []
    setUndoDepth(undoRef.current.length)
    setRedoDepth(0)
  }, [])

  const commit = useCallback(
    (next: Stroke[], record = true) => {
      if (record) pushUndo(strokesRef.current)
      applyStrokes(next)
      scheduleSave(next)
    },
    [applyStrokes, pushUndo, scheduleSave],
  )

  useEffect(() => {
    strokesRef.current = strokes
    scheduleRedraw()
  }, [strokes, scheduleRedraw])

  useEffect(() => {
    const element = wrapRef.current
    if (!element) return
    const update = () => {
      const width = Math.max(1, element.clientWidth)
      const height = Math.max(1, element.scrollHeight)
      setSize((current) =>
        current.w === width && current.h === height ? current : { w: width, h: height },
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let alive = true
    // 这里不要提前把 applyStrokes 取出来：它是闭包，闭包里带着当时的 size。
    // 服务端响应回来时窗口可能已经 resize 过，必须用调用当下的最新版本。
    undoRef.current = []
    redoRef.current = []
    setUndoDepth(0)
    setRedoDepth(0)
    applyStrokesRef.current([])
    setStatus('loading')

    let local: StoredAnnotation | null = null
    try {
      const raw = localStorage.getItem(key)
      if (raw) local = JSON.parse(raw) as StoredAnnotation
    } catch {
      local = null
    }
    if (local?.data?.version === 1 && Array.isArray(local.data.strokes)) {
      applyStrokesRef.current(local.data.strokes)
      setStatus('saved')
    }

    api.annotations
      .get(targetType, targetId)
      .then((response) => {
        if (!alive) return
        const serverTime = response.updatedAt ? Date.parse(response.updatedAt) : 0
        if (response.data && (!local || serverTime > local.savedAt)) {
          applyStrokesRef.current(response.data.strokes)
          try {
            localStorage.setItem(key, JSON.stringify({ savedAt: serverTime, data: response.data }))
          } catch {
            // ignore
          }
          setStatus('saved')
        } else if (local?.data && (!response.data || local.savedAt > serverTime)) {
          api.annotations
            .save(targetType, targetId, local.data)
            .then(() => setStatus('saved'))
            .catch(() => setStatus('offline'))
        } else {
          setStatus('saved')
        }
      })
      .catch(() => {
        if (alive) setStatus(local ? 'offline' : 'idle')
      })

    return () => {
      alive = false
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
      // 切换批注目标或卸载时，把还在防抖窗口里的未保存笔画立刻补发一次，
      // 不然最后几笔只落在 localStorage，服务端会丢。
      const pending = pendingSaveRef.current
      pendingSaveRef.current = null
      if (pending) {
        try {
          const stored: StoredAnnotation = { savedAt: Date.now(), data: pending }
          localStorage.setItem(key, JSON.stringify(stored))
        } catch {
          // 同上：写不进去也不能挡服务端补发。
        }
        api.annotations.save(targetType, targetId, pending).catch(() => undefined)
      }
    }
  }, [key, targetId, targetType])

  const pointFromClient = (clientX: number, clientY: number) => {
    const element = wrapRef.current
    if (!element) return null
    // 一次落笔一帧里会有 5–10 个合并事件，缓存矩形省掉反复读布局。
    const rect = liveRectRef.current ?? element.getBoundingClientRect()
    return clampPoint(clientX, clientY, rect)
  }

  const eraseAt = (x: number, y: number) => {
    const current = strokesRef.current
    const next = current.filter((stroke) => !strokeNear(stroke.points, x, y, size.w, size.h, 13))
    if (next.length === current.length) return
    if (drawingRef.current && !drawingRef.current.changed) {
      pushUndo(drawingRef.current.snapshot)
      drawingRef.current.changed = true
    }
    applyStrokes(next)
    scheduleSave(next)
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('[data-no-annotate]')) return
    if (!active && (requireActivation || event.pointerType !== 'pen')) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (active && !fingerDraws && event.pointerType !== 'pen') return
    liveRectRef.current = wrapRef.current?.getBoundingClientRect() ?? null
    const point = pointFromClient(event.clientX, event.clientY)
    if (!point) return

    event.preventDefault()
    event.stopPropagation()
    suppressClickRef.current = true
    wrapRef.current?.setPointerCapture(event.pointerId)

    if (tool === 'eraser') {
      drawingRef.current = {
        pointerId: event.pointerId,
        eraser: true,
        changed: false,
        snapshot: strokesRef.current,
      }
      eraseAt(point.x, point.y)
      return
    }

    const meta =
      tool === 'pen'
        ? { color: penColorValue(penColorMode), width: penWidth }
        : TOOL_META[tool]
    if (event.pointerType !== 'pen') {
      // 手指先挂起：pointerup 之前没有位移，就当它是一次「点」，什么也不画。
      pendingRef.current = {
        pointerId: event.pointerId,
        cx: event.clientX,
        cy: event.clientY,
        x: point.x,
        y: point.y,
        tool,
        meta,
      }
      return
    }
    const stroke: Stroke = {
      id: `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool,
      color: meta.color,
      width: meta.width,
      points: [[point.x, point.y]],
    }
    liveRef.current = stroke
    liveDrawnRef.current = 0
    drawingRef.current = {
      pointerId: event.pointerId,
      eraser: false,
      changed: true,
      snapshot: strokesRef.current,
    }
    scheduleRedraw()
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pending = pendingRef.current
    if (pending && pending.pointerId === event.pointerId) {
      const moved = pointFromClient(event.clientX, event.clientY)
      if (!moved) return
      // 阈值按屏幕像素比：pointFromClient 给的是归一化坐标，直接比 4 等于「4 个页面宽」。
      if (Math.hypot(event.clientX - pending.cx, event.clientY - pending.cy) < 4) return
      // 越过阈值：从按下那一点补一笔，手感上等于「按下即起笔」。
      pendingRef.current = null
      const stroke: Stroke = {
        id: `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool: pending.tool,
        color: pending.meta.color,
        width: pending.meta.width,
        points: [[pending.x, pending.y]],
      }
      liveRef.current = stroke
      liveDrawnRef.current = 0
      drawingRef.current = {
        pointerId: event.pointerId,
        eraser: false,
        changed: true,
        snapshot: strokesRef.current,
      }
      event.preventDefault()
      event.stopPropagation()
      stroke.points.push([moved.x, moved.y])
      scheduleRedraw()
      return
    }
    const drawing = drawingRef.current
    if (!drawing || drawing.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    const native = event.nativeEvent
    const events =
      typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [native]
    for (const item of events) {
      const point = pointFromClient(item.clientX, item.clientY)
      if (!point) continue
      if (drawing.eraser) {
        eraseAt(point.x, point.y)
      } else if (liveRef.current) {
        liveRef.current.points.push([point.x, point.y])
      }
    }
    scheduleRedraw()
  }

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pendingRef.current?.pointerId === event.pointerId) {
      // 挂起的这一下从没越过阈值 —— 当作点按，丢弃，不落墨、不触发保存。
      pendingRef.current = null
      if (wrapRef.current?.hasPointerCapture(event.pointerId)) {
        wrapRef.current.releasePointerCapture(event.pointerId)
      }
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 120)
      return
    }
    const drawing = drawingRef.current
    if (!drawing || drawing.pointerId !== event.pointerId) return
    if (!drawing.eraser && liveRef.current) {
      const stroke = liveRef.current
      liveRef.current = null
      liveDrawnRef.current = 0
      commit([...strokesRef.current, stroke])
    }
    drawingRef.current = null
    if (wrapRef.current?.hasPointerCapture(event.pointerId)) {
      wrapRef.current.releasePointerCapture(event.pointerId)
    }
    liveRectRef.current = null
    scheduleRedraw()
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 120)
  }

  /**
   * 手指手势切换。切成「滚动」时把按下中的那一笔一起作废 —— 手指还压在纸面上时
   * 改模式，松手前最后几个 move 仍然会走旧的 fingerDraw，补出一道短线，
   * 看上去就是「切了滚动，第一下还是出墨」。
   */
  const choosePenColor = (mode: PenColorMode) => {
    updatePenStyle({ colorMode: mode })
  }

  const switchFingerDraw = (next: boolean) => {
    if (!next) {
      pendingRef.current = null
      drawingRef.current = null
      liveRef.current = null
      liveDrawnRef.current = 0
      scheduleRedraw()
    }
    setFingerDraw(next)
  }

  const clampToolbar = (x: number, y: number) => {
    const el = toolbarWrapRef.current
    const width = el?.offsetWidth || 260
    const height = el?.offsetHeight || 48
    const maxX = Math.max(8, window.innerWidth - width - 8)
    const maxY = Math.max(8, window.innerHeight - height - 8)
    return { x: Math.min(maxX, Math.max(8, x)), y: Math.min(maxY, Math.max(8, y)) }
  }

  const startToolbarDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const target = event.target as HTMLElement
    const onGrip = Boolean(target.closest('.pen-toolbar-grip'))
    // 工具条上九成面积是按钮，按住按钮要能正常使用；只有左边那道把手和
    // 工具条自己的空白处可以起拖。
    if (!onGrip && target.closest('button, input, select, a')) return
    const wrap = toolbarWrapRef.current
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    toolbarDragRef.current = {
      pointerId: event.pointerId,
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top,
      x: rect.left,
      y: rect.top,
      baseX: rect.left,
      baseY: rect.top,
      moved: false,
    }
    try {
      wrap.setPointerCapture(event.pointerId)
    } catch {
      /* Safari 偶尔拒绝，window 上的兜底还在 */
    }
  }

  const moveToolbarDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = toolbarDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const next = clampToolbar(event.clientX - drag.dx, event.clientY - drag.dy)
    if (!drag.moved) {
      if (Math.hypot(next.x - drag.baseX, next.y - drag.baseY) < 4) return
      drag.moved = true
      toolbarWrapRef.current?.classList.add('is-dragging')
    }
    event.preventDefault()
    drag.x = next.x
    drag.y = next.y
    if (toolbarFrameRef.current) return
    toolbarFrameRef.current = requestAnimationFrame(() => {
      toolbarFrameRef.current = 0
      const wrap = toolbarWrapRef.current
      if (!wrap) return
      wrap.style.transform = `translate3d(${drag.x - drag.baseX}px, ${drag.y - drag.baseY}px, 0)`
    })
  }

  const endToolbarDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = toolbarDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    toolbarDragRef.current = null
    if (toolbarFrameRef.current) {
      cancelAnimationFrame(toolbarFrameRef.current)
      toolbarFrameRef.current = 0
    }
    const wrap = toolbarWrapRef.current
    if (!wrap) return
    wrap.classList.remove('is-dragging')
    if (!drag.moved) {
      wrap.style.transform = ''
      return
    }
    const final = clampToolbar(drag.x, drag.y)
    setToolbarPos(final)
    try {
      localStorage.setItem(TOOLBAR_POS_KEY, JSON.stringify(final))
    } catch {
      /* 存不下也不影响本次会话 */
    }
    requestAnimationFrame(() => {
      const node = toolbarWrapRef.current
      if (node) node.style.transform = ''
    })
  }

  const resetToolbarPos = () => {
    setToolbarPos(null)
    try {
      localStorage.removeItem(TOOLBAR_POS_KEY)
    } catch {
      /* 同上 */
    }
  }

  // 横竖屏切换后旧坐标可能落在屏幕外，进场和 resize 时各夹一次。
  useEffect(() => {
    if (!toolbarPos) return
    const reclamp = () => {
      const next = clampToolbar(toolbarPos.x, toolbarPos.y)
      if (next.x !== toolbarPos.x || next.y !== toolbarPos.y) setToolbarPos(next)
    }
    reclamp()
    window.addEventListener('resize', reclamp)
    return () => window.removeEventListener('resize', reclamp)
  }, [toolbarPos])

  const choosePenWidth = (width: number) => {
    updatePenStyle({ width })
  }

  const undo = () => {
    const previous = undoRef.current.pop()
    if (!previous) return
    redoRef.current.push(strokesRef.current)
    setUndoDepth(undoRef.current.length)
    setRedoDepth(redoRef.current.length)
    applyStrokes(previous)
    scheduleSave(previous)
  }

  const redo = () => {
    const next = redoRef.current.pop()
    if (!next) return
    undoRef.current.push(strokesRef.current)
    setUndoDepth(undoRef.current.length)
    setRedoDepth(redoRef.current.length)
    applyStrokes(next)
    scheduleSave(next)
  }

  const clear = () => {
    if (!strokesRef.current.length) return
    if (!window.confirm('清空这一块的批注？这个动作可以撤销。')) return
    commit([], true)
    setHasLocal(false)
  }

  const statusLabel =
    status === 'saving'
      ? '保存中…'
      : status === 'offline'
        ? '离线保存'
        : status === 'loading'
          ? '载入中…'
          : hasLocal
            ? '已保存'
            : ''

  return (
    <div
      ref={wrapRef}
      className={`pen-area${active ? ' is-annotating' : ''}${showTrigger ? '' : ' no-trigger'} ${className}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      onClickCapture={(event) => {
        const target = event.target as HTMLElement
        if (target.closest('[data-no-annotate]')) return
        if (active || suppressClickRef.current) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      style={{ touchAction: active ? (fingerDraws ? 'none' : 'pan-y') : undefined }}
    >
      <canvas ref={canvasRef} className="pen-canvas" aria-hidden="true" />
      {children}

      <div
        className="pen-toolbar-wrap"
        data-no-annotate
        ref={toolbarWrapRef}
        onPointerDown={startToolbarDrag}
        onPointerMove={moveToolbarDrag}
        onPointerUp={endToolbarDrag}
        onPointerCancel={endToolbarDrag}
        style={
          toolbarPos
            ? { left: toolbarPos.x, top: toolbarPos.y, right: 'auto', bottom: 'auto' }
            : undefined
        }
      >
        {/* 提示跟着工具条走：钉在纸面左上角会压住 PASSAGE 小标，而且滚走了就看不见。 */}
        {active ? <div className="pen-mode-hint">{touchTablet && !fingerDraw ? '批注中 · 手指滚动、笔书写' : '批注中 · 完成后可作答'}</div> : null}
        {active ? (
          <>
            <div className="pen-toolbar" role="toolbar" aria-label="批注工具">
              <button
                type="button"
                className="pen-toolbar-grip"
                aria-label="拖动工具条（双击复位）"
                title="按住拖动 · 双击复位"
                onDoubleClick={resetToolbarPos}
              >
                <span aria-hidden="true" />
              </button>
              <button
                className={`tool-button${tool === 'pen' ? ' active' : ''}`}
                onClick={() => setTool('pen')}
                aria-label="钢笔"
                title="钢笔"
              >
                <IconPen />
              </button>
              <button
                className={`tool-button highlight${tool === 'highlighter' ? ' active' : ''}`}
                onClick={() => setTool('highlighter')}
                aria-label="荧光笔"
                title="荧光笔"
              >
                <IconHighlighter />
              </button>
              <button
                className={`tool-button${tool === 'eraser' ? ' active' : ''}`}
                onClick={() => setTool('eraser')}
                aria-label="橡皮"
                title="橡皮"
              >
                <IconEraser />
              </button>
              <button
                type="button"
                className={`tool-button pen-style-trigger${penOptionsOpen ? ' active' : ''}`}
                onClick={() => setPenOptionsOpen((value) => !value)}
                aria-label="钢笔颜色和粗细"
                aria-expanded={penOptionsOpen}
                title="钢笔颜色和粗细"
              >
                <span
                  className="pen-style-swatch"
                  style={{
                    background: penColorValue(penColorMode),
                    width: `${6 + penWidth}px`,
                    height: `${6 + penWidth}px`,
                  }}
                />
              </button>
              {touchTablet ? (
                // 两个选项同时摆出来，当前那个是实心的。原来是一枚会翻转的按钮
                // （写着「滚动」时其实已经在滚动模式），用户点它想「切到滚动」，
                // 实际切到了手写 —— 于是「切了滚动还是出墨」。
                <div className="pen-mode-switch" role="group" aria-label="手指手势">
                  <button
                    type="button"
                    className={`pen-mode-option${fingerDraw ? '' : ' active'}`}
                    aria-pressed={!fingerDraw}
                    onPointerDown={(event) => {
                      // 用 pointerdown 而不是 click：写完一笔之后浏览器偶尔会把紧跟其后的
                      // click 吞掉（touch-action: none 的手势收尾）。
                      event.preventDefault()
                      event.stopPropagation()
                      switchFingerDraw(false)
                    }}
                    title="手指滚动页面，只有笔能写"
                  >
                    滚动
                  </button>
                  <button
                    type="button"
                    className={`pen-mode-option${fingerDraw ? ' active' : ''}`}
                    aria-pressed={fingerDraw}
                    onPointerDown={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      switchFingerDraw(true)
                    }}
                    title="手指也能写字"
                  >
                    手写
                  </button>
                </div>
              ) : null}
              <span className="tool-divider" />
              <button className="tool-button" onClick={undo} disabled={!undoDepth} aria-label="撤销" title="撤销">
                <IconUndo />
              </button>
              <button className="tool-button" onClick={redo} disabled={!redoDepth} aria-label="重做" title="重做">
                <IconRedo />
              </button>
              <button className="tool-button danger" onClick={clear} disabled={!strokes.length} aria-label="清空批注" title="清空">
                <IconTrash />
              </button>
              <span className="toolbar-status">{statusLabel}</span>
              <button className="tool-done" onClick={() => changeActive(false)}>
                完成
              </button>
            </div>
            {penOptionsOpen ? (
              <div className="pen-options" role="group" aria-label="钢笔颜色和粗细">
                <div className="pen-option-row">
                  <span className="pen-option-label">颜色</span>
                  <div className="pen-option-group">
                    <button
                      type="button"
                      className={`pen-color-chip${penColorMode === 'vermilion' ? ' active' : ''}`}
                      onClick={() => choosePenColor('vermilion')}
                      aria-pressed={penColorMode === 'vermilion'}
                    >
                      <span className="pen-color-dot" style={{ background: '#b4432f' }} />
                      朱红
                    </button>
                    <button
                      type="button"
                      className={`pen-color-chip${penColorMode === 'ink' ? ' active' : ''}`}
                      onClick={() => choosePenColor('ink')}
                      aria-pressed={penColorMode === 'ink'}
                      title="随主题墨色"
                    >
                      <span
                        className="pen-color-dot"
                        style={{ background: penColorValue('ink') }}
                      />
                      墨色
                    </button>
                  </div>
                </div>
                <div className="pen-option-row">
                  <span className="pen-option-label">粗细</span>
                  <div className="pen-option-group">
                    {PEN_WIDTHS.map((value) => (
                      <button
                        type="button"
                        className={`pen-width-chip${penWidth === value ? ' active' : ''}`}
                        key={value}
                        onClick={() => choosePenWidth(value)}
                        aria-pressed={penWidth === value}
                        aria-label={`${PEN_WIDTH_LABELS[value]}笔`}
                        title={`${PEN_WIDTH_LABELS[value]}笔`}
                      >
                        <span
                          className="pen-width-line"
                          style={{ height: `${value}px` }}
                        />
                        {PEN_WIDTH_LABELS[value]}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="pen-options-note">只影响之后画下的钢笔。</p>
              </div>
            ) : null}
          </>
        ) : (
          showTrigger ? (
            <button className="pen-toggle" onClick={() => changeActive(true)} aria-pressed={false}>
              <IconPen />
              <span>批注</span>
              {strokes.length ? <em>{strokes.length}</em> : null}
            </button>
          ) : null
        )}
      </div>

    </div>
  )
}
