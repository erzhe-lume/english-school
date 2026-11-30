# 听力音频

这个目录里的 `*.mp3` **不进 Git**（版权与体积：128 个文件，约 1.74 GB）。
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

## 怎么攒齐的

`inventory.json` 每条都标了 `source`，只有三个取值：

| source | 数量 | 说明 |
|---|---|---|
| `pack` | 27 | 外部资料包里的整卷音频，完整套优先，只有专项音频的年份用专项版（2022-06 用专项版是因为码率更高）；`scripts/import-audio.mjs` |
| `group` | 94 | 按题型分组的音频片段，逐段取回后用 ffmpeg 合成整卷；`scripts/fetch-baifenbai-audio.mjs --all --apply` |
| `web` | 7 | 该场次没有公开整卷音频时从公开视频音轨补（`scripts/fetch-bili-audio.mjs`，带标题闸门与时长闸门，`bvid` 记在清单里） |

`npm run seed:audio` 逐套校验，缺失会提示；`npm run fetch:bfb:audio` 可重跑补齐分组音频那部分。

## 缺文件时会怎样

服务启动时若 `AUDIO_DIR` 不存在或没有对应文件，`/api/media/listening/...` 返回 404，
练习页的播放器会显示加载失败，其余功能不受影响。想临时指向别的目录：

```bash
# .env
AUDIO_DIR=D:/path/to/听力音频
```

`npm run seed:audio` 会按 `inventory.json` 检查缺哪些文件并提示。
