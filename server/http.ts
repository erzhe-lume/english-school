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

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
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
  console.error(err)
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' } })
}
