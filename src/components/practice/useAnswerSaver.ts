import { useCallback, useEffect, useRef, useState } from 'react'
import type { QuestionPractice } from '../../../shared/types'
import { api } from '../../api'
import type { ToastTone } from '../../toast'

export type SaveState = 'idle' | 'saving' | 'saved' | 'error'

/**
 * 客观题答案的自动保存。
 *
 * 三件事必须放在同一处，否则容易各写一份、各自漏一半：
 * 1. 按题去抖（同一题连点时只保留最后一次，不同题各走各的定时器）；
 * 2. 代数守卫（旧请求回来时不能把「已保存」盖到新状态上）；
 * 3. 卸载时清掉所有待发定时器，并让在途请求的结果失效。
 */
export function useAnswerSaver({
  attemptId,
  questionStart,
  show,
}: {
  attemptId: string
  questionStart: React.RefObject<number>
  show: (message: string, tone?: ToastTone) => void
}) {
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const timers = useRef(new Map<number, number>())
  // 每个待发答案留一份载荷：卸载时去抖来不及跑，就用 keepalive 请求补发，
  // 否则「点完选项马上切页/关标签」这一下答案就没了（objective 题没有别的兜底）。
  const payloads = useRef(new Map<number, { selected: string | null; uncertain: string | null; timeMs: number }>())
  const generation = useRef(0)

  useEffect(() => {
    const pending = timers.current
    const pendingPayloads = payloads.current
    const attempt = attemptId
    return () => {
      for (const [questionId, timer] of pending) {
        window.clearTimeout(timer)
        const body = pendingPayloads.get(questionId)
        if (!body) continue
        void fetch(`/api/attempts/${encodeURIComponent(attempt)}/answers/${questionId}`, {
          method: 'PUT',
          keepalive: true,
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }).catch(() => undefined)
      }
      pending.clear()
      pendingPayloads.clear()
      generation.current += 1
    }
  }, [attemptId])

  const queueSave = useCallback(
    (next: QuestionPractice) => {
      const current = ++generation.current
      setSaveState('saving')
      const previous = timers.current.get(next.id)
      if (previous) window.clearTimeout(previous)
      // 单题耗时封顶 30 分钟：切走很久再回来时不该把整段时间算进这道题。
      const body = {
        selected: next.selected,
        uncertain: next.uncertain,
        timeMs: Math.min(30 * 60 * 1000, Date.now() - (questionStart.current ?? Date.now())),
      }
      payloads.current.set(next.id, body)
      const timer = window.setTimeout(async () => {
        timers.current.delete(next.id)
        payloads.current.delete(next.id)
        try {
          await api.attempts.saveAnswer(attemptId, next.id, body)
          if (current === generation.current) setSaveState('saved')
        } catch (err) {
          if (current === generation.current) setSaveState('error')
          show(err instanceof Error ? err.message : '自动保存失败', 'error')
        }
      }, 320)
      timers.current.set(next.id, timer)
    },
    [attemptId, questionStart, show],
  )

  /** 提交小节前把界面上还没落库的状态标成已保存。 */
  const markSaved = useCallback(() => {
    generation.current += 1
    setSaveState('saved')
  }, [])

  const markSaving = useCallback(() => {
    generation.current += 1
    setSaveState('saving')
  }, [])

  /** 整节提交前放弃所有待发去抖，改为一次性把整节写完。 */
  const clearPending = useCallback(() => {
    for (const timer of timers.current.values()) window.clearTimeout(timer)
    timers.current.clear()
    payloads.current.clear()
  }, [])

  return { saveState, queueSave, markSaved, markSaving, clearPending }
}
