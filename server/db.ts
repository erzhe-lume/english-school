import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureSchema } from './schema'
import { ensureExtraWords, ensureSeed } from './seed-data'
import { migrateSrsLadder } from './srs-migrate'
import { ensureVocab, getActiveBook, setActiveBook } from './vocab'
import { refreshDictionaryIndex } from './dictionary'
import { instrumentDatabase } from './db-timing'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const DB_PATH = path.resolve(ROOT, process.env.DB_PATH || 'server/data/app.db')

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true })

export const db = new Database(DB_PATH)
// 计时必须在任何 prepare 之前挂上：db.prepare 是唯一入口，套在这里
// 所有数据模块都自动获得「慢查询打日志」，一行都不用改。
instrumentDatabase(db)
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')
// 默认 busy_timeout 是 0：一旦有第二个连接（另一个进程、或 dev 时的 seed 脚本）在写，
// 立即抛 SQLITE_BUSY。5 秒足够覆盖绝大多数并发窗口。
db.pragma('busy_timeout = 5000')
// WAL 下 synchronous=NORMAL 不会在崩溃时损坏库，只可能丢最后一个事务，比默认 FULL 快得多。
db.pragma('synchronous = NORMAL')

/** 仓库根目录（server/ 的上一级）。其它模块要用路径时从这里取，不要各自重算。 */
export { ROOT }

/**
 * 建库 + 灌种子 + 同步词书。
 *
 * 以前这套动作写在模块顶层，import 一下 db 就会跑（连带 4 段 seed），
 * 于是「只想读一行数据」的脚本也要等几秒，测试里更难隔离。
 * 现在由入口（server/index.ts、server/seed.ts）显式调用。
 */
export function bootstrap() {
  ensureSchema()
  migrateSrsLadder()
  ensureSeed()
  ensureExtraWords()
  ensureVocab()
  // 词典浏览索引依赖词书归属，必须排在 ensureVocab 之后。
  const index = refreshDictionaryIndex()
  if (index.total > 0) {
    console.log(
      `[db] dictionary index ${index.total} 条（四级 ${index.byLevel.cet4 ?? 0} / 六级 ${index.byLevel.cet6 ?? 0} / 通用 ${index.byLevel.general ?? 0}）`,
    )
  }
}

export { ensureSchema, ensureSeed, ensureExtraWords, ensureVocab, getActiveBook, setActiveBook }
