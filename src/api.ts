import type {
  AnnotationDoc,
  CustomWordBook,
  UserSettings,
  AnnotationResponse,
  MistakeItem,
  SelfAssessment,
  AnnotationTargetType,
  AttemptDetail,
  AttemptHistoryItem,
  DashboardData,
  LookupEntry,
  NotebookItem,
  PaperDetail,
  PaperSummary,
  ResultSummary,
  Scope,
  SectionPractice,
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
}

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
  const res = await fetch(`/api${path}`, init)
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    const error = (data as { error?: { code?: string; message?: string } })?.error
    throw new ApiError(res.status, error?.code || 'REQUEST_FAILED', error?.message || '请求失败')
  }
  return data as T
}

export interface WordSessionResponse {
  items: WordSessionItem[]
  dueCount: number
  newCount: number
}

export const api = {
  auth: {
    me: () => request<{ user: User }>('/auth/me'),
    guest: () => request<{ user: User }>('/auth/guest', { method: 'POST' }),
    register: (input: { email: string; password: string; nickname: string }) =>
      request<{ user: User }>('/auth/register', { method: 'POST', body: input }),
    login: (input: { email: string; password: string }) =>
      request<{ user: User }>('/auth/login', { method: 'POST', body: input }),
    logout: () => request<void>('/auth/logout', { method: 'POST' }),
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
      request<{ entry: LookupEntry }>(`/words/dict/lookup?q=${encodeURIComponent(q)}`),
    list: (level = 'cet6', deck = 'core', q = '') =>
      request<{ items: WordSessionItem[] }>(
        `/words?level=${level}&deck=${deck}&q=${encodeURIComponent(q)}`,
      ),
  },
  wordbooks: {
    list: () =>
      request<{ items: CustomWordBook[]; hiddenSystem: string[] }>('/wordbooks'),
    get: (bookId: string) =>
      request<{ book: CustomWordBook; words: WordSessionItem[] }>(
        `/wordbooks/${encodeURIComponent(bookId)}`,
      ),
    import: (input: {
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
    }) =>
      request<{ book: CustomWordBook; imported: number }>('/wordbooks/import', {
        method: 'POST',
        body: input,
      }),
    remove: (bookId: string) =>
      request<void>(`/wordbooks/${encodeURIComponent(bookId)}`, { method: 'DELETE' }),
    hideSystem: (bookId: string) =>
      request<void>('/wordbooks/hidden', { method: 'POST', body: { bookId } }),
    restoreSystem: (bookId: string) =>
      request<void>(`/wordbooks/hidden/${encodeURIComponent(bookId)}`, { method: 'DELETE' }),
  },
  notebook: {
    list: (level = 'cet6', q = '') =>
      request<{ items: NotebookItem[] }>(
        `/notebook?level=${level}&q=${encodeURIComponent(q)}`,
      ),
    add: (input: {
      headword: string
      form?: string
      contextEn: string
      questionId?: number | null
    }) => request<{ item: NotebookItem }>('/notebook', { method: 'POST', body: input }),
    remove: (wordId: number) =>
      request<void>(`/notebook/${wordId}`, { method: 'DELETE' }),
  },
  papers: {
    list: (scope: Scope = 'reading') =>
      request<{ items: PaperSummary[] }>(`/papers?scope=${scope}`),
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
    list: () => request<{ items: MistakeItem[]; total: number }>('/mistakes'),
  },
  settings: {
    get: () => request<{ settings: UserSettings }>('/settings'),
    update: (input: UserSettings) =>
      request<{ settings: UserSettings }>('/settings', { method: 'PUT', body: input }),
  },
  account: {
    export: () => request<Record<string, unknown>>('/account/export'),
    clear: () =>
      request<{ cleared: true; before: Record<string, number> }>('/account/data', {
        method: 'DELETE',
      }),
    import: (backup: Record<string, unknown>) =>
      request<{ imported: Record<string, number> }>('/account/import', {
        method: 'POST',
        body: backup,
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
