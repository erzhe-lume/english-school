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
npm run test:e2e      # 真 Chrome，自起隔离服务（当前 80）
npm run audit         # 四个体检串行：frontend / contrast / tap / motion
npm run smoke         # 全功能冒烟：18 条 API + 10 页 × 2 视口 + 6 段交互（先起 dev）
npm run validate:seed # 题目答案 / 词库 / 段落 / 题号重复体检（不改数据，有问题退出码 1）
npm run loadtest      # 压测：读混合爬坡 + 真实写链路（先起好被测服务，默认打 8787）
npm run audit:flow    # 流畅度：3 视口 × 8 页（含开始页），长任务 / CLS / 滚动帧间隔 / 点击延迟
npm run build         # tsc -b && vite build
npm run fix:passage-sentences   # 重切精读句子（默认预演，--write 才落盘）
```

**验收口径**：任何改动都要 `npm run check` + `npm run test:e2e`；界面改动另加 `npm run audit:frontend` 与 `npm run audit:tap`。基线是 check 255 / e2e 80 / smoke 44 / 四个 audit 全 0（外加 audit:flow 不触发阈值），数字对不上先怀疑自己的改动。

## 数据

- **种子是唯一真相**：改内容一律改脚本 + `data/seed/*.json`，再 `npm run seed`。手改数据库会被下一次 seed 的 `ON CONFLICT DO UPDATE` 覆盖。
- `data/seed/papers.json` 30 MB 两空格缩进，一次重切就是五万行 diff；落盘前先 `Copy-Item` 一份 `papers.json.bak-<原因>`，排查完再删。
- 句子结构 `{ en, zh?, zhSource?: 'llm' | 'mt' }`；`zhSource` 丢了配对视图的「AI 译」标记就没了，搬运时必须带上。
- 备份文件里的 `app: "english-school"` 是**格式标识**，别改成 guoxian（改了就导不进老备份）；给用户看的文件名是 `the-line-backup-<日期>.json`。
- 句切分只有一个来源：`shared/sentence.ts`。不要在各脚本里另写正则。
- 已退役的词书：`2026-06`（本套核心词）、`all-papers`（全题库高频词）。`RETIRED_BOOKS` 会在 `npm run seed` 时删书、清隐藏记录、把还停在上面的 `users.active_book` 迁到 `DEFAULT_BOOK`；`getActiveBook()` 有「书不存在就回退」的兜底。默认书是 **`cet6-core1500`（六级核心 1500 词）**。`words.book` 这一列的默认值 `'2026-06'` 是**词条来源标记**，别跟着改。
- 词书数量跟着 `data/seed/vocab` 走，现在是 **5 本**；`scripts/api-test.mjs` 里有两条「至少 5 项 / 至少 5 本」的断言，加删词书要同步改它。
- 「四级高频词」（`all-papers-cet4`）还在，是刚退掉那本的四级版；用户没点名之前别自作主张删。

- **词典是「真题里出现过的词都要查得到」**：`scripts/build-dictionary.py` 的 article_words 必须覆盖 title / 题干 / 选项 / 解析 / 听力原文；ECDICT 里没有的词写进 `data/seed/dictionary-extra.json`（`scripts/merge-dictionary-extra.mjs` 只补缺不覆盖）。
- 词典种子按 `dictionary.json` 指纹重灌（`server/seed-data.ts`），改词表要重新生成 `data/seed/dictionary.json` 再 `npm run seed`；只改 JSON 不重灌，库里还是旧词表。
- 重建词典：`npm pack ecdict`（放在 `.tmp-dict/`）→ `python scripts/build-dictionary.py .tmp-dict/package/assets/ecdict.csv .tmp-dict/package/assets/lemma.en.txt` → `node scripts/merge-dictionary-extra.mjs`。

- **答案必须能在选项/段落里找到**：`npm run validate:seed` 查 cloze 答案是否在 `meta.bank`、matching 答案是否在 `meta.paragraphs`、选择题答案是否在 `options`、同小节同题号是否重复；它已挂进 `npm run check`。删干扰项后**必须重排字母** —— 曾因跳过某个字母没重排，20 道题判分必错。
- 同一个 (小节, 题号) 不能有两条：入库是 `ON CONFLICT DO UPDATE`，后一条静默覆盖前一条，种子和库就会差 1 题（7,041 vs 7,040 就是这么来的）。

## 安全

- 写接口有总闸：`server/index.ts` 的 `app.use('/api', writeRateLimit)`（只拦 POST/PUT/PATCH/DELETE，按会话 120 次/分钟，读接口不碰）。新写接口不用接线，但别把 GET 也挡掉。
- 生产的 `JWT_SECRET` 至少 24 位随机串：`server/auth.ts` 会拒绝缺失、`change-me-in-local` 与开发默认值 `english-school-local-dev-secret`；`scripts/api-test.mjs` / `scripts/e2e.mjs` 里的长密钥是故意的，别改短。
- `/api/health` 是公开接口：不加绝对路径、内部地址、用户名；计数与音频统计都走 60 秒缓存（音频目录 1.3 GB，逐个 stat 会把接口拖慢）。
- 客观题答案靠 `useAnswerSaver` 的 keepalive 补发、主观题草稿靠 `useResponseAutosave` 落 `es:draft:*`：这两个兜底不要为了「少一次请求」删掉，删了就是「做了题没记上」。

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
- 阅读字号三档（`.reading-scale`）在平板层与手机层都要 `min-height: 40px`：手机层早就补了，平板层漏过一轮，1024 上只有 23px 高，手指按不准。
- 手机端的小节标签（`.section-tabs`）是横滑的：右缘靠 `mask-image` 渐隐，`PracticePage` 里有个**早返回之前**的 effect 在切节时把当前项 `scrollIntoView`。加新标签时别把这两个配套删了。
- **触摸设备上，选项里的单词不接管点击**：`@media (hover: none) and (pointer: coarse)` 里给 `.option-text .word-token` 加 `pointer-events: none`。手指落点几乎必然在某个词上，而这些词带 `stopPropagation` —— 不拦掉就会出现「点选项弹出词典、答案没记上」，用户会报「反应慢」。要查词用行尾「词义」胶囊；桌面端保留「点单词就查」的手感，别一起删掉。
- **触摸设备上选项里不建词按钮**：`OptionRow` 的 `isCoarsePointer()` 为真时直接渲染纯文本（`@media (hover: none) and (pointer: coarse)`，判据与上面那条 `pointer-events: none` 一致）。一套听力 100 个选项 ≈ 294 个 `<button>`，点不到就不该建 —— 建了只是把开销压到「切小节」那一帧上。桌面必须保留（`optionTokens` 由探针盯着：桌面 669、平板 0）。
- 听力原文栏是 `TranscriptPanel`（`memo`）+ **按段延迟挂载**（`readyUnits`，每段 60ms 递进）：已提交的听力节三段原文全展开是 2,700 多个词按钮，一次性渲染要 240ms 才出第一帧。改原文结构别在父组件里直接 `unit.transcripts.map(...)`，塞进那个组件；`playSentence` 依赖 `loopA/loopB`，身份每次都变，父组件用 `playSentenceRef` 转一道交给 `onPlayLine`，否则 memo 立刻失效。
- 手机上「批注」是右下角 46px 浮动按钮（`bottom: calc(76px + env(safe-area-inset-bottom))`），别改回独占一行；练习页头部的 `FULL PAPER` 小标在手机上收掉。
- 真题页说明分 `.paper-note-lead`（始终可见）/ `.paper-note-more`（手机折叠，靠「怎么用」展开），桌面不显示开关。
- 我的页是「一行一件事」：标签与当前值同一行（.me-row-head 是 flex，.me-row-hint 用 flex-basis:100% 落到第二行），右边就是它的控件。**切换类设置不要加「保存」按钮**（chip 点选即存；数字框 blur / 回车才存；日期选完即存），用户已经点过一次的东西不该再确认一次。手机用 .me-row-head{display:contents} + order 重排成「标签+值 → 控件 → 解释」。e2e 锁着 .me-link=4 与 .me-row≥5，改版式别改这两个类名。
- 今日页只回答两个问题：今天做什么、上次做到哪。计划卡只留**一层** `.micro-note`（别再塞「复习配额」那段），三个数字用 `.plan-meta` 压成一行等宽小字；起步三步里 `done` 的行不再渲染 `note`。
- **空态也是版面**：生词本 0 个词时用一行 `.notebook-empty`（不渲染整卡），七天全 0 时用 `.week-empty` 一句话换掉 `WeekChart`（**别叫 `.chart-empty`**，那是图表里绝对定位的「NO DATA YET」胶囊）；`.bar` 的 `min-height` 是 0，零值那天不留假柱子。
- 拍全页截图前先把 `reveal` 滚一遍（`fullPage` 不滚动，下半页会空白），并给 `.mobile-nav` 加 `display:none`（`position: fixed` 会在全页图里飘到页面中间）。
- 生词本是**索引行**，不是卡片墙：左侧 236px sticky 筛选栏 + 右侧 `.notebook-row`（序号 / 词与释义 / 一行原句 / 到期）。手机上序号收掉、音标收进单词卡、原句两行截断。1440 页高 1487。
- **体检只量得到渲染出来的东西**：错题本 / 生词本 / 统计在空态下不渲染控件，`audit:tap` 与 `audit:frontend` 会一直是绿的假象。改这三页的样式，先用 `.tmp/seed-mistakes.mjs` 造数据（19 道错题 + 12 个生词）再跑 audit。有数据时暴露过：60 个 <40px 的目标、错题单元卡 `<h3>` 造成的「标题跳级 1→3」、图表日期 9.5px。
- 单词页只保留三条主路径：今日卡（唯一的「开始学新词」）、`.words-shortcuts` 两枚胶囊（当前词书 / 生词本，40px 高）、词书列表。词书行头不要再放「翻词表」「删除」——展开的 `WordBookPanel` 里已经有了；掌握曲线与 HOW IT WORKS 收在 `details.words-guide` 里，别摊回首屏。词书行高统一 65px，手机上收掉 CET 级别标签（`.app-shell .word-book-level { display: none }`），标题 `nowrap + ellipsis`。
- **词书删除是真删**：`DELETE /api/wordbooks/system/:id` 会同时清掉这本书的 `word_reviews`（`deleteSystemBook`），自定义书同理（`deleteCustomBook`）。正在学的那本返回 400。不要再做「已移除 / 恢复」这种只是藏起来的出口。`/api/wordbooks/system` 仍返回隐藏书并带 `hidden: true`，api-test 靠它断言，别在后端过滤。
- 背单词的拼写阶段是**竖着一列**（`.spell-study` 封顶 760、`.spell-answer` 720 居中）：中文释义 `clamp(26px, 2.8vw, 36px)` → 例句块（朱砂书脊、`max-width: 620px` 兜底）→ **书写线** → 动作 → 键盘。不要改回左右两栏 —— 试过一版（左题右答、竖线分隔），长词被 344px 的右栏挤到 21px，还把视线拉成两半。
- 作答区不是「一排带框的格子」，而是**一行写在横线上的字**：`.spell-slots` 是 `width: max-content` + 底边 1px 横线，敲进去的字母是墨色（`.spell-slot.filled`），没敲的位置只有一道 `--ink-faint` 短线（`.pending::after`），当前位是朱砂竖线光标（`.current::before` + `caretBlink`）。**字号由 `SpellSlots` 按容器宽度算**（`min(52, max(18, (宽 - 2N) / 0.96N))`，量的是父容器，因为自己已经是 max-content），长词自动收字，绝不折成两行。
- 主行只放「查看答案（primary）」「跳过（ghost）」；提示一个字母 / 看词拼写 / 屏幕键盘是**常驻一行**的 `.spell-aids`（34px 灰字），**不要再改回弹层** —— 矮卡片里 `<details>` 的浮层会压到页脚或溢出去。
- 会话卡头的口音开关是 `.accent-switch.compact`（「美」「英」两个单字），与单词页共用 `es:accent`；手机层必须把 `min-width` 补到 40，不然 `audit:tap` 会点名。**录音只有一种口音**，开关只影响退回系统语音的词与切换时那声试听 —— 别写成「切了口音录音就变」。
- **两个模式互不重叠**：`mode=spell` 进去就是「中文 + 例句 + 一道书写线 + 键盘」，`mode=recall` 才是「词形 + 看释义 + 认识/模糊/不认识」。别再加「先认 N 个再拼 N 个」的预热轮 —— 用户原话「都是先认 20 个单词，然再次拼写」，等于同一批词过两遍（交接文档 §98）。新旧词都能拼：辅助行里「看词拼写」摆出词形按「模糊」记，「提示一个字母」按位给首字母。**也别再给卡片加背景大字** —— 试过一版 `clamp(120px, 26vw, 300px)` 的 `.study-wordbg`，用户一句「好丑啊」否掉，而且在拼写屏它等于把答案印在卷面上。
- 主观题（`writing` / `translation`）页面不显示阅读字号控件（`.reading-scale` 只影响 `--fs-passage`），卡头也不要再写一遍保存状态。
- `section.meta.title` 在 128 套作文里都是题干前 90 字的截断拷贝，**是正文前缀就别当标题渲染**（`SubjectiveWorkspace` 里已有判断）。
- `content-visibility: auto` 只用在长正文（`.passage-text .paragraph-pair`），`contain-intrinsic-size` 必须按断点给实测值（桌面 260 / 平板 396 / 手机 398）。估算高度与实际差 1–2px，放到卡片列表上会累积成 CLS。

- 手写笔只补活笔画的新线段（`PenCanvas` 的 `paintLiveTail`），不要改回每帧 `clearRect` 整张重画；荧光笔是 `multiply` + 半透明，只能整张重画。
- **「哪个词被点」不进 React**：正文高亮由 `PracticePage` 的 effect 改 `.word-token` 的 class（`data-word` 匹配）。别再把 `activeWord` 传回 `PassageText` —— 那会让 1,257 个节点重渲染，iPad 上表现为「点一个词，整句往下跳」。
- 触摸设备关掉正文的 `content-visibility`（估算 396px 与实测 261–559px 差太多）；`:hover` 样式一律放 `@media (hover: hover)`，否则 iOS 抬手后一直亮着。
- 工作树是 CRLF（`core.autocrlf`）：node 改文件先 `replace(/\r\n/g,'\n')` 再写回原换行符，否则替换一处都不中且静默成功。

- 批注画布有像素上限：`PenCanvas` 的 `MAX_BACKING_PIXELS`（650 万）不能删。iPad Safari 单张 canvas 只给约 1670 万像素，长篇阅读不封顶就是 1920×15252，笔迹会退化成软件光栅 —— 表现是「只有仔细阅读写字顺畅」。
- `.pen-area.is-annotating` 不要加 padding：笔迹按区域高度归一化，一开关就变高会让已有笔迹整体漂移。批注工具条是 `fixed`（`top: calc(var(--header-h) + 8px)`），不需要预留行高。
- 批注期间题目面板必须解除 sticky（`.pen-area.is-annotating .question-panel`）：批注层是整块区域上的一张绝对定位画布，sticky + 内部滚动会让笔迹与题面各走各的。
- 词卡拖动挂在整张面板上（不是只挂 `.lookup-head`）：触摸设备要 `touch-action: none`，否则浏览器把拖动判成滚动并发 `pointercancel`；守卫只排除 `a, input, textarea, .icon-button`，内容区能滚时优先滚。
- 词卡的正文区要按「能不能滚」回填内联 `touch-action`（能滚 `pan-y` / 不能滚 `none`）：浏览器**按手势起点元素**定性，`.lookup-body` 一律 `pan-y` 的话，从正文按下拖动会被判成滚动，位移只落一小截。
- 批注工具条是右对齐的，**平板档要把状态文字宽度钉死**（`html[data-device='tablet'] .toolbar-status { width: 2.6rem }`；别用 em —— 字号 8px 时 `3.4em` 装不下「保存中…」）。宽度一变，右侧按钮整体左移，用户按记忆里的位置点空，点空那一下落在画布上就出墨 —— 这就是「切到滚动后第一下还出墨」的真因。桌面不用占位。
- 「滚动 / 手写」是**两枚并排**的选项（`.pen-mode-switch`，当前项实心），不是一枚会翻转的按钮：按钮上写着「滚动」而当前已在滚动模式时，用户点它是想「切到滚动」，实际切成了手写 —— 这就是「切了滚动第一下还出墨」。两枚都用 `onPointerDown`（写完一笔后浏览器偶发吞掉 click），并且 `switchFingerDraw(false)` 要作废 `pendingRef` / `liveRef`，否则手指还按着时切模式，松手前还会补一道。
- 批注工具条左边有 `.pen-toolbar-grip`（桌面 14×34、平板 20×42、**手机隐藏** —— 那行 8 个 40px 按钮 + 完成已经塞满，加 16px 就溢出），按住可拖、双击复位，位置存 `es:penToolbar`。拖动只写 `transform`、抬手才 setState —— 每个 move setState 会把整棵练习页重渲，拖起来一跳一跳。按钮上的按下要排除（`closest('button, input, select, a')`），不然工具条会抢掉点击。
- 词卡拖动同理：`useLookupPanel` 里 rAF 合并 + `translate3d`，抬手才 `setLookupPos`，并在下一帧 rAF 清 transform。别改回每个 pointermove 一次 setState。
- **进场动画别用 `fill-mode: both`**：动画终帧的 `transform` 优先级高于内联样式，元素之后再要命令式 `transform`（拖动 / 跟随 / 视差）就会「过程位移恒为 0、抬手跳到终点」。`.lookup-panel` 就是这么被 `toast-in ... both` 压住的（§117）。要保留起始态用 `backwards`，或者干脆去掉 fill-mode 并在开始拖时 `el.style.animation = 'none'`。
- 量拖动/跟手类交互，必须量**过程中**的帧（逐次 `getBoundingClientRect()`）；只看「按下前 / 抬手后」两点，这种压制型 bug 会一路绿灯通过。
- 手指「点一下不落墨」靠的是 pending 挂起：**起笔阈值必须按 `event.clientX/clientY` 的像素差比**（`pointFromClient` 返回的是归一化坐标，拿它比 4 等于 4 个页面宽，手指怎么划都不会起笔，且毫无报错）。
- 批注提示（`.pen-mode-hint`）挂在 `.pen-toolbar-wrap` 里，不要在纸面左上角 absolute 定位（压 PASSAGE 小标、滚走就看不见）。浮动工具条遮挡正文靠 `.pen-area.is-annotating` 的 **margin-bottom**（平板 104 / 手机 150）让位 —— 不能改 padding，画布按区域高度归一化，padding 会让笔迹整体漂移。
- 手机工具条是单行 40px（`.tool-button` 40×40、`.tool-done` 40 高），重做/撤销/清空都在，只隐藏状态文字；不要为了塞进一行去砍按钮。
- 批注工具按钮在触摸设备上是 **42px**（平板与手机都算），而且**停在右下**（平板 `bottom: 66px`、手机 `bottom: 88px`）：顶部是练习页自己的 sticky 工具栏，「A- A A+ / 先离开」都在那儿，钉在顶部会压住它们的上半截，手指点到的是胶囊底。手机上收起「已保存」（重做保留，见下条）。

- 形态分三档（`src/lib/device.ts` → `<html data-device>`）：手机 ≤640、平板 641–1200 且 `pointer: coarse`、其余桌面。**平板不是窄的桌面**：批注中默认「手指滚页、笔落墨」，工具条有「滚动 / 手写」开关；桌面 `touch-action: none` 与鼠标行为不要动。
- 判断输入形态一律用 `readDeviceMode()` / `watchDeviceMode()`，不要在组件里另写 `innerWidth` 判断。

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
