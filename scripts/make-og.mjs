/**
 * 生成分享卡 public/og.png（1200×630）。
 *
 * 为什么用浏览器渲染而不是手写 canvas：这页是「印刷风」——要衬线标题、字距、
 * 纸感底纹。用 canvas 画字体得自己算字距与换行，用浏览器就是写一段 HTML，
 * 跟站点的气质天然一致。
 *
 * 这是**构建期**脚本，不是运行时：只在本机跑一次，产物提交到仓库。
 *   node scripts/make-og.mjs
 */
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import puppeteer from 'puppeteer-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'public', 'og.png')

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean)

const chrome = CANDIDATES.find((item) => existsSync(item))
if (!chrome) {
  console.error('找不到 Chrome，可用 CHROME_PATH 指定；也可以直接用现有 public/og.png。')
  process.exit(1)
}

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 1200px; height: 630px; }
  body {
    background: #faf7f2;
    color: #1e1b17;
    font-family: "Songti SC", "SimSun", "Noto Serif CJK SC", serif;
    position: relative;
    overflow: hidden;
  }
  /* 纸感：一层极淡的横线 + 一条朱砂书脊 */
  .rules {
    position: absolute; inset: 0;
    background-image: repeating-linear-gradient(
      to bottom,
      transparent 0 43px,
      rgba(30, 27, 23, 0.045) 43px 44px
    );
  }
  .spine {
    position: absolute; left: 0; top: 0; bottom: 0; width: 14px;
    background: #a8412b;
  }
  .wrap { position: absolute; inset: 0; padding: 64px 76px 56px 90px; display: flex; flex-direction: column; }
  .eyebrow { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 16px; letter-spacing: 0.32em; color: #a8412b; }
  .brand { display: flex; align-items: center; gap: 28px; margin-top: 30px; }
  .seal {
    width: 104px; height: 104px; background: #a8412b; color: #fdf9f3;
    display: flex; align-items: center; justify-content: center;
    font-size: 68px; line-height: 1; border-radius: 4px;
  }
  h1 { font-size: 104px; letter-spacing: 0.08em; font-weight: 500; }
  .tagline { margin-top: 34px; font-size: 34px; letter-spacing: 0.04em; color: #3c352d; }
  .facts { margin-top: auto; display: flex; align-items: baseline; gap: 18px; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 19px; color: #6b6055; letter-spacing: 0.06em; }
  .facts b { color: #1e1b17; font-weight: 600; }
  .dot { color: #c9beb0; }
  .right {
    position: absolute; right: 76px; bottom: 92px; text-align: right;
    font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 17px; color: #6b6055; line-height: 2;
  }
</style>
</head>
<body>
  <div class="rules"></div><div class="spine"></div>
  <div class="wrap">
    <div class="eyebrow">THE LINE · CET-4 / CET-6</div>
    <div class="brand">
      <div class="seal">过</div>
      <h1>过线</h1>
    </div>
    <div class="tagline">今天，读一页，记一个词。</div>
    <div class="facts">
      <span><b>128</b> 套真题</span><span class="dot">·</span>
      <span><b>7,040</b> 题</span><span class="dot">·</span>
      <span>听力逐句</span><span class="dot">·</span>
      <span>710 估分</span>
    </div>
  </div>
  <div class="right">2016 – 2026<br />错题重做 · 词书复习</div>
</body>
</html>`

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-device-scale-factor=1'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 })
await page.setContent(html, { waitUntil: 'load' })
await new Promise((resolve) => setTimeout(resolve, 400))
mkdirSync(path.dirname(OUT), { recursive: true })
await page.screenshot({ path: OUT, type: 'png' })
await browser.close()
console.log(`已生成 ${path.relative(ROOT, OUT)}`)
