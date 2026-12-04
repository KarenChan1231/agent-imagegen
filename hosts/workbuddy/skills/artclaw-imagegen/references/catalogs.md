# 参数目录（v0.12.0 原样移植）

## 默认值

`platform=artclaw`，`policy=off`，`model=gemini-3.1-flash-image`，`ratio=auto`，`resolution=auto`，`mode=speed`，`quality=high`（仅 mori 部分模型接受，否则归一化为 null），`count=1`，`maxEstimatedCost=200`，`canvasId=""`，`canvasName=""`，`agentCanvasId=""`，`toolPlan=null`，`libraryStyleIds=[]`。

策略：`off` 完全不介入；`auto` 由 Agent 判断出图与参数；`manual` 严格按面板参数，像要图的内容直接生、不反问。平台/参数按会话隔离，最多 40 个覆盖，按最近使用淘汰。

## 平台

| | artclaw | mori |
|---|---|---|
| 工具前缀 | `mcp__ArtClaw__`（提示词中写作 `mcp__artclaw__`） | `mcp__mori__` |
| 预算字段 | `maxEstimatedCost` | `maxPoints` |
| 渠道 | `speed` / `quality` | 无，传 `mode` 会 400 |
| 质量 | 无 | 按模型，低/中/高/超高/极致 → `low/medium/high/xhigh/max` |
| 比例池 | auto + 15 档 | 按模型，10/13/7 档，无 auto |
| 分辨率 | auto/1k/2k/4k | 1k/2k/4k（Midjourney 仅 1k） |
| 定价 | 本地价目表 | 实时 `mori_quote_image` |
| 画布 | 无，图回对话 | 必须，结果落到画布 |

## artclaw 模型

比例集合：GEMINI = auto,1:1,3:2,2:3,4:3,3:4,5:4,4:5,16:9,9:16,21:9；GPT = 全 16 档；GROK = auto,1:1,3:2,2:3,4:3,3:4,16:9,9:16,2:1,1:2；JIMENG = 1:1,3:2,2:3,4:3,3:4,5:4,4:5,16:9,9:16,2:1,1:2,21:9,9:21；Z = 1:1,3:2,2:3,4:3,3:4,16:9,9:16,21:9,9:21。

| id | 名称 | 渠道与单价（积分/张，auto/1k → 2k → 4k） | 分辨率 |
|---|---|---|---|
| gemini-3.1-flash-image | 香蕉2+ | speed 15/20/25；quality 50/55/60 | auto/1k/2k/4k |
| gemini-nano-banana-2.1 | 香蕉2.1 | speed 15/25/30；quality 50/55/55 | auto/1k/2k/4k |
| gemini-3-pro-image | 香蕉pro+ | speed 20/30/35；quality 60/70/70 | auto/1k/2k/4k |
| gemini-3.1-flash-lite-image | 香蕉2L | quality 25 | auto/1k |
| gpt-image-2.6-sunburst | GPT2.6设计 | speed 5/10/20；quality 40 | auto/1k/2k/4k |
| gpt-image-2.5-sunburst | GPT2.5设计 | speed 5/10/20；quality 40 | auto/1k/2k/4k |
| gpt-image-2 | GPT2设计 | quality 36 | auto/1k/2k/4k |
| jimeng-4.6 | 即梦4.6 | speed 15；quality 30 | 2k/4k |
| jimeng-4.5 | 即梦4.5 | quality 30 | 2k/4k |
| grok-imagine-2.0-ext | Grok2文生 | speed 15 | auto/1k/2k |
| grok-imagine-image-2.0 | Grok2图生 | speed 45 | auto/1k/2k |
| z-image-turbo | Z人像文生 | speed 10 | 1k/2k |

## mori 模型

BANANA = 1:1,3:2,4:3,5:4,16:9,21:9,2:3,3:4,4:5,9:16；GPT = 1:1,2:1,3:2,4:3,5:4,16:9,21:9,1:2,2:3,3:4,4:5,9:16,9:21；MJ = 1:1,4:3,3:4,3:2,2:3,16:9,9:16。质量三档 = low/medium/high，五档 = 三档 + xhigh/max。

| id | 名称 | 比例 | 分辨率 | 质量 |
|---|---|---|---|---|
| gemini-3.1-flash-image | Nano Banana 2 | BANANA | 1k/2k/4k | 无（传 "high"） |
| gemini-nano-banana-2.1 | Nano Banana 2.1 | BANANA | 1k/2k/4k | 无 |
| gemini-3.0-pro-image | Nano Banana Pro | BANANA | 1k/2k/4k | 无 |
| gpt-image-2.6-flare | GPT Image 2.6 · 快速 | GPT | 1k/2k/4k | 五档 |
| gpt-image-2.6-sunburst | GPT Image 2.6 · 精修 | GPT | 1k/2k/4k | 五档 |
| gpt-image-2 | GPT Image 2.0 | GPT | 1k/2k/4k | 三档 |
| gpt-image-2.5 | GPT Image 2.5 | GPT | 1k/2k/4k | 三档 |
| gpt-image-2.5-flare | GPT Image 2.5 · 快速 | GPT | 1k/2k/4k | 五档 |
| gpt-image-2.5-sunburst | GPT Image 2.5 · 精修 | GPT | 1k/2k/4k | 五档 |
| midjourney/midjourney-v8.2 | Midjourney V8.2 | MJ | 1k | 无；每组 4 张按组计价 |

注意：mori 的 id 与 artclaw 不共用；`gemini-3.1-flash-image` 两边都有但语义不同，`gemini-3.0-pro-image` 只在 mori。模型列表以 `mori_models` / `models_list` 实时结果为准，上表是 v0.12.0 快照。

### 2026-12-03 只读实时核验（重要漂移）

- `models_list` 当前给的 `gemini-3.1-flash-lite-image`（香蕉2L）supportedOptions 含 auto/1k/2k/4k，而插件静态表只允许 auto/1k。真正报价前以实时 `supportedOptions` 为准；静态表仅作为面板默认值来源。
- `jimeng-4.6` / `jimeng-4.5` / grok / z-image 的实时 supportedOptions 也普遍比插件静态表更宽（都列出 auto/1k/2k/4k），价格字段与静态表一致。
- artclaw 实时目录里另有 `seedream-5-5`、`midjourney-*`、`jimeng-5.x` 等 available=false 的条目，不能用于生成；静态表里没有它们。
- mori 模型、比例、分辨率、质量档与静态表完全一致；`mori_list_library_styles` 返回 77 个风格，`mori_list_canvases` 可用，默认画布 `cb0343e7-fc4e-4f9e-a550-7c25e82099a7`。

## 预算与渠道文案

- artclaw speed：`低价慢速，失败后仅在预算内转官方`；quality：`仅官方快速`。
- 预算默认 200 积分，是**跨批累计的硬上限**。装不下就降档（先减张数、再降分辨率、再换便宜模型）并说明；不擅自提高。
- 面板张数是**每批上限**（1–4），不是总量；需要 6 张就分两批，每批单独报价。
