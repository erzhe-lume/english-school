const BASE = process.env.API_BASE || 'http://localhost:8787/api'
let cookie = ''

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) }
  if (options.body && !headers['content-type']) headers['content-type'] = 'application/json'
  if (cookie) headers.cookie = cookie
  const res = await fetch(BASE + path, { ...options, headers })
  const setCookie = res.headers.get('set-cookie')
  if (setCookie) cookie = setCookie.split(';')[0]
  const text = await res.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  if (!res.ok) {
    throw new Error(`${options.method || 'GET'} ${path} -> ${res.status}: ${text}`)
  }
  return body
}

const json = (body) => ({ body: JSON.stringify(body) })

const guest = await api('/auth/guest', { method: 'POST' })
console.log('guest', guest.user.nickname, guest.user.isGuest)

const session = await api('/words/session?level=cet6&deck=core&limit=3')
console.log('session', session.items.map((item) => `${item.headword}#${item.id}`).join(', '))

const firstWord = session.items[0]
const review = await api(`/words/${firstWord.id}/review`, {
  method: 'POST',
  ...json({ result: 'known', mode: 'spell', errors: 0, durationMs: 1200 }),
})
console.log('review', review)

const added = await api('/notebook', {
  method: 'POST',
  ...json({ headword: firstWord.headword, contextEn: 'There is a strong correlation.', questionId: null }),
})
console.log('notebook add', added.item.headword, added.item.box, added.item.dueAt)

const notebook = await api('/notebook?level=cet6')
console.log('notebook list', notebook.items.length, notebook.items[0]?.headword)

const notebookSession = await api('/words/session?level=cet6&deck=notebook&limit=5')
console.log('notebook session', notebookSession.items.map((item) => item.headword))

const papers = await api('/papers')
const paper = papers.items[0]
console.log('paper', paper.id, paper.questionCount)

const created = await api('/attempts', { method: 'POST', ...json({ paperId: paper.id }) })
const attemptResponse = await api(`/attempts/${created.attemptId}`)
const attempt = attemptResponse.attempt
const section = attempt.sections[0]
const question = section.questions[0]
console.log('attempt', attempt.id, 'section', section.passageTitle, 'q', question.no, 'checked', question.checked)
console.log('leak check', question.correctAnswer, question.explanation, section.translation)

const saved = await api(`/attempts/${attempt.id}/answers/${question.id}`, {
  method: 'PUT',
  ...json({ selected: 'B', uncertain: 'B', timeMs: 5000 }),
})
console.log('saved', saved)

const submitted = await api(`/attempts/${attempt.id}/sections/${section.id}/submit`, { method: 'POST' })
const checked = submitted.section.questions[0]
console.log('submitted', submitted.section.correctCount, '/', submitted.section.totalCount, 'checked', checked.checked, 'correct', checked.isCorrect, 'answer', checked.correctAnswer)

const result = await api(`/attempts/${attempt.id}/result`)
console.log('result', result.result.correctCount, '/', result.result.totalCount, result.result.quadrants)

const dashboard = await api('/dashboard')
console.log('dashboard', {
  dueWords: dashboard.dashboard.dueWords,
  newWords: dashboard.dashboard.newWords,
  notebookCount: dashboard.dashboard.notebookCount,
  mastery: dashboard.dashboard.mastery,
  lastAttempt: dashboard.dashboard.lastAttempt?.status,
})
