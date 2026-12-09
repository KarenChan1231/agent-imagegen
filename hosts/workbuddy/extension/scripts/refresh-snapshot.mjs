#!/usr/bin/env node
/**
 * refresh-snapshot.mjs — refresh the panel's LOCAL data snapshot in one command.
 *
 * The independent wb-extension:// window has no MCP connection on purpose.
 * Everything it shows (canvases, library styles, smart tools + their forms,
 * gallery thumbnails, style covers, model catalogs) comes from files under
 * <ext>/cache/. This script is the single entry point for rebuilding them:
 *
 *   node <skill-dir>/scripts/refresh-snapshot.mjs              # full refresh
 *   node <skill-dir>/scripts/refresh-snapshot.mjs --status     # show age only
 *   node <skill-dir>/scripts/refresh-snapshot.mjs --skip-covers --skip-gallery
 *
 * It calls ONLY read-only MCP tools (explicit allowlist below). No generation,
 * no quote, no submit, no credit spend. If a category fails, the previous
 * local data for that category is kept - never an empty list pretending to be
 * a successful refresh. After rebuilding panel-data.*, it copies the cache to
 * every installed distribution directory and prints the next UI step.
 */
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const SKILL_SCRIPTS = dirname(fileURLToPath(import.meta.url))
const SKILL_DIR = dirname(SKILL_SCRIPTS)
const WORKSPACE = resolve(process.env.ARTCLAW_WORKSPACE || process.cwd())
const CACHE = resolve(arg('--cache') || join(WORKSPACE, 'port-output', 'workbuddy-extension', 'agent-imagegen', 'cache'))
const RAW = join(CACHE, 'raw')
const THUMBS = join(CACHE, 'thumbs')
const SKIP_COVERS = process.argv.includes('--skip-covers')
const SKIP_GALLERY = process.argv.includes('--skip-gallery')
const SKIP_TOOLS = process.argv.includes('--skip-tools')
const NO_SYNC = process.argv.includes('--no-sync')
const STATUS_ONLY = process.argv.includes('--status')
const LOCALAPPDATA = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')

/**
 * The panel loads ./cache/panel-data.js relative to the extension it is
 * running from. WorkBuddy now installs under versions/<v>/resources/...; the
 * old unversioned path still exists on some machines. Copying only to the
 * unversioned path left the live panel with zero styles/tools after a refresh.
 */
function workbuddyExtensionCaches() {
  const found = []
  const ownExt = dirname(SKILL_SCRIPTS)
  if (/[\\/]resources[\\/]extensions[\\/]agent-imagegen$/i.test(ownExt.replace(/[\\/]+$/, ''))) {
    found.push(join(ownExt, 'cache'))
  }
  const versionsDir = join(LOCALAPPDATA, 'Programs', 'WorkBuddy', 'versions')
  if (existsSync(versionsDir)) {
    for (const entry of readdirSync(versionsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      found.push(join(
        versionsDir, entry.name, 'resources', 'app.asar.unpacked', 'resources',
        'extensions', 'agent-imagegen', 'cache',
      ))
    }
  }
  found.push(join(
    LOCALAPPDATA, 'Programs', 'WorkBuddy', 'resources', 'app.asar.unpacked',
    'resources', 'extensions', 'agent-imagegen', 'cache',
  ))
  return [...new Set(found.map((p) => resolve(p)))]
}

function arg(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}
function readJson(file, fallback = null) {
  try { return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch { return fallback }
}
function writeJson(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }

/* ---------- status-only: never touches the network ---------- */
if (STATUS_ONLY) {
  const pd = readJson(join(CACHE, 'panel-data.json'), null)
  if (!pd) { console.log('NO SNAPSHOT:', join(CACHE, 'panel-data.json')); process.exit(1) }
  const ageH = pd.fetchedAt ? Math.round((Date.now() - new Date(pd.fetchedAt).getTime()) / 3600000) : null
  console.log(JSON.stringify({
    fetchedAt: pd.fetchedAt || null,
    generatedAt: pd.generatedAt || null,
    ageHours: ageH,
    ageDays: ageH === null ? null : Math.floor(ageH / 24),
    counts: pd.counts || {},
    cache: CACHE,
  }, null, 2))
  process.exit(0)
}

/* ---------- credentials & endpoints (never printed) ---------- */
function mcpConfig() {
  try {
    const j = JSON.parse(readFileSync(join(homedir(), '.workbuddy', 'mcp.json'), 'utf8'))
    return j.mcpServers || {}
  } catch { return {} }
}
const servers = mcpConfig()
function client(name, envToken, serverKey, fallbackUrl) {
  const s = servers[serverKey] || {}
  const h = s.headers || {}
  const raw = String(process.env[envToken] || h.Authorization || h.authorization || '').replace(/^Bearer\s+/i, '')
  return { name, url: String(s.url || fallbackUrl), token: raw }
}
const MORI = client('mori', 'MORI_MCP_TOKEN', 'mori', 'https://morinet.chat/mcp')
const ART = client('artclaw', 'ARTCLAW_API_TOKEN', 'ArtClaw', 'https://artclaw.cc/api/external/mcp')

/* Hard allowlist: anything that can generate, quote, submit, edit or delete is absent. */
const ALLOWED = new Set([
  'mori_list_canvases', 'mori_list_library_styles', 'mori_list_smart_tools',
  'mori_get_smart_tool', 'mori_get_library_style', 'mori_list_assets',
  'mori_read_image', 'mori_read_library_image', 'mori_models',
  'models_list',
])

function parseRpc(text) {
  try { return JSON.parse(text) } catch { /* SSE below */ }
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue
    try { return JSON.parse(line.slice(5).trim()) } catch { /* next event */ }
  }
  return null
}
let seq = 1000
async function rpc(c, method, params) {
  const r = await fetch(c.url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + c.token,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: seq++, method, params }),
  })
  if (!r.ok) throw new Error(c.name + ' http ' + r.status)
  const j = parseRpc(await r.text())
  if (!j || j.error) throw new Error(c.name + ' error ' + JSON.stringify(j && j.error))
  return j.result
}
async function call(c, tool, args, tries = 4) {
  if (!ALLOWED.has(tool)) throw new Error('tool not in read-only allowlist: ' + tool)
  if (!c.token) throw new Error(c.name + ' token missing (set env or ~/.workbuddy/mcp.json)')
  let last
  for (let i = 0; i < tries; i += 1) {
    try {
      const result = await rpc(c, 'tools/call', { name: tool, arguments: args })
      const content = (result && result.content) || []
      const text = content.find((x) => x.type === 'text')
      if (text) {
        try { return JSON.parse(text.text) } catch { return { raw: String(text.text) } }
      }
      const image = content.find((x) => x.type === 'image' && x.data)
      if (image) return { __image: Buffer.from(image.data, 'base64'), mime: image.mimeType || '' }
      throw new Error('empty tool result')
    } catch (e) {
      last = e
      await sleep(/429/.test(String(e.message || e)) ? 1500 * Math.pow(2, i) : 240 * (i + 1))
    }
  }
  throw last
}
function extOf(buf, mime) {
  if (/png/i.test(mime) || buf.slice(0, 4).toString('hex') === '89504e47') return '.png'
  if (/webp/i.test(mime) || buf.slice(0, 4).toString() === 'RIFF') return '.webp'
  return '.jpg'
}
function saveImage(buf, mime, baseName) {
  const ext = extOf(buf, mime)
  const name = baseName + ext
  if (buf.length < 512) throw new Error('suspicious image: ' + buf.length + ' bytes')
  writeFileSync(join(THUMBS, name), buf)
  return './cache/thumbs/' + name
}

mkdirSync(RAW, { recursive: true })
mkdirSync(THUMBS, { recursive: true })
await rpc(MORI, 'initialize', {
  protocolVersion: '2025-06-18', capabilities: {},
  clientInfo: { name: 'artclaw-imagegen-snapshot', version: '1.0' },
})

const warnings = []
const report = {}
const oldBase = readJson(join(CACHE, 'mori-data.json'), {}) || {}
const base = Object.assign({}, oldBase)
const now = new Date().toISOString()

/* 1. canvases / styles / smart tools: each category keeps its old data on failure */
const lists = [
  ['canvasesResponse', 'mori_list_canvases', {}, 'canvases'],
  ['stylesResponse', 'mori_list_library_styles', {}, 'styles'],
  ['smartToolsResponse', 'mori_list_smart_tools', {}, 'tools'],
]
let listFailures = 0
for (const [key, tool, args, arrKey] of lists) {
  try {
    const j = await call(MORI, tool, args)
    const arr = Array.isArray(j) ? j : (j[arrKey] || [])
    if (!arr.length) throw new Error('empty ' + arrKey)
    base[key] = j
    report[arrKey] = arr.length
    console.log('OK  ', tool, '->', arr.length, arrKey)
  } catch (e) {
    listFailures += 1
    warnings.push(tool + ': ' + String(e.message || e) + ' (kept previous ' + key + ')')
    const prev = (oldBase[key] || {})[arrKey] || []
    report[arrKey] = prev.length + ' (kept)'
    console.log('WARN', tool, '->', String(e.message || e))
  }
  await sleep(140)
}
/* fetchedAt means "all three lists were really fetched just now". */
base.fetchedAt = listFailures ? (oldBase.fetchedAt || now) : now
writeJson(join(CACHE, 'mori-data.json'), base)
writeFileSync(join(CACHE, 'mori-data.js'),
  '// 由 refresh-snapshot.mjs 从只读 MCP 重拉生成，请勿手动修改\n' +
  'window.__ARTCLAW_CACHE__ = ' + JSON.stringify(base, null, 2) + ';\n', 'utf8')

/* 2. one tool card per smart tool (the full form inputs live here) */
if (!SKIP_TOOLS) {
  const oldDetails = readJson(join(RAW, 'tool-details.json'), {}) || {}
  const ids = (base.smartToolsResponse || {}).tools || []
  const details = {}
  let ok = 0, fail = 0
  for (const t of ids) {
    const id = t.id
    if (typeof id !== 'string' || !id) continue
    try {
      const d = await call(MORI, 'mori_get_smart_tool', { toolId: id })
      if (d && !d.raw) { details[id] = d; ok += 1 }
      else throw new Error('no structured detail')
    } catch (e) {
      fail += 1
      if (oldDetails[id]) details[id] = oldDetails[id]
      warnings.push('mori_get_smart_tool(' + id + '): ' + String(e.message || e) + (oldDetails[id] ? ' (kept previous card)' : ''))
    }
    await sleep(120)
  }
  /* Only write when at least one card came back: never replace a good form set with {}. */
  if (Object.keys(details).length) writeJson(join(RAW, 'tool-details.json'), details)
  else warnings.push('tool cards: all requests failed, kept previous tool-details.json')
  report.toolCardsOk = ok
  report.toolCards = Object.keys(details).length
  report.toolCardsFailed = fail
  console.log('OK   tool cards', ok, 'refreshed /', report.toolCards, 'total, failed', fail)
}

/* 3. gallery: newest asset from the 10 most recently updated canvases.
 * `mori_list_assets` returns assets in insertion order (verified against
 * `mori_read_canvas.appliedCommandIds`), so the LAST entry is the newest.
 * Each item keeps canvasId + assetId so the panel can hand a real platform
 * asset to the agent instead of a "reference-only" local thumbnail. */
const GALLERY_CANVAS_LIMIT = 10
if (!SKIP_GALLERY) {
  const oldGallery = readJson(join(RAW, 'gallery.json'), { jobs: [] }) || { jobs: [] }
  try {
    const canvases = ((base.canvasesResponse || {}).canvases || [])
      .filter((c) => c && c.id && !c.deletedAt)
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
      .slice(0, GALLERY_CANVAS_LIMIT)
    const jobs = []
    let shots = 0
    for (const c of canvases) {
      let assets = []
      try {
        const a = await call(MORI, 'mori_list_assets', { canvasId: c.id })
        assets = Array.isArray(a.assets) ? a.assets : []
      } catch (e) {
        warnings.push('mori_list_assets(' + c.id + '): ' + String(e.message || e))
        await sleep(120)
        continue
      }
      if (!assets.length) continue
      const newest = assets[assets.length - 1]
      const short = String(newest.id).slice(0, 8)
      const items = []
      try {
        const img = await call(MORI, 'mori_read_image', { canvasId: c.id, assetId: newest.id, mode: 'preview' })
        if (!img.__image) throw new Error('no image block')
        const file = saveImage(img.__image, img.mime, 'asset-' + short)
        items.push({
          index: 0, file, name: String(newest.name || newest.id).slice(0, 120),
          canvasId: c.id, assetId: String(newest.id),
        })
        shots += 1
      } catch (e) {
        warnings.push('mori_read_image(' + short + '): ' + String(e.message || e))
      }
      if (items.length) jobs.push({
        jobId: 'canvas-' + String(c.id).slice(0, 8),
        prompt: '画布资产快照 · ' + String(c.name || c.id.slice(0, 8)),
        canvasId: c.id, canvasName: String(c.name || c.id.slice(0, 8)),
        updatedAt: c.updatedAt || c.createdAt || '',
        status: 'done', count: 1, createdAt: c.updatedAt || c.createdAt || now, items,
      })
      await sleep(120)
    }
    if (!jobs.length) throw new Error('no gallery thumbnails fetched')
    writeJson(join(RAW, 'gallery.json'), {
      _note: '最近 10 个画布各取最新 1 张资产：mori_list_assets 末项 + mori_read_image(preview)。条目带 canvasId/assetId，交接给 agent 可作为平台资产使用；缩略图落盘到 cache/thumbs/。本地快照，不实时连 MCP。',
      generatedAt: now, jobs,
    })
    report.galleryJobs = jobs.length
    report.galleryThumbs = shots
    console.log('OK   gallery', jobs.length, 'canvases /', shots, 'newest-asset thumbnails')
  } catch (e) {
    warnings.push('gallery: ' + String(e.message || e) + ' (kept previous gallery.json)')
    report.galleryJobs = (oldGallery.jobs || []).length + ' (kept)'
    console.log('WARN gallery ->', String(e.message || e))
  }
}

/* 4. style covers: real <=1024px previews, resumed (only new/missing styles) */
if (!SKIP_COVERS) {
  const oldCovers = readJson(join(RAW, 'style-covers.json'), { covers: {} }) || {}
  const covers = Object.assign({}, oldCovers.covers || {})
  const styles = ((base.stylesResponse || {}).styles || [])
  let ok = 0, skipped = 0, fail = 0
  for (const st of styles) {
    const sid = st.id
    if (typeof sid !== 'string' || !sid) continue
    const short = sid.slice(0, 8)
    const cur = covers[sid]
    if (cur && cur.preview && cur.file && existsSync(join(CACHE, '..', String(cur.file).replace(/^\.\//, '')))) {
      skipped += 1
      continue
    }
    try {
      const d = await call(MORI, 'mori_get_library_style', { styleId: sid })
      const assetId = d.coverAssetId || (d.referenceIds || [])[0] || ''
      if (!assetId) throw new Error('no coverAssetId')
      const img = await call(MORI, 'mori_read_library_image', { assetId, mode: 'preview' })
      if (!img.__image) throw new Error('no image block')
      const file = saveImage(img.__image, img.mime, 'style-' + short)
      covers[sid] = { file, assetId, name: st.name || '', bytes: img.__image.length, preview: true }
      ok += 1
    } catch (e) {
      fail += 1
      warnings.push('style cover ' + short + ': ' + String(e.message || e))
    }
    await sleep(120)
  }
  /* Drop covers for styles that no longer exist, so the count never lies. */
  const live = new Set(styles.map((x) => x.id).filter(Boolean))
  const finalCovers = {}
  for (const [k, v] of Object.entries(covers)) if (live.has(k)) finalCovers[k] = v
  writeJson(join(RAW, 'style-covers.json'), {
    _note: '由 mori_get_library_style(coverAssetId) + mori_read_library_image(mode=preview) 生成本地小封面快照；面板启动只读本文件，不实时连 MCP。',
    generatedAt: now, total: styles.length, covered: Object.keys(finalCovers).length, covers: finalCovers,
  })
  report.styleCovers = Object.keys(finalCovers).length
  report.styleCoversNew = ok
  report.styleCoversSkipped = skipped
  report.styleCoversFailed = fail
  console.log('OK   style covers', report.styleCovers, '/', styles.length, '| new', ok, 'resumed', skipped, 'failed', fail)
}

/* 5. model catalogs (informational; never used to auto-generate) */
try {
  const art = await call(ART, 'models_list', {})
  const mori = await call(MORI, 'mori_models', {})
  writeJson(join(RAW, 'models.json'), {
    _note: '只读模型目录快照，供面板说明与排查使用；价目表仍来自 state.mjs 的本地静态定价。',
    generatedAt: now,
    artclaw: (art.models || []).map((m) => ({ id: m.id, name: m.name, modes: m.modes || [] })),
    mori: (mori.models || []).map((m) => ({ id: m.id, name: m.name, aspects: m.aspects || [], resolutions: m.resolutions || [] })),
  })
  report.models = { artclaw: (art.models || []).length, mori: (mori.models || []).length }
  console.log('OK   model catalogs', JSON.stringify(report.models))
} catch (e) {
  warnings.push('model catalogs: ' + String(e.message || e))
  console.log('WARN model catalogs ->', String(e.message || e))
}

/* live.json is written by the Agent when a job is actually running; dirs.json is
   static local config. Neither is touched here. */

/* 6. aggregate into panel-data.js / .json */
/* Prefer the builder sitting next to this cache: it is the one that knows about
   every field in these raw files. A stale copy under scripts/ would silently
   drop newer sections (e.g. styleCovers), so never pick it first. */
const builderCandidates = [
  join(dirname(CACHE), 'build-panel-data.mjs'),
  join(SKILL_SCRIPTS, 'build-panel-data.mjs'),
  join(WORKSPACE, 'port-output', 'workbuddy-extension', 'agent-imagegen', 'build-panel-data.mjs'),
]
const builder = builderCandidates.find((p) => existsSync(p))
if (!builder) { console.error('FAIL build-panel-data.mjs not found'); process.exit(1) }
console.log('builder :', builder)
const built = spawnSync(process.execPath, [builder, '--cache', CACHE], { stdio: 'inherit' })
if (built.status !== 0) {
  console.error('FAIL build-panel-data.mjs exited', built.status)
  process.exit(1)
}
/* Guard against a builder copy that silently drops newer raw sections. */
const builtPd = readJson(join(CACHE, 'panel-data.json'), {}) || {}
const expectCovers = Object.keys((readJson(join(RAW, 'style-covers.json'), {}) || {}).covers || {}).length
const expectCards = Object.keys(readJson(join(RAW, 'tool-details.json'), {}) || {}).length
const gotCovers = Object.keys(builtPd.styleCovers || {}).length
const gotCards = Object.keys(builtPd.toolDetails || {}).length
if (expectCovers && gotCovers < expectCovers) {
  console.error('FAIL builder dropped styleCovers: expected', expectCovers, 'got', gotCovers, '->', builder)
  process.exit(1)
}
if (expectCards && gotCards < expectCards) {
  console.error('FAIL builder dropped toolDetails: expected', expectCards, 'got', gotCards, '->', builder)
  process.exit(1)
}

/* 7. copy the fresh cache to every installed distribution */
function syncTo(target) {
  if (resolve(target) === resolve(CACHE)) return
  if (!existsSync(dirname(target))) return
  mkdirSync(join(target, 'raw'), { recursive: true })
  mkdirSync(join(target, 'thumbs'), { recursive: true })
  for (const f of ['panel-data.js', 'panel-data.json', 'mori-data.js', 'mori-data.json']) {
    const src = join(CACHE, f)
    if (existsSync(src)) copyFileSync(src, join(target, f))
  }
  for (const sub of ['raw', 'thumbs']) {
    for (const f of readdirSync(join(CACHE, sub))) {
      const p = join(CACHE, sub, f)
      if (statSync(p).isFile()) copyFileSync(p, join(target, sub, f))
    }
  }
}
const targets = [
  join(WORKSPACE, '.workbuddy', 'skills', 'agent-imagegen', 'assets', 'cache'),
  join(homedir(), '.workbuddy', 'skills', 'agent-imagegen', 'assets', 'cache'),
  ...workbuddyExtensionCaches(),
]
if (!NO_SYNC) {
  for (const t of targets) {
    try { syncTo(t); console.log('SYNC', t) } catch (e) { warnings.push('sync ' + t + ': ' + String(e.message || e)) }
  }
}

console.log('\n=== snapshot refreshed ===')
console.log('fetchedAt:', base.fetchedAt)
console.log('summary  :', JSON.stringify(report))
if (warnings.length) {
  console.log('warnings :', warnings.length)
  warnings.slice(0, 12).forEach((w) => console.log('  -', w))
  if (warnings.length > 12) console.log('  ... and', warnings.length - 12, 'more')
}
console.log('next     : 面板「刷新快照」按钮会自动重载；命令行跑完请点「重新载入本地快照」或重开面板。面板本身不实时连 MCP。')
/* Individual cover/tool-card failures are reported but are not a failed refresh,
   because their previous data is kept. Only a failed core list is critical. */
process.exit(listFailures ? 1 : 0)
