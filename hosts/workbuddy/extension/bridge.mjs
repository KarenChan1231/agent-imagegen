/**
 * agent-imagegen parameter bridge + local snapshot refresher.
 *
 * The floating panel runs inside a wb-extension:// window and cannot write to
 * the workspace or spawn processes directly. This loopback-only HTTP service
 * receives panel patches and persists them to agent-imagegen/panel-state.json,
 * which the agent reads through effective.mjs before every generation run.
 *
 * It also gives the panel a real "refresh snapshot" button: POST /refresh spawns
 * the fixed, read-only refresh-snapshot.mjs in a child node process and streams
 * progress through GET /refresh/status. No arbitrary command or path is accepted.
 *
 * Start from the workspace root:
 *   node <skill-dir>/scripts/bridge.mjs
 * Optional env: ARTCLAW_WORKSPACE, ARTCLAW_BRIDGE_PORT (default 17823).
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { clampStyleIds } from './lib/styles.mjs'
import { createStyleCatalog } from './lib/styles.mjs'
import { createUpdater, failureMessage, resolveInstallLayout, compareVersions } from './lib/update.mjs'
import { buildGallery, clearGallery, readSession, resolveDropImage } from './lib/gallery.mjs'
import { createImageStore, workbuddyHome } from './lib/image-store.mjs'
import { isAttachmentObject, sniffMedia } from './lib/agent-images.mjs'

const PORT = Number(process.env.ARTCLAW_BRIDGE_PORT || 17823)
const HOST = '127.0.0.1'
const TOKEN = 'artclaw-imagegen-bridge-v1'
const MAX_BODY = 16 * 1024
/** A local reference image can be up to 8 MiB of raw bytes (mori_import_image limit). */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_UPLOAD_BODY = 12 * 1024 * 1024
const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
/** The one and only script the refresh endpoint may launch. Never user-supplied. */
// Accept both layouts: this pack ships refresh-snapshot.mjs under scripts/,
// while older installs had it next to bridge.mjs. Checking only one location
// used to make the panel's refresh button report a missing script.
const REFRESH_SCRIPT = [
  join(SCRIPT_DIR, 'refresh-snapshot.mjs'),
  join(SCRIPT_DIR, 'scripts', 'refresh-snapshot.mjs'),
].find((p) => existsSync(p)) || join(SCRIPT_DIR, 'refresh-snapshot.mjs')
const REFRESH_TIMEOUT_MS = 5 * 60 * 1000
/** Only these skip flags may be forwarded; every other request field is ignored. */
const REFRESH_SKIP_FLAGS = {
  covers: '--skip-covers',
  gallery: '--skip-gallery',
  tools: '--skip-tools',
}
let refreshJob = null

/** Only these keys may cross the bridge. Everything else is discarded. */
const PATCH_KEYS = [
  'platform', 'policy', 'model', 'ratio', 'resolution', 'mode', 'quality',
  'count', 'maxEstimatedCost', 'canvasId', 'canvasName', 'libraryStyleIds',
  'saveDir',
]

function resolveWorkspace() {
  if (process.env.ARTCLAW_WORKSPACE) return resolve(process.env.ARTCLAW_WORKSPACE)
  let dir = SCRIPT_DIR
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(join(dir, '.workbuddy'))) return dir
    const up = dirname(dir)
    if (up === dir) break
    dir = up
  }
  return process.cwd()
}

const WORKSPACE = resolveWorkspace()
const OUT_DIR = join(WORKSPACE, 'agent-imagegen')
const OUT_FILE = join(OUT_DIR, 'panel-state.json')
const UPLOAD_DIR = join(OUT_DIR, 'uploads')
/**
 * At runtime bridge.mjs lives in the installed extension directory, whose
 * parent is the extensions/ container -- not the pack root. Resolve the real
 * extension + user-skill targets before creating the updater.
 */
const LAYOUT = resolveInstallLayout(SCRIPT_DIR)
const INSTALL_ROOT = LAYOUT.extensionRoot
const updater = createUpdater({
  installRoot: INSTALL_ROOT,
  extraRoots: existsSync(LAYOUT.skillRoot) ? [LAYOUT.skillRoot] : [],
})
/** 会话产出图：实时 hook 事件 + 首次日志回填，与 jobs 表分开存。 */
const imageStore = createImageStore({ workspace: WORKSPACE })
/** Version of the code this bridge process actually loaded, captured at boot. */
const BRIDGE_VERSION = updater.installedVersion()
let catalog = null
/** Lazily create the cache directory: an unwritable workspace must not take the bridge down. */
function styleCatalog() {
  if (!catalog) catalog = createStyleCatalog({ root: WORKSPACE })
  return catalog
}

function readCurrent() {
  try {
    return JSON.parse(readFileSync(OUT_FILE, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

function writeCurrent(value) {
  mkdirSync(OUT_DIR, { recursive: true })
  const tmp = `${OUT_FILE}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  renameSync(tmp, OUT_FILE)
}

function cleanPatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const patch = {}
  for (const key of PATCH_KEYS) {
    if (!Object.hasOwn(input, key)) continue
    const value = input[key]
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      patch[key] = value
    } else if (Array.isArray(value)) {
      const strings = value.filter((v) => typeof v === 'string')
      // A historical multi-selection collapses to the first id at write time too.
      patch[key] = key === 'libraryStyleIds' ? clampStyleIds(strings) : strings.slice(0, 8)
    }
  }
  return Object.keys(patch).length ? patch : null
}

/* ---------- read-only snapshot refresh ----------
 * The panel cannot reach MCP itself. It asks this bridge, which launches the
 * fixed script that reads ~/.workbuddy/mcp.json and calls only allowlisted
 * read-only tools. A failed category keeps its previous cache in that script.
 */
function refreshView() {
  if (!refreshJob) return null
  const j = refreshJob
  return {
    id: j.id,
    running: j.running,
    startedAt: j.startedAt,
    finishedAt: j.finishedAt,
    exitCode: j.exitCode,
    error: j.error,
    warnings: j.warnings,
    fetchedAt: j.fetchedAt,
    summary: j.summary,
    log: j.log.slice(-40),
    logLines: j.log.length,
  }
}

function startRefresh(skip) {
  if (refreshJob && refreshJob.running) {
    return { ok: true, alreadyRunning: true, id: refreshJob.id, job: refreshView() }
  }
  if (!existsSync(REFRESH_SCRIPT)) {
    return { ok: false, status: 500, reason: 'refresh-snapshot.mjs not found next to bridge.mjs' }
  }
  const flags = []
  for (const key of Array.isArray(skip) ? skip : []) {
    if (Object.hasOwn(REFRESH_SKIP_FLAGS, key)) flags.push(REFRESH_SKIP_FLAGS[key])
  }
  const id = 'r' + Date.now().toString(36)
  const job = {
    id, running: true, startedAt: new Date().toISOString(), finishedAt: null,
    exitCode: null, error: null, warnings: 0, fetchedAt: null, summary: null, log: [],
  }
  refreshJob = job

  let buf = ''
  const addLine = (line) => {
    const text = line.trim()
    if (!text) return
    job.log.push(text.slice(0, 300))
    if (job.log.length > 240) job.log.shift()
    if (/^summary\s*:/.test(text)) {
      try { job.summary = JSON.parse(text.slice(text.indexOf(':') + 1).trim()) } catch { /* keep null */ }
    } else if (/^fetchedAt\s*:/.test(text)) {
      job.fetchedAt = text.slice(text.indexOf(':') + 1).trim()
    } else if (/^warnings\s*:/.test(text)) {
      const n = Number(text.slice(text.indexOf(':') + 1).trim())
      job.warnings = Number.isFinite(n) ? n : 0
    }
  }
  const onChunk = (chunk) => {
    buf += chunk.toString('utf8')
    const lines = buf.split(/\r?\n/)
    buf = lines.pop() || ''
    for (const line of lines) addLine(line)
  }

  let child
  try {
    child = spawn(process.execPath, [REFRESH_SCRIPT, ...flags], {
      cwd: WORKSPACE,
      env: { ...process.env, ARTCLAW_WORKSPACE: WORKSPACE },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    job.running = false
    job.finishedAt = new Date().toISOString()
    job.error = String(error?.message || error)
    return { ok: false, status: 500, reason: job.error, job: refreshView() }
  }

  const killer = setTimeout(() => {
    job.error = '刷新超过 5 分钟，已中止；旧快照保持不变'
    try { child.kill() } catch { /* already gone */ }
  }, REFRESH_TIMEOUT_MS)
  child.stdout.on('data', onChunk)
  child.stderr.on('data', onChunk)
  child.on('error', (error) => {
    job.error = String(error?.message || error)
    job.running = false
    job.finishedAt = new Date().toISOString()
    clearTimeout(killer)
  })
  child.on('close', (code) => {
    if (buf.trim()) addLine(buf)
    buf = ''
    clearTimeout(killer)
    job.running = false
    job.finishedAt = new Date().toISOString()
    job.exitCode = code
    if (code !== 0 && !job.error) {
      job.error = `刷新脚本返回非 0（${code}）；核心列表失败时旧数据会被保留，详见日志`
    }
    console.log(`[artclaw-bridge] refresh ${id} exit ${code} warnings ${job.warnings}`)
  })
  return { ok: true, started: true, id, flags, job: refreshView() }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-ArtClaw-Token',
  'Access-Control-Max-Age': '600',
  'Cache-Control': 'no-store',
}

function send(res, status, body, extra = {}) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    ...CORS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...extra,
  })
  res.end(payload)
}

/** Read a size-limited JSON body without letting an oversized request exhaust memory. */
function readBody(req, res, limit, done) {
  let raw = ''
  let rejected = false
  req.on('data', (chunk) => {
    if (rejected) return
    raw += chunk
    if (raw.length > limit) {
      rejected = true
      send(res, 413, { ok: false, reason: 'payload too large' })
      req.destroy()
    }
  })
  req.on('end', () => { if (!rejected) done(raw) })
}

function validImage(kind, buf) {
  if (kind === 'png') return buf.length > 8 && buf.slice(0, 4).toString('hex') === '89504e47'
  if (kind === 'jpeg') return buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8
  return buf.length > 12 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP'
}

/** Persist a panel-uploaded local image so the agent can read it on the next run. */
function saveUpload(parsed) {
  const match = DATA_URL_RE.exec(String(parsed?.dataUrl || ''))
  if (!match) return { error: 'expected a data:image/(png|jpeg|webp);base64,... value', status: 400 }
  const buf = Buffer.from(match[2], 'base64')
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) return { error: 'image must be 1 byte .. 8 MiB', status: 413 }
  if (!validImage(match[1], buf)) return { error: 'bytes do not match the declared image type', status: 400 }
  const name = String(parsed?.name || 'upload.png')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'upload.png'
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1]
  const file = join(UPLOAD_DIR, `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${ext}`)
  mkdirSync(UPLOAD_DIR, { recursive: true })
  writeFileSync(file, buf)
  return {
    ok: true,
    name,
    file: relative(WORKSPACE, file).split(sep).join('/'),
    bytes: buf.length,
    mime: `image/${match[1]}`,
  }
}

const server = createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS)
    res.end()
    return
  }

  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`)

  if (req.method === 'GET' && url.pathname === '/ping') {
    const current = readCurrent()
    send(res, 200, {
      ok: true,
      service: 'artclaw-imagegen-bridge',
      workspace: WORKSPACE,
      stateFile: OUT_FILE,
      updatedAtMs: current?.updatedAtMs ?? null,
      capabilities: ['state', 'upload', 'uploads', 'refresh', 'styles', 'update', 'gallery', 'agent-images', 'assets'],
      update: { version: BRIDGE_VERSION, current: updater.installedVersion(), root: INSTALL_ROOT },
      refreshScript: existsSync(REFRESH_SCRIPT),
    })
    return
  }

  if (req.method === 'GET' && url.pathname === '/refresh/status') {
    send(res, 200, { ok: true, job: refreshView() })
    return
  }

  if (req.method === 'POST' && url.pathname === '/refresh') {
    if (req.headers['x-artclaw-token'] !== TOKEN) {
      send(res, 401, { ok: false, reason: 'bad token' })
      return
    }
    readBody(req, res, MAX_BODY, (raw) => {
      let skip = []
      try {
        const parsed = JSON.parse(raw || '{}')
        skip = Array.isArray(parsed.skip) ? parsed.skip : []
      } catch { /* default: full refresh */ }
      const out = startRefresh(skip)
      send(res, out.ok ? 200 : (out.status || 500), out)
    })
    return
  }

  if (req.method === 'GET' && url.pathname === '/state') {
    send(res, 200, readCurrent() || { ok: false, reason: 'no panel state yet' })
    return
  }

  if (req.method === 'POST' && url.pathname === '/state') {
    if (req.headers['x-artclaw-token'] !== TOKEN) {
      send(res, 401, { ok: false, reason: 'bad token' })
      return
    }
    readBody(req, res, MAX_BODY, (raw) => {
      let parsed
      try {
        parsed = JSON.parse(raw || '{}')
      } catch {
        send(res, 400, { ok: false, reason: 'invalid json' })
        return
      }
      const patch = cleanPatch(parsed.patch ?? parsed)
      if (!patch) {
        send(res, 400, { ok: false, reason: 'no usable panel fields' })
        return
      }
      const now = Date.now()
      const value = {
        source: 'artclaw-imagegen-panel',
        updatedAt: new Date(now).toISOString(),
        updatedAtMs: now,
        patch,
      }
      try {
        writeCurrent(value)
        send(res, 200, { ok: true, updatedAtMs: now, stateFile: OUT_FILE })
      } catch (error) {
        send(res, 500, { ok: false, reason: String(error?.message || error) })
      }
    })
    return
  }

  if (req.method === 'POST' && url.pathname === '/upload') {
    if (req.headers['x-artclaw-token'] !== TOKEN) {
      send(res, 401, { ok: false, reason: 'bad token' })
      return
    }
    readBody(req, res, MAX_UPLOAD_BODY, (raw) => {
      let parsed
      try {
        parsed = JSON.parse(raw || '{}')
      } catch {
        send(res, 400, { ok: false, reason: 'invalid json' })
        return
      }
      try {
        const saved = saveUpload(parsed)
        send(res, saved.error ? saved.status : 200, saved)
      } catch (error) {
        send(res, 500, { ok: false, reason: String(error?.message || error) })
      }
    })
    return
  }

  if (req.method === 'GET' && url.pathname === '/uploads') {
    const files = existsSync(UPLOAD_DIR)
      ? readdirSync(UPLOAD_DIR).filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
          .map((f) => ({ file: `agent-imagegen/uploads/${f}`, bytes: statSync(join(UPLOAD_DIR, f)).size }))
      : []
    send(res, 200, { ok: true, files })
    return
  }

  /* ---------- session-scoped generation gallery ----------
   * The hook records the current session_id in agent-imagegen/session.json;
   * pending/*.json drops are scoped to it. No session marker => empty gallery,
   * never another conversation's images. Image bytes are served only through
   * an opaque drop token belonging to this same session.
   */
  if (req.method === 'GET' && url.pathname === '/gallery') {
    const sessionId = readSession(WORKSPACE)
    imageStore.drain()
    const result = buildGallery({ workspace: WORKSPACE, sessionId, panelState: readCurrent() })
    const answer = imageStore.ensure(sessionId)
      .then(() => {
        const images = sessionId ? imageStore.read(sessionId) : []
        send(res, 200, {
          ...result,
          images: images.map((row, i) => ({
            attachmentId: row.attachmentId,
            index: i + 1,
            tool: row.tool || '',
            asset: row.asset || '',
            file: '/agent-image?f=' + encodeURIComponent(row.file),
            at: row.at,
            width: row.width ?? null,
            height: row.height ?? null,
          })),
        })
      })
      .catch(() => send(res, 200, { ...result, images: [] }))
    void answer
    return
  }

  /* 智能工具图槽：本会话 agent 产出的图（带 assetId）优先，画布次之，都没有给空。 */
  if (req.method === 'GET' && url.pathname === '/assets') {
    const sessionId = readSession(WORKSPACE)
    const canvasId = String(url.searchParams.get('canvasId') || '')
    imageStore.drain()
    const finish = () => {
      const rows = sessionId
        ? imageStore.read(sessionId).filter((row) => typeof row.asset === 'string' && row.asset !== '').slice(0, 10)
        : []
      if (rows.length) {
        send(res, 200, {
          ok: true,
          value: {
            ok: true,
            source: 'session',
            total: rows.length,
            truncated: false,
            assets: rows.map((row) => ({
              id: row.asset,
              name: row.tool || '',
              url: '',
              thumbnail: '/agent-image?f=' + encodeURIComponent(row.file),
            })),
          },
        })
        return
      }
      if (!canvasId) {
        send(res, 200, { ok: true, value: { ok: true, source: 'none', assets: [], total: 0, truncated: false } })
        return
      }
      // Canvas fallback is served by the local snapshot the panel already has;
      // tell it to use that path instead of inventing assets here.
      send(res, 200, { ok: true, value: { ok: true, source: 'canvas', assets: [], total: 0, truncated: false } })
    }
    imageStore.ensure(sessionId).then(finish).catch(finish)
    return
  }

  /** 清空「最近生成」：插件 jobs 与会话产出图两边一起清。 */
  if (req.method === 'POST' && url.pathname === '/gallery/clear') {
    if (req.headers['x-artclaw-token'] !== TOKEN) {
      send(res, 401, { ok: false, reason: 'bad token' })
      return
    }
    const sessionId = readSession(WORKSPACE)
    const removed = clearGallery({ workspace: WORKSPACE, sessionId, panelState: readCurrent() })
    imageStore.clear(sessionId)
    send(res, 200, { ok: true, removed, jobs: [], images: [] })
    return
  }

  /**
   * 会话产出图不是画廊投递，走独立的第二条合法来源：本宿主 blobs 根内的
   * 64hex 对象。魔数判类型，不放开任何目录。
   */
  if (req.method === 'GET' && url.pathname === '/agent-image') {
    const file = url.searchParams.get('f') || ''
    const ok = isAttachmentObject(file, workbuddyHome())
    if (!ok || !existsSync(file)) {
      send(res, 403, { ok: false, reason: 'image outside allowed object root' })
      return
    }
    const mime = sniffMedia(file)
    if (!mime) {
      send(res, 415, { ok: false, reason: 'not a supported image' })
      return
    }
    const bytes = readFileSync(file)
    res.writeHead(200, {
      ...CORS,
      'Content-Type': mime,
      'Content-Length': bytes.length,
      'Cache-Control': 'public, max-age=60',
    })
    res.end(bytes)
    return
  }

  if (req.method === 'GET' && url.pathname === '/gallery/image') {
    const sessionId = readSession(WORKSPACE)
    const hit = resolveDropImage({
      workspace: WORKSPACE,
      sessionId,
      panelState: readCurrent(),
      drop: url.searchParams.get('drop') || '',
    })
    if (!hit.ok) {
      send(res, hit.status || 400, { ok: false, reason: hit.reason })
      return
    }
    res.writeHead(200, {
      ...CORS,
      'Content-Type': hit.mime,
      'Content-Length': hit.bytes.length,
      'X-ArtClaw-Gallery-Job': String(hit.jobId || ''),
      'Cache-Control': 'public, max-age=60',
    })
    res.end(hit.bytes)
    return
  }

  /* ---------- aesthetic style covers: on demand, disk-cached ----------
   * The catalogue has no cover field. A thumbnail is two MCP hops, so the
   * panel asks only when the user hovers a row, and this endpoint caches the
   * bytes on disk. Warming all 77 would be 154 calls on the first open.
   */
  if (req.method === 'GET' && url.pathname === '/styles/cover') {
    const styleId = String(url.searchParams.get('styleId') || '')
    styleCatalog().cover(styleId).then((hit) => {
      if (!hit.ok) {
        send(res, 404, { ok: false, reason: hit.reason, detail: hit.detail || '' })
        return
      }
      res.writeHead(200, {
        ...CORS,
        'Content-Type': hit.mime,
        'Content-Length': hit.bytes.length,
        'X-ArtClaw-Cover-Source': hit.source,
        'Cache-Control': 'public, max-age=300',
      })
      res.end(hit.bytes)
    }).catch((error) => send(res, 500, { ok: false, reason: 'cover', detail: String(error?.message || error) }))
    return
  }

  /* ---------- self update ---------- */
  if (req.method === 'GET' && url.pathname === '/update/status') {
    let last = null
    try {
      last = JSON.parse(readFileSync(updater.resultFile, 'utf8').replace(/^\uFEFF/, ''))
    } catch { /* no update attempted yet */ }
    const current = updater.installedVersion()
    send(res, 200, {
      ok: true,
      current,
      running: BRIDGE_VERSION,
      restartNeeded: compareVersions(current, BRIDGE_VERSION) > 0,
      last,
    })
    return
  }

  if (req.method === 'POST' && (url.pathname === '/update/check' || url.pathname === '/update/apply')) {
    if (req.headers['x-artclaw-token'] !== TOKEN) {
      send(res, 401, { ok: false, reason: 'bad token' })
      return
    }
    const action = url.pathname.endsWith('/check') ? 'check' : 'apply'
    updater[action]().then((result) => {
      send(res, 200, {
        ...result,
        current: result.current || updater.installedVersion(),
        message: failureMessage(result),
      })
    }).catch((error) => {
      const failed = { ok: false, current: updater.installedVersion(), reason: 'exception', detail: String(error?.message || error) }
      send(res, 200, { ...failed, message: failureMessage(failed) })
    })
    return
  }

  send(res, 404, { ok: false, reason: 'not found' })
})

server.on('error', (error) => {
  if (error?.code === 'EADDRINUSE') {
    console.error(`[artclaw-bridge] port ${PORT} already in use; bridge may already be running`)
  } else {
    console.error('[artclaw-bridge] failed:', error?.message || error)
  }
  process.exitCode = 1
})

server.listen(PORT, HOST, () => {
  console.log(`[artclaw-bridge] listening on http://${HOST}:${PORT}`)
  console.log(`[artclaw-bridge] workspace: ${WORKSPACE}`)
  console.log(`[artclaw-bridge] state file: ${OUT_FILE}`)
  console.log(`[artclaw-bridge] refresh script: ${REFRESH_SCRIPT} (${existsSync(REFRESH_SCRIPT) ? 'found' : 'MISSING'})`)
})
