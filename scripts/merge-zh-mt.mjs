import fs from "node:fs"
const base = "data/seed/zh-mt.json"
const shards = ["data/seed/zh-mt.0.json", "data/seed/zh-mt.1.json"].filter((f) => fs.existsSync(f))
const merged = JSON.parse(fs.readFileSync(base, "utf8"))
let added = 0
for (const file of shards) {
  const part = JSON.parse(fs.readFileSync(file, "utf8"))
  for (const [id, bucket] of Object.entries(part)) {
    const target = (merged[id] ||= { sentences: {}, paragraphs: {} })
    target.sentences ||= {}
    target.paragraphs ||= {}
    for (const [pi, row] of Object.entries(bucket.sentences || {})) {
      target.sentences[pi] ||= {}
      for (const [si, zh] of Object.entries(row)) {
        if (typeof zh === "string" && target.sentences[pi][si] === undefined) {
          target.sentences[pi][si] = zh
          added += 1
        }
      }
    }
    for (const [pi, zh] of Object.entries(bucket.paragraphs || {})) {
      if (typeof zh === "string" && target.paragraphs[pi] === undefined) {
        target.paragraphs[pi] = zh
        added += 1
      }
    }
  }
}
fs.writeFileSync(base, `${JSON.stringify(merged)}\n`)
let sent = 0
let para = 0
for (const bucket of Object.values(merged)) {
  for (const row of Object.values(bucket.sentences || {})) sent += Object.keys(row).length
  para += Object.keys(bucket.paragraphs || {}).length
}
console.log(`合并完成：新增 ${added} 条 · 缓存共 ${Object.keys(merged).length} 节 / 句 ${sent} / 段 ${para}`)
