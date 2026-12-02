import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { IconArrowRight } from '../components/Icons'
import { DonateQr } from '../components/DonateQr'
import { markEnteredApp } from '../lib/landing'

export function LandingPage() {
  const navigate = useNavigate()
  const [qrOpen, setQrOpen] = useState(false)

  const enter = () => {
    markEnteredApp()
    navigate('/today', { replace: true })
  }

  const enterWords = () => {
    markEnteredApp()
    navigate('/words')
  }

  return (
    <div className="landing">
      {/* 背景装饰：装订线、抄写本的横格、一个竖排的「过线」水印。
          全是纯装饰，不进无障碍树，不接事件，也不撑任何尺寸。 */}
      <div className="landing-bg" aria-hidden="true">
        <span className="landing-bg-bind" />
        <span className="landing-bg-rule" />
        <span className="landing-bg-mark">过线</span>
      </div>

      <div className="landing-halo" aria-hidden="true" />

      <header className="landing-top">
        <span className="landing-brand">
          过线<em>THE LINE</em>
        </span>
        <Link className="landing-top-link" to="/login">
          登录 / 注册
        </Link>
      </header>

      {/* 开场只回答两件事：这是什么，我该点哪儿。
          标语不写分数、不写通过率 —— 线不是分数线。 */}
      <main className="landing-stage">
        {/* 卷首的小引：一个朱砂短横 + 英文名，给标题压个韵脚 */}
        <p className="landing-kicker">
          <span className="landing-kicker-dash" aria-hidden="true" />
          THE LINE
        </p>

        <h1 className="landing-title">
          <span className="landing-line" style={{ ['--i' as string]: 0 }}>
            所谓过线，
          </span>
          <span className="landing-line landing-line-accent" style={{ ['--i' as string]: 1 }}>
            是穿过语言的<em>隔阂</em>。
          </span>
        </h1>

        <p className="landing-sub">
          线的那边，没有翻译，
          <br />
          只有原声与真相。
        </p>

        <p className="landing-note">
          四级・六级・考研 —— 先闯过试卷，再通往世界。
        </p>

        {/* 一条极细的地平线：整页唯一的横线，也是「线」这个字的落点 */}
        <span className="landing-horizon" aria-hidden="true" />

        <nav className="landing-ctas" aria-label="入口">
          <button className="landing-cta landing-cta-primary" type="button" onClick={enter}>
            开始刷真题
            <IconArrowRight />
          </button>
          <button className="landing-cta" type="button" onClick={enterWords}>
            先背单词
          </button>
        </nav>
      </main>

      <footer className="landing-foot">
        <span>过线 · 2026</span>
        <span className="landing-donate">
          <button
            type="button"
            className="landing-donate-link"
            aria-expanded={qrOpen}
            aria-controls="landing-donate-qr"
            onClick={() => setQrOpen((open) => !open)}
          >
            <span aria-hidden="true">🍗</span>
            {qrOpen ? '收起' : '请作者吃个鸡腿'}
          </button>
          <span
            id="landing-donate-qr"
            className={`landing-donate-pop${qrOpen ? ' is-open' : ''}`}
          >
            <DonateQr size={132} caption="它帮上你就好。" />
          </span>
        </span>
        <span>读一页，记一个词。</span>
      </footer>
    </div>
  )
}
