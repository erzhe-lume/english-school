# 过线（The Line）· 英语学习

> 一条线，一段自习桌。把 2016–2026 的四六级真题（128 套 / 7,040 题）做成一个能每天打开的自习系统：
> 做题、查词、析句、背词、复习，数据全在本机。

**不是**网课题库站，也**不是**背单词 App。它更像一张自习桌：坐下、做题、把不会的收进本子，第二天回来接着复习。

| 题库 | 词库 | 语料 | 基线 |
| --- | --- | --- | --- |
| 128 套真题 · 7,040 题 · 全 7 节 | 11,237 词条 · 16,734 词形 · 5 本词书 | 精读 13,582 句（13,521 句带中文）· 听力原文 932 组 | check 255 · e2e 80 · smoke 44 · 4 项体检 0 问题 |

---

## 目录

- [这是什么](#这是什么)
- [功能](#功能)
- [快速开始](#快速开始)
- [常用命令](#常用命令)
- [项目结构](#项目结构)
- [路由](#路由)
- [技术栈与约定](#技术栈与约定)
- [数据与版权](#数据与版权)
- [文档](#文档)
- [已知边界](#已知边界)

## 这是什么

一个单仓库全栈应用：Express + better-sqlite3 做后端，React 19 + Vite 做前端，题库、词表、音频全部以离线种子形式放在 `data/`。

- **能装到手机主屏**：`manifest.webmanifest` + Service Worker（只缓存壳与静态资源，`/api`、音频、数据库一律绕过）。装过旧版本的用户会看到「新版本已经装好，刷新一次就能用上」。
- **两种色板**：纸墨日间 / 暖炭夜间，`html[data-theme=night]` 切换并记住。
- **三档宽度**：桌面三栏、平板 641–1200px、手机 ≤640px，320px 起无横向溢出；超宽屏（≥1600 / ≥2000px）抬根字号与壳宽，不另写一套版式。

## 功能

### 真题与作答

- **题库**：2016-06 至 2026-06 共 128 套（六级 64 / 四级 64），7,040 道题全部带答案；126 套 55 题、2 套 54 题，七种题型齐全。
- **哪里都能点**：题干、选项、WORD BANK 15 个候选词、长篇阅读 10 条陈述句、写作范文、参考译文逐词可点（下划线常显）；每个选项另有「词义」按钮，做逐词对照而不是整句机翻。
- **段译与句译**：提交本节后才出现对照按钮；点一句看这句中文，查词卡与句译卡不打架。**机器译的一律标「机器译」，AI 逐句译的标「AI 译」**，不冒充人工译文。
- **阅读字号三档**：`A- / A / A+` 在 17 / 19 / 21px 之间切换，中文对照与释义同步放大，选择记在本机。
- **听力**：一段录音一张卡（组名 + 题号区间 + 该组题目 + 该组原文），124 套带逐句时间戳与中文对照；点一句循环这一句，Shift 再点后一句就连着循环。128 套音频按服务端签名地址播放（`?e=&t=`，12 小时有效，裸地址 403）。
- **作答与结算**：每题可标「不确定」，提交前可改；提交后回填答案与解析，答对绿线、答错朱砂线、跳过虚线；按词面重合度自动找的「定位句」挂一个虚线「自动」小标。写作提交后给一张三维参考分（内容 / 结构 / 语言，各 1–5，卡上写明「不是阅卷结论」）。
- **计时**：分类练习正计时、整卷倒计时，时间基于服务端 `started_at`，刷新不重置；每题用时落库（`answers.time_ms`），统计页的「每题均时」就是它。
- **710 估分**：听力 248.5 + 阅读 248.5 + 写译 213 = 710，过线 425。客观题按答对数折算；写译优先用自评档位，没自评时按 62% 并标明；只答了一部分时标「部分作答」。
- **两种看法**：题库可切「卡片」与「行视图」，行视图一行一套；筛选从两个下拉换成级别 / 年份按片，能「存成册子」。

### 精读与查词

- **逐词可点**：按词切分，点词弹卡（音标、词性、释义、原句），可一键加入生词本。
- **本篇查词账目**：一篇里点过的词攒在正文底部，最多 24 个，读完回头再查不用找位置；换小节自动清空。
- **词典**：内置 ECDICT（MIT）子集 11,237 词条 + 16,734 词形，覆盖文章里除专有名词外的全部单词；`/dictionary` 支持英文 / 中文释义搜索、首字母、等级筛选，一个词只归一级（四级收过就是四级）。
- **中 → 英反查**：翻译题写不出来时输入中文（「缓解」「提高」），按释义反查英文词条。

### 单词与复习

- **5 本系统词书**：四级高频词 800 · 六级大纲 5,518 · 四级大纲 4,424 · 六级核心 1500 · 四级核心 1,643；默认书是 **六级核心 1500**。「本套核心词」与「全题库高频词」已退役（`npm run seed` 时清书、清隐藏记录、迁走在用的用户）。
- **两种练法，各干一件事**：`mode=recall` 是认词（词形 → 看释义 → 认识 / 模糊 / 不认识），`mode=spell` 是拼写（中文 → 一道书写线 → 逐字母敲，错三次给提示）。**没有「先认 20 个再拼 20 个」的预热轮。**
- **拼写屏是一道横线**：敲进去的字母是墨色，没敲的位置只有一道短横，当前位是朱砂光标；字号按容器宽度自动收，长词不折行。
- **间隔复习**：艾宾浩斯十阶（5 分钟 → 60 天），认识升阶、模糊留阶、不认识归零；3.5 秒内答对额外多升一阶，9 秒以上只保原位；到期复习一天默认最多 60 个，其余排到明天。
- **生词本**：保留原句与原词形，标出处（「真题原句 · 2024 年 12 月六级第 2 套 · 仔细阅读」）；列表是索引行，左侧筛选栏可切四级 / 六级 / 全部。

### 记录与工具

- **批注**：整节只有一张批注纸，钢笔 / 荧光笔 / 橡皮 / 撤销重做，正文、原文、选项都能画；手机上收成右下角 46px 浮动按钮。
- **错题**：按试卷 / 题型 / 状态筛选，每题可写一句笔记（≤500 字，失焦即存）与打星；另有错题重做页（`/mistakes/drill`），选完立刻判对错并给定位句、解析、句意与词义。筛选条件能存成册子（存条件不存题目）。
- **统计**：练习量、正确率、30 天趋势（折线 + 累计词汇 + 前后两段对比）、题型分项、四象限校准。
- **今日**：只回答两个问题 —— 今天做什么、上次做到哪。倒计时越近配比越偏真题（30 天内 70% / 90 天内 50% / 更远 40%），并指出最弱的一档。
- **设置与备份**：每日目标、复习配额、发音口音、批注默认、账号升级；导出（`the-line-backup-<日期>.json`）与导入按 headword / attempt 重新映射合并。

## 快速开始

```bash
cd English
npm install
cp .env.example .env      # 按需改端口、JWT_SECRET、AUDIO_DIR；启动时自动读取
npm run seed              # 建库并导入题库、词典与 5 本系统词书
npm run dev               # web 5180 + api 8787
```

种子随仓库保存（`data/seed/*.json`），不需要重跑抽取脚本。

**听力音频不在仓库里**：128 份整卷 mp3 约 1.24 GB，仓库只跟踪 `data/audio/inventory.json`（文件名、字节数、指纹）。

```bash
npm run audio:check                  # 对着 inventory 核对缺哪几份
npm run fetch:bfb:audio              # 从在线题库逐组下载并合成
AUDIO_DIR=/path/to/audio npm start   # 或直接指向已有目录
```

不补也能用，只是 128 个听力小节会 404。

生产模式：

```bash
npm run build
npm start                            # Express 同源托管 dist/ 与 /api
```

`.env` 主要项：`PORT`（8787）、`DB_PATH`（`./server/data/app.db`）、`JWT_SECRET`（生产必填）、`AUDIO_DIR`、`COOKIE_SECURE` / `TRUST_PROXY`（HTTPS 反代后打开）。真实环境变量优先于 `.env`。

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 前端 5180 + API 8787（有 `predev` 端口守卫：被占用会直接退出并打印清理命令） |
| `npm run check` | lint + structure + contracts + tsc + 单测 + API 断言，**255** 条 |
| `npm run test:e2e` | 真 Chrome 端到端，**80** 条（服务的是 `dist`，改完前端要先 `build`） |
| `npm run smoke` | 全功能冒烟：18 条 API + 10 路由 × 2 视口 + 6 段交互，**44** 项（需 dev 在跑） |
| `npm run audit` | 四支体检串行：frontend（48 组）/ contrast / tap（10 页）/ motion |
| `npm run audit:flow` | 流畅度：3 视口 × 8 页，长任务 / CLS / 滚动帧间隔 / 点击延迟（**要在生产构建上量**） |
| `npm run loadtest` | 压测：读混合爬坡 + 真实写链路（`LOADTEST_BASE` 指到被测服务） |
| `npm run build` / `npm start` | 生产构建 / 同源托管 |
| `npm run fix:passage-sentences` | 重切精读句子（默认预演，`--write` 才落盘；先备份 `papers.json`） |
| `npm run clean:guests` | 清理游客账号（默认只清 30 天前的，加 `-- --apply` 执行） |

## 项目结构

```
English/
├── server/                Express + better-sqlite3
│   ├── index.ts           入口：静态资源、SPA 回退、路由挂载、优雅退出
│   ├── db.ts / schema.ts  连接、bootstrap()、建表与 ensureColumn 迁移
│   ├── seed.ts            幂等导入 data/seed/*.json
│   ├── paper-data.ts      试卷 / 小节 / 作答的读模型
│   ├── attempt-*.ts       作答的建 / 取 / 提交
│   ├── vocab.ts           词书、当前词书、退役词书的清退
│   ├── …-data.ts          dashboard / word / wordbook / notebook / mistakes / account
│   └── routes/            papers attempts words wordbooks notebook account mistakes
│                          annotations dashboard settings auth
├── shared/                前后端共用：types.ts、srs.ts、day.ts、**sentence.ts（唯一的句切分）**
├── src/                   React 前端
│   ├── pages/             14 页：今日 / 真题 / 作答 / 结果 / 单词 / 背单词 / 词表 / 词典 /
│   │                      生词本 / 错题 / 错题重做 / 统计 / 我的 / 开始页 + 登录
│   ├── components/        ui.tsx、PassageReader、PenCanvas、Charts、practice/ 五个工作区
│   ├── lib/               motion（reveal / countUp）、speech、format、useAsync、swUpdate…
│   ├── styles.css         基础 + 组件 + 细节
│   ├── styles-practice.css 作答区
│   ├── styles-tablet.css  平板层（641–1200px）
│   ├── styles-phone.css   手机层（≤640px，选择器带 .app-shell）
│   ├── styles-landing.css 开始页（在 Layout 之外，选择器带 .landing）
│   └── theme.css          只管颜色变量（夜间在这里改）
├── data/
│   ├── seed/              papers.json（30 MB）、dictionary.json、words*.json、vocab/
│   └── audio/             128 套 mp3（不入库）+ inventory.json
├── scripts/               seed/import 系、api-test.mjs、e2e.mjs、smoke.mjs、loadtest.mjs、
│                          audit-{shared,frontend,contrast,tap,motion,flow}.mjs、dev-guard.mjs
├── tests/                 单测（node --test，17 个文件，129 条）
└── docs/                  交接文档.md（§74 起是当前状态）、开发文档.md
```

## 路由

| 路径 | 页面 |
| --- | --- |
| `/welcome` | 开始页（一句话开场，未进站时落这里） |
| `/` | 今日 |
| `/papers`、`/papers/:paperId` | 真题分类 / 试卷详情 |
| `/practice/:attemptId`、`/result/:attemptId` | 作答 / 结果 |
| `/words`、`/words/session`、`/words/books/:bookId` | 单词 / 练习会话 / 词表 |
| `/notebook`、`/dictionary` | 生词本 / 词典 |
| `/stats`、`/mistakes`、`/mistakes/drill` | 统计 / 错题 / 错题重做 |
| `/me`、`/settings`、`/login` | 我的 / 设置 / 登录 |

## 技术栈与约定

- React 19 + TypeScript 5.8 + Vite 6，`react-router-dom` 6；Express 4 + better-sqlite3 11 + zod。
- `tsx` 直接跑 TS 服务端与脚本，`concurrently` 同时起前后端；单包全栈，不拆 workspaces。
- **样式四层**：`styles.css` → `styles-practice.css` → `styles-tablet.css` → `styles-phone.css`，`theme.css` 只管颜色。媒体查询不改变优先级，越大的断点写越靠后。
- **字号只走 `--sz-*` 刻度**，全站下限 11px；颜色只认语义 token（`--accent-solid` / `--on-accent-solid` / `--danger-solid` / `--warm-ink` / `--accent-text` …），夜间只改 token，不给单个组件写覆写。
- **动效只动 `transform` / `opacity`**，进视口用 `IntersectionObserver`（不监听 scroll），统一在 `src/lib/motion.ts`；`.reveal` 默认不可见，列表换节点靠 MutationObserver 重扫。
- **句切分只有一个来源**：`shared/sentence.ts`（缩写、小数、域名、首字母缩写都有保护）；脚本与前端都从这里取，不另写正则。
- 中文排版：正文 `line-height: 1.7` + `line-break: strict`，标题 `text-wrap: balance`，数字列 `tabular-nums`；中文限宽别用 `ch`（1ch ≈ 半个字）。

## 数据与版权

- 真题题干、答案与解析来自公开资料整理，仅供个人学习；音频与原始 PDF 不随仓库分发。
- 词典取自 **ECDICT（MIT）** 子集，许可见 `NOTICE.md`。
- 备份文件里的 `app: "english-school"` 是**格式标识**（改了老备份就导不进），给用户看的文件名是 `the-line-backup-<日期>.json`。

## 文档

| 文件 | 内容 |
| --- | --- |
| [docs/交接文档.md](docs/交接文档.md) | 换会话先读这里：§74 当前状态（版本、命令、目录、基线、遗留），之后是逐轮改动记录 |
| [docs/开发文档.md](docs/开发文档.md) | 版本线（v0.44 → 现版本）与每轮的设计取舍 |
| [AGENTS.md](AGENTS.md) | 在这个仓库里工作的硬规矩：命令、数据、样式、测试、探针、纪律 |

## 已知边界

- 只做四六级（128 套）—— 开始页的「考研 / 高考」只是立意说明，没有题库。
- 夜间主题的 `--vermilion` 直接做文字底只有 3.9:1，目前靠 `.btn-primary` 的深色底兜住；要大面积用朱砂做底得重算。
- 例句朗读走系统 TTS（首句 100–300ms），已用「预热」把首句的开销提前付掉，要更快只能接云端。
- 少数听力原文由 PDF 识别补出（4 套），个别人名 / 地名可能有识别误差，界面已标注。
- `data/seed/papers.json` 有 30 MB，重切一次就是几万行 diff，改动前先备份。
