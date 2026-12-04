import { useCallback, useEffect, useRef, useState } from 'react'
import type { QuestionPractice } from '../../../shared/types'
import { api } from '../../api'
import type { ToastTone } from '../../toast'

export type SaveState = 'idle' | 'saving' | 'saved' | 'error'

interface AnswerBody {
  selected: string | null
  uncertain: string | null
  timeMs: number
}

// 一次答题失败后的退避间隔：1s / 2s / 4s，最多补 3 次。
// 弱网下「马上重试」几乎必然再失败，退避一次就够把抖动期熬过去。
const RETRY_DELAYS = [1000, 2000, 4000]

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
  // 发送失败时载荷也留在这里（不能删），重试与卸载补发都靠它。
  const payloads = useRef(new Map<number, AnswerBody>())
  const generation = useRef(0)
  // 重试要能再次调用发送函数，而发送函数又要 import 重试 —— 用 ref 打这个环。
  const deliverRef = useRef<((questionId: number, body: AnswerBody, tries: number) => void) | null>(null)

  const deliver = useCallback(
    (questionId: number, body: AnswerBody, tries: number) => {
      const current = generation.current
      void (async () => {
        try {
          await api.attempts.saveAnswer(attemptId, questionId, body)
          // 只有真写成功才丢掉载荷：先删后发的话，失败就等于这段答案只剩内存一份。
          payloads.current.delete(questionId)
          if (current === generation.current) setSaveState('saved')
        } catch (err) {
          // 失败不丢载荷，放回 map 并按 1s/2s/4s 退避重试；
          // 原来这里只 toast 不重试，弱网一次抖动就等于这道题白做了。
          payloads.current.set(questionId, body)
          if (tries < RETRY_DELAYS.length) {
            if (current === generation.current) setSaveState('saving')
            const retry = window.setTimeout(() => {
              timers.current.delete(questionId)
              deliverRef.current?.(questionId, body, tries + 1)
            }, RETRY_DELAYS[tries])
            timers.current.set(questionId, retry)
            return
          }
          // 退避用完才算真失败：这时候提示用户，别在中途连弹三条。
          if (current === generation.current) setSaveState('error')
          show(err instanceof Error ? err.message : '自动保存失败', 'error')
        }
      })()
    },
    [attemptId, show],
  )

  useEffect(() => {
    deliverRef.current = deliver
  }, [deliver])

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
      // 每次作答都推进代数：旧请求（含重试）回来时认领不到「已保存」。
      generation.current += 1
      setSaveState('saving')
      const previous = timers.current.get(next.id)
      if (previous) window.clearTimeout(previous)
      // 单题耗时封顶 30 分钟：切走很久再回来时不该把整段时间算进这道题。
      const body: AnswerBody = {
        selected: next.selected,
        uncertain: next.uncertain,
        timeMs: Math.min(30 * 60 * 1000, Date.now() - (questionStart.current ?? Date.now())),
      }
      payloads.current.set(next.id, body)
      const timer = window.setTimeout(() => {
        timers.current.delete(next.id)
        deliverRef.current?.(next.id, body, 0)
      }, 320)
      timers.current.set(next.id, timer)
    },
    [questionStart],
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
