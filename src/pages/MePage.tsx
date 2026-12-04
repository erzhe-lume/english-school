import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api } from '../api'
import { newIdempotencyKey } from '../lib/idempotency'
import { useAuth } from '../auth'
import { useAsync } from '../lib/useAsync'
import type { UserSettings } from '../../shared/types'
import { useRevealGroup } from '../lib/motion'
import { getAccent, setAccent, speak, speechAvailable, type Accent } from '../lib/speech'
import { useToast } from '../toast'
import { ErrorState, LoadingBlock, Modal, PageHeader } from '../components/ui'
import {
  IconArrowRight,
  IconBook,
  IconChart,
  IconFlame,
  IconNotebook,
} from '../components/Icons'

const GOAL_OPTIONS = [10, 20, 30, 40]

function examDaysLabel(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '未设置'
  const target = new Date(`${date}T00:00:00`)
  const today = new Date()
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const days = Math.round((target.getTime() - midnight.getTime()) / 86_400_000)
  if (days > 0) return `还有 ${days} 天`
  if (days === 0) return '就是今天'
  return '已过去'
}

export function MePage() {
  const { user, logout, logoutEverywhere } = useAuth()
  const pageRef = useRevealGroup<HTMLDivElement>()
  const { show } = useToast()
  const settingsState = useAsync(() => api.settings.get(), [])
  const booksState = useAsync(() => api.wordbooks.system(), [])
  const [goal, setGoal] = useState(20)
  const [examDate, setExamDate] = useState('')
  const [reviewCap, setReviewCap] = useState(60)
  const [activeBook, setActiveBook] = useState('')
  const [switchingBook, setSwitchingBook] = useState('')
  const [saving, setSaving] = useState(false)
  const [accent, setAccentState] = useState<Accent>(getAccent())
  const [exporting, setExporting] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const [clearConfirm, setClearConfirm] = useState('')
  const [clearing, setClearing] = useState(false)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [restoreConfirm, setRestoreConfirm] = useState('')
  const [restoring, setRestoring] = useState(false)
  const [importBackup, setImportBackup] = useState<Record<string, unknown> | null>(null)
  const [importName, setImportName] = useState('')
  const importInputRef = useRef<HTMLInputElement>(null)
  // 一次导入意图一把键：选好文件时生成，重试复用，成功后清空
  const importKeyRef = useRef('')

  // 只在第一次拿到设置时灌入本地 state。之后 settingsState.data 的变化都来自
  // 我们自己刚保存成功的返回值（见 rememberSettings），再回灌一遍会把另一个
  // 输入框里还没保存的编辑冲掉。
  const hydratedRef = useRef(false)
  useEffect(() => {
    if (!settingsState.data || hydratedRef.current) return
    hydratedRef.current = true
    setGoal(settingsState.data.settings.dailyGoal)
    setActiveBook(settingsState.data.settings.activeBook)
    setExamDate(settingsState.data.settings.examDate)
    setReviewCap(settingsState.data.settings.reviewCap ?? 60)
  }, [settingsState.data])

  const chooseBook = async (bookId: string) => {
    if (bookId === activeBook || switchingBook) return
    setSwitchingBook(bookId)
    try {
      const result = await api.wordbooks.setActive(bookId)
      setActiveBook(result.activeBook)
      booksState.reload()
      show('当前词书已切换', 'success')
    } catch (error) {
      show(error instanceof Error ? error.message : '切换失败', 'error')
    } finally {
      setSwitchingBook('')
    }
  }

  if (settingsState.loading) return <LoadingBlock lines={5} />
  if (settingsState.error) {
    return <ErrorState message={settingsState.error} onRetry={settingsState.reload} />
  }

  /**
   * 保存成功后必须把服务端返回值写回 settingsState。
   * 只 setGoal 的话缓存里还是旧值，「值不一样才保存」的失焦判断就永远成立 ——
   * 每失焦一次就再发一条 PUT、再弹一次 toast，看起来像设置从来没存上。
   */
  const rememberSettings = (settings: UserSettings) => {
    settingsState.setData({ settings })
  }

  const saveReviewCap = async (next: number) => {
    setSaving(true)
    try {
      const result = await api.settings.update({ reviewCap: next })
      setReviewCap(result.settings.reviewCap)
      rememberSettings(result.settings)
      show('复习配额已更新', 'success')
    } catch (error) {
      show(error instanceof Error ? error.message : '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const saveExamDate = async (next: string) => {
    setSaving(true)
    try {
      const result = await api.settings.update({ examDate: next })
      setExamDate(result.settings.examDate)
      rememberSettings(result.settings)
      show(next ? '考试日期已记录' : '已清除考试日期', 'success')
    } catch (error) {
      show(error instanceof Error ? error.message : '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const saveGoal = async (nextGoal = goal) => {
    const safeGoal =
      nextGoal === 0 ? 0 : Math.min(100, Math.max(5, Math.round(nextGoal || 5)))
    setSaving(true)
    try {
      const result = await api.settings.update({ dailyGoal: safeGoal })
      setGoal(result.settings.dailyGoal)
      rememberSettings(result.settings)
      show(safeGoal === 0 ? '每日目标已设为不限' : '每日目标已更新', 'success')
    } catch (error) {
      show(error instanceof Error ? error.message : '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const chooseAccent = (next: Accent) => {
    setAccentState(next)
    setAccent(next)
    if (speechAvailable()) speak('Confidence comes from practice.', next)
    show(next === 'uk' ? '已切换为英音' : '已切换为美音', 'info')
  }

  const exportData = async () => {
    setExporting(true)
    try {
      const data = await api.account.export()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      const date = new Date().toISOString().slice(0, 10)
      link.href = url
      // 文件名给用户看，用现在的品牌；JSON 里的 app 字段是**备份格式标识**，
      // 仍是 english-school（改了就导不进老备份），两件事不要混。
      link.download = `the-line-backup-${date}.json`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
      show('备份已导出', 'success')
    } catch (error) {
      show(error instanceof Error ? error.message : '导出失败', 'error')
    } finally {
      setExporting(false)
    }
  }

  const chooseImport = async (file: File | null) => {
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text()) as Record<string, unknown>
      if (parsed.app !== 'english-school' || Number(parsed.version) !== 1) {
        show('这不是过线的备份文件', 'error')
        return
      }
      setImportBackup(parsed)
      setImportName(file.name)
      setRestoreConfirm('')
      setRestoreOpen(true)
      // 选好文件就定下这一次导入的键：中途超时、用户再点一次，带的是同一把键，
      // 服务端只认第一次（见 server/idempotency.ts）。
      importKeyRef.current = newIdempotencyKey()
    } catch {
      show('备份文件无法解析', 'error')
    } finally {
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const restoreData = async () => {
    if (!importBackup || restoreConfirm.trim() !== '恢复') return
    setRestoring(true)
    try {
      const result = await api.account.import(importBackup, { idempotencyKey: importKeyRef.current })
      setRestoreOpen(false)
      setRestoreConfirm('')
      importKeyRef.current = ''
      show(`已恢复 ${result.imported.attempts || 0} 次作答、${result.imported.wordReviews || 0} 个单词记录`, 'success')
      window.setTimeout(() => window.location.assign('/'), 500)
    } catch (error) {
      // 超时≠失败：服务端的事务是同步的，很可能已经写完了。这时催用户重试只会造成第二遍导入
      // （幂等键会挡住，但话得先说清楚）。
      if (error instanceof ApiError && (error.code === 'TIMEOUT' || error.status === 0)) {
        show('这次请求超时了。服务端可能已经恢复完成，先刷新页面核对数据，再决定要不要重试。', 'error')
      } else {
        show(error instanceof Error ? error.message : '恢复失败', 'error')
      }
    } finally {
      setRestoring(false)
    }
  }

  const clearData = async () => {
    if (clearConfirm.trim() !== '清空') return
    setClearing(true)
    try {
      await api.account.clear()
      setClearOpen(false)
      setClearConfirm('')
      show('学习数据已清空，账号保留', 'success')
      window.setTimeout(() => window.location.assign('/'), 450)
    } catch (error) {
      show(error instanceof Error ? error.message : '清空失败', 'error')
    } finally {
      setClearing(false)
    }
  }

  const handleLogoutAll = async () => {
    try {
      await logoutEverywhere()
      show('已让所有设备退出，这台回到游客模式', 'success')
    } catch (error) {
      show(error instanceof Error ? error.message : '退出失败', 'error')
    }
  }

  const handleLogout = async () => {
    try {
      await logout()
      show('已退出账号，回到游客模式', 'info')
      window.location.assign('/')
    } catch (error) {
      show(error instanceof Error ? error.message : '退出失败', 'error')
    }
  }

  return (
    <div className="page me-page" ref={pageRef}>
      <div className="reveal" data-reveal>
      <PageHeader
        eyebrow="ME"
        title="我的"
        description="账号、学习入口和每天的节奏，都收在这一页。"
      />
      </div>

      <section className="me-account reveal" aria-label="账号" data-reveal>
        <span className="me-avatar" aria-hidden="true">
          {user?.isGuest ? '游' : (user?.nickname || '我').slice(0, 1)}
        </span>
        <div className="me-account-body">
          <strong>{user?.isGuest ? '游客模式' : user?.nickname}</strong>
          <small>
            {user?.isGuest
              ? '记录存在当前浏览器；登录后会把现在的进度并进账号。'
              : user?.email || '已登录，进度跟着这个账号走。'}
          </small>
        </div>
        <div className="me-account-actions">
          {user?.isGuest ? (
            <Link className="btn btn-primary small" to="/login">
              登录 / 注册 <IconArrowRight />
            </Link>
          ) : (
            <>
              <button
                className="btn btn-ghost small"
                onClick={handleLogoutAll}
                title="其他设备上的登录会立即失效"
              >
                退出所有设备
              </button>
              <button className="btn btn-ghost small" onClick={handleLogout}>
                退出
              </button>
            </>
          )}
        </div>
      </section>

      <section className="me-links reveal" aria-label="学习入口" data-reveal>
        <Link className="me-link" to="/stats">
          <IconChart />
          <span>
            <strong>学习画像</strong>
            <small>正确率 · 薄弱题型 · 30 天趋势</small>
          </span>
          <IconArrowRight />
        </Link>
        <Link className="me-link" to="/mistakes">
          <IconFlame />
          <span>
            <strong>错题本</strong>
            <small>按篇章聚合，整篇回看</small>
          </span>
          <IconArrowRight />
        </Link>
        <Link className="me-link" to="/notebook">
          <IconNotebook />
          <span>
            <strong>生词本</strong>
            <small>带着原句回来复习</small>
          </span>
          <IconArrowRight />
        </Link>
        <Link className="me-link" to="/words">
          <IconBook />
          <span>
            <strong>我的词书</strong>
            <small>切换词书，看每天该背哪些</small>
          </span>
          <IconArrowRight />
        </Link>
      </section>

      <section className="me-section reveal" aria-label="学习节奏" data-reveal>
        <h2 className="me-section-title">学习节奏</h2>

        <div className="me-panel">
        <div className="me-row">
          <div className="me-row-head">
            <span className="me-row-label">每日新词</span>
            <span className="me-row-value">{goal === 0 ? '不限制' : `${goal} 词`}</span>
            <p className="me-row-hint">每天新学多少个词；复习不算在这份额度里。</p>
          </div>
          <div className="goal-chips" role="group" aria-label="每日新词目标">
            {GOAL_OPTIONS.map((value) => (
              <button
                key={value}
                type="button"
                className={`choice-chip${goal === value ? ' active' : ''}`}
                onClick={() => saveGoal(value)}
                disabled={saving}
                aria-pressed={goal === value}
              >
                {value}
              </button>
            ))}
            <button
              type="button"
              className={`choice-chip unlimited${goal === 0 ? ' active' : ''}`}
              onClick={() => saveGoal(0)}
              disabled={saving}
              aria-pressed={goal === 0}
            >
              不限制
            </button>
            <label className="me-number">
              <input
                type="number"
                min={5}
                max={100}
                step={5}
                value={goal === 0 ? '' : goal}
                placeholder="自定义"
                aria-label="自定义每日新词"
                onChange={(event) => setGoal(Number(event.target.value) || 0)}
                onBlur={() => {
                  // settingsState.data 里是「最近一次成功保存的值」（saveGoal 会写回），
                  // 只有真的改了才发请求，否则每失焦一次就重复 PUT 一次。
                  if (settingsState.data && goal !== settingsState.data.settings.dailyGoal) void saveGoal()
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void saveGoal()
                  }
                }}
              />
              <span className="me-number-unit">词</span>
            </label>
          </div>
        </div>

        <div className="me-row">
          <div className="me-row-head">
            <span className="me-row-label">到期复习上限</span>
            <span className="me-row-value">{reviewCap} 个/天</span>
            <p className="me-row-hint">攒了几天没学时，配额决定一天先放多少个到期词，剩下的顺延到明天。</p>
          </div>
          <div className="goal-chips" role="group" aria-label="到期复习上限">
            {[30, 60, 100, 150].map((value) => (
              <button
                key={value}
                type="button"
                className={`choice-chip${reviewCap === value ? ' active' : ''}`}
                onClick={() => saveReviewCap(value)}
                disabled={saving}
                aria-pressed={reviewCap === value}
              >
                {value}
              </button>
            ))}
            <label className="me-number">
              <input
                type="number"
                min={10}
                max={200}
                step={10}
                value={reviewCap}
                aria-label="自定义到期复习上限"
                onChange={(event) => setReviewCap(Number(event.target.value) || 0)}
                onBlur={() => {
                  // 同上：与最近一次保存成功的配额比，别每次失焦都重发一遍。
                  if (settingsState.data && reviewCap !== settingsState.data.settings.reviewCap) void saveReviewCap(reviewCap)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void saveReviewCap(reviewCap)
                  }
                }}
              />
              <span className="me-number-unit">个/天</span>
            </label>
          </div>
        </div>

        <div className="me-row">
          <div className="me-row-head">
            <span className="me-row-label">考试日期</span>
            <span className="me-row-value">{examDaysLabel(examDate)}</span>
            <p className="me-row-hint">设一个日期，今日配比和倒计时都按它算。</p>
          </div>
          <div className="me-inline">
            <input
              type="date"
              value={examDate}
              aria-label="考试日期"
              onChange={(event) => {
                const next = event.target.value
                setExamDate(next)
                // 选完日期即存：少一个「保存」按钮，也少一次「我到底存上了没」的犹豫
                void saveExamDate(next)
              }}
            />
            {examDate ? (
              <button type="button" className="text-link" onClick={() => void saveExamDate('')} disabled={saving}>
                清除
              </button>
            ) : null}
          </div>
        </div>

        <div className="me-row">
          <div className="me-row-head">
            <span className="me-row-label">当前词书</span>
            <span className="me-row-value">
              {(booksState.data?.items || []).find((book) => book.id === activeBook)?.wordCount ?? '—'} 词
            </span>
          </div>
          <div className="me-inline">
            <select
              value={activeBook}
              aria-label="当前词书"
              onChange={(event) => chooseBook(event.target.value)}
              disabled={Boolean(switchingBook)}
            >
              {(booksState.data?.items || []).map((book) => (
                <option key={book.id} value={book.id}>
                  {book.title}
                </option>
              ))}
            </select>
          </div>
          {booksState.error ? <p className="me-row-hint">词书列表加载失败：{booksState.error}</p> : null}
        </div>

        <div className="me-row">
          <div className="me-row-head">
            <span className="me-row-label">单词发音</span>
            <span className="me-row-value">{accent === 'us' ? '美音' : '英音'}</span>
            <p className="me-row-hint">
              {speechAvailable() ? '换口音会试听一句；单词页右上角随时也能切换。' : '当前浏览器没有可用的语音合成。'}
            </p>
          </div>
          <div className="accent-chips" role="group" aria-label="发音口音">
            <button
              type="button"
              className={`choice-chip${accent === 'us' ? ' active' : ''}`}
              onClick={() => chooseAccent('us')}
              aria-pressed={accent === 'us'}
            >
              美音 · US
            </button>
            <button
              type="button"
              className={`choice-chip${accent === 'uk' ? ' active' : ''}`}
              onClick={() => chooseAccent('uk')}
              aria-pressed={accent === 'uk'}
            >
              英音 · UK
            </button>
          </div>
        </div>
        </div>
      </section>

      <section className="me-section reveal" aria-label="数据" data-reveal>
        <h2 className="me-section-title">数据</h2>
        <div className="me-panel">
        <div className="me-row me-row-note-first">
          <div className="me-row-head">
            <span className="me-row-label">备份与清空</span>
            <p className="me-row-hint">
              导出包含单词复习、生词本、作答、草稿和批注的 JSON；清空只移除学习记录，账号和每日目标留着。
            </p>
          </div>
          <input
            ref={importInputRef}
            aria-hidden="true"
            tabIndex={-1}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => chooseImport(event.target.files?.[0] || null)}
          />
          <div className="button-row">
            <button className="btn btn-ghost small" onClick={exportData} disabled={exporting}>
              {exporting ? '导出中…' : '导出 JSON'}
            </button>
            <button
              className="btn btn-ghost small"
              onClick={() => importInputRef.current?.click()}
              disabled={restoring}
            >
              导入 JSON
            </button>
            <button
              className="btn btn-danger small"
              onClick={() => {
                setClearConfirm('')
                setClearOpen(true)
              }}
            >
              清空学习数据
            </button>
          </div>
        </div>
        </div>
      </section>

      <Modal
        open={restoreOpen}
        title="恢复备份？"
        onClose={() => (restoring ? null : setRestoreOpen(false))}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setRestoreOpen(false)} disabled={restoring}>
              取消
            </button>
            <button
              className="btn btn-danger"
              onClick={restoreData}
              disabled={restoring || restoreConfirm.trim() !== '恢复'}
            >
              {restoring ? '恢复中…' : '确认恢复'}
            </button>
          </>
        }
      >
        <p>将从「{importName}」恢复，并覆盖当前单词复习、生词本、作答、草稿、批注、自评、自定义词书和本地词书显示设置。</p>
        <p className="muted">账号和密码不变；备份里的每日目标和已移除的本地词书会一起恢复。建议先导出当前数据。</p>
        {importBackup ? (
          <p className="micro-note">
            备份包含 {Array.isArray(importBackup.attempts) ? importBackup.attempts.length : 0} 次作答、
            {Array.isArray(importBackup.notebook) ? importBackup.notebook.length : 0} 个生词、
            {Array.isArray(importBackup.annotations) ? importBackup.annotations.length : 0} 份批注、{Array.isArray(importBackup.customWordbooks) ? importBackup.customWordbooks.length : 0} 本自定义词书。
          </p>
        ) : null}
        <label className="settings-input">
          <span>输入“恢复”确认</span>
          <input
            value={restoreConfirm}
            onChange={(event) => setRestoreConfirm(event.target.value)}
            placeholder="恢复"
            autoComplete="off"
          />
        </label>
      </Modal>

      <Modal
        open={clearOpen}
        title="清空学习数据？"
        onClose={() => (clearing ? null : setClearOpen(false))}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setClearOpen(false)} disabled={clearing}>
              取消
            </button>
            <button
              className="btn btn-danger"
              onClick={clearData}
              disabled={clearing || clearConfirm.trim() !== '清空'}
            >
              {clearing ? '清空中…' : '确认清空'}
            </button>
          </>
        }
      >
        <p>会清空单词复习记录、单词日志、生词本、全部作答、作文/翻译草稿和批注；导入的自定义词书和本地词书显示设置保留。</p>
        <p className="muted">账号和每日目标保留。建议先导出 JSON 备份。</p>
        <label className="settings-input">
          <span>输入“清空”确认</span>
          <input
            value={clearConfirm}
            onChange={(event) => setClearConfirm(event.target.value)}
            placeholder="清空"
            autoComplete="off"
          />
        </label>
      </Modal>
    </div>
  )
}

