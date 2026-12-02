# AGENTS.md — 过线 · 英语学习（English）

给在本仓库工作的 agent 的硬约束。与 `docs/交接文档.md` §74（当前状态）冲突时，以交接文档为准；本文件只写「每次都会踩到的规矩」。

## 一句话

单仓库全栈：Express + better-sqlite3（`server/`）+ React 19 + Vite（`src/`），题库与音频是离线种子（`data/seed/`、`data/audio/`）。Node 20。

## 命令

```powershell
npm install
npm run seed          # 幂等导入 data/seed/*.json；改数据后必跑
npm run dev           # web 5180 + api 8787（concurrently，双端口）
npm run check         # lint + structure + contracts + tsc + 单测 + API 测试（当前 255）
npm run test:e2e      # 真 Chrome，自起隔离服务（当前 73）
npm run audit         # 四个体检串行：frontend / contrast / tap / motion
npm run loadtest      # 压测：读混合爬坡 + 真实写链路（先起好被测服务，默认打 8787）
npm run audit:flow    # 流畅度：3 视口 × 8 页（含开始页），长任务 / CLS / 滚动帧间隔 / 点击延迟
npm run build         # tsc -b && vite build
npm run fix:passage-sentences   # 重切精读句子（默认预演，--write 才落盘）
```

**验收口径**：任何改动都要 `npm run check` + `npm run test:e2e`；界面改动另加 `npm run audit:frontend` 与 `npm run audit:tap`。基线是 check 255 / e2e 73 / 四个 audit 全 0（外加 audit:flow 不触发阈值），数字对不上先怀疑自己的改动。

## 数据

- **种子是唯一真相**：改内容一律改脚本 + `data/seed/*.json`，再 `npm run seed`。手改数据库会被下一次 seed 的 `ON CONFLICT DO UPDATE` 覆盖。
- `data/seed/papers.json` 30 MB 两空格缩进，一次重切就是五万行 diff；落盘前先 `Copy-Item` 一份 `papers.json.bak-<原因>`，排查完再删。
- 句子结构 `{ en, zh?, zhSource?: 'llm' | 'mt' }`；`zhSource` 丢了配对视图的「AI 译」标记就没了，搬运时必须带上。
- 备份文件里的 `app: "english-school"` 是**格式标识**，别改成 guoxian（改了就导不进老备份）；给用户看的文件名是 `the-line-backup-<日期>.json`。
- 句切分只有一个来源：`shared/sentence.ts`。不要在各脚本里另写正则。

## 样式

- 四层：`styles.css`（基础 + 组件）→ `styles-practice.css` → `styles-tablet.css`（641–1200px）→ `styles-phone.css`（≤640px）；`theme.css` 只管颜色变量。导入顺序在 `src/main.tsx`。
- 媒体查询**不改变优先级**，越大的断点写越靠后：新规则要放在它要覆盖的基础规则之后（统计页 ≥1080px 的三列必须在 `.stats-two-column` 两列基座之后，写在前面会被基座覆盖）。
- 字号只允许 `:root` 的 `--sz-*` 刻度，不要写裸 `13px`。
- 颜色只认语义 token（`--accent-solid` / `--on-accent-solid` / `--danger-solid` / `--danger-ink` / `--warm-ink` / `--level-cet4|6` / `--accent-text`）。夜间只改 token，不要给单个组件写 `html[data-theme='night'] .x{}` 覆写。
- 平板层和手机层的选择器统一带 `.app-shell` 前缀（提高优先级、限定在壳内）。
- 超宽屏（2K/4K 不缩放）只动 `html { font-size }` 与 `--shell-max`（≥1600px 17px/1280、≥2000px 18px/1420），
  `--sz-*` 全是 rem，字号会自己跟着长；不要在组件里写 2000px 之类的媒体查询，也别照抄 px 字号。
- 页面动效统一走 `src/lib/motion.ts` 与 `styles.css` 的「页面动效」块：只动 `transform` / `opacity`，进视口用 `IntersectionObserver`（**不要监听 scroll**），元素挂 `className="… reveal" data-reveal`，容器用 `useRevealGroup`，数字用 `useCountUp`。观察器返回的是 callback ref——**别改回 `useRef`**，数据晚到的容器会永远读到 null。
- 同一元素上不要叠两套 transform 动画（`.today-page > *` 的 `rise-in` 与 `.reveal` 会互相抵消，动画的 `both` 会把终态写死）。
- `.reveal` 默认 `opacity: 0`，靠 `useRevealGroup` 补 `.is-in`。容器里换节点的列表（切视图 / 换筛选 / 数据晚到）靠那段 **MutationObserver 重扫**兜住，别删；断「列表渲染出来了」要连 `opacity` 一起看 —— e2e 里用 `waitForFunction` 等淡入结束，直接读会读到 0.77 这种中间值。
- **全站字号下限 11px**（`--sz-11`，与 `audit:frontend` 的阈值一致）：9–10.5px 的标签会被体检点名，也真的读不出来。
- 手机端的小节标签（`.section-tabs`）是横滑的：右缘靠 `mask-image` 渐隐，`PracticePage` 里有个**早返回之前**的 effect 在切节时把当前项 `scrollIntoView`。加新标签时别把这两个配套删了。
- 手机上「批注」是右下角 46px 浮动按钮（`bottom: calc(76px + env(safe-area-inset-bottom))`），别改回独占一行；练习页头部的 `FULL PAPER` 小标在手机上收掉。
- 真题页说明分 `.paper-note-lead`（始终可见）/ `.paper-note-more`（手机折叠，靠「怎么用」展开），桌面不显示开关。
- 单词页只保留三条主路径：今日卡（唯一的「开始学新词」）、`.words-decks` 两行入口（核心词 / 生词本）、词书列表。词书行头不要再放「翻词表」「删除」——展开的 `WordBookPanel` 里已经有了；掌握曲线与 HOW IT WORKS 收在 `details.words-guide` 里，别摊回首屏。
- **词书删除是真删**：`DELETE /api/wordbooks/system/:id` 会同时清掉这本书的 `word_reviews`（`deleteSystemBook`），自定义书同理（`deleteCustomBook`）。正在学的那本返回 400。不要再做「已移除 / 恢复」这种只是藏起来的出口。`/api/wordbooks/system` 仍返回隐藏书并带 `hidden: true`，api-test 靠它断言，别在后端过滤。
- 背单词的主行只放「查看答案」「跳过」，提示一个字母 / 看词拼写 / 屏幕键盘收进 `details.session-more`「更多」。
- 主观题（`writing` / `translation`）页面不显示阅读字号控件（`.reading-scale` 只影响 `--fs-passage`），卡头也不要再写一遍保存状态。
- `section.meta.title` 在 128 套作文里都是题干前 90 字的截断拷贝，**是正文前缀就别当标题渲染**（`SubjectiveWorkspace` 里已有判断）。
- `content-visibility: auto` 只用在长正文（`.passage-text .paragraph-pair`），`contain-intrinsic-size` 必须按断点给实测值（桌面 260 / 平板 396 / 手机 398）。估算高度与实际差 1–2px，放到卡片列表上会累积成 CLS。

## 测试

- 单测在 `tests/*.test.ts`，用 `node --import tsx --test`。
- **hook 一律写在所有早返回之前**：`PracticePage` 有 `loading / error / 没有小节` 四个早返回，hook 写在后面会在第二帧才执行，React 报 `Rendered more hooks than during the previous render` 并把整页换成错误屏。
- **`package.json` 的 `test:unit` 是手写文件清单**：新加测试文件必须手动加进去，否则 `npm run check` 全绿但那条测试根本没跑。
- e2e 在 `scripts/e2e.mjs`，自起独立服务与临时库，别指望 `npm run dev` 那个库。**它服务的是 `dist`**：改完前端不 `npm run build`，e2e 就永远对着旧页面跑绿。

## 探针与体检

- 用 `puppeteer-core` + 系统 Chrome（`scripts/audit-shared.mjs` 有现成的 `launch` / `findChrome` / `guestCookie`）。
- 建会话是 `const cookie = await guestCookie(); await attachSession(page, cookie)` —— 第二个参数是 cookie 字符串；`page.evaluate` 里打 `fetch('/api/…')` 之前必须先 `page.goto` 到同源页。
- 手机视口必须 `isMobile: false`（否则布局视口被放宽，横向溢出测不出来）；元素计数用 `$$eval` 不用 `$eval`。
- **起 dev 前先看端口**：`npm run dev` 有 `predev` 守卫（`scripts/dev-guard.mjs`），5180/8787 被占会直接退出并打印清理命令。外层 job 被 kill 后 `tsx watch` 会活着继续占 8787，此时 vite 会「聪明地」换 5181 起、api 打印「端口已被占用」后退出 —— 浏览器里每个请求都打到那个卡住的旧进程，表现是「进哪个模块都要等一会儿」（我们量到过每请求 1.1 秒）。看到这种症状先 `Get-CimInstance Win32_Process` 数一下有几个 `*English*` 的 node。
- `.reveal` 的阶跃封顶 4 档（`--i` 最多 4，步长 45ms）：长列表最后一块不该排队半秒才淡入。加新的动效别把 `Math.min(index, 4)` 改回裸 index。
- 体检前确认 `5180` 与 `8787` 是同一棵进程树起的：`8787` 上残留旧 API 会 `UND_ERR_HEADERS_TIMEOUT`。
- 开始页（`/welcome`）在 `<Layout>` 之外，样式全在 `styles-landing.css`，选择器一律带 `.landing` 前缀。它现在被四支体检都覆盖着（frontend / contrast / tap / flow），改版式要先看一眼 `audit-frontend` 与 e2e 里对 `.landing-brand`（含「过线」）、`h1`（含「所谓过线」）、`.landing-cta`（2 个）、`.landing-note`（含「再通往世界」）、「不准出现题库数字」的断言。
- 开始页的装饰只用产品自己的物件（纸、噪点、朱砂），**不要照搬别人的落地页**——早先照着某站做过一版，被直接否掉了。
- 开始页是「一句话开场」（交接文档 §85）：顶栏 → 卷首小引（.landing-kicker：朱砂短横 + THE LINE）→ 两行标语（所谓过线／是穿过语言的隔阂）→ 副句（线的那边，没有翻译，只有原声与真相）→ 考试注释 → 地平线细线（.landing-horizon）→ 两个等宽按钮 → 页脚三格，**四档视口都要一屏不滚**；**开始页不许出现题库数字**（128 套真题那行被用户点名删掉，e2e 有断言盯着 `!/道题|套真题/`）。上一版「一张卷子」（§84，装订线/卷头/年轮/尺子/四格数字）被用户一句「你设计的好垃圾啊」否掉，别再捡回来。
- 背景装饰（装订线 / 页边横格 / 竖排水印）全在 `.landing-bg` 里：`aria-hidden`、`pointer-events:none`、`z-index:0`，≤900px 全部收掉。窄屏隐藏要写 `.landing-bg > .landing-bg-xxx`，因为上面那条 `.landing-bg > span { display:block }` 特异性更高，光写类名压不住。
- 中文文案别用 `ch` 限宽（1ch ≈ 半个字宽，`46ch` 只有 322px，会把一句挤成两行）；要限宽用 `em` 或百分比。
- 页脚赞赏浮层 `.landing-donate-pop` 必须显式写 `width`（160px）：绝对定位按包含块一半算宽度，不写会被挤成一条竖线。
- **一页里有两条以上请求时，首屏要一起 gate**：`PapersPage` 只等题库、不等 `/api/attempts/history`，「继续上次」卡晚一步插进来，把筛选条与列表顶下去约 110px，`audit:flow` 直接报 CLS 0.134。要么两条一起 `loading`，要么把位置提前留白。CLS 超阈值时 `audit-flow` 会打印位移来源（哪些节点在动），照着改。
- 压测得打**生产构建**（4300），dev 的未压缩 React 会把长任务翻一倍；量具是 `scripts/loadtest.mjs`。
- 压测看数字前先记住三件事：`/api/health` 的 counts 有 **60 秒缓存**；限流是**进程内 Map**（游客 30 次/小时，被限住就重启服务）；写链路必须每次换 (试卷 × scope)，否则 `resumed=true` 复用，压力全落在读上。
- 一次性脚本放 `.tmp/`，别提交。
- 流畅度要在**生产构建**上量：`npm run build` + `PORT=4300 NODE_ENV=production JWT_SECRET=… PUBLIC_ORIGIN=… node scripts/start-prod.mjs`，再 `AUDIT_WEB=http://127.0.0.1:4300 AUDIT_API=… node scripts/audit-flow.mjs`。dev 的 React 未压缩 + HMR，长任务会高出一倍。

## 纪律

- `git commit` / `git push` 只在用户明确要求时做。
- 报告里写清改了哪些文件、数据前后数字、跑了哪几条命令和结果；别只说「已完成」。
