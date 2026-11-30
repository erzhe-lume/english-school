import { log } from './log'
import type { NextFunction, Request, RequestHandler, Response } from 'express'
import { ZodError } from 'zod'

export class HttpError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next)
  }
}

export function notFound(message = 'Not found'): never {
  throw new HttpError(404, 'NOT_FOUND', message)
}

export function badRequest(message: string): never {
  throw new HttpError(400, 'BAD_REQUEST', message)
}

/**
 * 400 但带业务错误码。
 *
 * 前端的错误提示是看 `code` 说话的（「还有小节未提交」「本节已经提交」要给出不同的
 * 下一步动作），所以这些场景不能一律落成 `BAD_REQUEST`。
 */
export function rejected(code: string, message: string): never {
  throw new HttpError(400, code, message)
}

/** 409：状态冲突（作答已结束、本节已提交、未提交就自评）。 */
export function conflict(code: string, message: string): never {
  throw new HttpError(409, code, message)
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  const reqId = (res.locals as { reqId?: string }).reqId ?? null
  // 有些错误不是我们自己抛的：express.static 找不到文件、sendFile 的 Range 不合法、
  // body-parser 的各种 limit，它们自带 4xx 的 status/statusCode。之前一律落成 500，
  // 用户看到「服务器内部错误」，日志里也看不出真正原因。
  const raw = err as { status?: number; statusCode?: number; code?: unknown; type?: string }
  const explicit = typeof raw?.status === 'number' ? raw.status : typeof raw?.statusCode === 'number' ? raw.statusCode : 0
  // 4xx 是用户输入问题，记 message 就够；5xx 才带 stack，方便直接定位。
  const status =
    err instanceof HttpError
      ? err.status
      : err instanceof ZodError || (err instanceof SyntaxError && 'body' in err)
        ? 400
        : explicit >= 400 && explicit <= 599
          ? explicit
          : 500
  log[status >= 500 ? 'error' : 'warn']({
    msg: 'handler-error',
    reqId,
    status,
    code: err instanceof HttpError ? err.code : err instanceof Error ? err.name : 'UNKNOWN',
    message: err instanceof Error ? err.message : String(err),
    ...(status >= 500 && err instanceof Error ? { stack: err.stack?.split('\n').slice(0, 4).join(' | ') } : {}),
  })
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: err.issues.map((issue) => issue.message).join('; '),
      },
    })
    return
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } })
    return
  }
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: '请求 JSON 格式不正确' } })
    return
  }
  // express.json 的 10mb 上限被突破时抛的是 PayloadTooLargeError（type = entity.too.large），
  // 它既不是 ZodError 也不是 HttpError，会一路掉进下面的 500 —— 用户看到「服务器内部错误」，
  // 而真正的原因只是「文件太大」。这里显式映射成 413，前端才知道该提示用户换个小文件。
  const bodyError = err as { type?: string; status?: number; statusCode?: number }
  if (bodyError?.type === 'entity.too.large' || bodyError?.status === 413 || bodyError?.statusCode === 413) {
    res.status(413).json({
      error: { code: 'PAYLOAD_TOO_LARGE', message: '请求体超过 10 MB 上限，请拆分后再试' },
    })
    return
  }
  if (explicit >= 400 && explicit <= 499) {
    const fallback: Record<number, { code: string; message: string }> = {
      400: { code: 'BAD_REQUEST', message: '请求不合法' },
      403: { code: 'FORBIDDEN', message: '没有访问权限' },
      404: { code: 'NOT_FOUND', message: '没有这个文件或页面' },
      416: { code: 'RANGE_NOT_SATISFIABLE', message: '请求的字节范围不合法' },
    }
    const mapped = fallback[explicit] ?? { code: 'REQUEST_REJECTED', message: '请求被拒绝' }
    res.status(explicit).json({ error: mapped })
    return
  }
  console.error(err)
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' } })
}
