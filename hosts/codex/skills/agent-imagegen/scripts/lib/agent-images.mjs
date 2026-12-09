import { createHash } from 'node:crypto'
import { closeSync, fstatSync, mkdirSync, openSync, readSync, readdirSync, realpathSync, statSync, unlinkSync, watch, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import * as zlib from 'node:zlib'
import { GLOBAL_PROFILE } from './profiles.mjs'
import { readJson, writeJson } from './storage.mjs'

const MAX_LOG = 64 * 1024 * 1024
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const DIGEST = /^[a-f0-9]{64}$/i
const SESSION = /^[a-z0-9][a-z0-9_-]{0,159}$/i
export const isImageSession = value => typeof value === 'string' && SESSION.test(value) && value !== GLOBAL_PROFILE
const PRODUCERS = [
  'generate_image', 'image_generate', 'image_gen', 'image_action', 'run_smart_tool',
  'get_creation_run', 'start_batch', 'get_batch', 'get_job',
  'generation_submit', 'generation_result', 'generation_status',
]

export function toolSuffix(name) {
  return String(name ?? '').split('__').filter(Boolean).at(-1)?.toLowerCase() ?? ''
}

export function isImageTool(name) {
  const suffix = toolSuffix(name)
  return PRODUCERS.some(known => suffix === known || suffix.endsWith('_' + known))
}

function inside(root, target) {
  const path = relative(root, target)
  return path !== '' && path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

export function attachmentObject(file, roots) {
  if (typeof file !== 'string' || !isAbsolute(file) || file.split(/[\\/]/).includes('..')) return null
  const target = resolve(file)
  if (!DIGEST.test(basename(target))) return null
  for (const root of roots) {
    if (!inside(resolve(root), target)) continue
    try {
      const real = realpathSync(target)
      if (inside(realpathSync(root), real) && DIGEST.test(basename(real)) && statSync(real).isFile()) return real
    } catch {}
  }
  return null
}

export function imageMime(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'image/gif'
  return null
}

function assetIds(content) {
  const ids = []
  for (const block of content) {
    if (block?.type !== 'text' || typeof block.text !== 'string') continue
    for (const match of block.text.matchAll(/"assetIds"\s*:\s*(\[[^\]]*\])/g)) {
      try {
        for (const id of JSON.parse(match[1])) if (typeof id === 'string' && id) ids.push(id)
      } catch {}
    }
  }
  return ids
}

function parse(text) {
  try { return JSON.parse(text) } catch { return null }
}

function* blocks(content) {
  for (const block of content) {
    if (block?.type === 'image') yield block
    if (block?.type === 'text' && typeof block.text === 'string' && /^\s*\{/.test(block.text)) {
      // Codex can record an MCP result envelope inside a text block.
      const nested = parse(block.text)?.content
      if (Array.isArray(nested)) yield* nested.filter(item => item?.type === 'image')
    }
  }
}

export function* toolEvents(row, session) {
  if (row?.type === 'tool/call' || row?.type === 'tool/result') {
    yield row
    return
  }
  const { payload } = row ?? {}
  const item = payload?.item
  if (row?.type !== 'event_msg' || payload?.type !== 'item_completed' ||
      payload.thread_id !== session || item?.type !== 'McpToolCall' ||
      typeof item.id !== 'string' || typeof item.tool !== 'string' || item.result?.isError) return
  const time = payload.completed_at_ms ?? Date.parse(row.timestamp)
  yield { type: 'tool/call', data: { callId: item.id, name: ['mcp', item.server, item.tool].join('__'), arguments: item.arguments } }
  yield { type: 'tool/result', time, data: { message: { toolCallId: item.id, content: item.result?.content } } }
}

function logFile(home, session) {
  const active = join(home, 'sessions')
  try {
    for (const workspace of readdirSync(active, { withFileTypes: true })) {
      if (!workspace.isDirectory()) continue
      const file = join(active, workspace.name, session, 'session.v4.jsonl.zstd')
      if (attachmentLog(file, active)) return file
    }
  } catch {}
  for (const root of [active, join(home, 'archived_sessions')]) {
    let entries
    try { entries = readdirSync(root, { recursive: true, withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.startsWith('rollout-')) continue
      if (!entry.name.endsWith('-' + session + '.jsonl') && !entry.name.endsWith('_' + session + '.jsonl')) continue
      const file = join(entry.parentPath, entry.name)
      if (attachmentLog(file, root)) return file
    }
  }
  return null
}

function attachmentLog(file, root) {
  try { return inside(realpathSync(root), realpathSync(file)) && statSync(file).isFile() } catch { return false }
}

function* frames(bytes) {
  let remaining = MAX_LOG
  for (let start = bytes.indexOf(MAGIC); start >= 0;) {
    const next = bytes.indexOf(MAGIC, start + MAGIC.length)
    const end = next < 0 ? bytes.length : next
    if (!remaining) return
    try {
      const frame = zlib.zstdDecompressSync(bytes.subarray(start, end), { maxOutputLength: remaining })
      remaining -= frame.length
      yield { frame, end }
    }
    catch {}
    start = next
  }
}

export function createAgentImages({ home, data, onImage = () => {} }) {
  const hostObjects = resolve(home, 'attachments', 'v1', 'objects')
  const localObjects = resolve(data, 'agent-image-objects')
  const roots = [hostObjects, localObjects]
  const store = join(data, 'agent-images.json')
  let old
  try { old = readJson(store, {}) } catch { old = {} }
  const state = {
    sessions: Object.assign(Object.create(null), Object.fromEntries(Object.entries(old?.sessions ?? {})
      .filter(([session, rows]) => isImageSession(session) && Array.isArray(rows) && rows.length && rows.every(row => typeof row?.file === 'string')))),
    assets: Object.assign(Object.create(null), Object.fromEntries(Object.entries(old?.assets ?? {})
      .filter(([session, ids]) => isImageSession(session) && Array.isArray(ids)))),
    filled: Object.assign(Object.create(null), old?.filled),
  }
  const sources = new Map()
  let retainedObjects = new Set()
  function save() {
    writeJson(store, state)
    const retained = new Set(Object.values(state.sessions).flatMap(images => images.map(image => image.file)))
    for (const file of retainedObjects) {
      if (!retained.has(file) && attachmentObject(file, [localObjects])) {
        try { unlinkSync(file) } catch {}
      }
    }
    retainedObjects = new Set([...retained].filter(file => inside(resolve(localObjects), resolve(file))))
  }
  for (const files of Object.values(state.sessions)) {
    for (const row of files) if (inside(resolve(localObjects), resolve(row.file))) retainedObjects.add(row.file)
  }

  function trim() {
    let remaining = 240
    const ordered = Object.entries(state.sessions).sort((a, b) => b[1][0].at - a[1][0].at)
    for (const [session, images] of ordered) {
      const keep = Math.min(images.length, 40, remaining)
      if (keep > 0) state.sessions[session] = images.slice(0, keep)
      else delete state.sessions[session]
      remaining -= keep
    }
  }

  function attachment(block) {
    const meta = block.attachment
    const digest = String(meta?.attachmentId ?? '').replace(/^sha256:/, '').toLowerCase()
    if (DIGEST.test(digest)) {
      const file = attachmentObject(join(hostObjects, digest.slice(0, 2), digest), [hostObjects])
      if (file) return { attachmentId: 'sha256:' + digest, file, width: meta.width, height: meta.height, bytes: meta.bytes }
    }
    if (typeof block.data !== 'string' || block.data.length > MAX_LOG) return null
    const bytes = Buffer.from(block.data, 'base64')
    if (!imageMime(bytes)) return null
    const id = createHash('sha256').update(bytes).digest('hex')
    const file = join(localObjects, id.slice(0, 2), id)
    mkdirSync(dirname(file), { recursive: true })
    try { writeFileSync(file, bytes, { flag: 'wx' }) } catch (error) { if (error.code !== 'EEXIST') throw error }
    const checked = attachmentObject(file, [localObjects])
    if (!checked) return null
    retainedObjects.add(checked)
    return { attachmentId: 'sha256:' + id, file: checked, bytes: bytes.length }
  }

  function handle(session, event, calls) {
    if (event.type === 'tool/call' && typeof event.data?.callId === 'string') {
      calls.set(event.data.callId, event.data)
      if (calls.size > 400) calls.delete(calls.keys().next().value)
      return
    }
    if (event.type !== 'tool/result') return
    const message = event.data?.message
    const call = calls.get(message?.toolCallId)
    if (!call) return
    calls.delete(message.toolCallId)
    if (!Array.isArray(message.content)) return
    const tool = toolSuffix(call.name)
    const producer = isImageTool(call.name)
    const args = typeof call.arguments === 'string' ? parse(call.arguments) : call.arguments
    const argAsset = args?.assetId ?? args?.asset_id
    const assetId = typeof argAsset === 'string' ? argAsset : ''
    if (producer) {
      const ids = assetIds(message.content)
      if (ids.length) state.assets[session] = [...new Set([...(state.assets[session] ?? []), ...ids])].slice(-200)
    }
    const known = Boolean(assetId && state.assets[session]?.includes(assetId))
    const excluded = tool === 'read_image' || tool.endsWith('_read_canvas') ||
      tool.endsWith('_list_assets') || tool.endsWith('_import_image')
    for (const block of blocks(message.content)) {
      const claimed = !excluded && (producer || known)
      const image = claimed ? attachment(block) : null
      const rows = state.sessions[session] ?? []
      const previous = image && rows.find(row => row.attachmentId === image.attachmentId)
      onImage({ tool, assetId, known, duplicate: Boolean(previous), claimed, file: image?.file })
      if (!image) continue
      const at = Number.isFinite(event.time) ? event.time : 0
      const next = {
        ...(previous && previous.at > at ? previous : { ...image, tool, at }),
        assetId: (previous && previous.at > at ? previous.assetId || assetId : assetId || previous?.assetId) || '',
      }
      state.sessions[session] = [next, ...rows.filter(row => row !== previous)].sort((a, b) => b.at - a.at).slice(0, 40)
    }
  }

  function scan(session, source) {
    if (source.compressed && !zlib.zstdDecompressSync) return
    let fd
    try {
      if (!attachmentLog(source.file, home)) return
      fd = openSync(source.file, 'r')
      const { size, ino } = fstatSync(fd)
      const mark = state.filled[session]
      const sameFile = mark?.ino === ino && (ino !== 0 || mark.file === source.file)
      const offset = sameFile && Number.isSafeInteger(mark.offset) && mark.offset >= 0 && mark.offset <= size ? mark.offset : 0
      if (!offset) source.calls.clear()
      if (size <= offset || size - offset > MAX_LOG) return
      const bytes = Buffer.alloc(size - offset)
      const read = readSync(fd, bytes, 0, bytes.length, offset)
      const buffer = bytes.subarray(0, read)
      const lineEnd = buffer.lastIndexOf(10) + 1
      const chunks = source.compressed ? frames(buffer) : [{ frame: buffer.subarray(0, lineEnd), end: lineEnd }]
      let consumed = 0
      for (const { frame, end } of chunks) {
        for (const line of frame.toString('utf8').split('\n')) {
          for (const event of toolEvents(parse(line), session)) handle(session, event, source.calls)
        }
        consumed = end
      }
      if (!consumed) return
      state.filled[session] = { file: source.file, ino, offset: offset + consumed }
      trim()
      save()
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }

  function ensure(session) {
    if (!isImageSession(session)) return 0
    let source = sources.get(session)
    if (source?.file && !attachmentLog(source.file, home)) {
      source.watcher?.close()
      sources.delete(session)
      source = null
    }
    if (!source) {
      const file = logFile(home, session)
      if (!file) return 0
      source = { file, compressed: file.endsWith('.zstd'), calls: new Map() }
      // Codex publishes completed MCP items to the rollout as they occur.
      try { source.watcher = watch(file, { persistent: false }, () => { try { scan(session, source) } catch {} }) }
      catch {}
      source.watcher?.on('error', () => source.watcher.close())
      sources.set(session, source)
      if (sources.size > 40) {
        const oldest = sources.keys().next().value
        sources.get(oldest).watcher?.close()
        sources.delete(oldest)
      }
    } else {
      sources.delete(session)
      sources.set(session, source)
    }
    try { scan(session, source) } catch {}
    return state.sessions[session]?.length ?? 0
  }

  return {
    roots, ensure,
    read(session) {
      if (!isImageSession(session)) return []
      ensure(session)
      return (state.sessions[session] ?? []).filter(row => attachmentObject(row.file, roots))
    },
    clear(session) {
      if (session) {
        ensure(session)
        delete state.sessions[session]
        delete state.assets[session]
        sources.get(session)?.calls.clear()
      } else {
        state.sessions = Object.create(null)
        state.assets = Object.create(null)
        for (const source of sources.values()) source.calls.clear()
      }
      save()
    },
    close() { for (const source of sources.values()) source.watcher?.close() },
  }
}
