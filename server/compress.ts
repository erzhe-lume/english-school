import path from 'node:path'
import zlib from 'node:zlib'
import type { NextFunction, Request, Response } from 'express'

/**
 * 零依赖的 gzip 中间件 + 缓存头。
 *
 * 之前整站既没有压缩也没有 Cache-Control：`index.html` 与 190 KB 的 JS 每次
 * 冷启动都要重新走一遍网络，`/api/papers` 的 JSON 更是原样吐出去。
 * 这里只对文本类响应做压缩（音频、图片跳过），并按路径给缓存策略：
 * - `/assets/*`：文件名带 hash，可以 immutable 一年；
 * - `/`、`/index.html`、`/sw.js`：no-cache，保证发版后立刻生效；
 * - `/api/*`：no-store，作答数据不进任何缓存。
 */

const COMPRESSIBLE = /^(?:text\/|application\/(?:json|javascript|xml|manifest\+json)|image\/svg\+xml)/i
const MIN_BYTES = 1024

export function compression(req: Request, res: Response, next: NextFunction): void {
  const accept = String(req.headers['accept-encoding'] || '')
  if (!/\bgzip\b/i.test(accept)) {
    next()
    return
  }
  const originalEnd = res.end.bind(res) as Response['end']
  const originalWrite = res.write.bind(res) as Response['write']
  const chunks: Buffer[] = []
  let buffering = true

  res.write = ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
    if (buffering && chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string, (encoding as BufferEncoding) || 'utf8'))
      return true
    }
    return originalWrite(chunk as never, encoding as never, cb as never)
  }) as Response['write']

  res.end = ((chunk?: unknown, encoding?: unknown, cb?: unknown) => {
    if (!buffering) {
      originalEnd(chunk as never, encoding as never, cb as never)
      return res
    }
    if (chunk && typeof chunk !== 'function') {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string, (encoding as BufferEncoding) || 'utf8'))
    }
    buffering = false
    const body = Buffer.concat(chunks)
    const type = String(res.getHeader('content-type') || '')
    const status = res.statusCode
    const alreadyEncoded = res.hasHeader('content-encoding')
    const partial = status === 206 || status === 304
    if (body.length < MIN_BYTES || alreadyEncoded || partial || !COMPRESSIBLE.test(type)) {
      originalEnd(body as never, (cb as never) ?? undefined)
      return res
    }
    const gzipped = zlib.gzipSync(body, { level: 6 })
    res.setHeader('Content-Encoding', 'gzip')
    res.setHeader('Content-Length', String(gzipped.length))
    res.setHeader('Vary', 'Accept-Encoding')
    originalEnd(gzipped as never, (cb as never) ?? undefined)
    return res
  }) as Response['end']

  next()
}

export function cacheHeaders(req: Request, res: Response, next: NextFunction): void {
  const url = req.path
  if (url.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store')
  } else if (url.startsWith('/assets/')) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  } else if (url === '/sw.js') {
    res.setHeader('Cache-Control', 'no-cache')
  } else if (url === '/' || url === '/index.html' || !path.extname(url)) {
    // SPA 入口与其回退：手动带 hash 的资源可以长缓存，入口必须回源校验
    res.setHeader('Cache-Control', 'no-cache')
  }
  next()
}

