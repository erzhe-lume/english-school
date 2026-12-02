import { useEffect, useState } from 'react'
import { applySwUpdate, onSwUpdate } from '../lib/swUpdate'

/**
 * 换了新版本就在顶部挂一条窄提示。
 *
 * 这里不用 toast：toast 2.8 秒自己消失，而这条要一直留着「刷新」这个按钮，
 * 让用户自己挑时机（他可能正做到一半）。点「稍后」只清掉这一次，下次换版还会出来。
 */
export function SwUpdatePrompt() {
  const [pending, setPending] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => onSwUpdate(() => setPending(true)), [])

  if (!pending || dismissed) return null

  return (
    <div className="sw-update" role="status" aria-live="polite">
      <span className="sw-update-text">新版本已经装好，刷新一次就能用上。</span>
      <button type="button" className="btn small sw-update-action" onClick={applySwUpdate}>
        刷新
      </button>
      <button type="button" className="sw-update-later" onClick={() => setDismissed(true)}>
        稍后
      </button>
    </div>
  )
}
