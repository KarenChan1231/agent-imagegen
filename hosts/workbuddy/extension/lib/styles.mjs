/**
 * Aesthetic style catalogue for the WorkBuddy host.
 *
 * Platform facts (measured, not guessed):
 *  - mori_list_library_styles returns 77 rows with id / name / description /
 *    version / status / scope / referenceCount. There is NO cover and NO asset id.
 *  - A thumbnail costs two more calls: mori_get_library_style {styleId} gives
 *    coverAssetId (fallback referenceIds[0]), then mori_read_library_image
 *    {assetId} returns <=1024px bytes. Warming all 77 up front is 154 calls and
 *    freezes the dropdown, so covers are fetched on demand and cached on disk.
 *  - The wire accepts up to 3 libraryStyleIds, but the product allows exactly
 *    one: two looks fight each other and the web app is single-select too.
 *
 * Nothing here writes to the user's library. mori_extract_style and
 * mori_style_action are deliberately absent from the allowlist: the former
 * spends points on an async analysis, the latter writes into the account's
 * library, and the platform has no delete_style.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const LIBRARY_STYLE_LIMIT = 1
export const STYLE_TTL_MS = 5 * 60 * 1000
export const STYLE_MAX_COVER_BYTES = 4 * 1024 * 1024

/** Hard allowlist. Anything that creates, edits or deletes is absent. */
export const STYLE_READ_ONLY_TOOLS = new Set([
  'mori_list_library_styles',
  'mori_get_library_style',
  'mori_read_library_image',
])

/**
 * Collapse any historical multi-selection to the first usable id at read time.
 * Old clients (and other hosts sharing the state file) may have written 2 or 3.
 * Never let that reach the prompt or a paid generation call.
 */
export function clampStyleIds(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const out = []
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const id = raw.trim().slice(0, 120)
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= LIBRARY_STYLE_LIMIT) break
  }
  return out
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

function writeJsonAtomic(file, value) {
  const tmp = file + '.tmp'
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  renameSync(tmp, file)
}

function mcpConfig() {
  try {
    const j = JSON.parse(readFileSync(join(homedir(), '.workbuddy', 'mcp.json'), 'utf8'))
    return j.mcpServers || {}
  } catch {
    return {}
  }
}

const servers = mcpConfig()
const mori = servers.mori || {}
const moriHeaders = mori.headers || {}
const MORI_URL = String(mori.url || 'https://morinet.chat/mcp')
const MORI_TOKEN = String(
  process.env.MORI_MCP_TOKEN || moriHeaders.Authorization || moriHeaders.authorization || '',
).replace(/^Bearer\s+/i, '')

function parseRpc(text) {
  try {
    return JSON.parse(text)
  } catch {
    /* SSE frames below */
  }
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue
    try {
      return JSON.parse(line.slice(5).trim())
    } catch {
      /* next event */
    }
  }
  return null
}

let seq = 4000

/** One JSON-RPC tools/call. No initialize needed; the reply may be SSE. */
async function rpc(method, params) {
  const r = await fetch(MORI_URL, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + MORI_TOKEN,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: seq++, method, params }),
    signal: AbortSignal.timeout(20_000),
  })
  if (!r.ok) throw new Error('mori http-' + r.status)
  const j = parseRpc(await r.text())
  if (!j || j.error) throw new Error('mori error ' + JSON.stringify(j && j.error))
  return j.result
}

async function defaultCall(tool, args) {
  if (!STYLE_READ_ONLY_TOOLS.has(tool)) throw new Error('tool not in read-only allowlist: ' + tool)
  if (!MORI_TOKEN) throw new Error('mori token missing (set MORI_MCP_TOKEN or ~/.workbuddy/mcp.json)')
  const result = await rpc('tools/call', { name: tool, arguments: args })
  const content = (result && result.content) || []
  const text = content.find((x) => x && x.type === 'text')
  if (text) {
    try {
      return JSON.parse(text.text)
    } catch {
      return { raw: String(text.text) }
    }
  }
  const image = content.find((x) => x && x.type === 'image' && x.data)
  if (image) {
    return { __image: Buffer.from(image.data, 'base64'), mime: image.mimeType || 'image/jpeg' }
  }
  throw new Error('empty tool result')
}

function cacheKey(styleId) {
  return createHash('sha256').update(styleId).digest('hex').slice(0, 24)
}

/**
 * @param {{root: string, call?: Function, ttlMs?: number}} options
 *   root   - workspace root; caches live in <root>/artclaw-imagegen/style-cache/
 *   call   - (tool, args) => value, injectable so tests never touch the network
 */
export function createStyleCatalog({ root, call = defaultCall, ttlMs = STYLE_TTL_MS } = {}) {
  const base = join(resolve(root), 'artclaw-imagegen', 'style-cache')
  const catalogFile = join(base, 'catalog.json')
  const coversDir = join(base, 'covers')
  mkdirSync(coversDir, { recursive: true })

  /** The catalogue itself is cached on disk with a short TTL (one call per TTL). */
  async function list(fresh = false) {
    const hit = readJson(catalogFile)
    if (!fresh && hit && hit.at && Date.now() - hit.at < ttlMs && Array.isArray(hit.styles)) {
      return { ok: true, styles: hit.styles, source: 'disk', at: hit.at }
    }
    try {
      const value = await call('mori_list_library_styles', {})
      const rows = Array.isArray(value?.styles) ? value.styles : []
      const styles = rows
        .map((row) => ({
          id: String(row?.id ?? ''),
          name: String(row?.name ?? ''),
          description: String(row?.description ?? ''),
          version: String(row?.version ?? ''),
          status: String(row?.status ?? ''),
          scope: String(row?.scope ?? ''),
          references: Number(row?.referenceCount) || 0,
        }))
        .filter((row) => row.id !== '')
      writeJsonAtomic(catalogFile, { at: Date.now(), styles })
      return { ok: true, styles, source: 'mcp' }
    } catch (error) {
      if (hit && Array.isArray(hit.styles)) {
        return { ok: true, styles: hit.styles, source: 'stale-disk', detail: String(error?.message || error) }
      }
      return { ok: false, reason: 'catalog', detail: String(error?.message || error), styles: [] }
    }
  }

  /** Cover for ONE style, on demand. Two MCP hops only on a cache miss. */
  async function cover(styleId) {
    const id = typeof styleId === 'string' ? styleId.trim() : ''
    if (!id) return { ok: false, reason: 'no-style-id' }
    const key = cacheKey(id)
    const metaFile = join(coversDir, key + '.json')
    const binFile = join(coversDir, key + '.bin')
    const meta = readJson(metaFile)
    if (meta && meta.assetId && existsSync(binFile)) {
      const bytes = readFileSync(binFile)
      return { ok: true, bytes, mime: meta.mime || 'image/jpeg', assetId: meta.assetId, source: 'disk', file: binFile }
    }
    try {
      const detail = await call('mori_get_library_style', { styleId: id })
      const style = detail && detail.style ? detail.style : detail || {}
      const refs = Array.isArray(style.referenceIds) ? style.referenceIds : []
      const assetId = String(style.coverAssetId ?? '') || String(refs[0] ?? '')
      if (!assetId) return { ok: false, reason: 'no-cover', detail: 'no coverAssetId / referenceIds' }
      const image = await call('mori_read_library_image', { assetId })
      let bytes = null
      let mime = 'image/jpeg'
      if (image && Buffer.isBuffer(image.__image)) {
        bytes = image.__image
        mime = image.mime || mime
      } else if (image && typeof image.data === 'string' && image.data) {
        bytes = Buffer.from(image.data, 'base64')
        mime = image.mimeType || mime
      } else if (Buffer.isBuffer(image)) {
        bytes = image
      }
      if (!bytes || bytes.length === 0 || bytes.length > STYLE_MAX_COVER_BYTES) {
        return { ok: false, reason: 'bad-cover', detail: 'empty or oversized image' }
      }
      writeFileSync(binFile, bytes)
      writeJsonAtomic(metaFile, { at: Date.now(), styleId: id, assetId, mime, size: bytes.length })
      return { ok: true, bytes, mime, assetId, source: 'mcp', file: binFile }
    } catch (error) {
      return { ok: false, reason: 'cover-fetch', detail: String(error?.message || error) }
    }
  }

  return { list, cover, base, catalogFile, coversDir }
}
