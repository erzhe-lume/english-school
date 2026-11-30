import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api } from '../api'
import { newIdempotencyKey } from '../lib/idempotency'
import { useAuth } from '../auth'
import { useAsync } from '../lib/useAsync'
import { getAccent, setAccent, speak, speechAvailable, type Accent } from '../lib/speech'
import { useToast } from '../toast'
import { CardHead, ErrorState, LoadingBlock, Modal, PageHeader, Tag } from '../components/ui'
import { DonateQr } from '../components/DonateQr'
import {
  IconArrowRight,
  IconBook,
  IconChart,
  IconFlame,
  IconNotebook,
  IconSettings,
  IconTrash,
  IconUser,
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

  useEffect(() => {
    if (settingsState.data) {
      setGoal(settingsState.data.settings.dailyGoal)
      setActiveBook(settingsState.data.settings.activeBook)
      setExamDate(settingsState.data.settings.examDate)
      setReviewCap(settingsState.data.settings.reviewCap ?? 60)
    }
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

  const saveReviewCap = async (next: number) => {
    setSaving(true)
    try {
      const result = await api.settings.update({ reviewCap: next })
      setReviewCap(result.settings.reviewCap)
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
      link.download = `english-school-backup-${date}.json`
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
    <div className="page settings-page">
      <PageHeader
        eyebrow="ME"
        title="我的"
        description="账号、学习记录和偏好都在这；下面每一块都能点进去。"
      />

      <section className="me-links" aria-label="我的入口">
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

      <section className="settings-grid">
        <article className="card settings-card">
          <CardHead eyebrow="ACCOUNT" aside={<IconUser className="card-icon" />} />
          <h2>{user?.isGuest ? '游客模式' : user?.nickname}</h2>
          <p className="muted">
            {user?.isGuest
              ? '记录已经存在本机后端。注册后会把当前记录升级为账号，换设备也能继续。'
              : `当前账号：${user?.email || '已登录'}。学习记录跟着这个账号走。`}
          </p>
          <div className="button-row">
            {user?.isGuest ? (
              <Link className="btn btn-primary" to="/login">
                注册 / 登录 <IconArrowRight />
              </Link>
            ) : (
              <>
                <button className="btn btn-ghost" onClick={handleLogoutAll} title="其他设备上的登录会立即失效">
                  退出所有设备
                </button>
                <button className="btn btn-ghost" onClick={handleLogout}>
                  退出账号
                </button>
              </>
            )}
          </div>
        </article>

        <article className="card settings-card">
          <CardHead eyebrow="DAILY GOAL" aside={<IconSettings className="card-icon" />} />
          <h2>每天想学多少个词？</h2>
          <p className="muted">控制每日目标和一次单词练习的上限；选「不限制」就不截断，到期复习仍优先。</p>
          <div className="goal-chips" role="group" aria-label="每日目标">
            {GOAL_OPTIONS.map((value) => (
              <button
                key={value}
                type="button"
                className={`choice-chip${goal === value ? ' active' : ''}`}
                onClick={() => saveGoal(value)}
                disabled={saving}
                aria-pressed={goal === value}
              >
                {value} 词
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
          </div>
          <div className="settings-inline">
            <label className="settings-input">
              <span>自定义</span>
              <input
                type="number"
                min={5}
                max={100}
                step={5}
                value={goal === 0 ? '' : goal}
                placeholder="不限"
                onChange={(event) => setGoal(Number(event.target.value) || 0)}
              />
            </label>
            <button className="btn btn-primary small" onClick={() => saveGoal()} disabled={saving}>
              {saving ? '保存中…' : '保存目标'}
            </button>
          </div>
          {goal === 0 ? (
            <p className="micro-note">当前不限量：一次练习会把当天到期和新词一次排完。</p>
          ) : null}
        </article>

        <article className="card settings-card">
          <CardHead eyebrow="REVIEW QUOTA" aside={<Tag>{reviewCap} 个/天</Tag>} />
          <h2>到期复习一天做多少个？</h2>
          <p className="muted">
            攒了几天没学，到期词会堆到几百个。配额决定一天先放多少个出来，剩下的自动排到明天 ——
            它只管「到期复习」，不影响上面的每日新词目标。
          </p>
          <div className="goal-chips" role="group" aria-label="复习配额">
            {[30, 60, 100, 150].map((value) => (
              <button
                key={value}
                type="button"
                className={`choice-chip${reviewCap === value ? ' active' : ''}`}
                onClick={() => saveReviewCap(value)}
                disabled={saving}
                aria-pressed={reviewCap === value}
              >
                {value} 个
              </button>
            ))}
          </div>
          <div className="settings-inline">
            <label className="settings-input">
              <span>自定义</span>
              <input
                type="number"
                min={10}
                max={200}
                step={10}
                value={reviewCap}
                onChange={(event) => setReviewCap(Number(event.target.value) || 0)}
              />
            </label>
            <button className="btn btn-primary small" onClick={() => saveReviewCap(reviewCap)} disabled={saving}>
              {saving ? '保存中…' : '保存配额'}
            </button>
          </div>
          <p className="micro-note">
            配额太小时到期词会一直往后压；太大的话一次做不完，第二天还是同一批。
          </p>
        </article>

        <article className="card settings-card">
          <CardHead eyebrow="EXAM DATE" aside={<Tag tone="warm">{examDaysLabel(examDate)}</Tag>} />
          <h2>离考试还有几天？</h2>
          <p className="muted">
            记下考试日期，首页会出现倒计时；只剩不到一个月时，建议把每天的题量压到一套听力或一篇阅读。
          </p>
          <div className="settings-inline">
            <label className="settings-input">
              <span>考试日期</span>
              <input
                type="date"
                value={examDate}
                onChange={(event) => setExamDate(event.target.value)}
              />
            </label>
            <button className="btn btn-primary small" onClick={() => saveExamDate(examDate)} disabled={saving}>
              {saving ? '保存中…' : '保存日期'}
            </button>
            {examDate ? (
              <button className="btn btn-ghost small" onClick={() => saveExamDate('')} disabled={saving}>
                清除
              </button>
            ) : null}
          </div>
          <p className="micro-note">四六级一年两次：6 月中旬、12 月中旬的周六。</p>
        </article>

        <article className="card settings-card">
          <CardHead eyebrow="WORD BOOK" aside={<IconSettings className="card-icon" />} />
          <h2>当前词书</h2>
          <p className="muted">
            词书决定「待复习 / 未学」从哪本词表里统计，也决定单词练习默认抽哪本。切换不会清除已学记录。
          </p>
          <div className="book-choice-list" role="radiogroup" aria-label="当前词书">
            {(booksState.data?.items || []).map((book) => (
              <button
                key={book.id}
                type="button"
                role="radio"
                aria-checked={book.id === activeBook}
                className={`book-choice${book.id === activeBook ? ' active' : ''}`}
                onClick={() => chooseBook(book.id)}
                disabled={Boolean(switchingBook)}
              >
                <span className="book-choice-title">{book.title}</span>
                <span className="book-choice-meta">
                  {book.subtitle} · {book.wordCount} 词
                </span>
                {book.id === activeBook ? <span className="book-choice-badge">当前</span> : null}
              </button>
            ))}
          </div>
          {booksState.error ? <p className="micro-note">词书列表加载失败：{booksState.error}</p> : null}
        </article>

        <article className="card settings-card">
          <CardHead eyebrow="PRONUNCIATION" />
          <h2>单词发音</h2>
          <p className="muted">使用系统语音合成；选择口音后会影响单词卡和练习里的自动发音。</p>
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
          <p className="micro-note">
            {speechAvailable()
              ? '点击口音会试听一句；设置保存在当前浏览器，也可在单词页右上角随时切换。'
              : '当前浏览器没有可用的语音合成。'}
          </p>
        </article>

        <article className="card settings-card settings-data-card">
          <CardHead eyebrow="DATA" aside={<IconTrash className="card-icon" />} />
          <h2>备份与清空</h2>
          <p className="muted">
            导出包含单词复习、生词本、作答、草稿和批注的 JSON。清空学习数据会移除这些记录，但保留账号。
          </p>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => chooseImport(event.target.files?.[0] || null)}
          />
          <div className="button-row">
            <button className="btn btn-ghost" onClick={exportData} disabled={exporting}>
              {exporting ? '导出中…' : '导出 JSON'}
            </button>
            <button
              className="btn btn-ghost"
              onClick={() => importInputRef.current?.click()}
              disabled={restoring}
            >
              导入 JSON
            </button>
            <button
              className="btn btn-danger"
              onClick={() => {
                setClearConfirm('')
                setClearOpen(true)
              }}
            >
              清空学习数据
            </button>
          </div>
        </article>

        <article className="card settings-card me-donate-card">
          <CardHead eyebrow="SUPPORT" aside={<Tag>随缘</Tag>} />
          <h2>赞赏码</h2>
          <p className="muted">
            这里没有广告，也没有会员墙，所有功能都开着。如果它帮你省下一点时间，可以扫这里；不打赏也一直能用。
          </p>
          <DonateQr size={150} />
        </article>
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
