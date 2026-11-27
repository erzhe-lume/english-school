import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Minimal .env loader.
 *
 * The project ships a `.env.example` and the docs tell people to copy it to
 * `.env`, so the file has to actually be read. Loading it here — before `db.ts`
 * and the routers are evaluated — keeps `DB_PATH`, `PORT`, `AUDIO_DIR` and the
 * rest working exactly as documented, without pulling in a dependency.
 *
 * Real environment variables always win, so `PORT=9000 npm start` still works.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseLine(line: string): [string, string] | null {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#')) return null
  const eq = trimmed.indexOf('=')
  if (eq <= 0) return null
  const key = trimmed.slice(0, eq).trim()
  let value = trimmed.slice(eq + 1).trim()
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    value = value.slice(1, -1)
  }
  return key ? [key, value] : null
}

for (const name of ['.env', '.env.local']) {
  const file = path.join(ROOT, name)
  if (!fs.existsSync(file)) continue
  let text = ''
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    continue
  }
  for (const line of text.split(/\r?\n/)) {
    const parsed = parseLine(line)
    if (!parsed) continue
    const [key, value] = parsed
    if (process.env[key] === undefined) process.env[key] = value
  }
}
