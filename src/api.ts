import type {
  AnnotationDoc,
  PaperGroup,
  CustomWordBook,
  UserSettings,
  AnnotationResponse,
  MistakeItem,
  MistakeCollection,
  MistakeCollectionFilter,
  MistakeStats,
  MistakeUnit,
  SelfAssessment,
  AnnotationTargetType,
  AttemptDetail,
  DrillItem,
  DrillVerdict,
  DictionaryDetail,
  DictionaryLevel,
  DictionaryPageResult,
  AttemptHistoryItem,
  DashboardData,
  LookupEntry,
  ReverseEntry,
  NotebookItem,
  PaperDetail,
  PaperSummary,
  ResultSummary,
  Scope,
  SectionPractice,
  SystemWordBook,
  User,
  WordEntry,
  WordMode,
  WordReviewResponse,
  WordSessionItem,
  WordResult,
} from '../shared/types'

export class ApiError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

interface RequestOptions {
  method?: string
  body?: unknown
  /** 期望 204/空响应：这类接口的调用方不会去读返回值 */
  expect?: 'json' | 'empty'
  signal?: AbortSignal
  /** 毫秒；0 表示不限时（上传/导入这类长请求自己传） */
  timeoutMs?: number
  /**
   * 幂等键：同一个「意图」重试时带同一个值，服务端只执行一次。
   * 导入/恢复这类请求必须传 —— 浏览器超时只是断开了这一侧的连接，
   * 服务端的同步事务会照常提交。
   */
  idempotencyKey?: string
}

const DEFAULT_TIMEOUT = 15_000

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const init: RequestInit = {
    method: options.method || 'GET',
    credentials: 'include',
    headers: {},
  }
  if (options.body !== undefined) {
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify(options.body)
  }
  if (options.idempotencyKey) {
    init.headers = { ...(init.headers as Record<string, string>), 'x-idempotency-key': options.idempotencyKey }
  }
  // 没超时的 fetch 会在弱网/进程挂起时永远挂着，调用方的 loading 状态也就永远转。
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT
  const controller = new AbortController()
  const timer = timeoutMs > 0 ? window.setTimeout(() => controller.abort(), timeoutMs) : null
  if (options.signal) {
    if (options.signal.aborted) controller.abort()
    else options.signal.addEventListener('abort', () => controller.abort(), { once: true })
  }
  let res: Response
  try {
    res = await fetch(`/api${path}`, { ...init, signal: controller.signal })
  } catch (err) {
    if (controller.signal.aborted) {
      throw new ApiError(0, 'TIMEOUT', options.signal?.aborted ? '请求已取消' : '请求超时，请检查网络后重试')
    }
    throw err
  } finally {
    if (timer !== null) window.clearTimeout(timer)
  }
  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    const error = (data as { error?: { code?: string; message?: string } })?.error
    // 会话过期由一处统一处理（AuthProvider 监听后补一个游客会话），
    // 不再让每个页面各自弹一句「请先建立会话」。
    if (res.status === 401 && error?.code === 'UNAUTHENTICATED' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('es:unauthenticated'))
    }
    throw new ApiError(res.status, error?.code || 'REQUEST_FAILED', error?.message || '请求失败')
  }
  // 只有确认 res.ok 之后才允许「按空响应收下」：放在 !res.ok 之前的话，
  // 任何带 expect:'empty' 的写接口拿到 4xx/5xx 都会被当成成功，调用方连错误都看不见。
  if (res.status === 204 || options.expect === 'empty') return undefined as T
  // 接口声称是 JSON 却给了空响应：明确报错，别把 null 当成对象扔给调用方解构。
  if (data === null) {
    throw new ApiError(res.status, 'EMPTY_RESPONSE', '服务端返回了空响应')
  }
  return data as T
}

export interface WordSessionQuota {
  /** 一天最多推多少个到期词（服务端 DUE_DAILY_CAP）。 */
  cap: number
  /** 今天已经复习过多少个不同的词。 */
  reviewed: number
  /** 今天还能再推多少个。 */
  remaining: number
  /** 当前符合筛选条件的到期词总数。 */
  dueTotal: number
  /** 因为配额顺延到明天的数量。 */
  deferred: number
}

export interface WordSessionResponse {
  items: WordSessionItem[]
  book?: string | null
  dueCount: number
  newCount: number
  quota?: WordSessionQuota
}

export const api = {
  auth: {
    me: () => request<{ user: User | null }>('/auth/me'),
    guest: () => request<{ user: User }>('/auth/guest', { method: 'POST' }),
    register: (input: { email: string; password: string; nickname: string }) =>
      request<{ user: User }>('/auth/register', { method: 'POST', body: input }),
    login: (input: { email: string; password: string }) =>
      request<{ user: User }>('/auth/login', { method: 'POST', body: input }),
    logout: () => request<void>('/auth/logout', { method: 'POST' }),
    // 让所有已登录设备失效（令牌版本 +1），当前这台随后切回游客
    logoutAll: () => request<void>('/auth/logout-all', { method: 'POST' }),
  },
  dashboard: {
    get: () => request<{ dashboard: DashboardData }>('/dashboard'),
  },
  words: {
    session: (level = 'cet6', deck = 'core', limit?: number, book?: string) =>
      request<WordSessionResponse>(
        `/words/session?level=${level}&deck=${deck}${limit ? `&limit=${limit}` : ''}${book ? `&book=${encodeURIComponent(book)}` : ''}`,
      ),
    review: (
      wordId: number,
      input: { result: WordResult; mode: WordMode; errors: number; durationMs: number },
    ) => request<WordReviewResponse>(`/words/${wordId}/review`, { method: 'POST', body: input }),
    lookup: (q: string) =>
      request<{ entry: LookupEntry | null }>(`/words/dict/lookup?q=${encodeURIComponent(q)}`),
    // 中 → 英：写作/翻译时先有中文再找词，服务端只读释义匹配，不建词条。
    reverse: (q: string) =>
      request<{ items: ReverseEntry[] }>(`/words/dict/reverse?q=${encodeURIComponent(q)}`),
    // 词典页：浏览 + 搜索。不带 q 时就是按首字母/级别翻词典。
    // level 是「这个词属于哪一级」：四级 / 六级 / 通用，三档互斥。
    dict: (params: {
      q?: string
      level?: 'all' | DictionaryLevel
      letter?: string
      offset?: number
      limit?: number
    }) => {
      const search = new URLSearchParams()
      if (params.q) search.set('q', params.q)
      if (params.level && params.level !== 'all') search.set('level', params.level)
      if (params.letter) search.set('letter', params.letter)
      if (params.offset) search.set('offset', String(params.offset))
      if (params.limit) search.set('limit', String(params.limit))
      return request<DictionaryPageResult>(`/words/dict/entries?${search.toString()}`)
    },
    dictEntry: (headword: string) =>
      request<{ entry: DictionaryDetail }>(`/words/dict/entries/${encodeURIComponent(headword)}`),
    gloss: (words: string[]) =>
      request<{
        items: Array<{ word: string; phonetic: string; pos: string; meaningCn: string; found: boolean }>
      }>(`/words/gloss?words=${encodeURIComponent(words.join(','))}`),
    list: (level = 'cet6', deck = 'core', q = '', book?: string, offset = 0, limit = 200) =>
      request<{
        items: WordSessionItem[]
        book: string | null
        total: number
        offset: number
        limit: number
      }>(
        `/words?level=${level}&deck=${deck}&q=${encodeURIComponent(q)}&offset=${offset}&limit=${limit}${book ? `&book=${encodeURIComponent(book)}` : ''}`,
      ),
  },
  wordbooks: {
    list: () => request<{ items: CustomWordBook[]; hiddenSystem: string[] }>('/wordbooks'),
    system: () => request<{ items: SystemWordBook[] }>('/wordbooks/system'),
    systemPage: (bookId: string, opts: { offset?: number; limit?: number; q?: string } = {}) => {
      const params = new URLSearchParams()
      if (opts.offset) params.set('offset', String(opts.offset))
      if (opts.limit) params.set('limit', String(opts.limit))
      if (opts.q) params.set('q', opts.q)
      const suffix = params.toString()
      return request<{
        book: { id: string; title: string; subtitle: string }
        total: number
        offset: number
        limit: number
        words: WordSessionItem[]
      }>(`/wordbooks/system/${encodeURIComponent(bookId)}${suffix ? `?${suffix}` : ''}`)
    },
    setActive: (bookId: string) =>
      request<{ activeBook: string }>(`/wordbooks/system/${encodeURIComponent(bookId)}/active`, {
        method: 'POST',
      }),
    get: (bookId: string) =>
      request<{ book: CustomWordBook; words: WordSessionItem[] }>(`/wordbooks/${encodeURIComponent(bookId)}`),
    import: (
      input: {
        title: string
        description?: string
        source?: string
        words: Array<{
          headword: string
          meaningCn?: string
          phonetic?: string
          pos?: string
          exampleEn?: string
          exampleCn?: string
        }>
      },
      options: { idempotencyKey?: string } = {},
    ) =>
      request<{ book: CustomWordBook; imported: number; replayed?: boolean }>('/wordbooks/import', {
        method: 'POST',
        body: input,
        // 5000 个词的中等文件在弱机上要几秒，超时后重试必须打在同一把幂等键上。
        timeoutMs: 0,
        idempotencyKey: options.idempotencyKey,
      }),
    remove: (bookId: string) =>
      request<void>(`/wordbooks/${encodeURIComponent(bookId)}`, { method: 'DELETE' }),
    hideSystem: (bookId: string) => request<void>('/wordbooks/hidden', { method: 'POST', body: { bookId } }),
    /** 真删本地词书：连「我的复习记录」一起清，不给恢复入口。 */
    removeSystem: (bookId: string) =>
      request<void>(`/wordbooks/system/${encodeURIComponent(bookId)}`, { method: 'DELETE' }),
    restoreSystem: (bookId: string) =>
      request<void>(`/wordbooks/hidden/${encodeURIComponent(bookId)}`, { method: 'DELETE' }),
  },
  notebook: {
    list: (level = 'all', q = '') =>
      request<{ items: NotebookItem[] }>(`/notebook?level=${level}&q=${encodeURIComponent(q)}`),
    add: (input: { headword: string; form?: string; contextEn: string; questionId?: number | null }) =>
      request<{ item: NotebookItem }>('/notebook', { method: 'POST', body: input }),
    remove: (wordId: number) => request<void>(`/notebook/${wordId}`, { method: 'DELETE' }),
  },
  papers: {
    groups: (level: 'cet4' | 'cet6' | 'all' = 'all') =>
      request<{ groups: PaperGroup[]; total: number; complete: number }>(
        `/papers/groups?level=${level}`,
      ),
    list: (scope: Scope = 'reading') => request<{ items: PaperSummary[] }>(`/papers?scope=${scope}`),
    get: (paperId: string, scope: Scope = 'reading') =>
      request<{ paper: PaperDetail }>(`/papers/${encodeURIComponent(paperId)}?scope=${scope}`),
  },
  attempts: {
    start: (paperId: string, scope: Scope = 'reading') =>
      request<{ attemptId: string; resumed: boolean }>('/attempts', {
        method: 'POST',
        body: { paperId, scope },
      }),
    get: (attemptId: string) =>
      request<{ attempt: AttemptDetail }>(`/attempts/${encodeURIComponent(attemptId)}`),
    saveAnswer: (
      attemptId: string,
      questionId: number,
      input: { selected: string | null; uncertain: string | null; timeMs: number },
    ) =>
      request<{ saved: boolean; selected: string | null; uncertain: string | null }>(
        `/attempts/${encodeURIComponent(attemptId)}/answers/${questionId}`,
        { method: 'PUT', body: input },
      ),
    saveResponse: (attemptId: string, sectionId: string, content: string) =>
      request<{ saved: boolean; content: string; wordCount: number; updatedAt: string }>(
        `/attempts/${encodeURIComponent(attemptId)}/sections/${encodeURIComponent(sectionId)}/response`,
        { method: 'PUT', body: { content } },
      ),
    submitSection: (attemptId: string, sectionId: string) =>
      request<{ section: SectionPractice }>(
        `/attempts/${encodeURIComponent(attemptId)}/sections/${encodeURIComponent(sectionId)}/submit`,
        { method: 'POST' },
      ),
    result: (attemptId: string) =>
      request<{ result: ResultSummary }>(`/attempts/${encodeURIComponent(attemptId)}/result`),
    saveSelfAssessment: (
      attemptId: string,
      sectionId: string,
      input: { scores: Record<string, number>; note: string },
    ) =>
      request<{ selfAssessment: SelfAssessment }>(
        `/attempts/${encodeURIComponent(attemptId)}/sections/${encodeURIComponent(sectionId)}/self-assessment`,
        { method: 'PUT', body: input },
      ),
    history: () => request<{ items: AttemptHistoryItem[] }>('/attempts'),
  },
  mistakes: {
    list: (params: {
      type?: string
      status?: 'all' | 'todo' | 'mastered' | 'favorited'
      paper?: string
      q?: string
    } = {}) => {
      const query = new URLSearchParams()
      if (params.type && params.type !== 'all') query.set('type', params.type)
      if (params.status) query.set('status', params.status)
      if (params.paper) query.set('paper', params.paper)
      if (params.q) query.set('q', params.q)
      const suffix = query.toString()
      return request<{ items: MistakeItem[]; total: number }>(`/mistakes${suffix ? `?${suffix}` : ''}`)
    },
    units: (params: {
      type?: string
      status?: 'all' | 'todo' | 'mastered' | 'favorited'
      paper?: string
      q?: string
    } = {}) => {
      const query = new URLSearchParams()
      if (params.type && params.type !== 'all') query.set('type', params.type)
      if (params.status && params.status !== 'all') query.set('status', params.status)
      if (params.paper) query.set('paper', params.paper)
      if (params.q) query.set('q', params.q)
      const suffix = query.toString()
      return request<{ units: MistakeUnit[]; total: number }>(
        `/mistakes/units${suffix ? `?${suffix}` : ''}`,
      )
    },
    collections: () => request<{ items: MistakeCollection[] }>('/mistakes/collections'),
    createCollection: (title: string, filter: MistakeCollectionFilter) =>
      request<{ item: MistakeCollection }>('/mistakes/collections', {
        method: 'POST',
        body: { title, filter },
      }),
    updateCollection: (id: string, title: string, filter: MistakeCollectionFilter) =>
      request<{ item: MistakeCollection }>(`/mistakes/collections/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { title, filter },
      }),
    pinCollection: (id: string, pinned: boolean) =>
      request<{ item: MistakeCollection }>(
        `/mistakes/collections/${encodeURIComponent(id)}/pin`,
        { method: 'PATCH', body: { pinned } },
      ),
    deleteCollection: (id: string) =>
      request<{ ok: boolean }>(`/mistakes/collections/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    note: (questionId: number, note: string) =>
      request<{ note: string }>(`/mistakes/${questionId}/note`, {
        method: 'PATCH',
        body: { note },
      }),
    favorite: (questionId: number, favorite: boolean) =>
      request<{ favorited: boolean }>(`/mistakes/${questionId}/favorite`, {
        method: 'POST',
        body: { favorite },
      }),
    stats: () => request<{ stats: MistakeStats }>('/mistakes/stats'),
    markUnit: (sectionId: string) =>
      request<{ mastered: number; sectionId: string }>(
        `/mistakes/units/${encodeURIComponent(sectionId)}/mastered`,
        { method: 'POST' },
      ),
    drill: (input: { type?: string; sectionId?: string; limit?: number } = {}) =>
      request<{ items: DrillItem[] }>('/mistakes/drill', { method: 'POST', body: input }),
    check: (questionId: number, selected: string) =>
      request<{ verdict: DrillVerdict }>(`/mistakes/${questionId}/check`, {
        method: 'POST',
        body: { selected },
      }),
    mark: (questionId: number, mastered: boolean) =>
      request<{ mastered: boolean }>(`/mistakes/${questionId}/mastered`, {
        method: 'POST',
        body: { mastered },
      }),
  },
  settings: {
    get: () => request<{ settings: UserSettings }>('/settings'),
    update: (input: Partial<UserSettings>) =>
      request<{ settings: UserSettings }>('/settings', { method: 'PUT', body: input }),
    books: () => request<{ items: Array<{ id: string; title: string }> }>('/settings/books'),
  },
  account: {
    // 全量备份在数据多的账号上要读十几张表，15 秒不够；这里不设上限。
    export: () => request<Record<string, unknown>>('/account/export', { timeoutMs: 0 }),
    clear: () =>
      request<{ cleared: true; before: Record<string, number> }>('/account/data', {
        method: 'DELETE',
      }),
    import: (backup: Record<string, unknown>, options: { idempotencyKey?: string } = {}) =>
      request<{ imported: Record<string, number>; replayed?: boolean }>('/account/import', {
        method: 'POST',
        body: backup,
        // 10 MB 备份要写几十万行，15 秒必然超时；超时后重试靠幂等键去重。
        timeoutMs: 0,
        idempotencyKey: options.idempotencyKey,
      }),
  },
  annotations: {
    get: (targetType: AnnotationTargetType, targetId: string) =>
      request<AnnotationResponse>(
        `/annotations?targetType=${targetType}&targetId=${encodeURIComponent(targetId)}`,
      ),
    save: (targetType: AnnotationTargetType, targetId: string, data: AnnotationDoc) =>
      request<{ saved: boolean; updatedAt: string }>(
        `/annotations/${targetType}/${encodeURIComponent(targetId)}`,
        { method: 'PUT', body: { data } },
      ),
    remove: (targetType: AnnotationTargetType, targetId: string) =>
      request<void>(`/annotations/${targetType}/${encodeURIComponent(targetId)}`, {
        method: 'DELETE',
      }),
  },
}

export type WordEntryResponse = WordEntry
