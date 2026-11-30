import { useEffect, useRef, useState } from 'react'
import { IconClock } from '../Icons'

export function formatClock(seconds: number): string {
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
export function PracticeTimer({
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
  // 「用时」是从 startedAt 起算的墙钟差：隔夜续做会显示 15:39:50，
  // 学生看到会当成 bug。超过本轮标称时长就改口叫「距开始」，并写明口径。
  const overrun = !countdown && elapsedSeconds > durationMin * 60

  useEffect(() => {
    if (expired) expireRef.current()
  }, [expired])

  return (
    <span
      title={
        overrun
          ? `距开始：按打开这套卷的时间算，中途离开、隔夜都算在内；本轮标称 ${durationMin} 分钟`
          : countdown
            ? `本轮限时 ${durationMin} 分钟`
            : undefined
      }
      className={`practice-timer${countdown && timerSeconds < 300 ? ' warning' : ''}`}>
      <IconClock />
      {expired
        ? '时间到'
        : `${countdown ? '剩余' : overrun ? '距开始' : '用时'} ${formatClock(timerSeconds)}`}
    </span>
  )
}
