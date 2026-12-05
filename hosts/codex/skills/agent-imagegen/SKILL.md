---
name: agent-imagegen
description: 通过已连接的 ArtClaw 或 Mori MCP 生图、改图、运行智能工具，或为 PPT、网页、产品设计等任务配图。读取全局模式与预算，逐张返图到发起请求的聊天；也用于调整参数或打开悬浮按钮。
---

# Agent ImageGen 全局生图控制

所有聊天共用一套参数，新聊天无需登记、绑定或打开按钮。Windows 默认使用可见悬浮胶囊；没有聊天方案选择和生图历史。图片返回发起请求的聊天，不复制到插件画廊。旧数据保留。它是本地辅助窗口，不能识别 Codex 内部聊天切换。

## 读参及动态规则

CLI 优先使用固定安装入口 `<CODEX_HOME>/skills/agent-imagegen/scripts/bridge.mjs`，未设置 CODEX_HOME 时取用户目录的 `.codex`；不存在才使用本技能的 `scripts/bridge.mjs`。需要 Node.js 22+。

插件的 UserPromptSubmit Hook 在宿主信任后，每次消息前读取全局状态并注入当前平台规则；关闭模式注入为空。SessionStart Hook 只负责启动单例悬浮按钮，不提交生图。不要绕过宿主的钩子信任。未启用 Hook 时用以下读参流程取得同一份规则。

1. 从当前真实工具列表确认所选平台已连接，不硬编码命名空间的大小写。ArtClaw 使用 models_list / generation_quote 等；Mori 使用 mori_models / mori_generate_image 等。只使用用户选定的平台，不自动转到另一平台。
2. 每批报价前运行 `node <bridge> context --compact`，本地只读、不启动服务。返回当前参数、所选模型、policyHash、instructions。当前轮已有 Hook 的 ARTCLAW_POLICY_HASH 时可加 `--policy-hash <hash>`，规则未变则省略重复文本，参数仍会重新读取。
3. instructions 是按 DSH 规则移植的当前模式策略：区分单图型、载体配图型、无关型任务；自动自主选参，手动保留面板模型及渠道/质量，载体需要时事前说明比例调整；张数是每批上限，预算跨批累计。依当前 instructions 执行。
4. 如果仅提示“连接未验证”，先查真实工具。确认已有工具后加 `--mcp-ready`（ArtClaw）或 `--mori-ready` 重读完整规则；不能因本地缓存尚未验证就要求重复配 Token。实际缺少时明确说明，不虚构生图。
5. settingsProfile=`artclaw-global` 仅表示参数来源。预算任务 session 必须取本聊天真实 CODEX_THREAD_ID；不能使用其他聊天 ID、全局参数 ID 或 app- 界面实例 ID。分批复用同一个 taskId，每批使用独立 requestId。

面板改动只影响下一次取参，不是生图授权；等图期间不因调参追加任务。已提交任务保持原参数与幂等键。关闭模式不自动提交；用户明确授权本次生图时，可按要求调整模式后继续。仅询价、核对协议或开发插件时不执行付费提交。

## 打开或调整参数

只有用户要求打开/恢复按钮时运行 `node <bridge> float --expand`，或调用已确认版本的 artclaw_float(expand=true)。运行后点击即可调参，拖动移动、右键退出；新聊天无需口令。不再执行“绑定本聊天”。

用户明确选择时才用 artclaw_panel（宿主面板）、artclaw_popup / popup（快捷键窗）或 open（兼容网页）。Mori 完整画布与智能工具表单在原生悬浮面板；兼容网页只含基础参数。所有入口修改同一套全局值，不自动向聊天输入框发送消息。

## ArtClaw 执行

实际调用前读取 [ArtClaw 请求协议](references/generation.md)。

1. 取真实 models_list 完整结果，可与本地 context 并行。保存在 prepare 的 catalog，同步能力与价格，不向用户倾倒完整目录。
2. `prepare --input <JSON文件>`，至少 `{prompt,catalog}`。载体任务设 requestKind=task；默认 single，无关任务不生图。手动下用户本轮明确覆盖的字段填 explicitOverrides（如 ratio、resolution、count、model、mode），预算降档注明 adjustmentReason=budget。
3. 将返回的整个 quoteRequest 原样交给真实 generation_quote。必须有 type、model、prompt；简化工具签名未显示这些字段不代表可省略。
4. 已有生图授权时，把 `{requestId,quote:<完整真实响应>}` 交给 submit-request。它验证报价/有效期、预留预算，返回完整 submitRequest；本地命令本身不付费提交。不要重复 reserve。
5. 将整个 submitRequest 原样交给真实 generation_submit，保留 jobId、quoteId、稳定 idempotencyKey。参数错误 -32602 先修正缺失字段，不原样重复。
6. generation_status 出现新 index 就立即 generation_result(jobId,index) 返回本聊天，按 (jobId,index) 去重，不攒批、不 push 或 result 到插件历史。
7. 确定完成用 settle：`{session,taskId,requestId,jobId,status:"completed",actualCost}`。费用没返回时保留预留，不用估价冒充实费。失败/取消按真实状态结算；unknown 查询原任务、不重提、不释放预留。

## Mori 执行

调用 Mori 或智能工具前读取 [Mori 协议与工具表单](references/mori.md)。它不沿用 ArtClaw 的 mode、channel 或 maxEstimatedCost 请求字段。

- 普通生成：mori_models → 确定画布 → mori_read_canvas → mori_quote_image → 本地 prepare → submit-request → 实际 mori_generate_image → mori_get_job → 逐张 mori_read_image。
- settings 严格只有 model / aspect / resolution / quality / count；resolution 发送大写 1K/2K/4K，quality 始终必填，不适用质量的模型固定 high。用真实模型能力核实本地上游快照。
- 普通生成一次只能用 1 个风格。手动模式按面板。自动模式按每张图的用途判断，优先遵循用户明确的风格范围。普通图的 `prepare` 省略 `libraryStyleOverride` 即沿用面板，传 `null` 则本次省略，传风格 ID 则使用本次指定的一个库风格。白底视图和本色对照可省略，特定观感如需选库风格先用 `mori_list_library_styles` 查真实 ID。逐张说明实际沿用、省略或替换的风格。
- `libraryStyleIds` 只在普通生成的请求顶层，报价只收 `settings`。风格授权失败如实报告，不能静默去掉风格重试。智能工具沿用编译方案，可通过声明的参考槽表达观感。
- 不自行调用 `mori_extract_style` 或 `mori_style_action` 提炼或新建风格。这会消耗积分并写入用户风格库，平台没有删除接口。跨图一致时复用同一张锚图和同一段形态、结构与 CMF 描述。
- 面板钉住画布就使用该 ID；没钉住则为本任务新建，不能按同名匹配别人的画布。提交前读真实 revision；409 后重读，保持原 clientRequestId。
- 先按交付项判断智能工具的收益，再用目录和本轮现读的工具表单定计划。核对必填素材、来源与识别要求，再向用户承诺阶段。手动模式由用户在表单准备，自动模式按交付项选路。
- Mori prepare 免费，analyze 和 run 付费。长任务及付费识别先确认审核方式，识别费用核实并批准后，走本地预留再调用。具体请求见 Mori 协议。执行中可在已批准的范围、预算和审核方式内换工具，并说明原因。
- 全局 toolPlan 不是所有聊天的待办。仅本轮用户明确指定 preparationId 并要求执行时使用它；保留原 preparationId、原画布和报价，不随面板后来切换而替换。
- ≥2 阶段、≥2 工具或 >25 积分，先给实际阶段/费用计划，供用户选择全自动、审核首张锚图、审核每轮；记录其明确选择到 approve-pipeline。裁格放大不单算阶段。不能把普通生图授权当成长链全自动授权。
- 新方案先串行生成锚图；发散板选格后裁出该格再派生。每阶段重读 revision、确认新 assetId；阶段失败就停。按模式逐阶段返图和审核。
- Mori 同样走本地预算预留与 settle；计价独立，保留小数，不拿 ArtClaw 积分/余额换算。

## 结果与限制

优先用 MCP 返回的原生媒体或真实文件在本聊天展示；轮询按平台建议，缺少建议约 3–5 秒，长等待继续跟进并简短报状态。只在任务需要或用户要求时保存到任务目录。Mori 原图用 mori_read_image(mode="original")，预览不是原尺寸；可使用面板 saveDir，但只报告实际存在的文件。

Mori 已连接，已验证真实模型、画布、工具目录/定义及普通图报价。付费生成、智能工具准备/执行及原图下载尚未实测；不能把只读查询通过当作整条生成链路通过。没有开放的工具创建/发布、复杂网页绑定等能力不虚构。功能对照及宿主差异见 [DSH 对齐记录](references/dsh-alignment.md)。
