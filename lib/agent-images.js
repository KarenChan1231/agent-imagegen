/**
 * 「最近生成」的取数来源。
 *
 * 这一条只回答一个问题：**这个会话里，agent 自己产出了哪些图。**
 * 判断不走画布，不走磁盘上的会话日志，只订阅宿主已经发布的事件：
 *
 *   ctx.on('session/event', (session, event) => ...)
 *
 * 事件形状与落盘日志一致（宿主就是这么写的）：
 *   tool/call   -> { data: { callId, name, arguments } }
 *   tool/result -> { data: { message: { toolCallId, content: [...] } } }
 *
 * 归因靠 assetId，不靠工具名猜：
 *   1. 产出型工具（generate_image / get_job / run_smart_tool / get_batch …）
 *      的结果文本里带 `"assetIds":[...]`，这些 id 就是本会话产出的资产。
 *   2. 带像素的结果（mori_read_image 之类）本身没有 assetId，但它入参里
 *      有 `assetId`；命中上面那份集合才算"产出"，否则就是用户在画布里的素材，
 *      或者是一张参考图 —— 那两种都不该进「最近生成」。
 *
 * 用户自己发的图不在这里：它们在 user/message 里，根本不是工具结果。
 * 搜索、PS、Figma、PDF 那些工具既不产出 assetId，也不返回 image 块。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

/** 回填只读到这个大小为止；再大的日志属于病态情况，不值得让面板等。 */
const BACKFILL_MAX_BYTES = 64 * 1024 * 1024

/**
 * 会产生新图、或会报出已产出资产 id 的工具后缀。
 *
 * 只比最后一节：MCP 工具名的前缀由用户自己的连接名决定
 * （`mcp__mori__mori_generate_image`、`mcp__artclaw__generation_submit`…），
 * 写死前缀等于换一个连接名就失效。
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
 * 按**尾词**匹配，不按相等。
 *
 * MCP 会把服务器前缀拼进工具名：`mcp__mori__mori_read_image` 的最后一段是
 * `mori_read_image`，不是 `read_image`。相等比中不了任何 mori 工具，只有
 * artclaw 那种 `mcp__artclaw__generation_result` 恰好不带前缀才过。
 *
 * 反过来，尾词匹配不会误收 `mori_list_assets` / `mori_models` —— 表里没有
 * 对应的尾词。内置的 `read_image` 也不在表内：那是 agent 读本地或上传的图，
 * 不是它生成的，用户要的「最近生成」不该出现它。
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
 * `sha256:ab12…` -> `<home>/attachments/v1/objects/ab/ab12…`
 *
 * 宿主的附件对象就是按内容寻址落盘的，面板直接拿这个路径当 <img src> 用，
 * 不需要我们再下载一次。
 */
export function attachmentFile(home, attachmentId) {
  const raw = String(attachmentId ?? '')
  const digest = raw.startsWith('sha256:') ? raw.slice('sha256:'.length) : raw
  if (!/^[0-9a-f]{64}$/i.test(digest)) return ''
  const lower = digest.toLowerCase()
  return join(home, 'attachments', 'v1', 'objects', lower.slice(0, 2), lower)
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
    // An arguments string that will not parse tells us nothing about the asset;
    // treating it as "no asset" keeps the image out rather than letting it in.
    return ''
  }
}

/**
 * 每个会话一份，最多 perSession 张；总数也有上限，否则一个长期运行的实例
 * 会把这张表攒成无限增长的日志。
 */
export function createAgentImageLog({ file, home, perSession = 40, total = 240 }) {
  const state = { sessions: {}, assets: {}, filled: {} }
  const calls = new Map()
  let loaded = false
  // True while a backfill is replaying: records still land, but the table is
  // written to disk once at the end instead of once per image.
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
      // The asset ids go too: they exist only to attribute pixels to this run,
      // and keeping them after "clear" would let a literal reuse slip back in.
      state.assets = {}
    } else {
      delete state.sessions[sessionId]
      if (state.assets) delete state.assets[sessionId]
    }
    save()
  }

  /**
   * 订阅宿主事件。任何一环缺失（老宿主没有 session/event、事件形状变了）
   * 都只是让这张表空着，绝不影响插件其余部分。
   */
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
      // A long turn can run hundreds of calls; keep the table bounded.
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
      // Persisted on purpose: after a restart the agent may read an asset it
      // produced before the restart, and without this list that image would
      // look like someone else's and stay out of 最近生成.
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
      const path = attachmentFile(home, attachmentId)
      if (path === '' || !existsSync(path)) continue
      record(sessionId, {
        attachmentId,
        file: path,
        at,
        tool: toolSuffix(call.name),
        // The platform asset this image came from, when the call named one. It is
        // what an image slot needs: mori's prepare/run take asset ids, not files.
        // Empty for tools that hand pixels back without ever naming an asset.
        asset: argAsset,
        width: Number.isFinite(attachment.width) ? attachment.width : null,
        height: Number.isFinite(attachment.height) ? attachment.height : null,
      })
    }
  }

  function attach(ctx) {
    if (!ctx || typeof ctx.on !== 'function') return () => {}

    const dispose = ctx.on('session/event', (session, event) => {
      try {
        handleEvent(session?.header?.id, event, calls)
      } catch {
        /* observation only: a malformed event must never surface as an error */
      }
    })

    return typeof dispose === 'function' ? dispose : () => {}
  }

  /**
   * 宿主已经把每个会话的完整事件写进 `<home>/sessions/<ws>/<id>/session.v4.jsonl.zstd`。
   *
   * 为什么需要它：`session/event` 只报**此刻之后**发生的事。插件装好、或者宿主
   * 重启的那一刻，会话里已经有的那些图不在表里 —— 而用户第一眼要看的恰恰是
   * 那几张。所以首次问某会话时，从它自己的日志里补一遍。
   *
   * 日志是逐帧追加的 zstd：每行一个独立 frame，必须以 magic 切分逐帧解压
   * （整块解只得到第一帧）。只做一次，结果记在 state.filled 里。
   */
  function sessionLogFile(sessionId) {
    const root = join(home, 'sessions')
    let workspaces = []
    try {
      workspaces = readdirSync(root)
    } catch {
      return ''
    }
    for (const workspace of workspaces) {
      const candidate = join(root, workspace, sessionId, 'session.v4.jsonl.zstd')
      if (existsSync(candidate)) return candidate
    }
    return ''
  }

  function replay(sessionId) {
    const path = sessionLogFile(sessionId)
    if (path === '') return 0
    let size = 0
    try {
      size = statSync(path).size
    } catch {
      return 0
    }
    // A pathological log is not worth blocking a panel render on.
    if (size === 0 || size > BACKFILL_MAX_BYTES) return 0

    let raw
    try {
      raw = readFileSync(path)
    } catch {
      return 0
    }

    const events = []
    let offset = 0
    while (offset < raw.length) {
      let next = -1
      for (let i = offset + 4; i <= raw.length - 4; i += 1) {
        if (raw[i] === 0x28 && raw[i + 1] === 0xb5 && raw[i + 2] === 0x2f && raw[i + 3] === 0xfd) {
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
        try {
          events.push(JSON.parse(line))
        } catch {
          /* a torn tail line is normal for an append-only log */
        }
      }
      offset = end
    }
    events.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))

    const localCalls = new Map()
    const wasReplaying = replaying
    replaying = true
    try {
      for (const event of events) handleEvent(sessionId, event, localCalls)
    } finally {
      replaying = wasReplaying
    }
    save()
    return (state.sessions[sessionId] ?? []).length
  }

  /**
   * 首次问到这个会话时回填一次。异步：宿主的事件循环不该等一个 600 KB 的日志。
   */
  function ensure(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return Promise.resolve(0)
    load()
    if (state.filled?.[sessionId]) return Promise.resolve((state.sessions[sessionId] ?? []).length)
    // A conversation with no log on disk is brand new, or already gone. Either way
    // there is nothing to recover, and remembering it would only grow the table.
    if (sessionLogFile(sessionId) === '') return Promise.resolve(0)
    state.filled = state.filled ?? {}
    // Marked before the work starts: two panels opening at once must not replay twice.
    state.filled[sessionId] = true
    save()
    return new Promise((resolve) => {
      setImmediate(() => {
        let count = 0
        try {
          count = replay(sessionId)
        } catch {
          count = (state.sessions[sessionId] ?? []).length
        }
        resolve(count)
      })
    })
  }

  return { attach, read, record, clear, save, ensure }
}
