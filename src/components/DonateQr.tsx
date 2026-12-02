import { useState } from 'react'

/**
 * 赞赏码。
 *
 * 图片放 `public/donate-qr.png`，组件按它出图。换成别的图只要比例接近，
 * 版面不会跳；没放时渲染一块虚线占位，而不是一张碎图（404 会显示裂图标）。
 */
const QR_RATIO = 789 / 720

export function DonateQr({
  size = 168,
  caption = '谢谢你来用。',
}: {
  size?: number
  caption?: string
}) {
  const [missing, setMissing] = useState(false)
  return (
    <figure className="donate-qr">
      {missing ? (
        <div
          className="donate-qr-empty"
          style={{ width: size, height: size }}
          role="img"
          aria-label="赞赏码位置，暂未放置二维码"
        >
          <span>赞赏码</span>
          <small>暂未放置</small>
        </div>
      ) : (
        <img
          src="/donate-qr.png"
          alt="微信赞赏码"
          width={size}
          height={Math.round(size * QR_RATIO)}
          style={{ width: size }}
          loading="lazy"
          onError={() => setMissing(true)}
        />
      )}
      <figcaption>{caption}</figcaption>
    </figure>
  )
}
