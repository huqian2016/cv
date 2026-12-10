# v1 · 最后一杯咖啡

一版 5 分钟的竖屏搞笑短剧。**内容是数据驱动的**：所有角色、场景、50 个分镜、字幕都在
[storyboard.json](./storyboard.json) 里，改完重跑就会**增量**重建（没改的镜头走缓存，不重复花钱）。

成片：**[final.mp4](./final.mp4)**（1080×1920 / 24fps）

## 目录

| 路径 | 说明 |
| :-- | :-- |
| `storyboard.json` | **唯一内容源**：`settings` + `characters` + `scenes` + `shots` |
| `make.py` | 构建脚本：文生图 → 关键帧 → 图生视频 → 拼接/字幕/片头片尾 |
| `assets/characters/` | 3 张角色定妆图 |
| `assets/scenes/` | 场景基准图 |
| `assets/keyframes/` | 每镜首帧（用定妆图 + 场景图作参考生成，保证同一个人）·**不入库**（体积大，可重建） |
| `shots/` | 每镜 6 秒片段 `s01.mp4 … s50.mp4`·**不入库** |
| `build/` | 中间产物：`concat.txt`、`subtitles.srt`、`final.json` |
| `index.html` | 播放页（读 `storyboard.json` 渲染分镜表） |
| `.cache/state.json` | 内容哈希缓存，决定哪些要重做 |

## 已生成的第一版

| 项 | 值 |
| :-- | :-- |
| 成片 | `final.mp4` · 1080×1920 · 24fps · **300 秒** · 44 MB |
| 镜头 | 50 个，每个 6 秒（MiniMax 会多给几帧，渲染时裁回 6.0 s） |
| 模型 | 关键帧 `MiniMax-H3-Image`（1080×1920）→ 视频 `MiniMax-H3-Lite` 768P i2v |
| 实测耗时 | 素材 1.7 min + 关键帧 5.3 min + 镜头 16.3 min + 渲染 1.7 min ≈ **25 min** |
| 实测费用 | 素材 ≈ $0.3 + 关键帧 ≈ $1.5 + 视频 $12 ≈ **$14** |
| 失败率 | 50/50 成功，0 重试 |

## 怎么改内容

改 `storyboard.json` 后执行对应步骤即可，只有**内容发生变化**的条目会重新生成：

```bash
# 1. 改了角色/场景描述
python v1/make.py --steps assets

# 2. 改了某个镜头的画面或首帧描述
python v1/make.py --steps keyframes --only s12,s13
# 或从某镜往后全部重做
python v1/make.py --steps keyframes --from s20

# 3. 重新出这些镜头的视频
python v1/make.py --steps shots --only s12,s13

# 4. 重新拼接出片（很快，不花钱）
python v1/make.py --steps render
```

常用开关：

| 开关 | 作用 |
| :-- | :-- |
| `--dry-run` | 只列出将要执行的内容，不调用 API |
| `--force` | 忽略缓存，强制重做 |
| `--limit N` | 本次最多生成 N 个镜头（分段跑） |
| `MINIMAX_API_KEY` | 环境变量；未设置时读上级目录的 `minmax-api-key.md` |

## 分镜字段说明

```jsonc
{
  "id": "s12",              // 镜头号，决定文件名与缓存键
  "act": 2,                 // 幕（仅用于阅读）
  "scene": "elevator",      // 引用 scenes 的键
  "cast": ["li", "staff"],  // 引用 characters 的键，会作为关键帧的参考图
  "caption": "众人盯着他",   // 中文说明，仅用于阅读/日志
  "prompt": "{li} squeezing into ... , medium shot, static camera", // 视频提示词
  "frame_en": "可选，单独指定首帧画面；不写则用场景+提示词推导",
  "subtitle": "可选，烧进画面的字幕",
  "duration": 6             // 可选，覆盖 settings.video.duration（4–15）
}
```

`{li}` `{boss}` `{auntie}` `{staff}` 会被替换成 `characters` 里对应的英文描述，`{scene}` 同理。
**同一个人物请始终用同一个键**——这是跨镜不换脸的关键。

## 成本与耗时（当前设置）

| 项 | 数量 | 单价 | 费用 |
| :-- | --: | --: | --: |
| 角色/场景图 | 7 张 | ≈ $0.03 | ≈ $0.2 |
| 关键帧 | 50 张 | ≈ $0.03 | ≈ $1.5 |
| 镜头视频（H3-Lite / 768P / 6 s） | 300 s | $0.04 / s | **$12** |
| 合计 | | | **≈ $14** |

- 想更省：把 `settings.video.model` 改成 `MiniMax-H3-Lite`、`resolution` 改 `480P` → 约 **$8**（画质更软）
- 想更好：`MiniMax-H3` + `768P` → 约 **$26**；`2K` → 约 **$41**
- 50 个镜头串行约 **60–80 分钟**（每个 6 秒镜头生成约 60–90 秒）

## 迭代建议

1. 先用当前设置跑一遍，看**节奏**是否成立，再逐镜改
2. 喜剧节奏靠剪辑，不靠长镜头——某个镜头不好笑就**缩短到 4 秒**（改 `duration`）再重出
3. 字幕是笑点的一部分，改 `subtitle` 只需重跑 `--steps render`，**不花钱**
4. 想换故事只改 `shots`，`make.py` 与缓存机制不用动
