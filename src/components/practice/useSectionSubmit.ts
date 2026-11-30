import { useCallback, useState } from 'react'
import { api } from '../../api'
import type { AttemptDetail, SectionPractice } from '../../../shared/types'
import type { ToastTone } from '../../toast'

export interface SectionSubmitOptions {
  attempt: AttemptDetail | null
  section: SectionPractice | null | undefined
  /** 客观题：把本节所有答案补发一遍（提交前最后一道保险） */
  flushSection: (target: SectionPractice) => Promise<void>
  /** 主观题：把写作/翻译草稿补存一次 */
  flushResponse: () => Promise<void>
  onAttempt: (attempt: AttemptDetail) => void
  onSaved: () => void
  notify: (message: string, tone?: ToastTone) => void
}

export interface SectionSubmitState {
  submitOpen: boolean
  submitting: boolean
  submitError: string | null
  openSubmit: () => void
  closeSubmit: () => void
  submitSection: () => Promise<void>
}

/**
 * 提交本节的全部流程：弹窗状态、补存、提交、刷新、提示。
 *
 * 从 PracticePage 里抽出来的原因不是「行数太多」，而是这段逻辑跟页面渲染无关：
 * 它只关心「把这一节交上去，然后把新的 attempt 交回来」。抽出来之后页面里
 * 少三个 useState、两个 async 函数，键盘快捷键那段也不用再看 submitOpen 之外的细节。
 */
export function useSectionSubmit({
  attempt,
  section,
  flushSection,
  flushResponse,
  onAttempt,
  onSaved,
  notify,
}: SectionSubmitOptions): SectionSubmitState {
  const [submitOpen, setSubmitOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const openSubmit = useCallback(() => {
    if (!section || section.submitted) return
    setSubmitError(null)
    setSubmitOpen(true)
  }, [section])

  const closeSubmit = useCallback(() => {
    setSubmitting((busy) => {
      if (!busy) setSubmitOpen(false)
      return busy
    })
  }, [])

  const submitSection = useCallback(async () => {
    if (!attempt || !section) return
    setSubmitting(true)
    setSubmitError(null)
    try {
      if (section.type === 'writing' || section.type === 'translation') {
        await flushResponse()
      } else {
        await flushSection(section)
      }
      await api.attempts.submitSection(attempt.id, section.id)
      const refreshed = await api.attempts.get(attempt.id)
      onAttempt(refreshed.attempt)
      setSubmitOpen(false)
      onSaved()
      notify(
        section.type === 'writing' || section.type === 'translation'
          ? '本节已保存并锁定'
          : '本节已提交，答案与不确定标记已锁定',
        'success',
      )
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '提交失败')
    } finally {
      setSubmitting(false)
    }
  }, [attempt, section, flushResponse, flushSection, onAttempt, onSaved, notify])

  return { submitOpen, submitting, submitError, openSubmit, closeSubmit, submitSection }
}
