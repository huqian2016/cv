# MiniMax 生成工坊（minimax-studio）

挂在 [huqian2016/cv](https://github.com/huqian2016/cv) 仓库下的静态网页：填写参数和内容描述，
提交后由 **GitHub Actions** 调用 MiniMax 生成图片或视频，产物提交回仓库并自动发布到

**<https://huqian2016.github.io/cv/minimax-studio/>**

```
浏览器表单 ──PAT(Actions:write)──▶ workflow_dispatch ──▶ scripts/minimax_generate.py
                                                              │  MiniMax API（Key 在 Secrets）
                                                              ▼
                                            minimax-studio/media/*.png|*.mp4 + manifest.json
                                                              │ git push
                                                              ▼
                        GitHub Pages（main 根目录，本仓库已有）自动发布
```

## 目录

| 路径 | 作用 |
| :-- | :-- |
| `minimax-studio/index.html` `app.js` `style.css` | 静态前端（无框架、无 CDN，Pages 直接托管） |
| `minimax-studio/media/manifest.json` | 由脚本从 `media/items/*.json` 重建的作品清单（前端画廊的数据源，勿手改） |
| `minimax-studio/media/items/*.json` | 每条作品的元数据；一次生成只新增一个文件，并发提交不会冲突 |
| `minimax-studio/scripts/minimax_generate.py` | 生成逻辑：调 MiniMax → 精确裁剪到目标尺寸 → 写入 items |
| `minimax-studio/scripts/delete_entry.py` | 删除逻辑：移除 item JSON 与媒体文件，并重建清单 |
| `minimax-studio/scripts/manifest_util.py` | 从 `media/items/*.json` 重建 `manifest.json` |
| `.github/workflows/minimax-generate.yml` | 接收表单参数、运行脚本、把产物提交回仓库 |
| `.github/workflows/minimax-video-from-image.yml` | 图生视频（首帧锁定构图） |
| `.github/workflows/minimax-delete.yml` | 接收删除请求（`entry_id`），删除文件并提交 |

## 安全模型（重要）

- **API Key 不进浏览器**：`MINIMAX_API_KEY` 只存在于仓库 Secrets，Actions 里通过环境变量使用。
- 前端只持有一个 **fine-grained PAT**，权限仅该仓库的 `Actions: Read and write`，保存在**你浏览器的 localStorage**，不会写进仓库。
- 页面公开可访问，但没有 PAT 的人无法触发生成，也消耗不到你的 MiniMax 额度。
- 页面不加载任何第三方脚本（无 CDN），避免 PAT 被外部代码读取。

## 一次性配置

1. **加 Secret**：`huqian2016/cv → Settings → Secrets and variables → Actions → New repository secret`
   - Name：`MINIMAX_API_KEY`，Secret：你的 MiniMax Key
   - 可选：同一页面的 `Variables` 加 `MINIMAX_BASE_URL`（默认 `https://api.minimaxi.com`；国际账号填 `https://api.minimax.io`）

   > 注意：Secret 名称必须出现在仓库 **main** 分支的工作流文件里，否则添加时下拉列表里看不到。

2. **建 PAT**：GitHub 个人 `Settings → Developer settings → Personal access tokens → Fine-grained tokens`
   - Repository access：Only select repositories → `huqian2016/cv`
   - Permissions → Repository permissions
     - **Actions: Read and write**（生成、删除必需）
     - **Contents: Read and write**（可选：本地图片上传首帧时用于把图提交进仓库）

   没有 Contents 权限时，页面会自动降级为**把首帧内嵌在请求里**（最长边压到 512 px），
   仍可正常生成，只是首帧画质略低。

3. 打开 <https://huqian2016.github.io/cv/minimax-studio/>，在「发布设置」里粘贴 PAT（Owner/Repository 已预填
   `huqian2016` / `cv`），然后填参数提交。

Pages 已从 `main` 根目录发布，`minimax-studio/` 会随仓库自动上线，无需额外配置。

## 页面能做什么

- 类型：图片 / 视频
- 目标尺寸：`384x256`、`1024x576`、`1920x1080`、`3840x2160`（4K）、`1080x1920`，或自定义 `W×H`
- 图片模型：`MiniMax-H3-Image`（可到 4K）、`image-01`（边长 ≤ 2048）
- 视频模型：`MiniMax-H3` / `MiniMax-H3-Highspeed` / `MiniMax-H3-Lite`，分辨率 `480P/768P/2K`，
  画幅 `16:9/4:3/1:1/9:16/3:4/21:9`，时长 4–15 s，可关音轨
- 提交后实时显示 Actions 状态与日志链接，完成后作品出现在画廊
- **图像编辑（原图）**：图片模式下新增「原图（可选·图像编辑）」，和视频首帧一样支持三种来源
  1. **上传本地图片**：浏览器压缩后经 Contents API 写入 `minimax-studio/media/uploads/`
  2. **粘贴公开图片 URL**：由 runner 下载后上传给 MiniMax
  3. **画廊图片卡片的「用作原图」**：自动切到图片模式并填入该图 URL

  填了原图就会走 `POST /v1/images/edits`（仅 `MiniMax-H3-Image` 支持；`image-01` 会提示并阻止提交）

- **图生视频（首帧）**：视频表单里的「首帧图片」支持三种来源
  1. **上传本地图片**（推荐）：选文件后浏览器会压到最长边 1600 px 的 JPEG，提交时经 GitHub Contents API
     写入 `minimax-studio/media/uploads/`，工作流 checkout 后由脚本读取并转成 `mm_file://` 给 MiniMax
  2. **粘贴公开图片 URL**：由 runner 下载后再上传（不依赖 MiniMax 能否访问该站点）
  3. **画廊图片卡片的「用作首帧」**：自动填入该图的 raw URL

  构图（主体大小、背景）由首帧锁定，比例跟随图片（API 侧 `ratio=adaptive`），最后仍按目标尺寸裁剪
- 作品卡片右下角有 **删除**：确认后触发 `Delete media` 工作流，从仓库移除该媒体文件与
  `media/items/<id>.json`，并重建清单。删除用的是同一个 PAT（Actions: Read and write），
  不需要再给它 `Contents` 权限

## 尺寸是怎么对齐的
MiniMax 接口各有下限/上限（`image-01` 边长 512–2048；`MiniMax-H3-Image` 面积 655,360–20,000,000 px；
视频只有 480P/768P/2K 且没有 3:2），所以脚本先按目标比例挑一个**模型可接受**的生成尺寸，
再用「等比铺满 + 居中裁剪」精确输出到目标尺寸 `W×H`，**从不拉伸变形**。

## 同时提交多个任务

每条作品会在 `media/items/` 下写一个独立 JSON，`manifest.json` 是**派生文件**，由脚本
（`--manifest-only`）从 items 重建；提交步骤会先 `git fetch` + `reset --hard origin/<branch>`
再重建清单并推送，失败自动重试 5 次。所以两个人/两个标签页同时点提交也不会出现
`! [rejected] main -> main (fetch first)`。

前端读取清单时**优先用 GitHub contents API**（不走 CDN、永远是最新），失败才退回相对路径的
`media/manifest.json`——否则 `raw.githubusercontent.com`/Pages 的缓存会让刚删除的作品继续显示、
新作品迟迟不出现。

## 语言与作者

- 界面支持 **日本語（默认）/ English / 中文**，右上角切换；选择保存在本例的 `localStorage`（键 `bs.lang`），下次打开自动沿用
- 也可用 URL 直接指定：`?lang=en`、`?lang=zh`、`?lang=ja`
- 文案集中在 `minimax-studio/i18n.js`，新增语言只需加一份字典并在 `index.html` 的下拉里加一个选项
- 作者：**胡騫**（页脚显示）

## 更新页面后如何避免看到旧版本

Pages 会给静态资源 `Cache-Control: max-age=600`，浏览器可能继续用旧 `app.js`。改完前端后：

1. 改 `minimax-studio/index.html` 里的 `?v=YYYY-MM-DDx`（`style.css` 和 `app.js` 两处）
2. 同步改 `minimax-studio/app.js` 顶部的 `BUILD` 常量
3. 页面底部会显示版本号，对不上就 Ctrl+Shift+R 强刷

## 本地直接跑生成脚本

```powershell
$env:MINIMAX_API_KEY = "sk-api-..."
$env:KIND='image'; $env:PROMPT='Indoor basketball game with several players in action'
$env:TARGET_SIZE='3840x2160'; $env:IMAGE_MODEL='MiniMax-H3-Image'
python minimax-studio\scripts\minimax_generate.py
```

视频：`KIND=video`，再设 `VIDEO_MODEL=MiniMax-H3`、`VIDEO_RESOLUTION=2K`、`VIDEO_RATIO=16:9`、
`VIDEO_DURATION=6`、`TARGET_SIZE=3840x2160`（需本机有 `ffmpeg`）。

## 费用与限额提醒

- 公开仓库的 Actions 分钟数免费。
- 每次提交都会真实调用 MiniMax 并计费；视频按秒计费，建议先用 `MiniMax-H3-Lite` + `480P` 试跑。
- 生成耗时：图片约 10–60 s，视频约 1–8 分钟；脚本内部视频轮询上限 45 分钟。

---

作者：胡騫
