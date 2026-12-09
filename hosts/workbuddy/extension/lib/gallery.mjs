/**
 * Session-scoped generation gallery.
 *
 * The agent drops one `pending/<jobId>-<index>.json` per finished image (the
 * prompt's dropSnippet writes it). The UserPromptSubmit hook records the real
 * `session_id` in `agent-imagegen/session.json`. This module joins the two: it
 * returns only the current session's drops as job cards, and resolves a single
 * drop's image bytes for the panel without exposing arbitrary local paths.
 *
 * Pure helpers: no fs writes, no network. bridge.mjs owns I/O errors so a
 * malformed drop can never take the bridge down.
 */
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'

export const GALLERY_LIMIT = 8
const DROP_NAME = /^[A-Za-z0-9._:-]{1,160}\.json$/
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i

export function sessionFile(workspace) {
  return join(workspace, 'agent-imagegen', 'session.json')
}

/** The hook's current-session marker. Absent id => no gallery (never all sessions). */
export function readSession(workspace) {
  try {
    const raw = readFileSync(sessionFile(workspace), 'utf8').replace(/^\uFEFF/, '')
    const value = JSON.parse(raw)
    const id = String(value?.sessionId || '').trim()
    return /^[A-Za-z0-9._:-]{1,160}$/.test(id) ? id : ''
  } catch {
    return ''
  }
}

/**
 * Where drops may live. Mirrors prompt.mjs's resolveSaveDir: the effective
 * saveDir can come from panel-state.json OR a session override in state.json.
 * All candidates are scanned so a custom download directory still works.
 */
export function resolvePendingDirs(workspace, panelState = null, sessionId = '') {
  const dirs = [join(workspace, 'agent-imagegen', 'pending')]
  const add = (raw) => {
    const value = String(raw || '').trim()
    if (!value) return
    const dir = isAbsolute(value) ? resolve(value) : resolve(workspace, value)
    if (!dirs.includes(dir)) dirs.push(dir)
  }
  if (process.env.ARTCLAW_PENDING_DIR) add(process.env.ARTCLAW_PENDING_DIR)
  if (panelState?.patch?.saveDir) add(panelState.patch.saveDir)
  try {
    const state = JSON.parse(readFileSync(join(workspace, 'agent-imagegen', 'state.json'), 'utf8').replace(/^\uFEFF/, ''))
    if (typeof state?.saveDir === 'string') add(state.saveDir)
    const sid = String(sessionId || '').trim()
    const override = state?.sessions?.[sid]?.saveDir
    if (typeof override === 'string') add(override)
  } catch { /* state.json is optional */ }
  return dirs
}

function readDrop(file) {
  try {
    const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    const value = JSON.parse(raw)
    if (!value || typeof value !== 'object') return null
    return {
      jobId: String(value.jobId || '').slice(0, 160),
      index: Number(value.index) || 0,
      count: Number(value.count) || 0,
      cost: Number(value.cost) || 0,
      file: String(value.file || ''),
      session: String(value.session || ''),
    }
  } catch {
    return null
  }
}

function mtimeMs(file) {
  try { return statSync(file).mtimeMs } catch { return 0 }
}

/**
 * Build job cards for one session. Drops without a matching session are
 * ignored — a panel must never show another conversation's images.
 */
export function buildGallery({ workspace, sessionId, panelState = null, limit = GALLERY_LIMIT } = {}) {
  const base = { ok: true, sessionId: String(sessionId || ''), jobs: [], scanned: 0 }
  if (!base.sessionId) return { ...base, reason: 'no session marker yet' }
  const dirs = resolvePendingDirs(workspace, panelState, base.sessionId)
  const byJob = new Map()
  let scanned = 0
  for (const dir of dirs) {
    let names = []
    try { names = readdirSync(dir) } catch { continue }
    for (const name of names) {
      if (!DROP_NAME.test(name)) continue
      scanned += 1
      const file = join(dir, name)
      const drop = readDrop(file)
      if (!drop || drop.session !== base.sessionId || !drop.jobId) continue
      const job = byJob.get(drop.jobId) || {
        jobId: drop.jobId,
        prompt: '',
        status: 'done',
        count: drop.count || 0,
        cost: 0,
        createdAtMs: 0,
        items: [],
        _names: new Set(),
      }
      const at = mtimeMs(file)
      if (at > job.createdAtMs) job.createdAtMs = at
      job.count = Math.max(job.count, drop.count || 0)
      job.cost += drop.cost
      if (!job._names.has(name) && drop.file) {
        job._names.add(name)
        job.items.push({
          index: drop.index,
          name: basename(drop.file).slice(0, 120),
          // An opaque token: the panel never sees or resolves a local path.
          file: '/gallery/image?drop=' + encodeURIComponent(name),
          cost: drop.cost,
          at: new Date(at).toISOString(),
        })
      }
      byJob.set(drop.jobId, job)
    }
  }
  const jobs = [...byJob.values()]
    .map((job) => {
      job.items.sort((a, b) => a.index - b.index)
      return {
        jobId: job.jobId,
        prompt: job.prompt,
        status: job.status,
        count: Math.max(job.count, job.items.length),
        cost: job.cost,
        createdAt: job.createdAtMs ? new Date(job.createdAtMs).toISOString() : null,
        items: job.items,
      }
    })
    .sort((a, b) => (b.createdAt ? Date.parse(b.createdAt) : 0) - (a.createdAt ? Date.parse(a.createdAt) : 0))
    .slice(0, Math.max(0, limit))
  return { ...base, scanned, jobs }
}

function inside(root, file) {
  const rel = resolve(root, file)
  return rel === root || rel.startsWith(root + sep)
}

/**
 * Resolve one drop token to image bytes. Only files referenced by a drop of
 * the SAME session, inside a known pending/saveDir root, are reachable.
 */
export function resolveDropImage({ workspace, sessionId, panelState = null, drop } = {}) {
  const failed = (reason, status = 400) => ({ ok: false, reason, status })
  const name = String(drop || '')
  if (!DROP_NAME.test(name)) return failed('invalid drop token')
  if (!sessionId) return failed('no session marker yet')
  const dirs = resolvePendingDirs(workspace, panelState, String(sessionId || ''))
  let found = null
  for (const dir of dirs) {
    const file = join(dir, name)
    if (!existsSync(file)) continue
    const parsed = readDrop(file)
    if (parsed && parsed.session === sessionId) found = { file, parsed }
    break
  }
  if (!found) return failed('drop not found in this session')
  const { file, parsed } = found
  let imagePath = parsed.file
  if (!imagePath) return failed('drop has no file path')
  imagePath = isAbsolute(imagePath) ? resolve(imagePath) : resolve(dirname(file), imagePath)
  if (!IMAGE_EXT.test(imagePath)) return failed('unsupported image type')
  if (!dirs.some((root) => inside(root, imagePath))) return failed('image outside allowed roots', 403)
  try {
    const bytes = readFileSync(imagePath)
    if (!bytes.length) return failed('empty image')
    const ext = extname(imagePath).toLowerCase()
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
    return { ok: true, bytes, mime, name: basename(imagePath), jobId: parsed.jobId, index: parsed.index }
  } catch (error) {
    return failed(String(error?.message || error), 404)
  }
}

/**
 * 清空「最近生成」里插件自己跑过的投递记录（jobs）。
 * 只删本会话的 pending/*.json，图片本体与上传目录不动；与 agent-images
 * 的清空分开调用，面板的「清空记录」会同时清两边。
 */
export function clearGallery({ workspace, sessionId, panelState = null } = {}) {
  const sid = String(sessionId || '')
  if (sid === '') return 0
  let removed = 0
  for (const dir of resolvePendingDirs(workspace, panelState, sid)) {
    let names = []
    try { names = readdirSync(dir) } catch { continue }
    for (const name of names) {
      if (!DROP_NAME.test(name)) continue
      const drop = readDrop(join(dir, name))
      if (!drop || drop.session !== sid) continue
      try { unlinkSync(join(dir, name)); removed += 1 } catch { /* keep going */ }
    }
  }
  return removed
}
