# 听力音频

这个目录里的 `*.mp3` **不进 Git**（版权与体积：29 个文件，约 500 MB）。
仓库只跟踪本说明与 `inventory.json`（文件名、字节数、内容指纹），用来核对「缺哪些、该放哪」。

## 命名规范

```
cet6-2024-06-set-01.mp3     ← 六级，2024 年 6 月，第一套
cet4-2022-06-set-02.mp3     ← 四级，2022 年 6 月，第二套
```

文件名必须与数据库 `sections.audio_file` 完全一致，接口按这个名字流式返回：

```
GET /api/media/listening/cet6-2024-06-set-01.mp3     (支持 Range)
```

改名或换源之后跑一次 `npm run seed:audio:check`（即 `node scripts/normalize-audio.mjs`）
把 `inventory.json` 重新生成，并把库里对不上号的记录一起修掉。

## 从哪儿来

原始素材是外部的四六级真题资料包，音频从各年份目录下的「04、听力音频」取：
完整套优先，只有专项音频的年份才用专项版本（2022-06 用专项版是因为它的码率更高）。
`scripts/import-audio.mjs` 里有逐套的来源规则与跳过原因，`--dry-run` 可先看。

## 缺文件时会怎样

服务启动时若 `AUDIO_DIR` 不存在或没有对应文件，`/api/media/listening/...` 返回 404，
练习页的播放器会显示加载失败，其余功能不受影响。想临时指向别的目录：

```bash
# .env
AUDIO_DIR=D:/path/to/听力音频
```

`npm run seed:audio` 会按 `inventory.json` 检查缺哪些文件并提示。
