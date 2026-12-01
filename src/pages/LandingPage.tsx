import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { IconArrowRight } from '../components/Icons'
import { DonateQr } from '../components/DonateQr'
import { markEnteredApp } from '../lib/landing'

type Facts = { papers: number; questions: number; words: number; audio: number }

export function LandingPage() {
  const navigate = useNavigate()
  const [facts, setFacts] = useState<Facts | null>(null)

  // 数字从健康检查里取，不在页面上写死 —— 题库还会长，写死的数字迟早会变成假话。
  useEffect(() => {
    let alive = true
    fetch('/api/health')
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (!alive || !body) return
        const counts = body.db?.counts || {}
        setFacts({
          papers: Number(counts.papers) || 0,
          questions: Number(counts.questions) || 0,
          words: Number(counts.words) || 0,
          audio: Number(body.audio?.files) || 0,
        })
      })
      .catch(() => null)
    return () => {
      alive = false
    }
  }, [])

  const enter = () => {
    markEnteredApp()
    navigate('/', { replace: true })
  }

  return (
    <div className="landing">
      <div className="landing-inner">
        <header className="landing-top">
          <span className="landing-brand">
            <span className="landing-seal" aria-hidden="true">
              过
            </span>
            <span className="landing-brand-text">
              过线
              <em>The Line</em>
            </span>
          </span>
          <div className="landing-top-actions">
            <Link className="landing-textlink" to="/login">
              登录 / 注册
            </Link>
          </div>
        </header>

        <main className="landing-hero">
          <p className="landing-eyebrow">英语学习 · 真题 · 单词</p>
          <h1>
            把真题做穿。
            <br />
            把单词记牢。
          </h1>
          <p className="landing-lede">
            现在收录 2016–2026 四六级真题 128 套：听力有逐句原文与中文对照，写作有范文，翻译有参考译文；单词按遗忘曲线排好。以后加考研、雅思也还在这一页。
          </p>
          <div className="landing-actions">
            <button className="btn btn-primary landing-cta" type="button" onClick={enter}>
              开始使用
              <IconArrowRight />
            </button>
            <Link className="btn btn-ghost landing-cta" to="/login">
              已有账号，登录
            </Link>
          </div>
          <p className="landing-fine">
            不注册也能练，进度记在当前浏览器里；登录后换设备可以把进度合并到同一个账号。
          </p>
        </main>

        <section className="landing-facts" aria-label="站点规模">
          <div>
            <strong>{facts ? facts.papers : '—'}</strong>
            <span>套真题</span>
          </div>
          <div>
            <strong>{facts ? facts.questions.toLocaleString('zh-CN') : '—'}</strong>
            <span>道题，全部带答案</span>
          </div>
          <div>
            <strong>{facts ? facts.words.toLocaleString('zh-CN') : '—'}</strong>
            <span>个词条，含真题例句</span>
          </div>
          <div>
            <strong>{facts ? facts.audio : '—'}</strong>
            <span>份听力音频</span>
          </div>
        </section>

        <section className="landing-notes" aria-label="这个站的取舍">
          <article>
            <h2>只做一件事</h2>
            <p>不做资讯、不做打卡社群、不卖课。打开就是今天该背的词和该做的那一套题。</p>
          </article>
          <article>
            <h2>数据是你自己的</h2>
            <p>题库、作答记录、生词本能随时导出成一份 JSON 带走；账号只用来同步进度，不拿去做别的。</p>
          </article>
          <article>
            <h2>看得出对错，也看得出为什么</h2>
            <p>每题都有解析与定位句，听力能点句跳转，写作和翻译给参考，而不是只给一个分数。</p>
          </article>
        </section>

        <section className="landing-donate" aria-label="赞赏">
          <div className="landing-donate-copy">
            <p className="landing-eyebrow">NO PAYWALL</p>
            <h2>免费的，也不打算收费</h2>
            <p>
              没有广告，没有会员墙。如果它帮你过了线，可以请我喝杯咖啡；不打赏，所有功能也一样开着。
            </p>
          </div>
          <DonateQr />
        </section>

        <footer className="landing-foot">
          <span>过线 · The Line</span>
          <span>读一页，记一个词。</span>
        </footer>
      </div>
    </div>
  )
}
