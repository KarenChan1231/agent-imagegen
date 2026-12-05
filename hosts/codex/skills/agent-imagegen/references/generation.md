# ArtClaw 图像请求协议

当前 ArtClaw 的工具展示可能仅列出各 type 的专有 options，缺少公共字段。服务端仍要求 `type`、`model`、`prompt`；报价已用真实服务验证。提交还必须携带原报价的 `quoteId` 与稳定的 `idempotencyKey`。不要改原 ArtClaw MCP 配置或复制密钥来解决参数错误。

## 本地准备

先并行取得 `bridge.mjs context --compact` 和真实 `models_list`。将完整 models_list 返回对象保存在输入 JSON 的 catalog，不必打印所有模型。

```json
{
  "prompt": "一辆红色复古玩具车，置于浅色摄影台，柔和棚拍光线，无文字",
  "catalog": { "models": [] },
  "limit": 60,
  "options": { "count": 1 }
}
```

示例 catalog 的空数组必须替换为真实结果。可省略 limit 以沿用面板预算；用户明确给出的更低预算使用 limit。session 默认取当前进程的 CODEX_THREAD_ID；没有真实聊天标识时不能使用全局方案或界面实例 ID 代替。

运行 `node <bridge> prepare --input <input.json>`，返回 session、settingsProfile、taskId、requestId、limit、quoteRequest。分批时传入上一批的 taskId；每批各用一个 requestId，网络重试保留它。参考图先通过 assets_upload 上传，再将 assetId 列表传为 references。

prepare 默认取面板参数。自动模式可提供 model、options.mode / ratio / resolution / count。手动模式的模型、渠道按面板；任务载体需要调整比例与分辨率时，按 SKILL.md 的规则事前说明。每批张数最多取面板上限。

载体配图明确传 requestKind=task；默认 single 保持手动面板参数。用户本轮明确覆盖的字段传 explicitOverrides，例如 ["ratio","resolution"]；预算降档传 adjustmentReason=budget，不把自动选参伪称为用户指定。Mori 使用独立协议，不使用本文的报价与提交格式。

## 原样调用上游工具

从当前工具列表发现实际命名空间。通过 functions.exec 编排时，把准备好的对象直接传给对应工具；对象包含的字段可以比简化的展示签名更完整。

```javascript
// prepared 为 prepare 的真实 JSON 结果。
const quoteTool = ALL_TOOLS.find(tool => /__generation_quote$/i.test(tool.name));
const quoted = await tools[quoteTool.name](prepared.quoteRequest);
// 保存 {requestId: prepared.requestId, quote: quoted} 到 submit-request 的输入文件。
```

完整 quoteRequest 形状如下，实际数值以 prepare 为准：

```json
{
  "type": "image",
  "model": "gemini-3.1-flash-image",
  "prompt": "要生成的完整画面描述",
  "options": {
    "mode": "speed",
    "ratio": "1:1",
    "resolution": "1k",
    "count": 1,
    "maxEstimatedCost": 50
  }
}
```

报价的 estimatedCost 为所选渠道总价；fallbackEstimatedCost 为可能兜底总价。prepare 根据刚同步的价格与本轮剩余预算选取费用上限，但不会把本地估价当正式报价。预算装不下官方兜底时，上限仍保持在已允许金额内，不能自动提高。

生图已有授权时，将真实报价响应交给 `submit-request`，不要再次询问同一个已批准动作。仅核对、询价或优化插件时不执行该步骤。该命令验证真实报价、检查有效期并预留预算，返回 submitted=false 和 submitRequest；submitted=false 表示尚未调用上游，不是生成失败。

```javascript
// ready 为 submit-request 的真实 JSON 结果。
const submitTool = ALL_TOOLS.find(tool => /__generation_submit$/i.test(tool.name));
const submitted = await tools[submitTool.name](ready.submitRequest);
```

submitRequest 保留整个 quoteRequest，并增加 quoteId、idempotencyKey。不要删除 prompt、model、references 或重组 options，不要再次单独 reserve。提交后逐张取结果并在本聊天展示，settle 带真实 jobId 和 actualCost；不再创建面板历史或导入画廊。

## 错误与重试

- `-32602`：先检查是否传了完整对象，尤其是公共字段。不要原样重试失败请求；修正明确缺失的字段后再试一次。
- 报价过期且尚未准备提交：对同一 quoteRequest 重新报价，再传入 submit-request。
- 已准备提交：保留原 quoteId 和 idempotencyKey，重试使用同一 submitRequest；不能替换 quoteId。已有 jobId 或提交状态不确定时先查询原任务，不创建新 requestId 重提。
- unknown：保持预算预留，查询原任务。确定失败或取消才释放，成功后按 actualCost 结算。
- 预算降低、模型不可用或参数不受支持：本地拦截，调整方案后以新 requestId 重新准备；不能绕过预算预留。
