import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { localTodayLabel } from '../lib/format'
import { WeekChart, QuadrantGrid } from '../components/Charts'
import { CardHead, ErrorState, LoadingBlock, PageHeader, StatTile, Tag } from '../components/ui'
import { IconArrowRight, IconBook, IconNotebook, IconPaper } from '../components/Icons'

/** 首页底部的三个快捷入口：结构一致，只在图标与文案上不同。 */
function QuickLink({
  to,
  icon,
  title,
  note,
}: {
  to: string
  icon: ReactNode
  title: string
  note: string
}) {
  return (
    <Link className="quick-link" to={to}>
      {icon}
      <span>
        <strong>{title}</strong>
        <small>{note}</small>
      </span>
      <IconArrowRight />
    </Link>
  )
}

export function TodayPage() {
  const { data, loading, error, reload } = useAsync(
    () => api.dashboard.get().then((result) => result.dashboard),
    [],
  )

  if (loading) return <LoadingBlock lines={7} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const availableWords = data.dueWords + data.newWords
  const learnedWords = data.mastery.reduce((sum, value) => sum + value, 0)
  const unlimitedGoal = data.dailyGoal <= 0
  const progress = unlimitedGoal
    ? 0
    : Math.min(100, Math.round((data.todayWords / data.dailyGoal) * 100))
  const lastAttempt = data.lastAttempt

  return (
    <div className="page today-page">
      <PageHeader
        eyebrow="TODAY"
        title="今天，读一页，记一个词。"
        description={`${localTodayLabel()} · 不用急着刷完，先把眼前这一段读懂。`}
      />

      <section className="today-grid">
        <article className="card plan-card">
          <CardHead
            eyebrow="DAILY PLAN"
            aside={<Tag tone="warm">{data.streak > 0 ? `连续 ${data.streak} 天` : '今天开始'}</Tag>}
          />
          <h2>今天的词</h2>
          <div className="plan-numbers">
            <div>
              <strong>{data.dueWords}</strong>
              <span>待复习</span>
            </div>
            <div className="plan-plus">+</div>
            <div>
              <strong>{data.newWords}</strong>
              <span>未学</span>
            </div>
            <div className="plan-total">
              <span>今日目标</span>
              <strong>{data.todayWords} / {unlimitedGoal ? '不限' : data.dailyGoal}</strong>
            </div>
          </div>
          {unlimitedGoal ? null : (
            <div className="progress-line" aria-label={`今日目标完成 ${progress}%`}>
              <span style={{ width: `${progress}%` }} />
            </div>
          )}
          <p className="plan-note">
            {availableWords > 0
              ? '先复习到期的词，再学新词。拼写时会逐字母校验，错三次自动给一个提示。'
              : '今天没有到期的词。可以去真题里捡几个生词，或者重读一篇做过的文章。'}
          </p>
          <div className="button-row">
            <Link className="btn btn-primary" to="/words/session?deck=all&mode=spell">
              键盘拼写
              <IconArrowRight />
            </Link>
            <Link className="btn btn-ghost" to="/words/session?deck=all&mode=recall">
              认词
            </Link>
          </div>
          <p className="micro-note">
            已掌握 {learnedWords} 词 · 生词本 {data.notebookCount} 词
          </p>
        </article>

        <div className="today-side">
          <article className="card continue-card">
            <CardHead eyebrow="PAPER" aside={<IconPaper className="card-icon" />} />
            {lastAttempt ? (
              <>
                <h2>{lastAttempt.paperTitle}</h2>
                <p className="muted">
                  {lastAttempt.status === 'in_progress'
                    ? lastAttempt.scope === 'writing'
                      ? '一篇写作还没提交，接着写完。'
                      : lastAttempt.scope === 'translation'
                        ? '一段翻译还没提交，接着译完。'
                        : lastAttempt.scope === 'listening'
                          ? '一套听力还没做完，戴上耳机继续。'
                          : `已答 ${lastAttempt.answeredCount} / ${lastAttempt.questionCount} 题，接着往下。`
                    : '这套已经交卷，可以看结果或再练一次。'}
                </p>
                <div className="mini-progress">
                  <span
                    style={{
                      width: `${
                        lastAttempt.status === 'in_progress' && lastAttempt.questionCount
                          ? Math.round((lastAttempt.answeredCount / lastAttempt.questionCount) * 100)
                          : lastAttempt.totalCount
                            ? Math.round((lastAttempt.correctCount / lastAttempt.totalCount) * 100)
                            : 0
                      }%`,
                    }}
                  />
                </div>
                {lastAttempt.status === 'in_progress' ? (
                  <Link className="text-link" to={`/practice/${lastAttempt.id}`}>
                    继续作答 <IconArrowRight />
                  </Link>
                ) : (
                  <Link className="text-link" to={`/result/${lastAttempt.id}`}>
                    查看结果 <IconArrowRight />
                  </Link>
                )}
              </>
            ) : (
              <>
                <h2>从一套真题开始</h2>
                <p className="muted">
                  共 {data.library.total} 套四六级真题；阅读、听力、写作、翻译和整卷都能练。
                </p>
                <Link className="text-link" to="/papers">
                  选一套真题 <IconArrowRight />
                </Link>
              </>
            )}
          </article>

          <article className="card notebook-hint-card">
            <CardHead eyebrow="NOTEBOOK" aside={<IconNotebook className="card-icon" />} />
            <h2>{data.notebookCount} 个生词</h2>
            <p className="muted">从真题解析里点关键词，它们会回到你的拼写队列。</p>
            <Link className="text-link" to="/notebook">
              打开生词本 <IconArrowRight />
            </Link>
          </article>
        </div>
      </section>

      <section className="today-lower">
        <article className="card chart-card">
          <CardHead eyebrow="LAST 7 DAYS" aside={<span className="muted small">单词与题目</span>} />
          <WeekChart data={data.week} />
        </article>

        <aside className="today-stats">
          <StatTile label="连续学习" value={`${data.streak} 天`} hint="今天做一题也算" accent />
          <StatTile
            label="今日单词"
            value={data.todayWords}
            hint={unlimitedGoal ? '目标不限' : `目标 ${data.dailyGoal}`}
          />
          <StatTile
            label="真题完成"
            value={data.papers.finishedAttempts}
            hint={`平均正确率 ${data.papers.averageAccuracy}%`}
          />
          <StatTile label="生词本" value={data.notebookCount} hint="来自真题" />
        </aside>
      </section>

      <section className="card confidence-card">
        <CardHead eyebrow="CONFIDENCE" aside={<span className="muted small">你标过的「不确定」</span>} />
        <QuadrantGrid quadrants={data.papers.quadrants} />
        <p className="micro-note">
          「稳错」最值得回看；「蒙对」是边界题，下一次还会摇摆。
        </p>
      </section>

      <section className="today-links" aria-label="快捷入口">
        <QuickLink
          to="/words"
          icon={<IconBook />}
          title="单词"
          note={`${data.wordBook?.title ?? '词书'} · ${data.dueWords + data.newWords} 词待学`}
        />
        <QuickLink
          to="/papers"
          icon={<IconPaper />}
          title="真题"
          note={`六级 ${data.library.cet6} 套 · 四级 ${data.library.cet4} 套`}
        />
        <QuickLink to="/notebook" icon={<IconNotebook />} title="生词本" note="带着原句回来复习" />
      </section>
    </div>
  )
}
