import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import type { AttemptDetail } from '../../../shared/types'

/**
 * 取一份作答记录。
 *
 * 单独成 hook 的理由不只是「页面太长」：这里有个必须集中的竞态守卫 ——
 * 连点不同作答、或在弱网里反复点重试，先发后到的响应会把已经切走的数据写回来
 * （表现为「切过去又跳回来」）。守卫靠代数而不是「卸载就忽略」，因为切作答
 * 不一定伴随组件卸载。
 */
export function useAttemptLoader(attemptId: string) {
  const [attempt, setAttempt] = useState<AttemptDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const generation = useRef(0)

  const load = useCallback(async () => {
    const current = ++generation.current
    setLoading(true)
    setError(null)
    try {
      const result = await api.attempts.get(attemptId)
      if (current !== generation.current) return
      setAttempt(result.attempt)
    } catch (err) {
      if (current !== generation.current) return
      setError(err instanceof Error ? err.message : '加载作答失败')
    } finally {
      if (current === generation.current) setLoading(false)
    }
  }, [attemptId])

  useEffect(() => {
    void load()
  }, [load])

  return { attempt, setAttempt, loading, error, reload: load }
}
