# 英语学校 · 六级真题练习站

把历年六级真题做成一套能每天打开的自习系统：真题库、逐词词典、生词本、间隔复习、批注、错题与统计，都在一个站点里，数据存在本机。

不是网课题库站，也不是背单词 App。它更像一张自习桌 —— 坐下、做题、查词、把不会的收进本子，第二天回来接着复习。

## 特性

### 真题与作答

- **题库**：2021-06 至 2026-06 共 50 套真题 —— 六级 32 套、四级 18 套，阅读（选词填空、长篇匹配、仔细阅读）、听力、写作、翻译各有分类入口，也可以整卷 130 分钟倒计时。每套的节数与题数按源文件实际内容显示（四级有 5 套源里只给了写作+翻译）。
- **内容覆盖**：六级 32 套写作都有参考范文，32 套翻译都有参考译文与英文对照，20 套有听力的卷子全部带完整听力原文（后补的 2025-06 两套与 2026-06 第 1 套来自 OCR）；原文与范文只在提交后展开。四级 18 套里 9 套有听力的卷子都带完整听力原文（8 组/套，均来自解析 PDF 抽取，7 套经 OCR），17 套有参考范文与参考译文（唯一缺的 2022-06 第 3 套源解析整页乱码，宁可留空）。
- **听力音频**：29 套音频放在 `data/audio/`（六级 20 套 + 四级 9 套），按 `cet6-` / `cet4-` + `YYYY-MM-set-0N.mp3` 命名，支持 Range 拖动与倍速。
- **作答**：选项、选词填空下拉、长篇匹配、主观题写作/翻译都在同一套作答壳里；每题可单独标「不确定」，提交前可改，提交后锁定。
- **结算**：提交后回填正确答案与解析，答对绿色下划线、答错朱砂下划线；客观题自动计分，主观题按内容/结构/语言或准确/通顺自评。
- **计时**：分类练习正计时，整卷倒计时；时间基于服务端 `started_at`，刷新不重置。倒计时到 0 只提示「时间到」，不自动收卷。

### 精读与查词

- **逐词可点**：所有文章正文按词切分，点单词弹出词典卡，显示音标、词性、中文释义与原句，可直接加入生词本。
- **句译**：划选整句弹出句译卡；选词填空用句级对照，长篇阅读用段级对照，仔细阅读 485 段有句级数据。选词填空和长篇阅读在提交前不开句译，避免提前漏答案。
- **词典**：内置 ECDICT（MIT）子集，11,237 个词条 + 16,734 个词形映射，覆盖文章里除专有名词外的全部单词。

### 单词与复习

- **词书**：6 本系统词书 —— 真题核心词 271 个分两本（本套 71 词、全题库高频 200 词），加上四级/六级大纲词汇（4,424 / 5,518 词）与四级/六级核心词表（1,643 / 1,500 词），共 5,954 个词条、13,356 条词书归属。每本显示词数、待复习、未学，可单本开练；「当前词书」决定待复习与未学的统计口径，随时可切。也可以导入自己的词书（JSON / CSV / TSV / TXT，单次 5000 词）。
- **两种练法**：认词（看词选义，自动发音）与拼写（看义拼词，有合成就键声与模糊记录）；支持跳过、计时、专注模式。
- **间隔复习**：复习记录按 headword 落库，到期优先；今日页合并到期词与新词，进度跟随每日目标。
- **生词本**：文章里加进来的词保留原句与原词形，作为非核心词单独成册。
- **发音**：美音 / 英音切换，单词卡、认词、拼写共用同一设置。

### 记录与工具

- **批注**：每个作答模块顶部一个「批注」入口，钢笔 / 荧光笔 / 橡皮 / 撤销重做 / 清空，笔色与粗细可就近切换；按小节独立保存，本地缓存 + 服务端同步。
- **错题**：汇总已提交且答错的客观题（同题保留最近一次），按试卷筛选后可回看原题与解析。
- **统计**：练习量、正确率、词量趋势。
- **设置**：每日目标 5–100 或不限制、发音口音、批注默认、账号升级与退出、数据导出 / 导入 / 清空。
- **备份**：导出用户、设置、复习记录、生词本、作答、答案、草稿、自评与批注为单个 JSON；导入时旧 attempt id 会重新映射，单词与生词按 headword 合并。

### 界面

- 纸墨日间与暖炭夜间两套色板，`html[data-theme=night]` 切换并记住选择。
- 桌面三栏与移动端底部导航；320px 起无横向溢出。

## 快速开始

```bash
cd English
npm install
cp .env.example .env      # 按需修改端口、JWT_SECRET、AUDIO_DIR；服务启动时会自动读取
npm run seed              # 建库并写入题库与 6 本系统词书
npm run dev               # 前端 5180 + API 8787
```

词书与音频的种子数据已经随仓库保存（`data/seed/vocab/*.json`、`data/audio/*.mp3`），`npm run seed` 会一并导入，不需要重新跑抽取脚本。要从原始资料重建时：

```bash
npm run seed:vocab        # 从 xls / pdf 词表重新生成 data/seed/vocab/*.json（需要 python + xlrd + pymupdf）
npm run seed:audio        # 按论文 id 从资料盘复制六级音频到 data/audio/（--dry-run 先看清单）
npm run seed:cet4         # 合并四级真题进 papers.json 并复制四级音频（18 套 / 9 个 mp3）
npm run enrich:vocab      # 用内置 ECDICT 补齐大纲词的音标、词性、完整释义
npm run extract:content   # 从资料包抽听力原文 / 写作范文 / 参考译文（需要 python + pymupdf + python-docx）
npm run extract:ocr       # 补 3 套纯扫描卷的听力原文（需要 python + rapidocr-onnxruntime）
node scripts/import-extracted.mjs   # 把听力原文 / 写作范文 / 参考译文合并进 papers.json 与数据库
```

生产模式：

```bash
npm run build
npm start                 # Express 同源托管 dist/ 与 /api
```

`.env` 主要项：

| 变量 | 说明 |
| --- | --- |
| `PORT` | API 端口，默认 `8787` |
| `DB_PATH` | SQLite 文件位置，默认 `./server/data/app.db` |
| `JWT_SECRET` | 登录签名密钥，生产环境必须设置 |
| `AUDIO_DIR` | 听力音频目录，默认 `./data/audio`（仓库内自带 29 套：六级 20 + 四级 9）；找不到时回退到本机原始资料路径 |
| `COOKIE_SECURE` / `TRUST_PROXY` | 部署在 HTTPS 反代后时打开 |

`.env` 与 `.env.local` 都会被 `server/env.ts` 读取，但真实环境变量优先，所以 `PORT=9000 npm start` 仍然生效。

## 使用流程

1. 打开首页是「今日」：今日词单、到期复习、继续上次的试卷。
2. 去 `/papers` 选一类真题开始作答，正文点词查义、划句看译、随时批注。
3. 提交小节后看回填与解析，主观题自评，全部小节提交后看整卷结果。
4. 不会的词进生词本，第二天在「今日」按计划复习；错题在 `/mistakes` 回看。
5. 换设备或清理浏览器前，在设置页导出备份。

## 项目结构

```
English/
├── server/             Express + SQLite 后端
│   ├── index.ts        入口与同源托管
│   ├── env.ts          极简 .env 读取（在 db 之前加载）
│   ├── db.ts           建表、迁移、题库/词书/词书归属落库
│   ├── auth.ts         JWT + cookie 会话
│   ├── routes/         papers / words / notebook / wordbooks / account / mistakes / annotations / dashboard / settings
│   ├── srs.ts          间隔复习排程
│   └── dictionary.ts   词典查询与词形还原
├── shared/types.ts     前后端共用类型
├── src/                React 前端
│   ├── pages/          今日、单词、真题、作答、结果、统计、设置、错题、登录
│   ├── components/     ui.tsx（PageHeader / CardHead / StatTile / Modal…）、PassageReader、PenCanvas、Charts、practice/* 各题型工作区
│   ├── lib/            format、sound、speech、useAsync、wordbook-import、storage（localStorage 安全读写）
│   ├── styles.css      刻度变量（--shell-max / --gap-block / --pad-card / --measure）+ 通用栅格层
│   └── styles-tablet.css  平板调节层（641–1200px），styles.css / styles-practice.css 不动
├── data/
│   ├── seed/           papers.json、dictionary.json、words*.json、vocab/*.json（4 本词表）
│   ├── audio/          29 套听力 mp3（六级 20 + 四级 9，不入库，按 AUDIO_DIR 流式读取）
│   └── source/extracted/  听力原文、写作范文、参考译文、四级真题抽取结果
├── scripts/            import-vocab / import-audio / import-cet4 / import-cet4-audio / enrich-vocab /
│                       extract-content / extract-cet4 / import-ocr-transcripts / import-extracted /
│                       build-* / api-test / e2e / backup-db
└── docs/               开发文档.md、交接文档.md
```

## 路由

| 路径 | 页面 |
| --- | --- |
| `/` | 今日 |
| `/words`、`/words/session` | 单词与练习会话 |
| `/notebook` | 生词本 |
| `/papers`、`/papers/:paperId` | 真题分类与试卷详情 |
| `/practice/:attemptId`、`/result/:attemptId` | 作答与结果 |
| `/stats`、`/mistakes`、`/settings` | 统计、错题、设置 |
| `/login` | 登录 / 注册 / 游客 |

## 技术栈

- React 19 + TypeScript 5.8 + Vite 6，`react-router-dom` 6
- Express 4 + better-sqlite3（`11.10`，Node 20 下的稳定版本）+ jsonwebtoken + bcryptjs + zod
- `tsx` 直接运行 TS 服务端，`concurrently` 同时起前后端
- 单包全栈结构，不拆 workspaces

## 排版与结构约定

字号、间距、容器宽度都走 `src/styles.css` 顶部的变量，不再各页面散写数字：

| 变量 | 值 | 用途 |
| --- | --- | --- |
| `--shell-max` / `--shell-gutter` | `1180px` / `32px` | 页头、主体、页脚统一的 `min(--shell-max, 100% - 2×gutter)` |
| `--gap-page` / `--gap-block` / `--gap-tight` | `26 / 20 / 12px` | 页内块间距 / 栅格间距 / 卡片列表间距 |
| `--pad-card` / `--pad-card-lg` | `22 / 26px` | 普通卡片 / 主视觉卡片内边距 |
| `--measure` / `--measure-body` | `720px` / `66ch` | 页头描述 / 卡片内正文的阅读宽度上限 |

窄屏不重写宽度，只重设变量（`900px` 与 `640px` 两个断点）。页面级栅格统一用 `.grid-split`、`.grid-duo`、`.grid-trio`、`.stack` 等通用类，各页只声明 `grid-template-columns`。

标题与卡头：卡片里的「小节标题 + 右侧辅助信息」一律用 `CardHead`（`src/components/ui.tsx`），不要再手写 `card-topline` 的 div 结构。

中文排版细节：正文 `line-height: 1.7` + `line-break: strict`，标题 `text-wrap: balance`，段落 `text-wrap: pretty`，数字列 `font-variant-numeric: tabular-nums`。

平板（641–1200px）差异全部集中在 `src/styles-tablet.css`，主样式文件不写平板规则——回滚只需删掉 `main.tsx` 里那一行 import。

## 测试

```bash
npm run typecheck                # tsc -b
npm run build                    # 类型检查 + 打包
npm run test:unit                # 20 条纯逻辑单测（评分归一化、四象限、SRS 排程、批注几何、格式化）
npm test                         # 115 条 API 断言，自己起临时服务 + 临时库，跑完自动清理
npm run test:e2e                 # 24 条真浏览器 E2E（Chrome/Edge headless，跑构建产物）
npm run check                    # lint + typecheck + test:unit + test（CI 同一条链）
npm run lint                     # ESLint（flat config，只查会出错的规则）
npm run format                   # Prettier 格式化（风格约定见 .prettierrc.json）
```

`npm test` 默认用 8910–8989 的随机端口和 `.tmp/test-api-<pid>.db`，不会碰开发库；要打已有服务用 `node scripts/api-test.mjs --base http://127.0.0.1:8787/api`。`npm run test:e2e` 同理（9000–9799 随机端口），加 `--headed` 可以看着它点。

E2E 依赖 `puppeteer-core`（不下载浏览器，用系统已装的 Chrome 或 Edge；可用 `E2E_BROWSER` 指定路径）。它验的是「页面真的能点」：首页渲染、进单词会话、写作草稿刷新后还在、选项选中态刷新后还在、批注画一笔能落盘、390px 窄屏无横向溢出。

## 运维

```bash
npm run backup                   # 备份 SQLite（在线备份 API，WAL 下也一致），默认留最近 7 份到 backups/
npm run backup:list              # 看现有备份
curl localhost:8787/api/health   # 库可读性、各表计数、WAL 大小、音频目录与文件数、内存
```

`/api/health` 返回 `ok:false` + HTTP 503 表示数据库读不了，可以直接挂探针。完整的上线前检查（换 JWT_SECRET、反代限流、HTTPS、定时备份、恢复演练、什么时候该换 Postgres）写在 [`docs/上线检查清单.md`](docs/上线检查清单.md)；内容版权与再分发边界写在 [`NOTICE.md`](NOTICE.md)。

数据侧另有 `scripts/build-all-papers.mjs`（重建题库）与 `scripts/build-dictionary.py`（需 ECDICT 源）；两者的生成物已随项目保存，正常开发不需要重跑。词书与内容抽取脚本见上面「快速开始」。

## 设计取向

- 本地优先：默认单机运行，账号体系只是为了让学习记录能在同一台机器的浏览器之间对齐。
- 内容不臆造：题库缺失的原文、解析、范文会明确写「原始资料未提供」，不留空白也不编。
- 作答优先：查词与句译在答题时可用，涉及答案的内容只在提交后展开。
- 可导出：所有学习数据都能导成一个 JSON，也能导回来。

## 已知边界

- 四级 9 套有听力的卷子原文已补齐（8 组/套，其中 7 套靠 OCR），17 套有范文与参考译文；缺的 `cet4-2022-06-set-03` 是源解析整页乱码（脏词占比 11.8%），照旧留空而不是喂垃圾。文档里 `docs/交接文档.md` §20 有逐套缺口清单。
- 四级 5 套（2023-03 第 2/3 套、2022-09 第 2/3 套、2022-06 第 3 套）的原始 docx 只给了写作与翻译，所以卡片上只有 2 节；另有 4 套源里没有听力（第 3 套那套官方声明「与第二套一致，不再提供听力」）、1 套（2024-06 第 2 套）选词填空词库表是空的、1 套（2023-03 第 1 套）长阅读答案在速查表里缺失。这些都不臆造，缺什么就少什么。
- 少数组卷缺选词填空、长篇匹配或音频，卡片上的节数/题数反映实际内容；2021-12 三套原本因 OCR 乱码无法阅读的中文原文已用抽取结果修正。
- 听力音频不入库（约 630MB：六级 470MB + 四级 160MB，共 29 份），按 `AUDIO_DIR` 流式读取；仓库内 `data/audio/` 默认可用，换机器时改环境变量或复制音频。
- SQLite 单文件写入，适合单机与小规模并发；公开部署前应先给试卷列表/详情加分页或缓存。
- 备份导入是「覆盖学习数据」，不是合并；自定义词书、系统词书显示状态与当前词书一并恢复。
- 工程规范：ESLint 9（flat config）+ Prettier + `.editorconfig` + GitHub Actions，`npm run check` 一条命令跑完 lint → typecheck → 单测 → API 断言。仍没有组件级测试与视觉回归，`PracticePage.tsx`（1369 行）也还没拆分。
- `index.html` 的主题引导脚本是内联的，所以 CSP 的 `script-src` 保留了 `'unsafe-inline'`；把它挪成独立文件后即可收紧（`server/index.ts` 里有注释）。
