/**
 * WorkBuddy 宿主事件 → DSH `tool/call` / `tool/result` 的适配器。
 *
 * 判定契约不在这里：toolSuffix / isImageTool / extractAssetIds / handleEvent
 * 全部在 agent-images.mjs 里照抄 DSH。这个文件只做两件宿主特有的事：
 *   1. DeferExecuteTool 是 MCP 的包装层，真名在 arguments.toolName；不拆开
 *      的话尾词匹配永远看到 DeferExecuteTool，什么都中不了。
 *   2. WorkBuddy 的 MCP 图片是 text 里的 image_blob_ref，不是 DSH 的
 *      {type:'image', attachment:{...}}；这里把它翻译成同样的 image block，
 *      attachmentId 用 sha256:<blob_id> 交给 attachmentFile 落盘。
 *
 * 实时事件由 UserPromptSubmit 之外的 PostToolUse hook 落盘到 tool-events.jsonl；
 * 首次回填读 ~/.workbuddy/projects/ 下各项目的 <sessionId>.jsonl 的 function_call /
 * function_call_result。两条路产出相同形状，喂同一个 handleEvent。
 */

const BLOB_REF = /\{[^{}]*"type"\s*:\s*"image_blob_ref"[^{}]*\}/g
const KNOWN_IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i

function asText(value) {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    if (typeof value.text === 'string') return value.text
    if (typeof value.message === 'string') return value.message
    try { return JSON.stringify(value) } catch { return '' }
  }
  return ''
}

/** DeferExecuteTool 里藏着真正的 MCP 工具名和参数。 */
export function unwrapTool(name, args) {
  const toolName = String(name ?? '')
  if (toolName !== 'DeferExecuteTool') {
    return { name: toolName, args }
  }
  let inner = ''
  try {
    const parsed = typeof args === 'string' ? JSON.parse(args) : (args || {})
    if (typeof parsed?.toolName === 'string' && parsed.toolName !== '') {
      inner = parsed.toolName
      const params = parsed.params ?? parsed.arguments ?? {}
      return {
        name: inner,
        args: typeof params === 'string' ? params : JSON.stringify(params ?? {}),
      }
    }
  } catch { /* an unparsable wrapper tells us nothing about the inner tool */ }
  return { name: toolName, args: typeof args === 'string' ? args : JSON.stringify(args ?? {}) }
}

/** text 里的 image_blob_ref → DSH 形状的 image block。 */
export function imageBlocksFromText(text) {
  const blocks = []
  if (typeof text !== 'string' || text === '') return blocks
  BLOB_REF.lastIndex = 0
  let match
  while ((match = BLOB_REF.exec(text)) !== null) {
    let ref
    try { ref = JSON.parse(match[0]) } catch { continue }
    const blobId = String(ref?.blob_id ?? ref?.blobId ?? '').toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(blobId)) continue
    blocks.push({
      type: 'image',
      attachment: {
        attachmentId: 'sha256:' + blobId,
        mediaType: typeof ref.mime === 'string' ? ref.mime : null,
        bytes: Number(ref.size) || null,
        width: Number(ref.width) || null,
        height: Number(ref.height) || null,
      },
    })
  }
  return blocks
}

/**
 * 把一次工具调用结果翻译成 tool/result。
 * text block 保留原文（assetIds 要靠它抽），image block 另列（像素要靠它记）。
 */
export function normalizeResult({ callId, output, content, response, time } = {}) {
  const id = String(callId ?? '')
  if (id === '') return null
  const source = content ?? output ?? response
  const parts = Array.isArray(source) ? source : [source]
  const normalized = []
  for (const part of parts) {
    if (part && part.type === 'image' && part.attachment) {
      normalized.push(part)
      continue
    }
    const text = asText(part)
    if (text === '') continue
    normalized.push({ type: 'text', text })
    for (const block of imageBlocksFromText(text)) normalized.push(block)
  }
  if (normalized.length === 0) return null
  const event = { type: 'tool/result', data: { message: { toolCallId: id, content: normalized } } }
  if (Number.isFinite(time)) event.time = time
  return event
}

export function normalizeCall({ callId, name, args, arguments: rawArgs, time } = {}) {
  const id = String(callId ?? '')
  if (id === '') return null
  const unwrapped = unwrapTool(name, args ?? rawArgs)
  const event = {
    type: 'tool/call',
    data: { callId: id, name: unwrapped.name, arguments: unwrapped.args },
  }
  if (Number.isFinite(time)) event.time = time
  return event
}

/**
 * PostToolUse hook 的 stdin 形状：
 *   { session_id, call_id, tool_name, tool_input, tool_response, ... }
 * 一条 hook 同时写 call 与 result，这样不需要再装 PreToolUse。
 */
export function fromHookInput(input) {
  const sessionId = String(input?.session_id ?? '').trim()
  if (sessionId === '') return null
  const callId = String(input?.call_id ?? input?.tool_use_id ?? '')
  const time = Date.now()
  const call = normalizeCall({ callId, name: input?.tool_name, args: input?.tool_input, time })
  const response = input?.tool_response
  const result = normalizeResult({
    callId,
    // WorkBuddy 的 tool_response 是 { content:[...] } 包裹；先展开 content，
    // 否则整包被 JSON.stringify 后 assetIds 带反斜杠，正则一个也抽不到。
    content: Array.isArray(response?.content) ? response.content : undefined,
    output: Array.isArray(response?.content) ? undefined : response,
    response: Array.isArray(response?.content) ? undefined : response,
    time,
  })
  if (!call && !result) return null
  const events = []
  if (call) events.push({ sessionId, event: call })
  if (result) events.push({ sessionId, event: result })
  return events
}

/**
 * WorkBuddy 会话日志：~/.workbuddy/projects/<slug>/<sessionId>.jsonl，
 * 每行一个 function_call / function_call_result。只做形状翻译，不判定。
 */
export function fromWorkbuddySessionLog(lines) {
  const events = []
  let i = 0
  for (const line of Array.isArray(lines) ? lines : String(lines ?? '').split('\n')) {
    if (!line) continue
    let row
    try { row = typeof line === 'string' ? JSON.parse(line) : line } catch { continue }
    if (!row || typeof row !== 'object') continue
    const time = Number.isFinite(row?.timestamp) ? row.timestamp : undefined
    if (row?.type === 'function_call') {
      const event = normalizeCall({
        callId: row.callId,
        name: row.name,
        args: row.arguments ?? row.input,
        time,
      })
      if (event) events.push({ ...event, seq: i })
    } else if (row?.type === 'function_call_result') {
      const event = normalizeResult({
        callId: row.callId,
        output: row.output,
        content: row.content,
        response: row.tool_response,
        time,
      })
      if (event) events.push({ ...event, seq: i })
    }
    i += 1
  }
  return events
}

/** DSH 的 zstd 日志事件已经是目标形状，只需补 seq。 */
export function fromDshLog(lines) {
  const events = []
  let i = 0
  for (const line of Array.isArray(lines) ? lines : String(lines ?? '').split('\n')) {
    if (!line) continue
    let row
    try { row = typeof line === 'string' ? JSON.parse(line) : line } catch { continue }
    if (!row || typeof row !== 'object') continue
    if (row?.type !== 'tool/call' && row?.type !== 'tool/result') continue
    events.push({ ...row, seq: Number.isFinite(row.seq) ? row.seq : i })
    i += 1
  }
  return events
}

export { KNOWN_IMAGE_EXT }
