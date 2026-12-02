import { Link } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { useCountUp, useRevealGroup } from '../lib/motion'
import { MasteryBars, QuadrantGrid, TrendChart, WeekChart } from '../components/Charts'
import { CardHead, ErrorState, LoadingBlock, PageHeader, StatTile } from '../components/ui'
import { IconArrowRight } from '../components/Icons'

export function StatsPage() {
  const { data, loading, error, reload } = useAsync(
    () => api.dashboard.get().then((result) => result.dashboard),
    [],
  )
  // hook 一律写在早返回之前（见 AGENTS.md）。
  const pageRef = useRevealGroup<HTMLDivElement>()
  const streak = useCountUp(data?.streak)
  const todayWords = useCountUp(data?.todayWords)
  const finished = useCountUp(data?.papers.finishedAttempts)
  const learnedCount = useCountUp(data?.mastery.reduce((sum, value) => sum + value, 0))

  if (loading) return <LoadingBlock lines={6} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const due = data.dueWords
  const q = data.papers.quadrants
  const quadrantTotal = q.confidentCorrect + q.uncertainCorrect + q.confidentWrong + q.uncertainWrong

  return (
    <div className="page stats-page" ref={pageRef}>
      <div className="reveal" data-reveal>
        <PageHeader
          eyebrow="STATS"
          title="看见自己的节奏。"
          description="不追连续打卡，先看今天有没有留下痕迹。"
        />
      </div>

      <section className="stat-grid reveal" data-reveal>
        <StatTile label="连续学习" value={`${streak} 天`} hint="单词或真题都算" accent />
        <StatTile
          label="今天单词"
          value={todayWords}
          hint={data.dailyGoal > 0 ? `目标 ${data.dailyGoal}` : '目标不限'}
        />
        <StatTile
          label="真题完成"
          value={finished}
          hint={`平均正确率 ${data.papers.averageAccuracy}%`}
        />
        <StatTile label="已学单词" value={learnedCount} hint={`${due} 个待复习`} />
      </section>

      <section className="stats-two-column reveal" data-reveal>
        <article className="card">
          <CardHead eyebrow="RHYTHM · 7 DAYS" />
          <WeekChart data={data.week} />
        </article>

        <article className="card">
          <CardHead eyebrow="MASTERY" />
          <MasteryBars mastery={data.mastery} newWords={data.newWords} />
          <p className="micro-note">按下次复习的远近分段 + 未学，比一个“已掌握”总数更有用。</p>
        </article>
      </section>

      <section className="card stats-trend reveal" data-reveal>
        <CardHead eyebrow="PROGRESS · 30 DAYS" aside={<span className="muted small">前一半 vs 后一半</span>} />
        <TrendChart data={data.trend} />
      </section>

      {data.papers.byType.length ? (
        <section className="card stats-by-type reveal" data-reveal>
          <CardHead
            eyebrow="BY QUESTION TYPE"
            aside={<span className="muted small">只统计已提交的题目</span>}
          />
          <table className="type-table">
            <thead>
              <tr>
                <th scope="col">题型</th>
                <th scope="col">正确率</th>
                <th scope="col">题量</th>
                <th scope="col">每题均时</th>
              </tr>
            </thead>
            <tbody>
              {data.papers.byType.map((row) => (
                <tr key={row.type}>
                  <th scope="row">{row.label}</th>
                  <td>
                    <span className="type-bar">
                      <i style={{ width: `${row.accuracy}%` }} />
                    </span>
                    <span className="type-accuracy">{row.accuracy}%</span>
                  </td>
                  <td className="tabular">
                    {row.correct} / {row.total}
                  </td>
                  <td className="tabular">{row.avgSeconds ? `${row.avgSeconds} 秒` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="micro-note">
            均时只统计本题内「作答前后」的停留时间，跳题与反复修改会累计进去。
          </p>
        </section>
      ) : null}

      <section className="card stats-confidence reveal" data-reveal>
        <CardHead eyebrow="CONFIDENCE CALIBRATION" aside={<span className="muted small">只统计已完成的真题</span>} />
        {quadrantTotal > 0 ? (
          <QuadrantGrid quadrants={data.papers.quadrants} />
        ) : null}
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

      <section className="card stats-next reveal" data-reveal>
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
