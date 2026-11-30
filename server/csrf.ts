import type { NextFunction, Request, Response } from 'express'

/**
 * 跨站写保护。
 *
 * 会话是 cookie（`SameSite=Lax`），Lax 已经挡掉绝大多数跨站 POST，
 * 但「顶层导航式表单提交」与老浏览器仍有缝隙。这里再补一道**同源校验**：
 * 对非安全方法（POST/PUT/PATCH/DELETE），只要浏览器给了来源线索，
 * 就必须和本站同源。
 *
 * 判据顺序（任一不通过即 403）：
 * 1. `Sec-Fetch-Site` 有值时必须是 `same-origin` / `none`（`none` 是地址栏直接输入）；
 * 2. `Origin` 有值时 host 必须等于 `Host` 头，或在 `PUBLIC_ORIGIN`（逗号分隔）里；
 * 3. 两个头都没有时放行 —— 这是 `curl`、服务端脚本、API 测试这类非浏览器客户端。
 *    它们不携带用户 cookie，天然不受 CSRF 影响，真正的门是会话本身。
 */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function allowedOrigins(): Set<string> {
  // `PUBLIC_ORIGIN` 是生产口径（反代后的对外地址）；
  // `CSRF_ALLOW_ORIGINS` 专门给开发用：`npm run dev` 里页面在 5180、接口在 8787，
  // 浏览器带的 Origin 是 5180，而 Host 是 8787，纯同源比对必然把每条写请求打进 403。
  return new Set(
    `${process.env.PUBLIC_ORIGIN || ''},${process.env.CSRF_ALLOW_ORIGINS || ''}`
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  )
}

export function sameOriginOnly(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method)) {
    next()
    return
  }

  const reject = (detail: string) => {
    res.status(403).json({
      error: { code: 'CROSS_ORIGIN', message: `跨站请求被拒绝：${detail}` },
    })
  }

  const site = (req.get('sec-fetch-site') || '').toLowerCase()
  if (site && site !== 'same-origin' && site !== 'none') {
    reject(`Sec-Fetch-Site: ${site}`)
    return
  }

  const origin = req.get('origin')
  if (origin) {
    let host = ''
    try {
      host = new URL(origin).host
    } catch {
      reject('Origin 头无法解析')
      return
    }
    const selfHost = req.get('host') || ''
    if (host !== selfHost && !allowedOrigins().has(origin)) {
      reject(`Origin: ${origin}`)
      return
    }
  }

  next()
}
