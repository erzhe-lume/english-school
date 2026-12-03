import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../../api'
import type { AttemptDetail, SectionPractice } from '../../../shared/types'

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

/**
 * 草稿先落本地再上云的兜底：接口挂了、网断了、页面被关掉，
 * 至少下一次打开这一节还能把字捞回来（原来只在内存里，关页即丢）。
 */
function draftKey(attemptId: string, sectionId: string) {
  return `es:draft:${attemptId}:${sectionId}`
}

function readDraft(attemptId: string, sectionId: string): string {
  try {
    return window.localStorage.getItem(draftKey(attemptId, sectionId)) || ''
  } catch {
    return ''
  }
}

function writeDraft(attemptId: string, sectionId: string, content: string) {
  try {
    if (!content.trim()) window.localStorage.removeItem(draftKey(attemptId, sectionId))
    else window.localStorage.setItem(draftKey(attemptId, sectionId), content)
  } catch {
    /* 隐私模式下 localStorage 会抛，忽略即可 */
  }
}

function clearDraft(attemptId: string, sectionId: string) {
  try {
    window.localStorage.removeItem(draftKey(attemptId, sectionId))
  } catch {
    /* ignore */
  }
}

/** 主观题草稿的自动保存：草稿状态、600ms 防抖、切节清理、离开页面补存。 */
export function countWords(text: string): number {
  return (text.match(/[A-Za-z]+(?:['-][A-Za-z]+)*/g) || []).length
}

export function useResponseAutosave(options: {
  attempt: AttemptDetail | null
  section: SectionPractice | null
  setAttempt: React.Dispatch<React.SetStateAction<AttemptDetail | null>>
  show: (message: string, tone?: 'info' | 'success' | 'error') => void
}) {
  const { attempt, section, setAttempt, show } = options
  const [responseDraft, setResponseDraft] = useState('')
  const [responseStatus, setResponseStatus] = useState<SaveStatus>('idle')
  const responseTimer = useRef<number | null>(null)
  const responseGeneration = useRef(0)

  /** 把草稿写回 attempt 的对应小节，避免再拉一次接口。 */
  const patchSection = useCallback(
    (sectionId: string, content: string) => {
      setAttempt((previous) =>
        previous
          ? {
              ...previous,
              sections: previous.sections.map((item) =>
                item.id === sectionId
                  ? { ...item, response: content, wordCount: countWords(content) }
                  : item,
              ),
            }
          : previous,
      )
    },
    [setAttempt],
  )

  useEffect(() => {
    if (!section) return
    if (section.type === 'writing' || section.type === 'translation') {
      // 服务端没存住（上次断网/关页）时，用本地草稿顶上，别让辛苦写的字消失。
      const stored = attempt ? readDraft(attempt.id, section.id) : ''
      const next = section.response || stored || ''
      setResponseDraft(next)
      setResponseStatus(next ? 'saved' : 'idle')
    }
    if (responseTimer.current) {
      window.clearTimeout(responseTimer.current)
      responseTimer.current = null
    }
    // 只在换小节时清定时器；这里读的是 ref，不需要把 section 整个塞进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section?.id, attempt?.id])

  const queueResponseSave = useCallback(
    (content: string) => {
      if (!attempt || !section || section.submitted) return
      const generation = ++responseGeneration.current
      setResponseStatus('saving')
      writeDraft(attempt.id, section.id, content.slice(0, 30000))
      if (responseTimer.current) window.clearTimeout(responseTimer.current)
      responseTimer.current = window.setTimeout(async () => {
        responseTimer.current = null
        try {
          await api.attempts.saveResponse(attempt.id, section.id, content.slice(0, 30000))
          patchSection(section.id, content.slice(0, 30000))
          clearDraft(attempt.id, section.id)
          if (generation === responseGeneration.current) setResponseStatus('saved')
        } catch (err) {
          // 提交与自动保存天然会撞：这一节刚被提交，迟到的保存请求拿到 409。
          // 这是正常竞态，静默忽略即可，不该弹提示、也不该在控制台留下红色请求。
          if (err instanceof ApiError && err.status === 409) return
          if (generation === responseGeneration.current) setResponseStatus('error')
          show(err instanceof Error ? err.message : '草稿保存失败', 'error')
        }
      }, 600)
    },
    [attempt, section, show, patchSection],
  )

  const changeResponse = useCallback(
    (value: string) => {
      setResponseDraft(value)
      queueResponseSave(value)
    },
    [queueResponseSave],
  )

  const flushResponse = useCallback(async () => {
    if (!attempt || !section) return
    // 已提交的小节不能再写入，接口会返回 409 SECTION_LOCKED；
    // 切小节时 goToSection 也会调这里，必须先挡掉，否则每次切换都发一次无效请求。
    if (section.submitted) return
    if (responseTimer.current) {
      window.clearTimeout(responseTimer.current)
      responseTimer.current = null
    }
    setResponseStatus('saving')
    try {
      await api.attempts.saveResponse(attempt.id, section.id, responseDraft.slice(0, 30000))
    } catch (err) {
      // 别的标签页/设备刚提交了这一节：本地再存是无效的，静默收尾即可。
      if (err instanceof ApiError && err.status === 409) {
        setResponseStatus('saved')
        return
      }
      throw err
    }
    patchSection(section.id, responseDraft.slice(0, 30000))
    clearDraft(attempt.id, section.id)
    setResponseStatus('saved')
  }, [attempt, section, responseDraft, patchSection])

  const flushOnLeave = useCallback(() => {
    if (!attempt || !section || section.submitted) return
    if (section.type !== 'writing' && section.type !== 'translation') return
    const content = responseDraft.slice(0, 30000)
    if (!content || content === (section.response || '')) return
    // 草稿还没写完就离开页面时，用 keepalive 请求补一次保存；
    // 走 PUT 而不是 sendBeacon，因为 beacon 只能发 POST。
    writeDraft(attempt.id, section.id, content)
    void fetch(
      `/api/attempts/${encodeURIComponent(attempt.id)}/sections/${encodeURIComponent(section.id)}/response`,
      {
        method: 'PUT',
        keepalive: true,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      },
    ).catch(() => undefined)
  }, [attempt, section, responseDraft])

  useEffect(() => {
    window.addEventListener('pagehide', flushOnLeave)
    return () => window.removeEventListener('pagehide', flushOnLeave)
  }, [flushOnLeave])

  return {
    responseDraft,
    responseStatus,
    changeResponse,
    flushResponse,
    flushOnLeave,
    queueResponseSave,
  }
}
