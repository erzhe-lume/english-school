import assert from 'node:assert/strict'
import test from 'node:test'
import Database from 'better-sqlite3'
import type { NextFunction, Request, Response } from 'express'
import { sameOriginOnly } from '../server/csrf'
import { instrumentDatabase } from '../server/db-timing'
import { newRequestId, truncateSql } from '../server/log'

/* ---------------------------------------------------------------- 日志工具 */

test('truncateSql 把多行 SQL 压成一行', () => {
  const flat = truncateSql(`
    SELECT  a,
            b
    FROM    t   WHERE a = ?
  `)
  assert.equal(flat, 'SELECT a, b FROM t WHERE a = ?')
})

test('truncateSql 超长截断并加省略号', () => {
  const long = `SELECT ${'very_long_column_name, '.repeat(20)}FROM t`
  const out = truncateSql(long, 40)
  assert.equal(out.length, 41)
  assert.ok(out.endsWith('…'))
})

test('truncateSql 空串安全', () => {
  assert.equal(truncateSql('   '), '')
})

test('newRequestId 是 8 位十六进制且不重复', () => {
  const a = newRequestId()
  const b = newRequestId()
  assert.match(a, /^[0-9a-f]{8}$/)
  assert.notEqual(a, b)
})

/* ------------------------------------------------------------ 跨站写保护 */

interface FakeRes {
  statusCode: number
  body: unknown
  status(code: number): FakeRes
  json(body: unknown): FakeRes
}

function fakeRes(): FakeRes {
  const res: FakeRes = {
    statusCode: 200,
    body: null,
    status(code) {
      res.statusCode = code
      return res
    },
    json(body) {
      res.body = body
      return res
    },
  }
  return res
}

function fakeReq(method: string, headers: Record<string, string> = {}) {
  const lower = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]))
  return {
    method,
    get: (name: string) => lower.get(name.toLowerCase()),
  } as unknown as Request
}

/** 跑一遍中间件，返回 res 与是否 next。 */
function run(req: Request): { res: FakeRes; nexted: boolean } {
  const res = fakeRes()
  let nexted = false
  const next: NextFunction = () => {
    nexted = true
  }
  sameOriginOnly(req, res as unknown as Response, next)
  return { res, nexted }
}

test('安全方法直接放行（哪怕带了跨站 Origin）', () => {
  const { nexted, res } = run(fakeReq('GET', { origin: 'http://evil.example' }))
  assert.equal(nexted, true)
  assert.equal(res.statusCode, 200)
})

test('Sec-Fetch-Site: cross-site 的写请求被拒 403', () => {
  const { nexted, res } = run(fakeReq('POST', { 'sec-fetch-site': 'cross-site' }))
  assert.equal(nexted, false)
  assert.equal(res.statusCode, 403)
  assert.equal((res.body as { error: { code: string } }).error.code, 'CROSS_ORIGIN')
})

test('Sec-Fetch-Site: same-origin 放行', () => {
  assert.equal(run(fakeReq('POST', { 'sec-fetch-site': 'same-origin' })).nexted, true)
})

test('Origin 与 Host 不一致时被拒', () => {
  const { res, nexted } = run(fakeReq('DELETE', { origin: 'http://evil.example', host: '127.0.0.1:8787' }))
  assert.equal(nexted, false)
  assert.equal(res.statusCode, 403)
})

test('Origin 与 Host 一致时放行', () => {
  const req = fakeReq('PATCH', { origin: 'http://127.0.0.1:8787', host: '127.0.0.1:8787' })
  assert.equal(run(req).nexted, true)
})

test('PUBLIC_ORIGIN 里的站点放行，退出后不再放行', () => {
  const previous = process.env.PUBLIC_ORIGIN
  process.env.PUBLIC_ORIGIN = 'https://guoxian.example, https://www.guoxian.example'
  try {
    const allowed = fakeReq('POST', { origin: 'https://guoxian.example', host: '10.0.0.2:8787' })
    assert.equal(run(allowed).nexted, true)
  } finally {
    if (previous === undefined) delete process.env.PUBLIC_ORIGIN
    else process.env.PUBLIC_ORIGIN = previous
  }
  const blocked = fakeReq('POST', { origin: 'https://guoxian.example', host: '10.0.0.2:8787' })
  assert.equal(run(blocked).res.statusCode, 403)
})

test('没有来源线索时放行（curl / 脚本）', () => {
  assert.equal(run(fakeReq('POST')).nexted, true)
})

test('Origin 头无法解析时被拒', () => {
  const { res, nexted } = run(fakeReq('POST', { origin: 'not-a-url', host: '127.0.0.1:8787' }))
  assert.equal(nexted, false)
  assert.equal(res.statusCode, 403)
})

/* ------------------------------------------------------------ 慢 SQL 计时 */

test('instrumentDatabase 不改变查询结果', () => {
  const db = new Database(':memory:')
  instrumentDatabase(db)
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT NOT NULL)')
  const insert = db.prepare('INSERT INTO t (name) VALUES (?)')
  for (const name of ['a', 'b']) assert.equal(insert.run(name).changes, 1)
  assert.deepEqual(db.prepare('SELECT name FROM t ORDER BY id').all(), [{ name: 'a' }, { name: 'b' }])
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM t').get() as { n: number }).n, 2)
  db.close()
})
