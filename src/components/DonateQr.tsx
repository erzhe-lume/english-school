import { useState } from 'react'

/**
 * 赞赏码。
 *
 * 二维码图片不写进仓库：把 `donate-qr.png` 放到 `public/` 就会自动出现。
 * 没放时渲染一块虚线占位，而不是一张碎图（图片 404 时浏览器会显示裂图标）。
 */
export function DonateQr({ size = 168 }: { size?: number }) {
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
          alt="赞赏码"
          width={size}
          height={size}
          loading="lazy"
          onError={() => setMissing(true)}
        />
      )}
      <figcaption>随缘就好，不打赏也能一直用。</figcaption>
    </figure>
  )
}
