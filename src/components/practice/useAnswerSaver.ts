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
  const generation = useRef(0)

  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer)
      pending.clear()
      generation.current += 1
    }
  }, [])

  const queueSave = useCallback(
    (next: QuestionPractice) => {
      const current = ++generation.current
      setSaveState('saving')
      const previous = timers.current.get(next.id)
      if (previous) window.clearTimeout(previous)
      const timer = window.setTimeout(async () => {
        timers.current.delete(next.id)
        try {
          await api.attempts.saveAnswer(attemptId, next.id, {
            selected: next.selected,
            uncertain: next.uncertain,
            // 单题耗时封顶 30 分钟：切走很久再回来时不该把整段时间算进这道题。
            timeMs: Math.min(30 * 60 * 1000, Date.now() - (questionStart.current ?? Date.now())),
          })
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
  }, [])

  return { saveState, queueSave, markSaved, markSaving, clearPending }
}
