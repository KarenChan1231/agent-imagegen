# Mori 协议与智能工具

对照 DSH v0.10.0，接口形状仍须以当前已连接工具为准。2026-12-03 已验证真实 Mori 模型、画布、工具目录/定义及普通图报价；未调用付费生成或智能工具执行。其余协议与 UI 通过模拟 HTTP/SSE、真实本地服务及 WPF 测试。

## 普通生成

1. `context --compact --mori-ready` 读取参数和完整规则，仅实际发现 Mori 工具后才传 ready。调用真实 `mori_models` 确认模型和能力；本地列表是上游快照。
2. 面板 canvasId 非空就核实并使用那张；非空但 deletedAt 表示已回收，按规则说明并选择替代。没钉住就 `mori_create_canvas` 为本任务新建，名字用 canvasName 或任务短名；不按同名查找并复用。创建时保留稳定 clientRequestId。Agent 新建任务画布不必改全局偏好；面板“＋新建”则是明确创建并钉住给全局使用。
3. `mori_read_canvas` 拿实际 revision。`mori_quote_image` 的 settings 只能有 `{model,aspect,resolution,quality,count}`，不能有 mode/channel/ratio。resolution 必须为大写 1K/2K/4K（本地小写存储由适配层转换）。quality 必填：模型不支持档位时仍传 high。计费以返回 totalPoints 为准。
4. 将真实报价和本次原参数交给本地 `prepare --input <JSON文件>`，例如：

```json
{
  "prompt": "完整画面描述",
  "canvasId": "真实画布ID",
  "quote": {"totalPoints": 0.5},
  "requestKind": "single"
}
```

报价对象和示例费用必须换成真实结果。session 默认当前 CODEX_THREAD_ID。可提供 model、options（aspect/resolution/quality/count）；手动下只有本轮用户明确覆盖才设 explicitOverrides，载体配图设 requestKind=task。分批复用 taskId，limit 只能收紧面板上限。

5. `submit-request` 输入 `{requestId,canvas:<刚读取的完整画布响应>,stage:0}`；长任务还需事先记录审核选择。返回 tool 和 submitRequest，本地不付费执行。将整个 submitRequest 原样传给返回的真实工具（普通图是 mori_generate_image），无需再 reserve。
6. 以原 jobId 调 mori_get_job，新图出现就 mori_read_image，在发起请求的聊天逐张显示。结算用 `{session,taskId,requestId,jobId,status,actualCost}`，不创建面板历史。

Mori 以 maxPoints 控制单次提交费用，预算账本仍按 taskId 跨批累计。ArtClaw 与 Mori 的积分账本分开；同一 taskId 不得混用两个平台。保留三位小数，余额不能从另一平台推算。

## Revision 与重试

- clientRequestId 为 8–100 位字母、数字、下划线或连字符；本地默认 UUID。重试复用同一 requestId 和原 submitRequest。
- 只有远端明确返回 revision 冲突时才重读 mori_read_canvas，并向 submit-request 传 `revisionConflict:true` 更新 expectedRevision。保持 clientRequestId，不能猜 revision。
- 网络中断且提交结果不明时先查原 jobId/任务，不换 ID 重提。unknown 保留预算；实际失败或取消再释放。
- 请求 ID 被明确判定已用于另一项创作，先核对任务归属；不能把不确定提交当作新任务重发。
- 面板后来改参数不改变已准备请求。平台切换会阻止把旧请求交给另一平台，但不取消已提交任务。

## 审美风格

按 DSH 0.12.9（commit 59e04e73018aa31f82e21712d1b206db5772bec5）增加风格库选择：真实 mori_list_library_styles 目录、名称/描述搜索、单选、恢复平台默认观感、悬停读取单个风格封面。目录与封面缓存 5 分钟，避免一次拉取全部参考图片。当前账号实测可读取 77 项目录及一张封面预览；这些查询不生成新图。

按 [技能说明](../SKILL.md#mori-执行) 处理风格。手动模式按面板，自动模式的普通图可在 `prepare` 顶层传 `libraryStyleOverride`。省略该字段沿用面板，`null` 省略本次风格，真实库 ID 使用指定的一个风格。旧 `additionalLibraryStyleIds` 空数组沿用面板，单元素在自动模式作为单张替换。每张报告实际用法，风格不同的图分开准备。

准备时保存本轮 `libraryStyleIds` 快照，只在 `mori_generate_image` 的请求顶层发送。报价只收 `settings`。本轮没有采用风格时省略该字段，权限不足时保留原选择并报告。已准备的请求和智能工具方案继续用原参数。风格控制观感与质感，形态、结构与 CMF 仍写入提示词。

## 智能工具表单

先按交付用途从 `mori_list_smart_tools` 挑候选。在给用户清单前，用 `mori_get_smart_tool` 读每个候选的 inputs、defaults、version、条件及 analysisTasks。按表单列必填图槽和素材来源，包括现有画布、导入和前序产出。平台在准备时会校验必填图槽。配置从 defaults 修改相关键，未知字段原样保留。

需要付费识别的工具在调用 `mori_analyze_smart_tool` 前核实费用并取得用户授权。先用 `approve-pipeline` 记录审核方式、阶段及用户批准的总积分上限 `limit`，再用 `reserve` 输入 `{operation:"mori-analysis",session,taskId,stage,requestId,maxCost}`。其中 requestId 是此项识别的稳定 ID，与后续生成请求区分，并用作识别的 clientRequestId。以 `mori_get_tool_analysis` 查询完成状态，按真实积分结算或在金额未知时保留预留。使用完成的真实 analysisRunIds，按表单填入对应结果。

`mori_prepare_smart_tool` 参数为 `{canvasId,toolId,values,expectedVersion,analysisRunIds?,settings?}`：expectedVersion 是工具版本，不是画布 revision；不收 clientRequestId。准备本身零积分，返回 preparationId、报价和编译方案。价格优先读 `quote.totalPoints`，兼容旧版顶层 `totalPoints`。更改槽位后重新准备。

原生工具窗只准备方案、复制执行指令，不自动向任何聊天发消息，也不静默调用 run。用户在目标聊天明确要求执行某个 preparationId 后，使用原方案与原画布；全局缓存方案不能触发别的聊天。

将完整真实准备响应作为 `smartPreparation` 传给本地 prepare，并传原 canvasId；submit-request 返回 mori_run_smart_tool 的请求（canvasId/preparationId/expectedRevision/clientRequestId/maxPoints/position）。不要把普通生成 settings 或 prompt 混进 run。若 preparation 不含画布，使用原面板 toolPlan 记录的画布或用户指令里的明确 ID。

智能工具返回 creation run，按 `{canvasId,runId}` 调用 mori_get_creation_run，不使用普通生成的 mori_get_job。有新 assetIds 就逐张 mori_read_image；取消使用 mori_cancel_creation_run。settle 的 jobId 用稳定的 `mori-run:<canvasId>:<runId>` 作为账本身份，保留原 runId 用于远端查询，不能编造普通 jobId。

## 长任务与一致性

≥2 阶段、≥2 工具或预计 >25 积分都先给本次实际阶段、费用/待核实项和预计耗时，再请用户选择全自动、审核首张锚图、审核每轮。裁格/upscale 是取图收尾，不单算阶段。

记录其明确选择：`approve-pipeline --input <JSON文件>`，输入 `{session,taskId,mode:"full"|"anchor"|"each",stage:0}`。后续每个 prepare 复用该 taskId 并填任务整体 stageCount/toolCount；submit-request 的 stage 从 0 起。审核首张通过后记录 anchor,stage:1；审核每轮仅在用户同意后增加 stage。不能凭 Agent 自己判断写入用户审批。

新方案先串行出锚图。发散九宫格各格是不同方案：编号、请用户挑格，再用 mori_image_action 按 0–1 regions 裁出该格，必要时 upscale。后续图引用同一锚图的真实 assetId，并沿用同一段形态、结构和 CMF 描述。每阶段重读 revision，确认节点已落图。失败阶段不继续派生。

## 面板本地接口与原图

`node <bridge> mori --input <JSON文件>` 支持 action：status、models、quote、canvases、canvas、create-canvas、tools、tool、form、assets、import、prepare-tool、original。quote 缓存 60 秒，画布列表 15 秒，工具列表 5 分钟；fresh=true 强制更新。该接口没有付费 run/generate 动作。

original 输入 canvasId、assetId、绝对 outputFile；通过 mori_read_image(mode="original") 取得图片块或 download.url，默认不覆盖已有文件。下载地址仅允许与现有 MCP 同源 HTTPS，使用既有鉴权，不跟随跳转或向其他域发送凭据；媒体返回 401 就明确报告，不能绕过。只写任务目录或用户指定 saveDir，不创建插件画廊；preview 只用于显示缩略图。

直连助手只复用既有 Codex streamable HTTP 配置，支持固定头/环境变量头/bearer 环境变量，凭据不落新文件。OAuth 或凭据 helper 应使用聊天已连接的真实工具，原生面板暂不支持直连。没有开放的工具创建、发布、网页 Tool Builder 等操作不猜接口。
