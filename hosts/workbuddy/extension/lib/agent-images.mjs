/**
 * WorkBuddy port of DSH's lib/agent-images.js — 判定契约逐字沿用上游。
 *
 * 这一条只回答一个问题：**这个会话里，agent 自己产出了哪些图。**
 * 用户消息里的图、内置 read_image 读的本地文件、画布素材一律不进：它们
 * 要么不是工具结果，要么没有命中本会话的产出资产集合。
 *
 * WorkBuddy 与 DSH 只有两处宿主差异，判定与存储逻辑完全相同：
 *   1. 事件源：DSH 订阅 ctx.on('session/event')；WorkBuddy 靠 hook 把
 *      tool/call 与 tool/result 落到 agent-imagegen/tool-events.jsonl，
 *      再由桥 recrawl。两条路都喂给同一个 handleEvent。
 *   2. 附件对象：`~/.workbuddy/blobs/<xx>/<64hex>.<ext>`（宿主带扩展名），
 *      不是 DSH 的 `~/.dsh/attachments/v1/objects/<xx>/<64hex>`。
 *      resolveBlobFile 先试无扩展名（DSH parity），再试图片扩展名。
 */

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

/** 回填只读到这个大小为止；再大的日志属于病态情况，不值得让面板等。 */
const BACKFILL_MAX_BYTES = 64 * 1024 * 1024

/**
 * 会产生新图、或会报出已产出资产 id 的工具后缀 —— 与 DSH 完全一致。
 * 只比最后一节：MCP 工具名的前缀由用户自己的连接名决定。
 */
const IMAGE_TOOL_SUFFIXES = new Set([
  'generate_image',
  'image_generate',
  'image_gen',
  'image_action',
  'run_smart_tool',
  'get_creation_run',
  'start_batch',
  'get_batch',
  'get_job',
  'generation_submit',
  'generation_result',
  'generation_status',
])

/** `mcp__mori__mori_read_image` -> `mori_read_image` */
export function toolSuffix(name) {
  const parts = String(name ?? '')
    .split('__')
    .filter((part) => part !== '')
  return parts.length === 0 ? '' : parts[parts.length - 1].toLowerCase()
}

/**
 * 按**尾词**匹配，不按相等。suffix===known || suffix.endsWith('_'+known)。
 * 这样 `mori_generate_image` / `mcp__artclaw__generation_result` 都能中，
 * 而内置的 `read_image` 不在表内。
 */
export function isImageTool(name) {
  const suffix = toolSuffix(name)
  if (suffix === '') return false
  for (const known of IMAGE_TOOL_SUFFIXES) {
    if (suffix === known || suffix.endsWith('_' + known)) return true
  }
  return false
}

/** `{"assetIds":["a","b"],"id":"x"}` -> ['a','b'] —— 一个结果里可能有好几组。 */
export function extractAssetIds(text) {
  const out = []
  if (typeof text !== 'string' || text === '') return out
  const re = /"assetIds"\s*:\s*\[([^\]]*)\]/g
  let match
  while ((match = re.exec(text)) !== null) {
    for (const raw of match[1].split(',')) {
      const id = raw.trim().replace(/^"|"$/g, '')
      if (id !== '' && !out.includes(id)) out.push(id)
    }
  }
  return out
}

/**
 * `sha256:ab12…` -> `<home>/blobs/ab/ab12….<ext>` (WorkBuddy) 或无扩展名
 * (DSH parity)。附件本身不带 asset 名，所以这里只做路径解析，判定仍靠 assetId。
 */
export function attachmentFile(home, attachmentId, objectsRoot = '') {
  const raw = String(attachmentId ?? '')
  const digest = raw.startsWith('sha256:') ? raw.slice('sha256:'.length) : raw
  if (!/^[0-9a-f]{64}$/i.test(digest)) return ''
  const lower = digest.toLowerCase()
  const base = objectsRoot || join(home, 'blobs')
  const root = join(base, lower.slice(0, 2))
  const plain = join(root, lower)
  if (existsSync(plain)) return plain
  for (const ext of ['.png', '.jpg', '.jpeg', '.webp', '.gif']) {
    const candidate = plain + ext
    if (existsSync(candidate)) return candidate
  }
  // No file yet: still return the plain form so the caller can record an entry
  // that becomes readable once the host flushes the blob to disk.
  return plain
}

function resultText(message) {
  const content = Array.isArray(message?.content) ? message.content : []
  let text = ''
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') text += block.text
  }
  return text
}

function imageBlocks(message) {
  const content = Array.isArray(message?.content) ? message.content : []
  return content.filter((block) => block && block.type === 'image' && block.attachment)
}

function argumentAssetId(raw) {
  if (typeof raw !== 'string' || raw === '') return ''
  try {
    const parsed = JSON.parse(raw)
    const value = parsed?.assetId ?? parsed?.asset_id
    return typeof value === 'string' ? value : ''
  } catch {
    return ''
  }
}

/**
 * 每个会话一份，最多 perSession 张；总数也有上限。
 * 与插件自己跑的 jobs 表分开存，谁也不覆盖谁。
 */
export function createAgentImageLog({ file, home, objectsRoot = '', perSession = 40, total = 240 }) {
  const state = { sessions: {}, assets: {}, filled: {} }
  const calls = new Map()
  let loaded = false
  let replaying = false

  function load() {
    if (loaded) return
    loaded = true
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
      if (parsed && typeof parsed.sessions === 'object' && parsed.sessions !== null) {
        for (const [key, rows] of Object.entries(parsed.sessions)) {
          if (Array.isArray(rows)) state.sessions[key] = rows.filter((row) => row && typeof row.file === 'string')
        }
      }
      if (parsed && typeof parsed.assets === 'object' && parsed.assets !== null) {
        state.assets = state.assets ?? {}
        for (const [key, ids] of Object.entries(parsed.assets)) {
          if (Array.isArray(ids)) state.assets[key] = ids.filter((id) => typeof id === 'string')
        }
      }
      if (parsed && typeof parsed.filled === 'object' && parsed.filled !== null) {
        state.filled = state.filled ?? {}
        for (const key of Object.keys(parsed.filled)) state.filled[key] = true
      }
    } catch {
      /* a missing or unreadable table just means "nothing recorded yet" */
    }
  }

  function save() {
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    } catch {
      /* never let bookkeeping break the panel */
    }
  }

  function trim() {
    const keys = Object.keys(state.sessions)
    if (keys.length === 0) return
    // Newest sessions keep their rows; the oldest ones give theirs up first.
    keys.sort((a, b) => (state.sessions[b][0]?.at ?? 0) - (state.sessions[a][0]?.at ?? 0))
    let budget = total
    for (const key of keys) {
      const rows = state.sessions[key] ?? []
      const keep = Math.min(rows.length, perSession, Math.max(0, budget))
      if (keep <= 0) {
        delete state.sessions[key]
        continue
      }
      if (keep < rows.length) state.sessions[key] = rows.slice(0, keep)
      budget -= keep
    }
  }

  function record(sessionId, entry) {
    load()
    if (typeof sessionId !== 'string' || sessionId === '') return false
    const rows = state.sessions[sessionId] ?? []
    const existing = rows.findIndex((row) => row.attachmentId === entry.attachmentId)
    if (existing !== -1) {
      // Same image read twice (get_job poll, a retry): keep one row, newest time.
      rows[existing] = { ...rows[existing], at: Math.max(rows[existing].at ?? 0, entry.at) }
    } else {
      rows.unshift(entry)
    }
    rows.sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    state.sessions[sessionId] = rows.slice(0, perSession)
    trim()
    if (!replaying) save()
    return true
  }

  function read(sessionId) {
    load()
    if (typeof sessionId !== 'string' || sessionId === '') return []
    return (state.sessions[sessionId] ?? []).slice()
  }

  function clear(sessionId) {
    load()
    if (typeof sessionId !== 'string' || sessionId === '') {
      state.sessions = {}
      state.assets = {}
    } else {
      delete state.sessions[sessionId]
      if (state.assets) delete state.assets[sessionId]
    }
    save()
  }

  /**
   * 一条事件的判定逻辑。实时订阅与回填走的是同一个函数 —— 否则"实时看到的"
   * 和"从日志补出来的"会用两套规则，早晚不一致。
   */
  function handleEvent(sessionId, event, callMap) {
    const type = event?.type
    if (type !== 'tool/call' && type !== 'tool/result') return
    const data = event.data
    if (!data) return
    if (typeof sessionId !== 'string' || sessionId === '') return

    if (type === 'tool/call') {
      const callId = typeof data.callId === 'string' ? data.callId : ''
      if (callId === '') return
      callMap.set(callId, { name: typeof data.name === 'string' ? data.name : '', args: data.arguments })
      if (callMap.size > 400) {
        const oldest = callMap.keys().next()
        if (!oldest.done) callMap.delete(oldest.value)
      }
      return
    }

    const message = data.message
    if (!message) return
    const call = callMap.get(message.toolCallId) ?? { name: '', args: '' }
    const text = resultText(message)

    // ① 产出型结果：记下这次报出的资产 id，供后面认领像素用。
    const assetIds = extractAssetIds(text)
    if (assetIds.length > 0) {
      load()
      const known = state.assets ?? {}
      state.assets = known
      const row = known[sessionId] ?? []
      let grew = false
      for (const id of assetIds) if (!row.includes(id)) { row.push(id); grew = true }
      known[sessionId] = row.slice(-200)
      if (grew && !replaying) save()
    }

    // ② 带像素的结果：只收属于本会话产出的那些。
    const imgs = imageBlocks(message)
    if (imgs.length === 0) return
    const argAsset = argumentAssetId(call.args)
    const produced = state.assets?.[sessionId] ?? []
    const claimed = isImageTool(call.name) || (argAsset !== '' && produced.includes(argAsset))
    if (!claimed) return

    const at = Number.isFinite(event.time) ? event.time : Date.now()
    for (const block of imgs) {
      const attachment = block.attachment
      const attachmentId = typeof attachment.attachmentId === 'string' ? attachment.attachmentId : ''
      const path = attachmentFile(home, attachmentId, objectsRoot)
      if (path === '' || !existsSync(path)) continue
      record(sessionId, {
        attachmentId,
        file: path,
        at,
        tool: toolSuffix(call.name),
        asset: argAsset,
        width: Number.isFinite(attachment.width) ? attachment.width : null,
        height: Number.isFinite(attachment.height) ? attachment.height : null,
      })
    }
  }

  /** 实时事件的入口：hook 把宿主事件规范化后交给这里。 */
  function ingest(sessionId, event) {
    try {
      handleEvent(sessionId, event, calls)
    } catch {
      /* observation only: a malformed event must never surface as an error */
    }
  }

  /**
   * 首次问到某会话时，从它自己的日志回填一次。
   * 接受已解析的事件数组（WorkBuddy JSONL）或 DSH 的 zstd 帧缓冲。
   */
  function replay(sessionId, events) {
    if (!Array.isArray(events) || events.length === 0) return (state.sessions[sessionId] ?? []).length
    const ordered = events.slice().sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
    const localCalls = new Map()
    const wasReplaying = replaying
    replaying = true
    try {
      for (const event of ordered) handleEvent(sessionId, event, localCalls)
    } finally {
      replaying = wasReplaying
    }
    save()
    return (state.sessions[sessionId] ?? []).length
  }

  /**
   * 回填标记持久化：会话 id 不存在时返回 0 且不写标记。
   * 返回 true 表示"这次调用负责回填"。
   */
  function claimFill(sessionId, hasLog) {
    if (typeof sessionId !== 'string' || sessionId === '') return false
    load()
    if (state.filled?.[sessionId]) return false
    if (!hasLog) return false
    state.filled = state.filled ?? {}
    state.filled[sessionId] = true
    save()
    return true
  }

  function isFilled(sessionId) {
    load()
    return Boolean(state.filled?.[sessionId])
  }

  return { ingest, read, record, clear, save, replay, claimFill, isFilled, handleEvent }
}

/**
 * DSH 的 zstd 日志是逐帧追加的：每行一个独立 frame，必须以 magic 切分
 * 逐帧解压（整块解只得到第一帧）。这段照抄上游，workbuddy 侧用它回放
 * DSH 真实日志做验收。
 */
export function parseZstdFrames(raw, maxBytes = BACKFILL_MAX_BYTES) {
  const events = []
  if (!Buffer.isBuffer(raw) || raw.length === 0 || raw.length > maxBytes) return events
  const MAGIC = [0x28, 0xb5, 0x2f, 0xfd]
  let offset = 0
  while (offset < raw.length) {
    let next = -1
    for (let i = offset + 4; i <= raw.length - 4; i += 1) {
      if (raw[i] === MAGIC[0] && raw[i + 1] === MAGIC[1] && raw[i + 2] === MAGIC[2] && raw[i + 3] === MAGIC[3]) {
        next = i
        break
      }
    }
    const end = next === -1 ? raw.length : next
    let text = ''
    try {
      text = zstdDecompressSync(raw.subarray(offset, end)).toString('utf8')
    } catch {
      /* one damaged frame must not cost us the rest of the log */
    }
    for (const line of text.split('\n')) {
      if (line === '') continue
      try { events.push(JSON.parse(line)) } catch { /* a torn tail line is normal */ }
    }
    offset = end
  }
  return events
}

/**
 * 供面板放大用的安全图片源判定：resolve 后必须落在本宿主附件对象根内，
 * 叶子在去掉宿主自己加的图片扩展名后必须正好是 64 位 hex。
 *
 * DSH 的对象是无扩展名 64hex；WorkBuddy 的 blobs 是 `<64hex>.jpg/.png`，
 * 所以这里允许一个图片扩展名。根目录本身、`..` 穿越、非 hex 叶子、短 hex
 * 一律拒绝 —— 不放开目录，只加这一条合法来源。
 */
export function isAttachmentObject(target, home) {
  const root = resolve(home, 'blobs')
  const raw = String(target ?? '')
  if (raw === '') return false
  let resolved
  try { resolved = resolve(raw) } catch { return false }
  if (resolved === root) return false
  if (!(resolved.startsWith(root + sep) || resolved.startsWith(root + '/'))) return false
  const parts = resolved.split(/[\\/]/)
  const leaf = parts[parts.length - 1] ?? ''
  const digest = leaf.replace(/\.(png|jpe?g|webp|gif)$/i, '')
  return /^[0-9a-f]{64}$/i.test(digest)
}

/** 附件无扩展名时靠魔数判类型，不信 URL 参数或文件名。 */
export function sniffMedia(file) {
  let head
  try {
    const fd = openSync(file, 'r')
    try {
      head = Buffer.alloc(12)
      readSync(fd, head, 0, 12, 0)
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
  if (head.length < 3) return null
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'image/png'
  if (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (head.toString('ascii', 0, 3) === 'GIF') return 'image/gif'
  return null
}
