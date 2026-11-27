import { Link } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { MasteryBars, QuadrantGrid, WeekChart } from '../components/Charts'
import { ErrorState, LoadingBlock, PageHeader, StatTile } from '../components/ui'
import { IconArrowRight } from '../components/Icons'

export function StatsPage() {
  const { data, loading, error, reload } = useAsync(
    () => api.dashboard.get().then((result) => result.dashboard),
    [],
  )

  if (loading) return <LoadingBlock lines={6} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const learned = data.mastery.reduce((sum, value) => sum + value, 0)
  const due = data.dueWords

  return (
    <div className="page stats-page">
      <PageHeader
        eyebrow="STATS"
        title="看见自己的节奏。"
        description="不追连续打卡，先看今天有没有留下痕迹。"
      />

      <section className="stat-grid">
        <StatTile label="连续学习" value={`${data.streak} 天`} hint="单词或真题都算" accent />
        <StatTile
          label="今天单词"
          value={data.todayWords}
          hint={data.dailyGoal > 0 ? `目标 ${data.dailyGoal}` : '目标不限'}
        />
        <StatTile
          label="真题完成"
          value={data.papers.finishedAttempts}
          hint={`平均正确率 ${data.papers.averageAccuracy}%`}
        />
        <StatTile label="已学单词" value={learned} hint={`${due} 个待复习`} />
      </section>

      <section className="stats-two-column">
        <article className="card">
          <div className="card-topline">
            <span className="eyebrow">RHYTHM · 7 DAYS</span>
          </div>
          <WeekChart data={data.week} />
        </article>
        <article className="card">
          <div className="card-topline">
            <span className="eyebrow">MASTERY</span>
          </div>
          <MasteryBars mastery={data.mastery} newWords={data.newWords} />
          <p className="micro-note">五档盒子 + 未学，比一个“已掌握”总数更有用。</p>
        </article>
      </section>

      <section className="card stats-confidence">
        <div className="card-topline">
          <span className="eyebrow">CONFIDENCE CALIBRATION</span>
          <span className="muted small">只统计已完成的真题</span>
        </div>
        <QuadrantGrid quadrants={data.papers.quadrants} />
        <div className="insight-line">
          <p>
            {data.papers.quadrants.uncertainCorrect > 0
              ? `你有 ${data.papers.quadrants.uncertainCorrect} 题是“不确定但答对”。这些题下一次还会摇摆，值得重看定位句。`
              : '还没有“蒙对”的样本。继续把不确定标出来，才能看见真实的掌握边界。'}
          </p>
          <Link className="text-link" to="/papers">
            再刷一套 <IconArrowRight />
          </Link>
        </div>
      </section>

      <section className="card stats-next">
        <div>
          <span className="eyebrow">NEXT</span>
          <h2>今天还剩 {due} 个待复习词</h2>
          <p className="muted">先清一轮短复习，再去读文章。</p>
        </div>
        <div className="button-row">
          <Link className="btn btn-primary" to="/words/session?deck=all&mode=spell">
            去拼写 <IconArrowRight />
          </Link>
          <Link className="btn btn-ghost" to="/words/session?deck=all&mode=recall">
            去认词
          </Link>
          <Link className="btn btn-ghost" to="/mistakes">
            错题回顾
          </Link>
        </div>
      </section>
    </div>
  )
}
