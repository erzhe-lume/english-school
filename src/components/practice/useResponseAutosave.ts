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
  // 同一 (attempt, section) 的写请求串成一条链：一次只放一条 PUT 出去。
  // 「定时器已发 C1 → 用户又输入 C2 → 立刻提交/切节触发 flush」时，两条请求并行发出，
  // 网络层不保证顺序，晚到的 C1 会把 C2 覆盖回去，紧接着 clearDraft 又把本地兜底删掉 ——
  // 那段字就永久没了。串行化之后「后发的」一定「后到」。
  const inFlight = useRef<Promise<void> | null>(null)
  // 记一下「这一节已经入队过一次本地恢复」，避免同一个草稿反复重新入队。
  const recoveredKey = useRef('')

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

  /**
   * 发一条草稿写入，并排在当前在途请求之后。
   * 返回本次写入自己的 promise（调用方要 catch，它在服务端报错时会 reject）。
   */
  const putResponse = useCallback(
    (content: string) => {
      if (!attempt || !section) return Promise.resolve()
      const previous = inFlight.current
      const run = (async () => {
        if (previous) await previous
        await api.attempts.saveResponse(attempt.id, section.id, content)
      })()
      const tail: Promise<void> = run.catch(() => undefined)
      inFlight.current = tail
      void tail.then(() => {
        if (inFlight.current === tail) inFlight.current = null
      })
      return run
    },
    [attempt, section],
  )

  useEffect(() => {
    if (!section) return
    if (section.type === 'writing' || section.type === 'translation') {
      // 服务端没存住（上次断网/关页）时，用本地草稿顶上，别让辛苦写的字消失。
      const stored = attempt ? readDraft(attempt.id, section.id) : ''
      const localOnly = !section.response && Boolean(stored)
      const next = section.response || stored || ''
      setResponseDraft(next)
      // 只有「服务端已经有这段内容」才算 saved；本地顶上来的还没落库，
      // 标成保存中（下面会重新入队），不然用户看到「已保存」去关页面就真丢了。
      setResponseStatus(localOnly ? (section.submitted ? 'saved' : 'saving') : next ? 'saved' : 'idle')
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
      const payload = content.slice(0, 30000)
      const generation = ++responseGeneration.current
      setResponseStatus('saving')
      writeDraft(attempt.id, section.id, payload)
      if (responseTimer.current) window.clearTimeout(responseTimer.current)
      responseTimer.current = window.setTimeout(async () => {
        responseTimer.current = null
        try {
          await putResponse(payload)
          // 旧请求回来时 generation 已过期：不能把「已保存」盖到新的状态上，
          // 更不能删掉新内容写在 localStorage 里的兜底。
          if (generation !== responseGeneration.current) return
          patchSection(section.id, payload)
          clearDraft(attempt.id, section.id)
          setResponseStatus('saved')
        } catch (err) {
          // 提交与自动保存天然会撞：这一节刚被提交，迟到的保存请求拿到 409。
          // 这一节已经被服务端锁了，本地留着草稿也没用，直接收敛成「已保存」，
          // 否则指示器会永远停在「草稿保存中…」。
          if (err instanceof ApiError && err.status === 409) {
            if (generation === responseGeneration.current) {
              setResponseStatus('saved')
              clearDraft(attempt.id, section.id)
            }
            return
          }
          if (generation === responseGeneration.current) setResponseStatus('error')
          show(err instanceof Error ? err.message : '草稿保存失败', 'error')
        }
      }, 600)
    },
    [attempt, section, show, patchSection, putResponse],
  )

  // 本地兜底恢复出来的草稿还没上云：重新入队保存。
  // 之前这里只是把它显示出来并标 saved，用户以为存住了，其实服务端还是空的。
  useEffect(() => {
    if (!attempt || !section) return
    if (section.type !== 'writing' && section.type !== 'translation') return
    if (section.response) return
    const key = `${attempt.id}:${section.id}`
    if (recoveredKey.current === key) return
    const stored = readDraft(attempt.id, section.id)
    if (!stored) return
    recoveredKey.current = key
    // 已经提交（锁定）的小节写不进去，本地这份留着只会误导下一次打开。
    if (section.submitted) {
      clearDraft(attempt.id, section.id)
      return
    }
    queueResponseSave(stored)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section?.id, attempt?.id])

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
    const payload = responseDraft.slice(0, 30000)
    // flush 自己也是一次「最新写入」：先 bump，让还在途的旧请求回来时认领不到状态。
    const generation = ++responseGeneration.current
    setResponseStatus('saving')
    writeDraft(attempt.id, section.id, payload)
    try {
      await putResponse(payload)
    } catch (err) {
      // 别的标签页/设备刚提交了这一节：本地再存是无效的，收敛成已保存并清掉兜底。
      if (err instanceof ApiError && err.status === 409) {
        if (generation === responseGeneration.current) {
          setResponseStatus('saved')
          clearDraft(attempt.id, section.id)
        }
        return
      }
      if (generation === responseGeneration.current) setResponseStatus('error')
      throw err
    }
    if (generation !== responseGeneration.current) return
    patchSection(section.id, payload)
    clearDraft(attempt.id, section.id)
    setResponseStatus('saved')
  }, [attempt, section, responseDraft, patchSection, putResponse])

  /** 离开页面（或路由卸载）时补一次 keepalive 写入。 */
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

  // flushOnLeave 每次输入都是新函数（闭包着最新草稿），直接进依赖会让订阅
  // 每次按键都重挂一遍、cleanup 也就每次都补发一次请求。用 ref 递最新版本，
  // 订阅只挂一次，只有真的卸载（路由离开 / 点「先离开」）才补发。
  const flushOnLeaveRef = useRef(flushOnLeave)
  useEffect(() => {
    flushOnLeaveRef.current = flushOnLeave
  }, [flushOnLeave])

  useEffect(() => {
    const handler = () => flushOnLeaveRef.current()
    window.addEventListener('pagehide', handler)
    return () => {
      window.removeEventListener('pagehide', handler)
      // 路由切换 / 点「先离开」都不是 pagehide（<Link> 只在同一个文档里换路由），
      // 卸载时再补一次 keepalive，否则这一下没落库的草稿只留在本地兜底里。
      flushOnLeaveRef.current()
    }
  }, [])

  return {
    responseDraft,
    responseStatus,
    changeResponse,
    flushResponse,
    flushOnLeave,
    queueResponseSave,
  }
}
