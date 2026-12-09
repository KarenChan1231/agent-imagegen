---
name: agent-imagegen
description: 在 WorkBuddy 中按 artclaw 或 mori 平台进行 AI 生图、切换会话级生图策略（关闭/自动/手动）与参数、读取实时报价、使用 mori 智能工具与审美风格库、逐张返图时使用；用户提出任何生图、出图、画一张图、视觉设计、全套物料或配套图需求时也应使用，即使没有点名 artclaw / mori。This skill should be used whenever the user asks to generate images with artclaw or mori, requests any image generation or visual design work (even when the platform is not named), adjusts the image-generation control panel, uses a mori smart tool, picks library styles, or asks what parameters a generation run will use.
agent_created: true
---

# agent-imagegen（WorkBuddy 移植版）

## 概述

这是 DSH 插件 `agent-imagegen` v0.12.0 到 WorkBuddy agent 的 1:1 行为移植。插件原本由「浏览器悬浮参数面板 + cordis Host 路由 + 注入 Agent 的提示词」组成；本移植保留其**参数模型、三档策略、提示词全文、调用流程和状态语义**，把宿主相关部分替换成 WorkBuddy 的 MCP 工具与工作区文件：

- DSH `ctx.systemPrompt.section({ text: () => promptText(settingsOf(state, session), mcpReady()) })` → 用户级 `UserPromptSubmit` hook 每轮调用 `scripts/inject-prompt.mjs`，由它拉起 `scripts/prompt.mjs`；CLI 把 stdout 包成 `<system-reminder data-role="hook">` 追加到本轮用户消息，等价「每轮自动注入」。参数与 `effective.mjs` **同源**（`scripts/params.mjs`），保证注入文本描述的就是本次出图实际会用的值
- DSH `$DSH_HOME/agent-imagegen/state.json` → 工作区 `agent-imagegen/state.json`
- DSH 直连 MCP 的 `/quote` `/canvases` `/styles` 路由 → 直接调用已连接的 `mcp__ArtClaw__*` / `mcp__mori__*` 工具
- 浏览器浮层 → `assets/panel.html` + WorkBuddy 扩展独立窗口；面板**每次打开只读本地快照** `cache/panel-data.js`（不实时连 MCP），并通过**参数同步桥**把参数写入工作区 `agent-imagegen/panel-state.json`（手动导出 JSON 的 UI 已移除）

提示词正文的来源分两段看：

- **v0.12.0 / v0.12.9 的逐字 parity**：`scripts/check_parity.mjs` 对这两版各跑 12 个状态组合，`promptText` / `moriPrompt` / `paramLines` / `tailSection` / `systemPrompt.section` 注册代码逐字相同。这个脚本只针对 0.12.x 基准，不要拿它去比 0.13+ 的注入层。
- **v0.15.1 起的语义同步**：智能工具与风格语义已按 DSH 0.15.1 对齐（读表单先行、四行闸门、按图算风格、工具 opt-in），但**不是逐字照搬**——WorkBuddy 面板强制风格单选、模板是占位行、宿主附注不同。逐字 parity 在这些段落不适用，改由 `tests/prompt.test.mjs` 的锚点断言覆盖。

v0.12.x 时代仅允许四处 host 专属差异：

- `$d = ...` 目录由 `$DSH_HOME/agent-imagegen/pending` 改为本工作区 `agent-imagegen/pending`（并跟随面板「下载目录」`saveDir`）；
- `session=$env:DSH_SESSION_ID` 改为 `session=<会话id>`（WorkBuddy 没有 DSH 会话环境变量）；
- 参数来源由 DSH 的「面板 PATCH 写 `state.json`」改为「面板写 `panel-state.json`，由 `scripts/params.mjs` 合并」，`prompt.mjs` 与 `effective.mjs` 共用它；
- CLI 输出末尾追加一段「WorkBuddy 宿主附注」，说明 DSH 原文里「生成完自动落盘原图」在本移植不成立（原件要主动导出）、四行闸门模板的「原样」与「工具名现查 / 素材标 ✓✗ / 预估必须对」如何消歧、以及参数不实时推送。`pending/` 投递的画廊已改为**按会话实时可读**：面板每 2 秒轮询本地桥 `/gallery`，写完投递文件即显示缩略图，不必点「刷新快照」。**`policy=off` 时连附注也不输出**，保持「如同没装插件」。

> 注意：上游由 cordis Host 把面板状态直接注入 Agent 提示词，并用 `probeTools()` 动态探测 MCP 是否接入。WorkBuddy 用「面板 → 本地同步桥 → 工作区文件 → `UserPromptSubmit` hook 每轮重读并注入」复刻前者；MCP 就绪仍由 `--ready` / `ARTCLAW_MCP_READY` 显式声明。Agent **不会在用户拨动参数的瞬间主动反馈**，但下一条用户消息到来时注入文本必然是面板最新参数，且与实际生效参数一致。

## 前置：MCP 工具解析

所有生图工具都是延迟加载工具。先按需要用工具检索加载以下任一组的 schema，再通过延迟执行调用；不要凭记忆猜参数名。

- artclaw：`mcp__ArtClaw__models_list`、`generation_quote`、`generation_submit`、`generation_status`、`generation_result`、`generation_cancel`、`assets_upload`
- mori：`mcp__mori__mori_models`、`mori_quote_image`、`mori_generate_image`、`mori_get_job`、`mori_read_image`、`mori_list_canvases`、`mori_create_canvas`、`mori_read_canvas`、`mori_list_library_styles`、`mori_list_smart_tools`、`mori_get_smart_tool`、`mori_prepare_smart_tool`、`mori_run_smart_tool`、`mori_analyze_smart_tool`、`mori_import_image`、`mori_list_assets`、`mori_image_action`、`mori_start_batch`、`mori_get_batch`、`mori_extract_style`、`mori_style_action`、`mori_get_library_style`、`mori_read_library_image`、`mori_search_assets`

若某平台工具检索不到，视为该平台未接入：不要假装能出图，不要偷偷改用另一平台，按“未接入”提示处理。

## 本地数据快照（面板不连 MCP）

面板运行在 `wb-extension://` 独立窗口里，没有 MCP 通道。画布 / 风格 / 工具 / 图槽候选都来自扩展 `cache/panel-data.js` —— 一份由**只读** MCP 调用预先落盘的本地聚合快照，页面加载时由 `<script>` 直接读取。这份快照里的画廊只作**图槽候选**（按当前所选画布过滤，带 assetId）；面板底部「最近生成」另有数据源：本地桥 `/gallery` 按会话读 `agent-imagegen/pending/*.json`，每 2 秒轮询，图字节经 `/gallery/image?drop=<token>` 返回。两条链路互不混用。

快照内容：

| 字段 | 来源 | 用途 |
|---|---|---|
| `canvasesResponse` / `stylesResponse` / `smartToolsResponse` | `mori_list_canvases` / `mori_list_library_styles` / `mori_list_smart_tools` | 画布下拉、风格库、工具列表 |
| `toolDetails` | `mori_get_smart_tool`（逐工具只读调用，22 个） | 智能工具**完整表单** `inputs`，面板按类型渲染 image / text / textarea / select / multiselect / range / number / JSON 配置；image 槽按 `maxImages` 限制（38 个槽中 34 个为 1 张） |
| `gallery.jobs` | `mori_list_assets` + `mori_read_image(mode=preview)`，每画布取最新 1 张、最多 10 画布，预览 blob 复制到 `cache/thumbs/` | **智能工具图槽候选**（只显示 `s.canvasId` 对应画布，带 `canvasId` + `assetId`）；不用于「最近生成」 |
| `live.jobs` | Agent 提交任务后写入 `{jobId,prompt,status:'running',count,done,startedAt}` | 打开面板时渲染 live 进度条；**不实时轮询**，每次重开读最新快照 |
| `quotes` | 由 `build-panel-data.mjs` 从 `state.mjs` 的 PRICING 生成 | 「费用预估」卡；**不是实时报价**，真正出图前仍须调 `generation_quote` / `mori_quote_image` |
| `styleCovers` | `mori_get_library_style`（取 `coverAssetId`）+ `mori_read_library_image(mode=preview)` | 审美风格缩略图；77 张小封面落在 `cache/thumbs/style-*.jpg`，列表行内小图 + **列表下方固定高度预览区**（不使用 fixed 浮层，绝不遮挡列表文字）。无封面时如实显示占位，不拿别的图冒充。**面板按用户要求强制单选**（`STYLE_LIMIT = 1`）：点新风格替换旧的、点已选的取消、计数「已选 n / 1」；旧 localStorage 里的多个风格在启动时截断为 1 个。平台本身仍允许最多 3 个，但面板只发 1 个 |
| `dirs.presets` | 本地静态配置 | 下载目录预设；输入框可编辑，`saveDir` 经同步桥写入 `panel-state.json` |

### 刷新面板数据（首选：面板按钮，无需给 Agent 发消息）

**面板顶部的「刷新快照」按钮就是完整入口。** 点击后面板 `POST /refresh` 通知本地参数桥，桥 spawn 同目录**固定**的 `refresh-snapshot.mjs`（只读白名单 MCP）；面板每 900ms 轮询 `/refresh/status` 显示阶段进度，成功后自动 `location.reload()` 载入新快照，并弹一次结果弹窗显示摘要。桥离线、脚本报错、超时都会弹错误弹窗且**保留旧快照**，不假装成功。唯一前提：本地参数桥在线（参数同步本来就依赖它，不是新引入的依赖）。

命令行等价入口（排查时，或用户明确要求由 Agent 执行时；不要手工逐个调 MCP 再拼文件）：

```bash
ARTCLAW_WORKSPACE="<工作区绝对路径>" node <skill-dir>/scripts/refresh-snapshot.mjs
```

常用参数：`--status`（只打印快照年龄与条目数，不联网）、`--skip-covers` / `--skip-gallery` / `--skip-tools`（只刷列表）、`--no-sync`（只写源目录）、`--cache <dir>`（指定别的 cache）。

脚本用只读 JSON-RPC 直连 `mori` 与 `ArtClaw` 两个 MCP（凭据取 `MORI_MCP_TOKEN` / `ARTCLAW_API_TOKEN` 环境变量，回退 `~/.workbuddy/mcp.json` 的 headers，绝不打印）。**工具白名单**：`mori_list_canvases`、`mori_list_library_styles`、`mori_list_smart_tools`、`mori_get_smart_tool`、`mori_get_library_style`、`mori_list_assets`、`mori_read_image`、`mori_read_library_image`、`mori_models`、`models_list`。绝不调用 generation_* / `mori_generate_image` / `mori_quote_image` 或任何写入、删除工具；不生图、不报价、不扣积分。

| 更新内容 | 只读来源 | 落盘 |
|---|---|---|
| 画布列表 / 审美风格 / 智能工具目录 | `mori_list_canvases` / `mori_list_library_styles` / `mori_list_smart_tools` | `mori-data.json` + `mori-data.js`（`window.__ARTCLAW_CACHE__ = {...};`，不要用 ESM），`fetchedAt` 只在三类全部成功时更新 |
| 工具卡完整表单（inputs / settings / visibleWhen） | 逐个 `mori_get_smart_tool` | `raw/tool-details.json` |
| 画廊真实缩略图 | `mori_list_assets` + `mori_read_image(mode=preview)` | `raw/gallery.json` + `thumbs/asset-*` |
| 审美风格封面 | `mori_get_library_style` + `mori_read_library_image(mode=preview)` | `raw/style-covers.json` + `thumbs/style-*`，断点续跑只补新增/缺失 |
| 模型目录（信息用） | `models_list` + `mori_models` | `raw/models.json` |

之后自动跑 `scripts/build-panel-data.mjs --cache <ext>/cache` 聚合成 `panel-data.js/.json`，再把 `cache/` 同步到项目 Skill `assets/cache/`、用户级 Skill `assets/cache/`、bundled 扩展安装目录三处，并打印摘要。**某类失败时保留该类旧数据并列入 warnings，绝不用空列表冒充成功**；只有三类核心列表失败才返回非 0。按钮链路会自动重载；仅当用命令行跑完时才需要提醒用户重开面板窗口（「最近生成」会自动轮询本地桥，不必手动重载）。面板本身永远不实时连 MCP。

**不属于快照、刷新不会改动**：`raw/live.json`（生成中进度，由 Agent 提交任务时写）、`raw/dirs.json`（本地静态目录预设）、`quotes`（来自 `state.mjs` 的静态价目表，不是实时报价）、`agent-imagegen/uploads/`（用户在工具卡上传的本地图）、`panel-state.json`（面板参数）。

面板底部显示**数据抓取时间**（`fetchedAt`，不是聚合重建时间）与距今小时数，超过 48 小时整行标黄提示「快照较旧，建议刷新」。若某类数据读不到，如实告知缺少哪一类，不要编造条目。**已移除的是画布「＋」按钮、重新导入画布快照 / 风格、覆盖工具列表，以及手工粘贴 JSON 的 textarea**：DSH 原插件的「＋」走 `/canvas/create` 后端路由，移植后的独立窗口没有这个路由，那个「＋」只是复制一段指令、点了不会真的建画布；其余几个只会弹空文本框。数据更新一律走「刷新快照按钮 / 命令行重建快照 → 面板重新载入」，用户不必为了刷新专门给 Agent 发消息。

注意区分：画布**下拉的「新建画布」选项**和**画布名输入框并没有被移除，也不是无效控件**。它们只是把参数经同步桥交给 Agent（见下节），真正执行 `mori_create_canvas` 的是 Agent 在出图前用 `mcp__mori__*` 调。删掉「＋」不影响新建画布能力。

工具卡「生成交接指令」的复制链路：**先在点击的同步栈内**用隐藏 textarea + `execCommand('copy')`（`wb-extension://` 窗口里通常可用，放 `await` 之后会脱离用户手势），失败再试异步 `navigator.clipboard`。复制成功时弹出**居中结果弹窗**（`#aciToast`：✓ 图标 + 大标题「已复制交接指令」+ 说明 +「知道了」+ 遮罩 + 4.2s 自动消失 + Esc 关闭），同时保留一行 hint；**全文区保持隐藏**。两种复制都失败时弹窗变琥珀色警告样式（「复制失败，需要手动复制」），并展开工具卡下方的只读全文文本框，点一下文本框自动全选后 Ctrl+C。用户确认直接复制已可用，故不再放「全选」按钮，也不要只回显截断文本。弹窗是通用 `showToast(kind, title, body)`，其它需要强反馈的操作可复用。

## 参数同步桥

面板运行在 `wb-extension://` 窗口里，无法直接写工作区。同步桥是一个只监听 `127.0.0.1:17823` 的本地服务，把面板参数写入 `agent-imagegen/panel-state.json`，并把工具卡上传的本地图片落到 `agent-imagegen/uploads/`。

**随 WorkBuddy 自动在线（默认）**：扩展声明了官方 `service`，宿主在启动完成后自动 fork 一个 Node 进程把桥拉起来，用户不必发消息给 Agent、也不必双击任何脚本。**不注册系统启动项、不设计划任务、不随 Windows 开机运行**——只有打开 WorkBuddy 才会有桥；WorkBuddy 退出时宿主调用 `dispose()`，service 只停止自己启动的桥。

自动启动的四个支点（改动后同步到 `port-output/workbuddy-extension/agent-imagegen/` 与程序目录安装副本）：

- `extension.json`：`"service": {"entry": "./server/index.cjs", "process": "fork"}`。宿主对 `source === "bundled"` 的扩展一律允许 Node service（`allowService`）。
- `distribution.json`：`"processPolicy": {"server": "fork", "renderer": null}` 加 **`"resident": true`**。宿主的 `startupFinished() → resumeResidentRuntimes()` 只自动激活 resident 且带 `serverEntry` 的扩展，所以这个字段是「打开即在线」的关键。
- `server/index.cjs`：`activate(wb, api)` 先 `GET /ping`；**已在线就复用**（绝不杀用户手动启动的桥），否则用 WorkBuddy 自带的 `node.exe` spawn 同目录 `bridge.mjs` 并传入 `ARTCLAW_WORKSPACE`，8 秒内等上线。返回对象带 `dispose()`，只清理自己启动的子进程；20 秒 watchdog 只自愈自己启动的桥。`activate()` 永不抛错，避免宿主把扩展标成 failed 后反复重启。运行日志写 `agent-imagegen/bridge-service.log`。
- `bridge-service.json`：`workspace`（工作区绝对路径）与可选 `nodeExe`。换机器或换工作区改这里，然后重启 WorkBuddy。

宿主用 `child_process.fork(fork-preload.cjs, [entry])` 拉起 service，入口必须是 CommonJS 并导出 `activate`；`process.execPath` 此时是 WorkBuddy.exe，**不要直接拿它跑 `.mjs`**，所以 service 显式解析 `~/.workbuddy/binaries/node/versions/*/node.exe`（这也保证桥内 spawn `refresh-snapshot.mjs` 时用的是真 Node）。`bridge.mjs` 与 `refresh-snapshot.mjs` 必须与 `server/index.cjs` 同处扩展根目录，因为桥按自身所在目录找刷新脚本。

**首次启用需重启一次 WorkBuddy**：宿主只在启动扫描扩展时读 `extension.json` / `distribution.json`，热加载不会重读 service 声明。改过 `bridge.mjs` / `refresh-snapshot.mjs` 后同理，重启 WorkBuddy 即可换上新版桥。

**手动兜底**：双击工作区根目录的 `start-bridge.cmd`，或 Agent 排查时用命令行：

```bash
ARTCLAW_WORKSPACE="$PWD" node <skill-dir>/scripts/bridge.mjs
```

service 检测到已有桥会直接复用，两者不会抢端口。侧栏「生图参数」启动器每 5 秒检测 `/ping` 并显示在线 / 离线；侧栏和浮窗仍是静态 `wb-extension://` 页面，**它们本身不能启动进程**，只是检测状态。

可选环境变量：`ARTCLAW_BRIDGE_PORT`（默认 17823）、`ARTCLAW_WORKSPACE`。面板里的 `BRIDGE_URL` / `BRIDGE_TOKEN` 必须与桥一致，改端口要同步改所有面板副本。

面板头部显示同步状态：

- **已同步**：桥在线，当前参数已落盘。
- **同步中…**：参数刚变化，200 ms 防抖后提交。
- **未连接 · 待同步**：桥没启动或请求被拦；参数暂存面板，桥恢复后 4 秒内自动补发。此状态下**不要假定参数已生效**。

检查桥：

```bash
curl -s http://127.0.0.1:17823/ping
curl -s http://127.0.0.1:17823/state
curl -s http://127.0.0.1:17823/uploads
```

端点（POST 都要求 `X-ArtClaw-Token: artclaw-imagegen-bridge-v1`）：

- `POST /state`：只接受 `PATCH_KEYS` 白名单参数，body 上限 16 KiB。
- `POST /upload`：`{name, dataUrl}`，仅 PNG/JPEG/WebP、单张 ≤8 MiB、校验文件魔数，写入 `agent-imagegen/uploads/<随机名>.<ext>`，返回工作区相对路径。body 上限 12 MiB。
- `GET /uploads`：列出已落盘的本地图片。
- `GET /gallery`：读 `agent-imagegen/session.json`（UserPromptSubmit hook 写入的真实 `session_id`）+ `pending/*.json`，只返回**本会话**的投递，按 jobId 聚合、时间倒序、最多 8 条；无会话标记时返回空，绝不显示别的会话。面板每 2 秒轮询一次。
- `GET /gallery/image?drop=<文件名>`：按本会话 drop token 取图片字节，只允许落在保存目录内的 PNG/JPEG/WebP，路径不越界；面板缩略图与大图都走这个端点。
- `POST /refresh`：`{skip:[]}`，可选 `["covers","gallery","tools"]` 跳过对应分类。桥只 spawn 同目录**固定**的 `refresh-snapshot.mjs`，不接任意路径或命令，5 分钟超时；同一时刻只允许一个刷新任务。
- `GET /refresh/status`：返回当前/最近一次刷新任务的 `running` / `exitCode` / `summary` / `warnings` / 最近 40 行日志，供面板轮询进度。
- `GET /ping`：返回 `capabilities`（含 `refresh`）与 `refreshScript`，面板据此判断桥是否支持刷新。

改过 `bridge.mjs` 后必须让桥换上新代码（重启 WorkBuddy，或结束旧进程后重跑命令），否则 `/upload` / `/refresh` 仍是 404，面板会退回「图片仅存内存」与「本地桥版本过旧」提示。

**面板按钮的前提**：桥在线。正常情况下 WorkBuddy 启动即自动在线；若按钮弹「本地参数桥未启动」，先确认 WorkBuddy 已在改完扩展配置后重启过、等几秒让 service 拉起，仍不行再双击 `start-bridge.cmd` 兜底。此刻参数同步同样是离线的，二者一致。

桥未启动时不能静默出图。`effective.mjs` 会给出 `source: state-only` 或陈旧警告，此时必须告知用户「面板参数未同步，本次将用 state.json 的参数」并确认后再走报价。桥离线期间面板会暂存参数，恢复后 4 秒内自动补发，不需要手动导出。

### 工具卡图片槽：本地上传与单槽上限

对齐 DSH 原插件 `client.js` 的 `image` 输入渲染：

1. 每个图片槽显示已选 chips（点一下移除）、`＋ 上传本地图`（隐藏 `input[type=file]`，`accept=image/png,image/jpeg,image/webp`）、本地快照资产候选 chips，以及**槽位下方固定高度的缩略图预览区**——悬停任一图片名显示真实缩略图，预览区不覆盖任何表单文字。快照候选**只显示当前 UI 所选画布**（`s.canvasId`）里最新的图：刷新时按 `updatedAt` 取最近 10 个画布、每个取 `mori_list_assets` 末项（最新资产）,不拉全量。未选画布时快照候选为空，仍可上传本地图。
2. 上限来自工具定义的 `input.maxImages`。38 个 image 槽里 34 个是 1 张、另有 2/6/7/8 张的 4 个。单图槽里再选或再上传一张会**替换**当前图；多图槽满额后禁用候选与上传。面板明确显示「本槽上限 N 张 · 已选 n/N」。
3. 上传的字节先经 `FileReader` 变成 dataUrl 供即时预览，再由 `POST /upload` 落到 `agent-imagegen/uploads/`。桥不可用或只读预览时图片只留在面板内存，交接指令会写明「未落盘，请让用户在对话里重新附图」，**不要假装图片已可用**。
4. 「生成交接指令」除参数 JSON 外，会列出每个图片槽：本地上传的写「Agent 请读取后转 dataUrl 传给 `mori_import_image`，把返回的 assetId 填进槽位」；快照候选写「画布资产：assetId=…（canvasId=…，缩略图 …）」，**该图已在目标画布中，直接用 assetId 填图槽 / 放进 `mori_generate_image.references`，无需再上传**。只有旧快照（无 assetId）才标注「仅作参考」。
5. 工具卡小标题用加粗/亮色/左侧强调条与说明文字拉开层级，字段之间有分隔线；说明、提示用更弱的字号与底色。

### 下载目录（saveDir）的完整链路

面板里它只是一个**文本输入框 + 预设 chips**，不是系统文件夹选择器——独立扩展窗口没有宿主文件系统对话框 API。操作逻辑：

1. **输入**：直接改文字（相对路径以工作区为根，也接受绝对路径）；输入时只改内存并提示「输入中…」，**不立刻同步**。
2. **提交**：按回车或点别处（blur）才 trim 落值 → 重新渲染预设高亮 → `save()` 写 localStorage → 200 ms 防抖 POST 到桥 → 写 `panel-state.json`；头部显示「已同步」，下方提示「已保存 X 并同步给 Agent」。
3. **文件夹按钮**：展开/收起 4 个预设（默认·待处理 / 画布归档 / 收藏 / 导出）；点一个立即设值并同步，列表**保持展开**且选中项高亮，给可见反馈。
4. **消费**：`params.mjs` 按 `panel-state.json > state.json > DEFAULTS` 合并出 `params.saveDir`，`effective.mjs` 与 `prompt.mjs` 共用；`prompt.mjs` 的 `resolveSaveDir()`（另有 panel-state 兜底）把相对路径拼到 `ARTCLAW_WORKSPACE`/cwd，生成「逐张返图」PowerShell 片段里的 `$d = ...`。因此下一次生图的画廊投递文件与报告里的落盘目录会跟着面板变。`ARTCLAW_PENDING_DIR` 环境变量是运维级覆盖，优先级最高。
5. **不是实时的**：面板改值不会推给正在跑的 Agent；它只落盘，等下一次生图前读 `effective.mjs` 才生效。桥离线时参数暂存，恢复后自动补发。

## 提示词自动注入（等同 DSH 的 systemPrompt.section）

**只靠 Skill 加载是不够的，这正是「面板显示已同步、Agent 却不受影响」的原因。** WorkBuddy 的 `SKILL.md` 是按需加载的说明文档，要模型主动决定打开才进上下文，脚本也不会自己执行。实测用户说「一个游戏手柄外观设计，全套物料」时，Agent 判断「用户没提 artclaw 或 mori」而转向内置 `ImageGen`，Skill 根本没被加载。第二个断点更隐蔽：面板把 `panel-state.json` 写到**桥启动时的工作区**，而对话的 cwd 往往是另一个任务目录；`params.mjs` 按 cwd 找不到该文件就落回 `DEFAULTS.policy = off`，`prompt.mjs` 输出空串（实测 1 字节）。两者叠加 = 零注入。

**修法：走 CLI 官方 `UserPromptSubmit` hook 通道。** WorkBuddy CLI 在每条用户消息提交时执行命令 hook，并把 stdout 包成 `<system-reminder data-role="hook">…</system-reminder>` 追加到该用户消息；这是 `settingsManager.get("hooks")` 支持的标准机制，等价于 DSH 每轮重算的 `systemPrompt.section`。

- 配置：用户级 `~/.workbuddy/settings.json` 的 `hooks.UserPromptSubmit`（片段随 Skill 分发在 `assets/hooks/UserPromptSubmit.settings.json`）。command 用 WorkBuddy 自带 `node.exe` 的绝对路径调用用户级 Skill 的 `scripts/inject-prompt.mjs`，`timeout: 15`。**不要覆盖该文件里其他 hook 或其他顶层键**；本机改前备份在 `port-output/user-settings.backup-*.json`。
- `scripts/inject-prompt.mjs`：从 `assets/extension/bridge-service.json` 读取**固定工作区**（与扩展 service、参数桥同一个），显式设置 `ARTCLAW_WORKSPACE` 后 spawn `prompt.mjs`；输出一段 host 专属前言 + 提示词全文。`prompt.mjs` 仍是唯一渲染器，`promptText()` 未改，parity 不受影响。
- 安全边界：`policy: off`、脚本异常、超时、`panel-state.json` 缺失时一律输出空且 `exit 0`，绝不阻塞用户消息，也绝不把报错文本注入对话。`agent-imagegen/inject-hook.log` 每轮追加一行（`workspace` / `bytes` / `injected` / `error`），超过 128KB 自动截半。
- 范围：用户级 settings 对**所有对话、所有工作区**生效，不依赖 Skill 是否被加载、也不依赖桥是否在线（只读文件）。换机器或换工作区时改 `bridge-service.json` 的 `workspace`；WorkBuddy 升级 Node 版本后若 `node.exe` 路径变了，同步改 hook command。
- 生效时机：CLI 读取 settings 有热重载，通常**新开一个对话**即生效；若未生效重启一次 WorkBuddy。验证方式：发任意一条消息后看 `inject-hook.log` 是否新增 `injected:true`，或手动跑 `node <skill-dir>/scripts/inject-prompt.mjs`。
- 禁用：面板策略切「关闭」即可让每轮输出为空（推荐）；彻底移除则删掉 `hooks.UserPromptSubmit` 中带 `agent-imagegen` 的那组。
- 成本：`auto` / `manual` 每轮注入约 13.7KB 文本（与 DSH 每轮 section 同量级），纯聊天任务也会带上；不想付这个 token 成本就用「关闭」。

### 推理档（极致 / 均衡）的执行契约

WorkBuddy 把控制条作为 `<system-reminder data-role="hook">` 追加到**每轮用户消息末尾**；DSH 用 `systemPrompt.section` 常驻、Codex 用项目规则层。同一段文字在 WorkBuddy 会被推理模型当成「用户本轮新提的一堆要求」，逐条核对、检查内部自洽、每个阶段重新规划。实测一次 6 阶段全套物料耗时 44 分钟，其中约 30 分钟是思考，49 段思考里「控制条」出现 206 次、「工具」400 次，而「设计」仅 89 次。

为对齐 DSH / Codex 的「直接按规划执行」，host 专属前言与附注加入**执行契约**（不改 `promptText()` 正文，parity 仍 12/12）：

1. 声明这是常驻环境配置、不是本轮新指令，**不要逐条复核、不要每轮重新规划**；
2. 明确「第一次调用」只指第一次真正出图 / 花钱的调用，查 Skill / 读表单 / 报价 / prepare / 读画布等零积分只读操作不算（消除与控制条长任务闸门的冲突）；
3. 删掉旧前言里「先加载 `agent-imagegen` Skill」的硬指令（它强制插入一次工具调用，把一次回复劈成两个模型步骤）；
4. 用户选定 1 / 2 / 3 后进入执行期，计划已定，每轮只推进当前阶段；
5. 遇规则冲突 / 工具必填槽不满足 / 尺寸或 schema 限制，直接选最省事的兜底继续，不要长篇推演；
6. 附注消歧「三行原样 vs 阶段和预估必须对」，并澄清 DSH 的「自动落盘原图」在本移植不成立，避免模型反复核对不存在的宿主能力。

改这些只动 `scripts/inject-prompt.mjs` 的 `PREAMBLE` 与 `scripts/prompt.mjs` 的 `HOST_NOTE`；回滚直接用 `port-output/backup-*/` 里的原文件覆盖两份副本。

## 标准工作流

以下命令都在**目标工作区根目录**执行：`state.json` 与 `pending/` 落在当前目录的 `agent-imagegen/` 下。需要改用别处时设置 `ARTCLAW_STATE_FILE` / `ARTCLAW_PENDING_DIR`。

### 1. 读取生效参数（每次生图前必做）

```bash
node <skill-dir>/scripts/effective.mjs <session-id>
```

**不要用 `state.mjs get` 直接决定出图参数** —— 它读不到面板刚改的值。优先级：`panel-state.json`（面板最新）> `state.json` 会话覆盖 > `DEFAULTS`。输出里的 `params` 就是本次必须使用的参数，`panel.updatedAt` 是面板最后改动时间。

必须检查输出的 `source` 与 `warnings`：

- `source: "panel+state"` 且 `warnings` 为空 → 正常。出图前用一句话向用户确认参数来源与时间，例如「按面板 18:32 的设置：mori / 2K / ×2」。
- `panel.stale: true` 或有 stale 警告 → 面板参数超过 30 分钟未更新，先向用户确认是否沿用。
- `source: "state-only"` → 面板没同步过来，**明确告知用户**本次将用 `state.json` 的参数，确认后再报价。
- `params.policy === "off"` → 不注入任何生图提示，表现得如同没装插件，只在用户明确要求时才生图。

仅调试状态层时用 `node <skill-dir>/scripts/state.mjs get <session-id>`。

### 2. 渲染并遵守注入提示词

**正常情况下不需要手动跑这条命令**：上一节的 `UserPromptSubmit` hook 已在每条用户消息里自动注入同一份文本。这里用于演练、排错或 hook 被临时禁用时兜底。手动跑要带 `ARTCLAW_WORKSPACE`（或已处于桥所在工作区），否则会落回 `DEFAULTS.policy = off` 输出空串。

```bash
node <skill-dir>/scripts/prompt.mjs --session=<session-id> --ready=artclaw,mori
```

`--session` 同时接受 `--session=xxx` 与 `--session xxx`。脚本从 `scripts/params.mjs` 取参数（与第 1 步 `effective.mjs` **完全同源**），所以注入文本里的策略、平台、模型、比例、张数、预算就是本次出图实际使用的值；输出为空表示策略关闭，表现得如同没装插件。`--patch='{"policy":"off"}'` 可临时覆盖某几项做演练，优先级高于面板。

`--ready` 只列本会话实际可用的平台（逗号分隔），默认 `artclaw,mori`（本部署两个 MCP 都已接入），也可用 `ARTCLAW_MCP_READY` 覆盖。工具检索不到某平台时只列另一个，脚本会输出与上游一致的「未接入 <平台> MCP」分支，不会偷偷换平台。脚本输出的全文是本轮强约束，按其中「先判断请求类型 → 三类场景 → 预算 → 逐张返图」执行。

`scripts/check_parity.mjs`（12 状态 × 两个上游版本，`--upstream=<path>` 可换对照文件）与 `port-source/wb-inspect/test-injection.cjs`（31 项）覆盖这条链路：注入文本非空、与生效参数逐项一致、策略/就绪分支正确、大框架小节齐全、两版上游注入代码相同。

常用覆盖参数（不写 session 即改全局默认）：

```bash
node <skill-dir>/scripts/state.mjs set '{"platform":"mori","policy":"manual","quality":"high","canvasName":"产品概念"}' <session-id>
node <skill-dir>/scripts/state.mjs set '{"libraryStyleIds":["<style-id>"]}' <session-id>
node <skill-dir>/scripts/state.mjs set '{"toolPlan":{"toolId":"...","title":"...","preparationId":"...","totalPoints":5,"canvasId":"...","at":<ms>}}' <session-id>
```

`libraryStyleIds` 去空、去重、最多 3 个（这是平台规则；面板 UI 额外限制为单选，只会发 1 个）；`count` 夹取 1–4；`policy` 仅接受 off/auto/manual。切换平台会恢复该平台上次参数。会话覆盖最多 40 个，按最近使用淘汰。

**优先级提醒**：`state.mjs set` 写的是 `state.json`，而 `panel-state.json` 里已同步的同名面板字段优先级更高。所以上面三条里 `platform` / `policy` / `quality` / `libraryStyleIds` 等 `PANEL_KEYS` 字段在面板同步过之后会被面板值覆盖；`toolPlan` / `agentCanvasId` 这类 Agent 管理的字段不受影响。临时演练别的策略用 `prompt.mjs --patch='{...}'`（只影响本次渲染），要长期生效就在面板里改，不要反复写 `state.json` 去和面板抢。

### 3. 按平台执行

**artclaw**（工具前缀 `mcp__ArtClaw__`，预算字段 `maxEstimatedCost`，单位积分）：

`models_list` → `generation_quote(type=image, model, prompt, options{count,ratio,resolution,mode,maxEstimatedCost})` → 展示报价与预算、确认用户已批准 → `generation_submit(quoteId, idempotencyKey, 同参数 options)` → `generation_status(jobId)` 轮询 → 每新增一张立刻 `generation_result(jobId, index)` 贴进对话 → 全部完成后报告 jobId、实际积分与落盘目录。

`mode=speed` 表示低价慢速优先、失败后仅在预算内转官方；`quality` 表示仅官方快速。参考图走 `assets_upload` 得到 `asset-*` id，再放进 `references`。

**mori**（工具前缀 `mcp__mori__`，预算字段 `maxPoints`）：

`mori_models` → 画布（钉住则 `mori_list_canvases` 核对该 id 未进回收站；新建则 `mori_create_canvas`，即使同名也新建）→ `mori_read_canvas` 取 `revision` → `mori_quote_image(settings)` → `mori_generate_image(canvasId, expectedRevision, clientRequestId, prompt, settings, maxPoints, libraryStyleIds?)` → `mori_get_job(canvasId, jobId)` 轮询 → `mori_read_image(mode=preview/original)`。

关键约束见 `references/workflows.md`：`settings` 是 strict schema，只能有 model/aspect/resolution/quality/count；quality 必填字符串；`libraryStyleIds` 在 settings 外且平台最多 3 个（面板强制单选，实际只会传 1 个）；revision 冲突要重读画布；clientRequestId 用稳定 `[\w-]{8,100}` 串。

**面板画布参数的三种取值**（`canvasId` / `canvasName` 经 `panel-state.json` → `effective.mjs` 进入 `promptText`）：

| 面板状态 | 传给 Agent 的指令 | 结果 |
|---|---|---|
| 下拉选了某张已有画布（`canvasId` 非空） | 锁定该 id，`mori_list_canvases` 核对未进回收站 | 追加到那张画布；**明确禁止**改用 `defaultCanvasId` 或另建 |
| 选「新建画布」且输入了名字（`canvasId:''` + `canvasName`） | 「画布要新建：\`名字\`」，即使平台有同名也 `mori_create_canvas` 建新的 | 新建一张，**不按名字复用**已有画布（mori 允许重名） |
| 选「新建画布」但名字留空（两者都空） | 「画布要新建，名字由你定」，用能认出本会话的短名新建 | 仍然新建，**不回退账户默认画布** |

改参数本身不会立刻建画布：只有 `policy` 为 `auto` / `manual` 且真正出图时才执行；`policy=off` 时 `promptText` 返回空串，Agent 完全不介入，也不会建画布。新建拿到的 id 记进本会话画布，后续同会话出图复用，不会每轮重复建。`defaultCanvasId` 只存在于 DSH 原插件的智能工具兜底路径（上游 `client.js` 1729 行），移植版没有继承该兜底。

### 4. 智能工具与长任务闸门

mori 智能工具顺序：`list_smart_tools` → `get_smart_tool` 取 inputs/version → 填槽 → （带 analysisTasks 的工具先 `analyze_smart_tool` + `get_tool_analysis`）→ `prepare_smart_tool`（零积分）→ 展示预计积分 → `run_smart_tool` → `get_creation_run` 轮询 → 读画布/读图。手动模式下不要自行 prepare，只执行面板交接的 `toolPlan.preparationId`。

满足「≥2 阶段 / ≥2 工具 / 预估 >25 积分」即长任务，第一次调用前必须停下，按提示词原文给出阶段、预估和三个选项（全自动 / 审核首张锚图 / 审核每轮）。这条例外高于「流畅优先」。

### 5. 逐张返图与画廊

不要等整批完成。`generation_status` / `mori_get_job` 每多出一张新图就立刻取回、贴进对话，并写入工作区 `agent-imagegen/pending/<jobId>-<index>.json`（UTF-8 无 BOM），字段见 `references/workflows.md`。最后报告 jobId、实际积分、图片目录。

## 不做的事

- 策略 off 时不注入任何生图提示，也不主动生图。
- 面板参数改动不是生图指令，只影响**下一次**出图：一条消息一次出图，已提交任务不追、等待期间不追加提交。
- 不跨平台调用生图工具，不为“试试哪个好用”两个都调。
- 不编造 `libraryStyleIds`；风格库权限不足时如实告知，不去掉风格偷偷重试。
- 不绕过平台额度/鉴权，不擅自提高预算。
- mori 不把已有名称解析成画布复用（允许重名），钉住画布进回收站时换一张并说明。

## 资源

- `scripts/prompt.mjs`：逐字移植的提示词渲染器；可直接运行，输出本轮注入文本（自动读面板参数，与 `effective.mjs` 同源）。
- `scripts/inject-prompt.mjs`：**`UserPromptSubmit` hook 入口**（见「提示词自动注入」）；从 `bridge-service.json` 解析固定工作区、设置 `ARTCLAW_WORKSPACE`、拉起 `prompt.mjs`，供 CLI 每轮自动注入；`assets/hooks/UserPromptSubmit.settings.json` 是可复用的配置片段。
- `scripts/state.mjs`：逐字移植的状态/会话归一化与持久化；`get` / `set` / `reset` 三个子命令。
- `scripts/bridge.mjs`：只监听 127.0.0.1 的参数同步桥；接收面板 patch（含 `saveDir`）并写入 `agent-imagegen/panel-state.json`；提供 `POST /refresh` 与 `GET /refresh/status` 拉起只读刷新脚本；提供 `GET /gallery` 与 `GET /gallery/image` 读本会话投递（聚合逻辑在 `extension/lib/gallery.mjs`）。
- `scripts/inject-prompt.mjs`：UserPromptSubmit hook；每轮从 stdin 读 `session_id`，写入 `agent-imagegen/session.json`，并把同一 id 作为 `--session` 传给 `prompt.mjs` 注入投递片段。`prompt.mjs` 未收到 id 时保留上游 `<会话id>` 占位符，历史 parity 不受影响。
- `assets/extension/server/index.cjs`：WorkBuddy 扩展 service 入口，宿主启动后自动拉起参数桥（详见「参数同步桥」）；另有 `extension.json` / `distribution.json` / `bridge-service.json` 作为可复用的声明与配置副本。
- `scripts/refresh-snapshot.mjs`：只读白名单 MCP 重建 `cache/` 并同步到 4 个安装目录；面板按钮与命令行共用这一个脚本。
- `scripts/params.mjs`：**参数唯一来源**，`panel-state.json > state.json（会话覆盖）> DEFAULTS`；`effective.mjs` 与 `prompt.mjs` 都调它，避免注入文本与生效参数漂移。
- `scripts/effective.mjs`：**生图前必跑**，输出生效参数、来源、时间戳和陈旧警告（薄封装，合并逻辑在 `params.mjs`）。
- `scripts/build-panel-data.mjs`：把 `cache/raw/*.json` 与 `mori-data.js` 聚合成面板唯一数据源 `cache/panel-data.js`；只读、不联网、可反复运行。
- `scripts/check_parity.mjs`：与上游只读副本做提示词一致性校验（12 个状态组合；`--upstream=<path>` 可对照其它上游版本，默认 v0.12.0）。
- `references/catalogs.md`：两平台模型、比例、分辨率、质量、价目表与默认值。
- `references/workflows.md`：调用顺序、工具别名、错误处理和画廊文件格式。
- `references/upstream-*.md`：上游文档原文，用于查细节。
- `assets/panel.html`：控制面板，**CSS 逐字取自上游 `client.js` 的 `CSS` 常量**（458 行，含明暗双主题与 mori 紫黑主题），控件顺序与形态按上游 `ArtclawBar` 1:1 对齐：平台分段 → 画布（mori）/ 智能工具入口（mori）→ 生图模式三段 + 说明 → 模型自定义下拉 → 宽高比形状网格 → 分辨率像素密度网格（mori 用滑杆）→ 质量滑杆（mori）→ 审美风格下拉（mori）→ 渠道两格 → 张数四格 → 「当前参数」摘要条 → 费用预估 → 预算 → 下载目录 → live 进度 → 最近生成。分段控件用上游 `.is-active` 呈现选中态；智能工具是「分类目录 → 工具列表 → 工具卡表单」三级，表单字段来自本地 `toolDetails`。胶囊为 26px 高、6px 状态点、hover 140ms 展开 / 220ms 收起。参数变化经同步桥写入工作区供 Agent 生图前读取，面板头部显示同步状态；桥离线时暂存并自动补发。面板顶部有「刷新快照」按钮：经桥只读重建快照、轮询进度、成功后自动重载。下载目录可手动编辑，也支持预设 chips。
- 构建脚本 `port-source/wb-inspect/build-ui.py`：从 `upstream.css`（上游 CSS 抽取）+ `ui-adapt.css`（宿主适配）+ `ui-skeleton.html` + `ui-app.js` 重建五份面板并生成只读 `_preview.html`；改布局请改模板后重跑，不要直接改产物。回归脚本 `port-source/wb-inspect/test-ui.cjs` 覆盖选中态、目录编辑、快照渲染、工具卡展开与刷新按钮的桥端点断言；`test-service.cjs` 在隔离端口模拟宿主 `activate()` / `dispose()`，验证自动启动 service 会复用已有桥、离线能拉起新桥、退出不误杀用户桥；`test-injection.cjs` 验证注入文本与生效参数同源、策略/就绪分支、大框架小节齐全，以及 0.12.0 与 0.12.9 的注入代码一致；`test-hook.cjs` 验证自动注入 hook 的配置、跨工作区读取、策略关闭时空输出与错误静默。
- 以本地快照复刻（非实时）：画廊真实缩略图、live 进度条、智能工具完整表单、费用预估卡、目录预设。**仍未复刻**：工具的 `prepare` / `run` / `analysis` 执行链（面板只生成交接指令，由对话里的 Agent 调 MCP）、实时报价（预估基于本地价目表）、宿主原生目录选择器（改为可编辑输入框 + 预设）。这些边界都在面板文案里标注，不假装有实时连接。
