# 过线（The Line）· 英语学习

**过线（The Line）**：把 2016–2026 的四六级真题（128 套）做成一套能每天打开的自习系统：真题库、逐词词典、生词本、间隔复习、批注、错题与统计，都在一个站点里，数据存在本机。

不是网课题库站，也不是背单词 App。它更像一张自习桌 —— 坐下、做题、查词、把不会的收进本子，第二天回来接着复习。

## 特性

### 真题与作答

- **题库**：2016-06 至 2026-06 共 128 套真题 —— 六级 64 套、四级 64 套，7,040 道题，**全部带答案**，阅读（选词填空、长篇匹配、仔细阅读）、听力、写作、翻译各有分类入口，也可以整卷 130 分钟倒计时。128 套全部是完整 7 节（写作 / 听力 / 选词填空 / 长篇阅读 / 仔细阅读 ×2 / 翻译），其中 126 套 55 题、2 套 54 题。
- **能点的地方比你预想的多**：题干、选项、选词填空的 WORD BANK 15 个候选词、长篇阅读的 10 条陈述句、写作范文、翻译参考译文，全部逐词可点（下划线常显，不用 hover 才知道）；每个选项另有一颗「词义」按钮，列出该选项各词的中文（逐词对照，不是整句机器翻译）。
- **段译要提交后看**：仔细阅读、选词填空、长篇阅读三节的正文现在由同一个组件 PassageBody 渲染，所以字号、可点范围、段译按钮、空状态文案完全一致：提交本节后才出现按钮，卷子本身没有译文时直接说「这套卷子没有提供中文对照」，不会点开只给一行标题，也不会在提示语里承诺划选能出中文。仔细阅读 256 节都有段落结构（共 5,242 句），其中 1,819 句带中文，可划选看对照。
- **阅读字号三档**：练习页头部 `A- / A / A+` 把正文在 17 / 19 / 21px 之间切换，中文对照与查词释义同步放大；选择记在本机，下次进来还是这一档。
- **点一句就能看这句的中文**：仔细阅读、选词填空、长篇阅读的正文都是逐句可点的（点词优先，查词卡不打架）。句译直接复用查词面板；**机器译的译文旁边一律标「机器译」**，不会假装是人工译文。阅读类 512 节全部有中文：源站提供的整篇译文不标来源，AI 逐句译的标「AI 译」，早期本机模型译的标「机器译」，不会把模型译文冒充人工译文。
- **中 → 英反查**：翻译题给的是中文，写不出来时在题干下方输入中文（如「缓解」「提高」），按词典释义反查英文词条。
- **两种看法**：题库可以切「卡片」与「行视图」。卡片看细节（来源、时长、上次成绩）；行视图一行一套，45 行扫完一个分类（行高 67–89px，卡片 268–317px）。选择记在本机，下次进来还是上次的视图。筛选从两个下拉换成级别/年份按片，当前条件一眼可见。
- **内容覆盖**：128 套写作都有参考范文、128 套翻译都有参考译文与讲解要点；**128 套听力全部有原文**（932 个分组 / 22,315 句，其中 124 套带中文对照与逐句时间戳），最后 4 套的原文由资料包 PDF 抽出、界面标注「原文由 PDF 识别补出」。阅读类（仔细阅读 / 选词填空 / 长篇阅读）共 512 节，**全部有中文**：段落 4,045 / 4,072、句子 13,829 / 13,876（选词填空与长篇阅读这一轮由 AI 逐句译完，缺的 47 处是源文没有正文的极短碎片，界面上直接说「这句还没有译文」）。原文、范文、译文与讲评只在提交后展开。
- **听力音频**：128 套音频放在 `data/audio/`（约 1.24 GB / 1,267 MB，每套整卷一个 mp3），按 `cet6-` / `cet4-` + `YYYY-MM-set-0N.mp3` 命名，支持 Range 拖动与倍速。地址由服务端现签（`?e=&t=`，12 小时有效，裸地址一律 403），静态资源走一年 `immutable` 缓存、API 走 `no-store`，文本响应有 gzip。`data/audio/inventory.json` 里逐套记录了校验值、时长与分组切点。
- **听力原文**：128 套都带原文（共 932 个分组、22,315 句），其中 124 套有**中文对照**（提交本节后可展开，右上角「中文对照」按钮切换）。原文按录音分段：**一段录音一张卡**（组名 + 题号区间 + 该组全部题目 + 该组原文），提交后每段原文就在自己那组题目下面展开，不用滚到页底找；顶部 25 个题号圆点可以直接跳到某一题，「播这一组」按该段起点起播并只循环这一段。**124 / 128 套的原文带逐句时间戳**：点一句就把播放收到这一句循环，按住 Shift 再点后一句，两句连起来循环；每句左侧显示 `mm:ss`，中文按句跟在下面，句子里每个词都能点开查词（`stopPropagation`，只查词不会顺带重播）。剩下 4 套（`cet6-2016-12-set-01/03`、`cet6-2019-06-set-01/03`）在线题库里原文是空数组，已用资料包里的「听力原文」PDF 补出（界面标「原文由 PDF 识别补出，个别单词可能有识别误差」），这 4 套没有逐句时间码，只能按整段音频听。
- **作答**：选项、选词填空下拉、长篇匹配、主观题写作/翻译都在同一套作答壳里；每题可单独标「不确定」，提交前可改，提交后锁定。
- **结算**：提交后回填正确答案与解析，答对绿色下划线、答错朱砂下划线、跳过的空是虚线；解析里的「定位句」如果是按词面重合度自动找的，旁边会挂一个虚线「自动」小标（现在 67 条）。写作提交后还会给一张**三维参考分**（内容完成 / 结构连贯 / 语言表达，各 1–5，附锚点与证据），卡上写明「不是阅卷结论」；客观题自动计分，主观题按内容/结构/语言或准确/通顺自评。
- **计时**：分类练习正计时，整卷倒计时；时间基于服务端 `started_at`，刷新不重置。倒计时到 0 只提示「时间到」，不自动收卷。每题的用时真正落库（`answers.time_ms`，补发答案时取最大值，不会被清零），统计页的「每题均时」就是它。
- **710 估分**：结算页给出总分与听力 / 阅读 / 写译三项折算（分项满分 248.5 / 248.5 / 212.5，过线 425）。客观题按答对数折算；写译优先用自评档位，没自评时按 62% 计入并在卡片上标明。只答了一部分时标注「部分作答」，未作答部分按 0 计。
- **题型诊断**：统计页按题型给正确率、题量与每题均时（听力 / 选词填空 / 长篇阅读 / 仔细阅读），一眼看出是哪一档拖后腿。

### 精读与查词

- **逐词可点**：所有文章正文按词切分，点单词弹出词典卡，显示音标、词性、中文释义与原句，可直接加入生词本。
- **本篇查词账目**：读一篇文章时点过的词会攒在正文底部的「本篇查过 N 词」里（最多 24 个），读完回头想再看某个词，点一下就能重新查，不用回正文找位置；换小节自动清空。仔细阅读、选词填空、长篇阅读三节都有这一条 —— 选词尤其是回头核对那 15 个候选词的最好用。
- **句译**：划选整句弹出句译卡；选词填空用句级对照，长篇阅读用段级对照。仔细阅读的句译来自题库精讲（答对句的中译会贴回正文对应那一句），目前 962 句 / 186 节，其余套没有源就不硬造。**只有句译、够不上整篇的卷子也会亮按钮**（文案写「精读 · 部分译文」），不会把能看的中文说成「没有提供」。选词填空和长篇阅读在提交前不开句译，避免提前漏答案。
- **词典**：内置 ECDICT（MIT）子集，11,237 个词条 + 16,734 个词形映射，覆盖文章里除专有名词外的全部单词。

### 单词与复习

- **词书**：7 本系统词书 —— 真题高频词两本（**全题库高频词 798 词**，按 128 套卷子的真实词频排，语料 49,363 段 / 110 万词次，只收「六级大纲有、四级大纲没有」的词；**四级高频词 800 词**，按四级真题词频从「四级大纲 ∩ 四级核心 1500」里排），加上「本套核心词」71 词，以及四级/六级大纲词汇（4,424 / 5,518 词）与四级/六级核心词表（1,643 / 1,500 词）。每本显示词数、待复习、未学，可单本开练；「当前词书」决定待复习与未学的统计口径，随时可切。也可以导入自己的词书（JSON / CSV / TSV / TXT，单次 5000 词）；每本都能点进 `/words/books/:id` 翻完整词表 —— 50 词一页、带页码与书名内搜索，位置写在 URL 里，刷新或从练习页回来都还在原处。
- **翻词典**：`/dictionary` 能查全部 11,583 个词条（词书里的 5,954 个 + ECDICT 里那些大纲外的词），支持英文/中文释义搜索、首字母、等级筛选（全部 / 四级 / 六级；大纲外的词只在「全部」里出现，不单独占一档）。**一个词只属于一级** —— 任一本四级词书收过就是「四级」，abandon 在四级里查得到、在六级里查不到；hello 这种只在词书里、不在 ECDICT 的词也查得到。每行可以一键加入生词本。释义与音标统一清洗过（不会出现 `//əˈbændən//` 或 `v.. v. 遗弃`），右边的标记只留考研/雅思/托福 —— 四级六级交给级别徽章说，免得同一行里徽章和标记互相打架。
- **两种练法**：认词（看词选义，自动发音）与拼写（看义拼词，有合成就键声与模糊记录）；支持跳过、计时、专注模式。
- **间隔复习**：按艾宾浩斯曲线排十阶 —— 5 分钟、30 分钟、12 小时、1/2/4/7/15/30/60 天。认识升一阶（连着三次都对且一次没记错，可以一次跳两阶），模糊留在原阶，不认识归零、当天 5 分钟后重来。**阶梯还看回忆耗时**：3.5 秒内答对额外多升一阶，9 秒以上答对只保住原位（数据来自 `word_logs.duration_ms`），反馈里会直说「答得很快，这一阶还额外跳了一步」。复习记录按 headword 落库，到期优先；**到期复习一天最多 60 个**，攒下几百个时剩下那批排到明天（单词页与今日计划都会写明）。今日页合并到期词与新词，进度跟随每日目标；词卡上写着「第 N 阶」和「下次复习：30 分钟后」。
- **生词本**：文章里加进来的词保留原句与原词形，作为非核心词单独成册；词卡优先显示真题原句，下面标出处（如「真题原句 · 2024年12月六级第2套 · 仔细阅读」）。
- **真题例句**：从 7,040 道题的正文反抽出 11,899 条例句（33,673 句语料），**7 本系统词书的 5,954 个词条 100% 有例句**（5,446 条是真题原句、出处到月与题型，5,100 条带中文）。另外 611 个在题库里一次都没出现的词做了两级兜底：先扫资料包 849 份 PDF 找到 138 个词的原文句子，剩下 473 个按词性生成骨架句并标「非真题例句」——**绝不冒充真题**，词卡上这类出处用虚线「示范」样式显示；展开释义后例句旁有「听例句」（浏览器语音合成，不需要音频文件）。
- **单词发音不依赖手机语音包**：5,877 个常用词自带录音（29.7 MB，`npm run words:audio` 重新生成），手机没装英文语音也能出声；短语与没录音的词退回系统合成，两样都没有时明确提示。

### 记录与工具

- **批注**：每个作答模块顶部一个「批注」入口，钢笔 / 荧光笔 / 橡皮 / 撤销重做 / 清空，笔色与粗细可就近切换；**整节只有一张批注纸**，正文、原文、选项与题干都能画，换题不丢、与选词 / 长篇 / 听力 / 写译完全同一套，本地缓存 + 服务端同步。
- **错题**：汇总已提交且答错的客观题（同题保留最近一次），可按试卷 / 题型 / 状态（待订正、已掌握、收藏）筛选。每题能写一句自己的笔记（≤500 字，失焦即存）和打星收藏；页头给掌握率与近 7 天订正柱，知道自己这周真的动了多少。另有**错题重做**页（`/mistakes/drill`）：按题型抽 10 题只给题面，选完立刻判对错并给定位句、解析、句意与词义；做对即记为掌握，也可以手动「标为已掌握 / 标回待订正」，页面上留着订正次数。选词填空没有 A–D 选项，不进重做组卷。默认是**复习册**视图：同一篇里的错题合成一张卡（阅读带原文与段落、听力直接带播放器），右上角「整篇重做」只做这一篇的错题 —— 19 道听力错题可以连着听一遍做完，不必来回翻页。筛选条件可以**存成册子**（「六级听力 · 待订正」这种）：册子里存的是条件不是题目，所以新错题会自动进来、订正过的自动出去，改完筛选点一下就能更新这本。
- **考试倒计时**：设置页填考试日期，今日页顶部显示「离考试还有 N 天」（30 天内转为强调色，当天与已过分别有对应文案）。

- **今日配比**：倒计时越近，首页「今天」的配比越偏真题（30 天内 70%，90 天内 50%，再远 40%），并按最近作答指出最弱的一档（题型 + 正确率），点一下就知道今天该补哪块。- **写作体检**：写作提交后给词数、段数、长句数、重复实词与衔接词清单，句数太少 / 段落太薄 / 缺转折会单独提示（纯本地规则，不联网、不评分）；另外按四六级词数目标列出「可以马上改的地方」。自评 1–5 分每一档都带锚点说明，选完立刻显示「3 分大概是什么水平」。
- **翻译逐句对照**：提交后把中文原文与参考译文按句配对（句数不齐时按 1:2 / 2:1 合并对齐），一句一行对照看。
- **起步三步**：第一次打开时首页顶部给一张卡片 —— 设考试日期 → 选词书 → 做第一套真题，做完的步骤打勾并保留入口；点「先不看了」收起，选择记在本地。
- **统计**：练习量、正确率、词量趋势、题型分项；另有 **30 天趋势**（正确率折线 + 累计词汇虚线，并把前后两段正确率做对比，直接说这一段时间是进步还是退步）。
- **设置**：每日目标 5–100 或不限制、**复习配额**（一天最多放出多少到期词，30/60/100/150 或自定义 10–200）、发音口音、批注默认、账号升级与退出、数据导出 / 导入 / 清空。
- **备份**：导出用户、设置、复习记录、生词本、作答、答案、草稿、自评与批注为单个 JSON；导入时旧 attempt id 会重新映射，单词与生词按 headword 合并。

### 界面

- 纸墨日间与暖炭夜间两套色板，`html[data-theme=night]` 切换并记住选择。
- 桌面三栏与移动端底部导航；320px 起无横向溢出。
- **能装到手机主屏**：`public/manifest.webmanifest` + Service Worker（只缓存壳与静态资源，`/api`、音频、数据库一律绕过）。`HOST=0.0.0.0 npm start` 后启动日志会打印局域网地址，手机同 Wi-Fi 打开即可；iOS Safari 用「添加到主屏幕」，Android Chrome 用「安装应用」。

## 快速开始

```bash
cd English
npm install
cp .env.example .env      # 按需修改端口、JWT_SECRET、AUDIO_DIR；服务启动时会自动读取
npm run seed              # 建库并写入题库与 7 本系统词书
npm run dev               # 前端 5180 + API 8787
```

词书与题库的种子数据随仓库保存（`data/seed/*.json`、`data/seed/vocab/*.json`），`npm run seed` 会一并导入，不需要重新跑抽取脚本。

**听力音频不在仓库里**：128 份整卷 mp3 共约 1.24 GB（1,267 MB），版权与体积都不适合进 Git，仓库只跟踪 `data/audio/inventory.json`（文件名、字节数、内容指纹）。clone 之后先跑一次体检：

```bash
npm run audio:check        # 对着 inventory.json 核对缺哪几份、字节数对不对
```

补齐方式任选其一：

```bash
npm run fetch:bfb:audio                    # 从在线题库逐组下载并合成整卷 mp3
npm run seed:audio                         # 从本机资料盘复制六级音频
AUDIO_DIR=/path/to/audio npm start         # 直接指向已有的音频目录
```

不补也能用，只是 128 个听力小节会 404，其余题型不受影响。

要从原始资料重建时：

```bash
npm run seed:vocab        # 从 xls / pdf 词表重新生成 data/seed/vocab/*.json（需要 python + xlrd + pymupdf）
npm run seed:audio        # 按论文 id 从资料盘复制六级音频到 data/audio/（--dry-run 先看清单）
npm run seed:cet4         # 合并四级真题进 papers.json 并复制四级音频（18 套 / 9 个 mp3）
npm run key:cet46         # 从资料包的四份「答案速查」重建 data/source/extracted/answer-key.json
npm run extract:cet46     # 从真题 PDF + 答案表抽整卷 → cet46-papers.json
npm run seed:cet46        # 合并进 papers.json 并入库（会自动摘掉缺骨架/零答案的节）
npm run enrich:vocab      # 用内置 ECDICT 补齐大纲词的音标、词性、完整释义
npm run extract:content   # 从资料包抽听力原文 / 写作范文 / 参考译文（需要 python + pymupdf + python-docx）
npm run extract:extras    # 从资料包的「阅读专项」抽选词填空与长篇阅读 → reading-extras.json
npm run import:extras     # 把 reading-extras.json 里缺的选词/长篇节补进 papers.json（--write 才落盘）
npm run import:bfb:reading2  # 用在线题库的选词/长篇部分补齐仍缺的节
npm run import:bfb:extra     # 用在线题库的写作范文 / 翻译译文补齐仍缺的节
npm run import:bfb:fill      # 只补空字段：听力选项、范文、译文、长篇/选词答案
npm run import:bfb:reading   # 补「有答案但题干/选项缺失」的仔细阅读与长篇阅读题（只补空，不覆盖）
npm run import:bfb:thin      # 题数不足的节从在线题库补齐
npm run import:bfb:structure   # 给缺段落结构的仔细阅读/选词填空按源补 paragraphs（只补空）
npm run import:bfb:sentence-zh # 把定位句的句译写回正文对应那一句的 sentences[].zh
npm run extract:ocr       # 补 3 套纯扫描卷的听力原文（需要 python + rapidocr-onnxruntime）
npm run fetch:bfb         # 下载在线题库的静态数据到 data/source/online-bank/（约 9MB）
npm run import:bfb        # 把其中的听力（答案+原文+中译）与仔细阅读并进 papers.json，并补出缺失的整套
npm run fetch:bfb:audio   # 逐组下载在线听力音频、ffmpeg 合成整卷 mp3 到 data/audio/（--dry-run 先看清单）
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
| `AUDIO_DIR` | 听力音频目录，默认 `./data/audio`（**目录里的 mp3 不进 Git**，clone 后用 `npm run audio:check` 看缺哪些、按上文补齐）；找不到时回退到本机原始资料路径 |
| `COOKIE_SECURE` / `TRUST_PROXY` | 部署在 HTTPS 反代后时打开 |

`.env` 与 `.env.local` 都会被 `server/env.ts` 读取，但真实环境变量优先，所以 `PORT=9000 npm start` 仍然生效。

## 使用流程

1. 打开首页是「今日」：先按三步卡片把考试日期、词书、第一套真题定下来；下面是今日词单、到期复习与继续上次的试卷（配额决定今天先放出多少个到期词，其余排到明天）。
2. 去 `/papers` 选一类真题开始作答，正文点词查义、划句看译、随时批注。
3. 提交小节后看回填与解析，主观题自评，全部小节提交后看整卷结果。
4. 不会的词进生词本，第二天在「今日」按计划复习；错题在 `/mistakes` 回看。
5. 换设备或清理浏览器前，在设置页导出备份。

## 项目结构

```
English/
├── server/             Express + SQLite 后端（index.ts 在这里调 bootstrap()）
│   ├── index.ts        入口、同源托管、路由挂载、bootstrap()
│   ├── env.ts          极简 .env 读取（在 db 之前加载）
│   ├── db.ts           只有连接、四个 pragma 与 bootstrap()
│   ├── schema.ts       建表 DDL、索引、ensureColumn 迁移
│   ├── seed-data.ts    题库种子与指纹（papers.json 变了才重灌）
│   ├── vocab.ts        七本系统词书与「当前词书」
│   ├── auth.ts         JWT + cookie 会话
│   ├── book-scope.ts   系统词书 / 自建词书的解析与 JOIN 片段
│   ├── paper-data.ts   试卷、小节、作答的数据读取与组装（不含路由）
│   ├── routes/         papers / attempts / words / notebook / wordbooks / account / mistakes /
│   │                   annotations / dashboard / settings
│   ├── scopes.ts       练习范围（题型集合、时长）与 scopeSchema
│   ├── scoring.ts      选项归一化、判分、四象限统计
│   ├── srs.ts          间隔复习排程（srs-schedule.ts 是纯函数部分）
│   └── dictionary.ts   词典查询与词形还原
├── shared/types.ts     前后端共用类型
├── src/                React 前端
│   ├── pages/          今日、单词、真题、作答、结果、统计、设置、错题、登录
│   ├── components/     ui.tsx（PageHeader / CardHead / StatTile / Modal…）、PassageReader、PenCanvas、Charts
│   ├── components/practice/  六种题型工作区 + useAttemptLoader / useAnswerSaver / useResponseAutosave / useLookupPanel / PracticeTimer
│   ├── components/words/     WordBookPanel（词书展开面板：懒加载 + 搜索防抖）
│   ├── lib/            format、sound、speech、useAsync、wordbook-import、storage（localStorage 安全读写）
│   ├── components/ErrorBoundary.tsx  渲染异常兜底（按路径重挂载）
│   ├── styles.css      刻度变量（--shell-max / --gap-block / --pad-card / --measure）+ 通用栅格层
│   └── styles-tablet.css  平板调节层（641–1200px），styles.css / styles-practice.css 不动
├── data/
│   ├── seed/           papers.json、dictionary.json、words*.json、vocab/*.json（4 本词表）
│   ├── audio/          128 套听力 mp3（六级 64 + 四级 64，约 1.24 GB，不入库，按 AUDIO_DIR 流式读取）
│   └── source/extracted/  听力原文、写作范文、参考译文、四级真题抽取结果
├── scripts/            import-vocab / import-audio / import-cet4 / import-cet4-audio / enrich-vocab /
│                       fetch-cet46 / ocr-cet46 / extract-cet46 / import-cet46 / fetch-bili-audio /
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

字号、间距、高度三层都有刻度变量（`src/styles.css` 的 `--text-*`、`--space-*`、`--shadow-card/raise/float`），新写样式优先引用它们而不是再拍一个像素值。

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

## 题库范围

只做四六级（不铺考研 / 高考 / 雅思）：四级与六级各 64 套完整卷、3,520 / 3,521 道客观题，与对标的商业站 **1:1 对等、零残卷**。

## 按组卷看

真题页的「按组卷」把一套卷当成一个单元（`/papers?view=groups`）：每行给出场次、节数、题量和
题型标签，缺题型的场次会标「缺题型」。当前 128 套都是七种题型齐全。

## 错题册能钉住、能搜

册子存在服务端的是**筛选条件**，所以新错题会自动进来；常用的册子可以置顶（★），换筛选之前也能
在册子里直接搜题干（240ms 防抖，只搜题干）。笔记只存在你自己的账号下，落库是 AES-GCM 密文
（挡「拷走 db」，不挡「拿到整机」）。

## 登录会把游客进度带上来

游客能完整用；登录时服务端会把游客期的作答、背词记录、生词本、错题笔记并进账号
（保留信息更多的那一份）。所以「先试试再注册」不会亏。

## 真题列表的分页

128 套不再一次全渲染：一页 12 套，底部有页码，位置写进 URL（`/papers?scope=reading&page=2`）—— 可以分享、刷新不丢。按年份或级别筛选后自动回到第一页。面板 DOM 从 3,904 个节点降到 353 个，页面从 34,598px 降到 3,895px。

## 真题细究：读得细，而不是读得多

- **听力原文**：有分组音频的 90 套是逐句时间轴（点一句循环这一句）；剩下 38 套只有整段 mp3，正文按标点切成句子，照样逐句读、逐词点（`cet6-2026-06-set-01` 实测 190 句 / 2,739 个可点词）。**不估算时间码**——点了跳到半句话上比不能跳更糟。
- **翻译逐句回译**：提交后每句参考译文下面一个输入框，你把它译回去，系统只比关键词重合（"参考句关键词写到 88% · 还缺：sector"），不打分、不存服务端，草稿在本机。
- **译文讲评**：译文卡多一张「HOW THIS VERSION WAS BUILT」，三段要点（衔接 / 整体 / 时态）可折叠，逐句用词点评编号列出，128 套全部有内容。
- 阅读类 512 节现在都有中文对照（源站整篇译文 + AI 逐句译文），少数极短碎片仍可能留空。

## 换页与进场

- 换页时新内容淡入并上浮 10px（`route-in`）；**旧页面会留到新页面准备好**（`BrowserRouter` 的 `v7_startTransition`），所以看不到「骨架 → 内容」的两次闪。
- 首屏之后按 90ms 间隔预加载其余路由的 chunk（`src/lib/preload.ts`），第二次以后进任何页面都是纯 DOM 更新。
- 今日页内容依次落位（45ms 级联），不是同一帧全部亮出来。
- 系统「减弱动态效果」打开时，以上动画自动关闭（`prefers-reduced-motion`）。

## 测试

```bash
npm run typecheck                # tsc -b
npm run build                    # 类型检查 + 打包
npm run test:unit                # 115 条纯逻辑单测（写作体检与三维参考分、评分归一化、710 估分边界、四象限、SRS 排程、听力分段、译文对齐、游客合并、备份导入、批注几何、格式化、拼写）
npm test                         # 253 条 API 断言，自己起临时服务 + 临时库，跑完自动清理
npm run test:e2e                 # 67 条真浏览器 E2E（Chrome/Edge headless，跑构建产物）
npm run check                    # lint + typecheck + test:unit + test（CI 同一条链）
npm run lint                     # ESLint（flat config，只查会出错的规则）
npm run format                   # Prettier 格式化（风格约定见 .prettierrc.json）
```

`npm test` 默认用 8910–8989 的随机端口和 `.tmp/test-api-<pid>.db`，不会碰开发库；要打已有服务用 `node scripts/api-test.mjs --base http://127.0.0.1:8787/api`。`npm run test:e2e` 同理（9000–9799 随机端口），加 `--headed` 可以看着它点。

E2E 依赖 `puppeteer-core`（不下载浏览器，用系统已装的 Chrome 或 Edge；可用 `E2E_BROWSER` 指定路径）。它验的是「页面真的能点」：首页渲染、进单词会话、写作草稿刷新后还在、选项选中态刷新后还在、批注画一笔能落盘、390px 窄屏无横向溢出。

## 前端体检

```powershell
npm run audit:frontend   # 16 路由 × 3 视口：溢出、控制台错误、点按目标、字号、alt、标题层级
npm run audit:contrast   # 日/夜两套主题 × 7 页，按 WCAG 算对比度
npm run audit:tap        # 手机九页的点按目标与 Tab 焦点
npm run audit:motion     # prefers-reduced-motion 与练习页七节横向溢出
```

四个脚本都需要 `npm run dev` 起着（5180 前端 / 8787 API），报告写到 `.tmp/*-audit.json`，有问题退出码 1。

## 运维与部署

```bash
npm run deploy:check             # 上线预检：密钥、dist、音频、库文件、目录可写；有 ✗ 退出码 1
npm run start:prod               # 生产模式启动（先预检，再把 SIGTERM 转发给 Node）
SMOKE_URL=https://你的域名 node scripts/smoke-prod.mjs   # 上线后验收：20 项（缓存头/404/cookie/音频 Range/跨站）
npm run backup                   # 备份 SQLite（在线备份 API，WAL 下也一致），默认留最近 7 份到 backups/
npm run backup:list              # 看现有备份
curl localhost:8787/api/health   # 库可读性、各表计数、WAL 大小、音频目录与文件数、内存
npm run reset:password -- --list-users              # 忘记密码：列出注册账号
npm run reset:password -- --email me@x.com          # 生成随机新密码并打印
```

完整的服务器部署（Ubuntu + Node 20、systemd 单元、Nginx 与 TLS、音频同步、备份 cron、升级与回滚、故障排查表）写在 [`docs/部署.md`](docs/部署.md)，配套文件在 `deploy/`（`line.service`、`nginx.conf`、`env.production.example`）。

`/api/health` 返回 `ok:false` + HTTP 503 表示数据库读不了，可以直接挂探针。上线前逐项打勾的版本在 [`docs/上线检查清单.md`](docs/上线检查清单.md)；内容版权与再分发边界写在 [`NOTICE.md`](NOTICE.md)。

手机上练：`HOST=0.0.0.0 npm start`（Windows：`$env:HOST='0.0.0.0'; npm start`），启动日志会列出局域网地址，手机同 Wi-Fi 直接打开；PWA 的清单与 Service Worker 只在生产构建里生效，`npm run dev` 下不会注册。

**构建环境的一个坑**：`vite.config.ts` 里设了 `envDir: false`，客户端不读服务端那份 `.env`。之前 `.env` 里写着 `NODE_ENV=development`，Vite 会当真 —— `npm run build` 出来的是 React **开发**版包（入口 70 kB、React 块 430 kB，`import.meta.env.PROD` 还是 false，Service Worker 注册代码被摇掉）。修好后入口 34.8 kB、React 块 223.6 kB（gzip 69 kB）。发现构建产物莫名变胖，先查这条。

数据侧另有 `scripts/build-all-papers.mjs`（重建题库）与 `scripts/build-dictionary.py`（需 ECDICT 源）；词频词书用 `scripts/build-frequency-book.mjs`（`--write` 产出 `data/seed/vocab/top800.json`（六级）与 `top-cet4.json`（四级），改完要删 `seed_state` 里 `vocab:all-papers:top800` / `vocab:all-papers-cet4:top-cet4` 那两行再 `npm run seed`），例句兜底用 `python scripts/extract-pack-sentences.py` + `node scripts/build-fallback-examples.mjs --write`。这些生成物都已随项目保存，正常开发不需要重跑。

## 设计取向

- 本地优先：默认单机运行，账号体系只是为了让学习记录能在同一台机器的浏览器之间对齐。
- 内容不臆造：题库缺失的原文、解析、范文会明确写「原始资料未提供」，不留空白也不编。
- 作答优先：查词与句译在答题时可用，涉及答案的内容只在提交后展开。
- 可导出：所有学习数据都能导成一个 JSON，也能导回来。

## 已知边界

- 128 套全部 7 节齐全，126 套 55 题、`cet6-2018-12-set-03` / `cet6-2020-09-set-02` 各 54 题（源答案表就少 1 条，借同场第一套听力与站点缺的陈述句一并按源补齐，不补造）。选词填空与长篇阅读来自两处：真题 PDF 直接抽取（`extract:extras`）+ 在线题库的 Part III 部分（`import:bfb:reading2`）；写作范文与翻译译文同理（`import:bfb:extra`）。卡片上的节数/题数始终反映实际内容。
- 仍缺的两处都是源里没有：4 套听力原文（`cet6-2016-12-set-01/03`、`cet6-2019-06-set-01/03`，OCR 文本与站点导出均为空）与阅读段译（已由 AI 逐句译补齐，缺译时前端直说「这句还没有译文」）。
- 阅读解析覆盖：选词填空与长篇阅读 100% 有解析（2,560 题带逐题解析），仔细阅读 581/1,280（`cet_train_bank.js` 的 639 条精讲对上 470 题同义替换拆解）；四级 2021 年前的仔细阅读仍是 0，源侧没给。
- 听力逐句时间戳 124/128 套（22,315 句）：靠分组音频缓存的时长累加成绝对偏移；另 4 套的原文由 PDF 补出，没有分组音频可对，按标点逐句渲染（不伪造时间码）。
- 听力音频不入库（约 1.24GB，共 128 份），按 `AUDIO_DIR` 流式读取；clone 后先 `npm run audio:check` 看缺哪些，补齐用 `npm run fetch:bfb:audio`。
- SQLite 单文件写入，适合单机与小规模并发；公开部署前应先给试卷列表/详情加分页或缓存。
- 备份导入是「覆盖学习数据」，不是合并；自定义词书、系统词书显示状态与当前词书一并恢复。
- 游客账号会长期堆积：`npm run clean:guests` 预览、加 `--apply` 真删「创建超过 30 天」的游客（`--days=60` 可调），级联带走作答、生词与笔记，正式账号不碰。上线后建议进 cron。
- 分享卡：`public/og.png`（1200×630）由 `npm run og:image` 渲染，`index.html` 里的 `og:*` / `twitter:*` 都指向它。
- 后端分层：`server/dashboard-data.ts`、`server/account-data.ts`、`server/routes/mistakes-*.ts`、`server/rows.ts` —— 路由只负责 HTTP，SQL 与行类型各有归属。
- 响应式三层：`styles.css`（基础）→ `styles-tablet.css`（641–1200px）→ `styles-phone.css`（≤640px，点按目标 44px、最小字号 11px）；字号全部来自 `:root` 的 `--sz-*` 刻度（rem），改一处即可整体缩放。
- 三个入口页：`/welcome` 开始页（首次进入，四个数字读 `/api/health`）→ `/` 今日 → `/me` 我的；`/settings` 会重定向到 `/me`。
- 赞赏码：把图片命名为 `public/donate-qr.png` 放进去即可，只在开始页显示；没有图片时显示虚线占位（服务端对该路径返回 204）。
- 品牌口径：标题与页头写「过线 · 英语学习」，题库现状（四六级 128 套）只作为事实出现在正文，方便以后加考研 / 雅思。
- 工程规范：ESLint 9（flat config）+ Prettier + `.editorconfig` + GitHub Actions，`npm run check` 一条命令跑完 lint → CSS 结构门禁 → 契约门禁 → typecheck → 单测 → API 断言。仍没有组件级测试与视觉回归；每个响应都带 `x-request-id`，日志一行一个 JSON（`LOG_LEVEL=debug` 能看到每条请求，超过 `SLOW_SQL_MS` 的语句另记一条 `slow-sql`）；设置页的「退出所有设备」靠 `users.token_version` 让旧令牌失效，写接口另有同源校验（`Sec-Fetch-Site` / `Origin`，失败返回 403 `CROSS_ORIGIN`）；`PracticePage.tsx` 1062 行，提交流程与节/题导航已抽成 `useSectionSubmit` / `usePracticeNav`。
- 首屏主题引导已外置成 `public/theme-init.js`，CSP 的 `script-src` 是 `'self'`（`style-src` 仍留 `unsafe-inline`，因为组件用 `style={{…}}`）。

数据访问收在 `server/*-data.ts`（词书 / 词表 / 作答 / 提交判定 / 生词本 / 设置 / 错题册 / 列表读模型）；`server/routes/` 只做入参校验与响应，16 个文件合计约 1,500 行；表行类型统一收在 `server/rows.ts`（DDL 在 `server/schema.ts`，两边对着看）。
