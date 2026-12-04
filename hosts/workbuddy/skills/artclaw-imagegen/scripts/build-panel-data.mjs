#!/usr/bin/env node
/**
 * build-panel-data.mjs — aggregate local MCP snapshots into one panel-side file.
 *
 * The WorkBuddy independent window has no MCP connection. Everything the panel
 * shows (canvases, styles, tool list, tool forms, gallery thumbnails, live
 * progress, price reference, directory presets) is read from a plain script in
 * the extension's assets/cache directory. This script rebuilds that file from
 * the raw JSON dropped there after each read-only MCP refresh.
 *
 *   node build-panel-data.mjs --cache <path-to-extension/cache>
 *
 * No network calls, no generation, no credits. Safe to run repeatedly.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}

const SKILL_DIR = resolve(new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const WORKSPACE = resolve(process.env.ARTCLAW_WORKSPACE || process.cwd())
const DEFAULT_CACHE = join(WORKSPACE, 'port-output', 'workbuddy-extension', 'artclaw-imagegen', 'cache')
const CACHE = resolve(arg('--cache') || DEFAULT_CACHE)
const RAW = join(CACHE, 'raw')

function readJson(file, fallback = null) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return fallback
  }
}

/** A mori-data.js assignment is `window.__ARTCLAW_CACHE__ = {...};` */
function readCacheJs(file) {
  try {
    const s = readFileSync(file, 'utf8')
    const start = s.indexOf('{')
    const end = s.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    return JSON.parse(s.slice(start, end + 1))
  } catch {
    return null
  }
}

/** Static price reference from state.mjs (mirrors artclaw models_list pricing). */
async function priceReference() {
  try {
    const { MODELS, MORI_MODELS, DEFAULTS } = await import('./state.mjs')
    return {
      unit: '积分 / 张',
      note: '本地价目表快照，来自上游 models_list 定价；不是实时报价，真正扣费前 Agent 仍会先报价。',
      artclaw: MODELS.map((m) => ({
        id: m.id, label: m.label, hint: m.hint || '', modes: m.modes || [],
        prices: m.prices || {}, ratios: m.ratios || [], resolutions: m.resolutions || [],
      })),
      mori: MORI_MODELS.map((m) => ({ id: m.id, label: m.label, hint: m.hint || '' })),
      defaultModel: DEFAULTS.model,
    }
  } catch (e) {
    return { unit: '积分 / 张', note: '价目表不可用：' + String(e.message || e), artclaw: [], mori: [] }
  }
}

const base = readCacheJs(join(CACHE, 'mori-data.js')) || readJson(join(CACHE, 'mori-data.json')) || {}
const details = readJson(join(RAW, 'tool-details.json'), {})
const gallery = readJson(join(RAW, 'gallery.json'), { jobs: [] })
const live = readJson(join(RAW, 'live.json'), { jobs: [] })
const dirs = readJson(join(RAW, 'dirs.json'), { presets: [] })
const coverSnap = readJson(join(RAW, 'style-covers.json'), { covers: {} })
const quotes = await priceReference()

const canvasesResponse = base.canvasesResponse || { canvases: [] }
const stylesResponse = base.stylesResponse || { styles: [] }
const smartToolsResponse = base.smartToolsResponse || { tools: [] }

const payload = {
  fetchedAt: base.fetchedAt || null,
  generatedAt: new Date().toISOString(),
  source: '本地只读快照 · 面板启动即加载，不实时连 MCP',
  canvasesResponse,
  stylesResponse,
  smartToolsResponse,
  toolDetails: details,
  gallery,
  live,
  quotes,
  dirs,
  styleCovers: coverSnap.covers || {},
  counts: {
    styleCovers: Object.keys(coverSnap.covers || {}).length,
    canvases: (canvasesResponse.canvases || []).length,
    styles: (stylesResponse.styles || []).length,
    tools: (smartToolsResponse.tools || []).length,
    toolDetails: Object.keys(details).length,
    galleryJobs: (gallery.jobs || []).length,
    liveJobs: (live.jobs || []).length,
    priceRows: (quotes.artclaw || []).length,
  },
}

const json = JSON.stringify(payload, null, 2)
writeFileSync(join(CACHE, 'panel-data.json'), json + '\n', 'utf8')
writeFileSync(
  join(CACHE, 'panel-data.js'),
  '// 由 build-panel-data.mjs 从 cache/raw/*.json 聚合生成，请勿手动修改\n' +
  '// 面板每次打开只读取本文件，不实时连接 MCP\n' +
  'window.__ARTCLAW_PANEL_DATA__ = ' + json + ';\n',
  'utf8',
)

console.log('panel-data written:', join(CACHE, 'panel-data.js'))
console.log('counts:', JSON.stringify(payload.counts))
for (const job of gallery.jobs || []) {
  for (const item of job.items || []) {
    const p = join(CACHE, '..', String(item.file || '').replace(/^\.\//, ''))
    if (item.file && !existsSync(p)) console.warn('WARN missing thumbnail:', item.file)
  }
}
for (const [styleId, cover] of Object.entries(coverSnap.covers || {})) {
  const p = join(CACHE, '..', String(cover.file || '').replace(/^\.\//, ''))
  if (cover.file && !existsSync(p)) console.warn('WARN missing style cover:', styleId, cover.file)
}
