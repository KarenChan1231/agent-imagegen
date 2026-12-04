/**
 * artclaw 生图控制条 — Host half.
 *
 * Owns three things:
 *  1. the preference record (model / ratio / resolution / channel / count / budget),
 *     persisted under $ARTCLAW_CODEX_DATA;
 *  2. a gallery of recent runs, fed by `/push` so the strip can show each image
 *     the moment it lands instead of waiting for the whole batch;
 *  3. a prompt section so the model never has to ask for these parameters.
 */
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, extname, join, resolve } from 'node:path'
import { GLOBAL_PROFILE } from './profiles.mjs'
import { modelsFor, MORI_MODELS, switchProvider } from './providers.mjs'
import { policyText } from './policy.mjs'

export const inject = ['webServer', 'connection', 'systemPrompt']

const ROUTE_PREFIX = '/artclaw-imagegen/api'
const LOCAL_HEADER = 'x-artclaw-local'

/** Full aspect-ratio pool shown in the panel; unsupported entries are greyed out. */
const ALL_RATIOS = [
  'auto', '1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5',
  '16:9', '9:16', '2:1', '1:2', '21:9', '9:21', '3:1', '1:3',
]
const ALL_RESOLUTIONS = ['auto', '1k', '2k', '4k']

const IMAGE_MEDIA = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }

/** Per-family ratio sets, verified against each vendor's own parameter docs. */
const GEMINI_RATIOS = ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '21:9']
const GPT_RATIOS = ALL_RATIOS
const GROK_RATIOS = ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '2:1', '1:2']
const JIMENG_RATIOS = ['1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '2:1', '1:2', '21:9', '9:21']
const Z_RATIOS = ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9', '9:21']

/**
 * Model catalogue. `ratios` / `resolutions` are what the model itself accepts;
 * `hint` shows on hover instead of cluttering the list.
 */
let MODELS = [
  {
    id: 'gemini-3.1-flash-image', label: '香蕉2+', hint: '速度与画质均衡，2K/4K 加价',
    modes: ['speed', 'quality'], speeds: { speed: 15, quality: 50 },
    ratios: GEMINI_RATIOS, resolutions: ['auto', '1k', '2k', '4k'],
  },
  {
    id: 'gemini-nano-banana-2.1', label: '香蕉2.1', hint: '偏插画与文字排版，比例同 2+',
    modes: ['speed', 'quality'], speeds: { speed: 15, quality: 50 },
    ratios: GEMINI_RATIOS, resolutions: ['auto', '1k', '2k', '4k'],
  },
  {
    id: 'gemini-3-pro-image', label: '香蕉pro+', hint: '画质最强，2K/4K 加价',
    modes: ['speed', 'quality'], speeds: { speed: 20, quality: 60 },
    ratios: GEMINI_RATIOS, resolutions: ['auto', '1k', '2k', '4k'],
  },
  {
    id: 'gemini-3.1-flash-lite-image', label: '香蕉2L', hint: '最便宜，只出 1K',
    modes: ['quality'], speeds: { quality: 25 },
    ratios: GEMINI_RATIOS, resolutions: ['auto', '1k'],
  },
  {
    id: 'gpt-image-2.6-sunburst', label: 'GPT2.6设计', hint: '设计向，任意比例（1:3–3:1），中文版式强',
    modes: ['speed', 'quality'], speeds: { speed: 5, quality: 40 },
    ratios: GPT_RATIOS, resolutions: ['auto', '1k', '2k', '4k'],
  },
  {
    id: 'gpt-image-2.5-sunburst', label: 'GPT2.5设计', hint: '设计向，上一代，更便宜',
    modes: ['speed', 'quality'], speeds: { speed: 5, quality: 40 },
    ratios: GPT_RATIOS, resolutions: ['auto', '1k', '2k', '4k'],
  },
  {
    id: 'gpt-image-2', label: 'GPT2设计', hint: '仅官方通道，固定 36 积分',
    modes: ['quality'], speeds: { quality: 36 },
    ratios: GPT_RATIOS, resolutions: ['auto', '1k', '2k', '4k'],
  },
  {
    id: 'jimeng-4.6', label: '即梦4.6', hint: '国产生图，中文语义强，最低 2K',
    modes: ['speed', 'quality'], speeds: { speed: 15, quality: 30 },
    ratios: JIMENG_RATIOS, resolutions: ['2k', '4k'],
  },
  {
    id: 'jimeng-4.5', label: '即梦4.5', hint: '仅官方通道，最低 2K',
    modes: ['quality'], speeds: { quality: 30 },
    ratios: JIMENG_RATIOS, resolutions: ['2k', '4k'],
  },
  {
    id: 'grok-imagine-2.0-ext', label: 'Grok2文生', hint: '风格化强，文字弱，最高 2K',
    modes: ['speed'], speeds: { speed: 15 },
    ratios: GROK_RATIOS, resolutions: ['auto', '1k', '2k'],
  },
  {
    id: 'grok-imagine-image-2.0', label: 'Grok2图生', hint: '带参考图改图，单次 45 积分',
    modes: ['speed'], speeds: { speed: 45 },
    ratios: GROK_RATIOS, resolutions: ['auto', '1k', '2k'],
  },
  {
    id: 'z-image-turbo', label: 'Z人像文生', hint: '人像专精，最便宜，单边最大 2048px',
    modes: ['speed'], speeds: { speed: 10 },
    ratios: Z_RATIOS, resolutions: ['1k', '2k'],
  },
]

/**
 * Per-image credit prices, mirrored from artclaw `models_list` pricing
 * (`base` = auto/1K, `cost2k` / `cost4k` = surcharge tiers). The panel
 * multiplies by count so Karen sees the bill before spending anything.
 */
const priceRow = (base, cost2k, cost4k) => ({
  auto: base,
  '1k': base,
  ...(cost2k ? { '2k': cost2k } : {}),
  ...(cost4k ? { '4k': cost4k } : {}),
})

const PRICING = {
  'gemini-3.1-flash-image': { speed: priceRow(15, 20, 25), quality: priceRow(50, 55, 60) },
  'gemini-nano-banana-2.1': { speed: priceRow(15, 25, 30), quality: priceRow(50, 55, 55) },
  'gemini-3-pro-image': { speed: priceRow(20, 30, 35), quality: priceRow(60, 70, 70) },
  'gemini-3.1-flash-lite-image': { quality: priceRow(25) },
  'gpt-image-2.6-sunburst': { speed: priceRow(5, 10, 20), quality: priceRow(40, 40, 40) },
  'gpt-image-2.5-sunburst': { speed: priceRow(5, 10, 20), quality: priceRow(40, 40, 40) },
  'gpt-image-2': { quality: priceRow(36, 36, 36) },
  'jimeng-4.6': { speed: priceRow(15, 15, 15), quality: priceRow(30) },
  'jimeng-4.5': { quality: priceRow(30) },
  'grok-imagine-2.0-ext': { speed: priceRow(15) },
  'grok-imagine-image-2.0': { speed: priceRow(45) },
  'z-image-turbo': { speed: priceRow(10) },
}

for (const model of MODELS) model.prices = PRICING[model.id] || {}

const POLICY_IDS = ['off', 'auto', 'manual']

const DEFAULTS = {
  platform: 'artclaw', quality: 'high', canvasId: '', canvasName: '', saveDir: '', remembered: {}, libraryStyleIds: [],
  // policy off    — behave exactly like a DSH without this plugin (never call artclaw)
  // policy auto   — the agent decides model / ratio / resolution / channel / count
  // policy manual — follow the panel parameters strictly and treat any
  //                 image-shaped request as a trigger to generate
  // (`mode` further down stays the *channel*: speed | quality.)
  policy: 'off',
  model: 'gemini-3.1-flash-image',
  ratio: 'auto',
  resolution: 'auto',
  mode: 'speed',
  count: 1,
  maxEstimatedCost: 200,
  // Snapshot the user typed in from the artclaw site; the ledger only knows
  // what happened here, so the number is an estimate between calibrations.
  credits: null,
  creditsAt: null,
}

function homeDir() {
  return process.env.ARTCLAW_CODEX_DATA ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../../../data')
}

function dataDir() {
  return homeDir()
}

function statePath() {
  return join(dataDir(), 'state.json')
}

function galleryPath() {
  return join(dataDir(), 'gallery.json')
}

function ledgerPath() {
  return join(dataDir(), 'ledger.json')
}

/** Charges this plugin has actually seen settle, newest last. */
const LEDGER_LIMIT = 400

function readLedger() {
  const value = readJson(ledgerPath(), null)
  if (!value || !Array.isArray(value.entries)) return { entries: [] }
  return value
}

function totalSpend(ledger, since, platform = 'artclaw') {
  let sum = 0
  for (const entry of ledger.entries) {
    if (!Number.isFinite(entry?.cost)) continue
    if ((entry.platform || 'artclaw') !== platform) continue
    if (Number.isFinite(since) && !(entry.at > since)) continue
    sum += entry.cost
  }
  return sum
}

function recordCost(jobId, cost, at, platform = 'artclaw') {
  if (typeof jobId !== 'string' || jobId === '' || !Number.isFinite(cost)) return
  const ledger = readLedger()
  const rounded = Math.max(0, Math.round(cost * 1000) / 1000)
  const entry = ledger.entries.find((item) => item.jobId === jobId && (item.platform || 'artclaw') === platform)
  if (entry) {
    entry.cost = rounded
    entry.at = at
  } else {
    ledger.entries.push({ jobId, platform, cost: rounded, at })
  }
  ledger.entries = ledger.entries.slice(-LEDGER_LIMIT)
  writeJson(ledgerPath(), ledger)
}

function modelOf(id) {
  return MODELS.find((model) => model.id === id)
}

function limitsOf(model, mode) {
  const fallback = MODELS[0]
  const active = model ?? fallback
  const channel = active.optionsByMode?.[mode] ?? active
  return {
    ratios: channel.ratios ?? ALL_RATIOS,
    resolutions: channel.resolutions ?? ALL_RESOLUTIONS,
    modes: active.modes ?? ['speed'],
  }
}

function normalize(patch, base) {
  patch = patch && typeof patch === 'object' ? patch : {}
  const next = switchProvider(base, patch)
  // Per-conversation overrides live beside the account-wide defaults.
  if (!next.sessions || typeof next.sessions !== 'object' || Array.isArray(next.sessions)) {
    next.sessions = {}
  }
  // Legacy state files carried a boolean `enabled`; map it once so existing
  // users keep their behaviour instead of dropping back to `off`.
  if (next.policy === undefined && typeof next.enabled === 'boolean') {
    next.policy = next.enabled ? 'manual' : 'off'
  }
  if (!patch || typeof patch !== 'object') {
    if (!POLICY_IDS.includes(next.policy)) next.policy = 'off'
    delete next.enabled
    return next
  }

  // `sessions: null` drops every per-conversation override and makes the global
  // values apply everywhere again.
  if (patch.sessions === null) next.sessions = {}
  if (POLICY_IDS.includes(patch.policy)) next.policy = patch.policy
  else if (typeof patch.enabled === 'boolean') next.policy = patch.enabled ? 'manual' : 'off'
  const providerModels = modelsFor(next.platform, MODELS)
  const model = providerModels.find(item => item.id === patch.model)
  if (model && model.available !== false) next.model = model.id
  if (ALL_RATIOS.includes(patch.ratio)) next.ratio = patch.ratio
  if (ALL_RESOLUTIONS.includes(patch.resolution)) next.resolution = patch.resolution
  if (patch.mode === 'speed' || patch.mode === 'quality') next.mode = patch.mode
  if (['low','medium','high','xhigh','max'].includes(patch.quality)) next.quality = patch.quality
  for (const key of ['canvasId','canvasName','saveDir']) if (typeof patch[key] === 'string') next[key] = patch[key].trim().slice(0, key === 'saveDir' ? 2000 : 160)
  if(Array.isArray(patch.libraryStyleIds))next.libraryStyleIds=patch.libraryStyleIds
  next.libraryStyleIds=[...new Set((Array.isArray(next.libraryStyleIds)?next.libraryStyleIds:[]).filter(id=>typeof id==='string').map(id=>id.trim().slice(0,120)).filter(Boolean))].slice(0,1)
  if (patch.toolPlan !== undefined) next.toolPlan = patch.toolPlan && typeof patch.toolPlan.preparationId === 'string' ? patch.toolPlan : null
  if (Number.isFinite(patch.count)) next.count = Math.min(4, Math.max(1, Math.round(patch.count)))
  if (Number.isFinite(patch.maxEstimatedCost)) {
    next.maxEstimatedCost = Math.min(9007199254740991, Math.max(1, Math.round(patch.maxEstimatedCost)))
  }
  if (patch.credits === null) {
    next.credits = null
    next.creditsAt = null
  } else if (Number.isFinite(patch.credits)) {
    next.credits = Math.max(0, Math.round(patch.credits))
    next.creditsAt = Date.now()
  }

  if (next.platform === 'mori') {
    const selected = MORI_MODELS.find(item => item.id === next.model) || MORI_MODELS[0]
    next.model = selected.id
    if (!selected.ratios.includes(next.ratio)) next.ratio = selected.ratios[0]
    if (!selected.resolutions.includes(next.resolution)) next.resolution = selected.resolutions[0]
    if (!selected.qualities.includes(next.quality)) next.quality = selected.qualities.includes('high') ? 'high' : selected.qualities[0] || 'high'
    if (!POLICY_IDS.includes(next.policy)) next.policy = 'off'
    delete next.enabled
    return next
  }
  // Keep channel / ratio / resolution inside what the selected model accepts.
  if (!modelOf(next.model) || modelOf(next.model).available === false) {
    next.model = MODELS.find(entry => entry.available !== false)?.id ?? MODELS[0].id
  }
  const availableModes = modelOf(next.model).modes
  if (!availableModes.includes(next.mode)) next.mode = availableModes[0]
  const limits = limitsOf(modelOf(next.model), next.mode)
  next.count = Math.min(next.count, modelOf(next.model).countMax ?? 4)
  if (!limits.modes.includes(next.mode)) next.mode = limits.modes[0]
  if (!limits.ratios.includes(next.ratio)) {
    next.ratio = limits.ratios.includes('auto') ? 'auto' : limits.ratios[0]
  }
  if (!limits.resolutions.includes(next.resolution)) {
    next.resolution = limits.resolutions.includes('auto') ? 'auto' : limits.resolutions[0]
  }
  if (!POLICY_IDS.includes(next.policy)) next.policy = 'off'
  delete next.enabled
  return next
}

/** Settings a conversation may override; everything else stays account-wide. */
const SESSION_KEYS = ['policy', 'model', 'ratio', 'resolution', 'mode', 'count', 'maxEstimatedCost']
const SESSION_LIMIT = 40

function sessionMap(state) {
  return state.sessions && typeof state.sessions === 'object' && !Array.isArray(state.sessions)
    ? state.sessions
    : {}
}

/**
 * Effective settings for one conversation. `state` itself is the default every
 * new conversation inherits; `state.sessions[id]` is that conversation's own
 * override. Without an override the global values apply unchanged.
 */
function settingsOf(state, session) {
  if (session === GLOBAL_PROFILE) session = null
  const map = sessionMap(state)
  const override = session && Object.hasOwn(map, session) ? map[session] : null
  if (!override || typeof override !== 'object') return normalize({}, state)
  return normalize({}, { ...state, ...override })
}

function storeSession(state, session, next) {
  const picked = {}
  for (const key of SESSION_KEYS) picked[key] = next[key]
  picked.at = Date.now()
  const map = { ...sessionMap(state), [session]: picked }
  const ids = Object.keys(map)
  if (ids.length > SESSION_LIMIT) {
    ids.sort((a, b) => (map[b].at ?? 0) - (map[a].at ?? 0))
    for (const stale of ids.slice(SESSION_LIMIT)) delete map[stale]
  }
  state.sessions = map
  return state
}

function readJson(file, fallback) {
  try {
    // PowerShell's `Set-Content -Encoding utf8` writes a BOM on 5.1, and JSON.parse
    // rejects it. Strip it before parsing anything we read back from disk.
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    return JSON.parse(text)
  } catch {
    return fallback
  }
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function pendingDir() {
  return join(dataDir(), 'pending')
}

function readState() {
  const persisted = readJson(statePath(), null)
  const state = normalize(persisted, DEFAULTS)
  state.sessions = { ...sessionMap(persisted ?? {}) }
  if (Number.isFinite(persisted?.creditsAt)) state.creditsAt = persisted.creditsAt
  return state
}

function writeState(state) {
  writeJson(statePath(), state)
}

/** Keep only the newest N runs so the gallery file cannot grow without bound. */
const GALLERY_LIMIT = 8

/**
 * One unreadable record must never cost the user their whole history: a single
 * prompt that arrived mangled (PowerShell 5.1 can hand us GBK-mojibake whose byte
 * sequence breaks the string) used to make JSON.parse throw, so every later read
 * silently returned an empty gallery. Salvage by dropping prompt values first.
 */
function salvageGalleryText(text) {
  const stripped = text
    .split(/\r?\n/)
    .map((line) => (/^\s*"prompt"\s*:/.test(line) ? '      "prompt": "",' : line))
    .join('\n')
  return JSON.parse(stripped)
}

function readGallery() {
  const file = galleryPath()
  const value = readJson(file, null)
  if (value && Array.isArray(value.jobs)) return value
  let text = null
  try {
    text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  } catch {
    return { jobs: [], updatedAt: 0 }
  }
  try {
    const repaired = salvageGalleryText(text)
    if (repaired && Array.isArray(repaired.jobs)) {
      try {
        writeFileSync(`${file}.bad`, text, 'utf8')
      } catch {
        /* the backup is a courtesy, not a requirement */
      }
      writeGallery(repaired)
      return repaired
    }
  } catch {
    /* fall through to the empty gallery */
  }
  return { jobs: [], updatedAt: 0 }
}

function writeGallery(gallery) {
  const jobs = gallery.jobs
    .slice()
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
    .slice(0, GALLERY_LIMIT)
  writeJson(galleryPath(), { jobs, updatedAt: Date.now() })
}

function readJsonBody(req, limit = 1 << 20) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') return resolve({})
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(new Error('bad request body'))
      }
    })
    req.on('error', reject)
  })
}

function send(res, status, body) {
  if (res.headersSent) {
    res.destroy?.()
    return
  }
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

function channelLabel(mode) {
  return mode === 'quality' ? 'quality（仅官方快速）' : 'speed（低价慢速，失败后仅在预算内转官方）'
}

function tailSection() {
  return [
    '',
    '逐张返图：generation_status 每出现新结果，立即调用 generation_result(jobId,index) 展示到本聊天。不要等整批完成，不再同步面板历史。',
    '仅使用工具实际返回的图像或路径，不编造本地文件。',
    '提交前由 submit-request 预留最高费用；跨批预算以任务为单位。unknown 不重提、不释放预留；确定失败才释放；成功按 actualCost 结算，settle 带上真实 jobId。',
    '完成后报告实际消耗和落盘目录。',
  ]
}

function paramLines(state) {
  const model = modelOf(state.model) ?? MODELS[0]
  return [
    `- 模型：${model.label}（${model.id}）`,
    `- 宽高比：${state.ratio}`,
    `- 分辨率：${state.resolution}`,
    `- 渠道：${channelLabel(state.mode)}`,
    `- 批量张数：${state.count}`,
    `- 单次预算上限：${state.maxEstimatedCost} 积分`,
  ]
}

/**
 * Is an artclaw MCP server actually wired into this deployment? The panel and
 * the prompt are useless without it, so both layers report the answer instead
 * of promising tools that will fail as UNKNOWN_TOOL.
 */
function probeTools(ctx, platform = 'artclaw') {
  try {
    const tools = ctx.get('tools')
    const list = tools && typeof tools.definitions === 'function'
      ? tools.definitions()
      : tools && typeof tools.schemas === 'function' ? tools.schemas() : []
    return Array.isArray(list) && list.some((tool) => typeof tool?.name === 'string' && (platform === 'mori' ? /^mcp__mori__/i : /^mcp__ArtClaw__/i).test(tool.name))
  } catch {
    return false
  }
}

/** Three request shapes every policy has to answer the same way. */function scenarioSection() {
  return [
    '## 先判断这是哪一类请求',
    '',
    '- **A 单图型**：他这一句话本身就是要一张图（一个物件、一个场景、一种风格，或要求设计 / 渲染 / 画 / 出图 / 看效果）。',
    '- **B 任务型**：图是更大产出的一部分（PPT、网页、排版稿、产品设计稿、报告配图），图幅和数量由载体决定，常常到中途才出现，事先没说清要几张、什么风格。',
    '- **C 无关型**：任务与图像无关（写代码、讲原理、查资料、聊天）。',
  ].join('\n')
}

function promptText(state, ready = true) {
  const flags = typeof ready === 'object' ? ready : {artclaw: state.platform !== 'mori' && ready, mori: state.platform === 'mori' && ready}
  return policyText(state, flags, modelsFor(state.platform, MODELS))
}

/** Accept the browser session (cookie) as well as a loopback process holding the local header. */
function isLocalProcess(req) {
  if (typeof req.headers?.[LOCAL_HEADER] !== 'string') return false
  const address = req.socket?.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

/**
 * Only files the gallery itself references are served. Membership is the real
 * gate; the media type comes from the extension, and falls back to the file's
 * magic bytes because agent-side drops often point at extension-less attachment
 * objects like `...\attachments\v1\objects\a3\a3ca…`.
 */
function sniffMedia(file) {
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
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'image/png'
  if (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (head.toString('ascii', 0, 3) === 'GIF') return 'image/gif'
  return null
}

function allowedImageMedia(file, gallery) {
  let target
  try {
    target = resolve(file)
  } catch {
    return null
  }
  let member = false
  for (const job of gallery?.jobs ?? []) {
    for (const item of job.items ?? []) {
      if (typeof item?.file !== 'string') continue
      try {
        if (resolve(item.file) === target) {
          member = true
          break
        }
      } catch {
        /* skip malformed entry */
      }
      if (member) break
    }
    if (member) break
  }
  if (!member) return null
  const byExtension = IMAGE_MEDIA[extname(file).toLowerCase()]
  return byExtension ?? sniffMedia(target)
}

function serveImage(req, res, file, gallery) {
  try {
    if (typeof file !== 'string' || file.trim() === '') {
      send(res, 400, { ok: false, error: { code: 'bad-request', message: 'missing file' } })
      return
    }
    const media = allowedImageMedia(file, gallery)
    if (!media) {
      send(res, 403, { ok: false, error: { code: 'forbidden', message: 'image not in gallery' } })
      return
    }
    if (!existsSync(file) || !statSync(file).isFile()) {
      send(res, 404, { ok: false, error: { code: 'not-found', message: 'image not on disk' } })
      return
    }
    const size = statSync(file).size
    res.writeHead(200, {
      'content-type': media,
      'content-length': size,
      'cache-control': 'private, max-age=86400',
    })
    createReadStream(file).pipe(res)
  } catch (error) {
    send(res, 500, {
      ok: false,
      error: { code: 'internal', message: String(error && error.message ? error.message : error) },
    })
  }
}

export function apply(ctx, config) {
  let state = readState()
  let gallery = readGallery()

  // Probing the tool registry on every assemble is wasteful; half a minute of
  // staleness is plenty for a value that only changes when the MCP is wired up.
  let probe = { at: 0, ready: false }
  function mcpReady() {
    const now = Date.now()
    if (now - probe.at < 30000 && probe.platform === state.platform) return probe.ready
    probe = { at: now, platform:state.platform, ready: probeTools(ctx, state.platform) }
    return probe.ready
  }

  function upsert(jobId, patch) {
    const now = Date.now()
    let job = gallery.jobs.find((entry) => entry.jobId === jobId)
    if (!job) {
      job = {
        jobId,
        // History is per conversation: the drop carries $env:CODEX_THREAD_ID.
        session: typeof patch.session === 'string' && patch.session !== '' ? patch.session : null,
        model: patch.model ?? state.model,
        prompt: patch.prompt ?? '',
        count: patch.count ?? state.count,
        status: patch.status ?? 'running',
        startedAt: patch.startedAt ?? now,
        items: [],
      }
      gallery.jobs.unshift(job)
    }
    if (typeof patch.session === 'string' && patch.session !== '') job.session = patch.session
    if (typeof patch.status === 'string') job.status = patch.status
    if (Number.isFinite(patch.count)) job.count = patch.count
    if (typeof patch.prompt === 'string' && patch.prompt !== '') job.prompt = patch.prompt
    if (typeof patch.model === 'string' && patch.model !== '') job.model = patch.model
    if (Number.isFinite(patch.cost)) {
      job.cost = Math.max(0, Math.round(patch.cost))
      recordCost(jobId, job.cost, now)
    }
    const itemFile = patch.item && typeof patch.item.file === 'string' ? patch.item.file : patch.file
    if (typeof itemFile === 'string' && itemFile !== '') {
      const rawIndex = patch.item && Number.isFinite(patch.item.index) ? patch.item.index : patch.index
      const index = Number.isFinite(rawIndex) ? Math.round(rawIndex) : job.items.length
      const existing = job.items.find((entry) => entry.index === index)
      if (existing) {
        existing.file = itemFile
        existing.at = now
      } else {
        job.items.push({ index, file: itemFile, at: now })
      }
      job.items.sort((a, b) => a.index - b.index)
    }
    // A full batch is finished even when the drop never said so: the pill must
    // stop pulsing once every image of the run has landed.
    if (job.status === 'running' && job.count > 0 && job.items.length >= job.count) {
      job.status = 'completed'
    }
    writeGallery(gallery)
    return job
  }

  /** Drain files the model drops into pending/ so each image lands in the gallery at once. */
  function drainPending() {
    let names
    try {
      names = readdirSync(pendingDir())
    } catch {
      return
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const file = join(pendingDir(), name)
      let payload
      try {
        const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
        payload = JSON.parse(text)
      } catch {
        // Never delete an unparsable drop: rename it aside so the cause stays
        // inspectable and the drain does not spin on it forever.
        try {
          renameSync(file, `${file}.bad`)
        } catch {
          /* ignore */
        }
        continue
      }
      try {
        if (payload && typeof payload.jobId === 'string') upsert(payload.jobId, payload)
      } catch {
        /* keep the file for a later attempt */
        continue
      }
      try {
        unlinkSync(file)
      } catch {
        /* ignore */
      }
    }
    // Heal runs that were already full when the drop was lost: a batch whose
    // images are all present is completed, whatever the recorded status says.
    let healed = false
    for (const job of gallery.jobs) {
      if (job.status === 'running' && job.count > 0 && job.items.length >= job.count) {
        job.status = 'completed'
        healed = true
      }
    }
    if (healed) writeGallery(gallery)
  }

  const handler = async (req, res) => {
    try {
      const pathname = new URL(req.url ?? '/', 'http://dsh.internal').pathname
      const search = new URL(req.url ?? '/', 'http://dsh.internal').searchParams
      const method = pathname.startsWith(`${ROUTE_PREFIX}/`)
        ? pathname.slice(ROUTE_PREFIX.length + 1)
        : ''

      if (!isLocalProcess(req)) {
        const connection = ctx.connection
        const rejection = connection && typeof connection.requestRejection === 'function'
          ? connection.requestRejection(req)
          : undefined
        if (rejection !== undefined && rejection !== null) {
          return send(res, 403, { ok: false, error: { code: 'forbidden', message: 'forbidden' } })
        }
      }

      // GET only: image bytes for the gallery thumbnails.
      if (method === 'img') {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return send(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'use GET' } })
        }
        return serveImage(req, res, search.get('f') ?? '', gallery)
      }

      if (req.method !== 'POST') {
        return send(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'use POST' } })
      }

      if (method === 'state') {
        const body = await readJsonBody(req)
        const session = typeof body?.session === 'string' && body.session !== '' && body.session !== GLOBAL_PROFILE ? body.session : null
        // The panel always shows what this conversation will actually use, so a
        // session override reads back as the current values.
        const effective = settingsOf(state, session)
        const ledger = readLedger()
        const spent = totalSpend(ledger, null, effective.platform)
        const since = Number.isFinite(state.creditsAt) ? totalSpend(ledger, state.creditsAt, effective.platform) : spent
        return send(res, 200, {
          ok: true,
          value: {
            state: { ...effective },
            session,
            override: Boolean(session && Object.hasOwn(sessionMap(state), session)),
            models: modelsFor(effective.platform, MODELS),
            ratios: ALL_RATIOS,
            resolutions: ALL_RESOLUTIONS,
            policies: POLICY_IDS,
            // In `auto` the agent owns the parameters; the panel stays read-only.
            locked: effective.policy === 'auto',
            mcpReady: mcpReady(),
            spend: {
              spent,
              since,
              remaining: effective.platform !== 'mori' && Number.isFinite(state.credits) ? Math.max(0, state.credits - since) : null,
              runs: ledger.entries.length,
            },
          },
        })
      }

      if (method === 'balance') {
        const body = await readJsonBody(req)
        const raw = body && typeof body === 'object' ? body.credits : undefined
        if (raw !== null && !Number.isFinite(raw)) {
          return send(res, 400, { ok: false, error: { code: 'bad-request', message: 'credits must be a number or null' } })
        }
        state = normalize({ credits: raw }, state)
        writeState(state)
        return send(res, 200, { ok: true, value: { state: { ...state } } })
      }

      if (method === 'set') {
        const body = await readJsonBody(req)
        const patch = body && typeof body === 'object' && body.patch && typeof body.patch === 'object'
          ? body.patch
          : body
        const session = typeof body?.session === 'string' && body.session !== '' && body.session !== GLOBAL_PROFILE ? body.session : null
        if (session) {
          // A conversation writes only its own block; the account-wide defaults
          // and every other conversation stay untouched.
          const effective = normalize(patch, settingsOf(state, session))
          state = storeSession(state, session, effective)
          writeState(state)
          return send(res, 200, { ok: true, value: { state: { ...settingsOf(state, session) }, session } })
        }
        state = normalize(patch, state)
        writeState(state)
        return send(res, 200, { ok: true, value: { state: { ...state }, session: null } })
      }

      if (method === 'gallery') {
        const body = await readJsonBody(req)
        const wanted = typeof body?.session === 'string' && body.session !== '' ? body.session : null
        // Runs recorded before history became per-session have no owner; the
        // first conversation that asks claims them once instead of showing the
        // same thumbnails in every conversation.
        let changed = false
        if (wanted && wanted !== GLOBAL_PROFILE) {
          for (const job of gallery.jobs) {
            if (!job.session) {
              job.session = wanted
              changed = true
            }
          }
        }
        if (changed) writeGallery(gallery)
        const jobs = gallery.jobs
          .filter((job) => (wanted === GLOBAL_PROFILE || (wanted ? job.session === wanted : !job.session)))
          // Newest first, always: the list used to mix disk order (newest first)
          // with in-memory append order (oldest first), so a fresh run could slip
          // past the visible cap while older ones stayed on screen.
          .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
        return send(res, 200, { ok: true, value: { jobs, updatedAt: gallery.updatedAt } })
      }

      if (method === 'push') {
        const body = await readJsonBody(req)
        if (!body || typeof body.jobId !== 'string' || body.jobId.trim() === '') {
          return send(res, 400, { ok: false, error: { code: 'bad-request', message: 'jobId required' } })
        }
        const job = upsert(body.jobId.trim(), body)
        return send(res, 200, { ok: true, value: { job } })
      }

      if (method === 'clear') {
        const body = await readJsonBody(req)
        if (body?.session === GLOBAL_PROFILE) return send(res, 400, { ok: false, error: { message: '请在具体聊天的画廊中清空记录' } })
        const jobId = typeof body?.jobId === 'string' ? body.jobId : ''
        if (jobId) {
          gallery.jobs = gallery.jobs.filter((job) => job.jobId !== jobId)
        } else {
          // Without a session id this wipes every conversation's history.
          const wanted = typeof body?.session === 'string' && body.session !== '' ? body.session : null
          gallery.jobs = wanted ? gallery.jobs.filter((job) => job.session !== wanted) : []
        }
        writeGallery(gallery)
        return send(res, 200, { ok: true, value: { jobs: gallery.jobs } })
      }

      return send(res, 404, { ok: false, error: { code: 'not-found', message: `unknown method: ${method}` } })
    } catch (error) {
      send(res, 500, {
        ok: false,
        error: { code: 'internal', message: String(error && error.message ? error.message : error) },
      })
    }
  }

  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler }),
    'artclaw-imagegen routes',
  )

  ctx.effect(() => {
    const timer = setInterval(drainPending, 1500)
    if (typeof timer.unref === 'function') timer.unref()
    drainPending()
    return () => clearInterval(timer)
  }, 'artclaw-imagegen gallery drain')

  ctx.effect(
    () => ctx.systemPrompt.section({
      name: 'artclaw-imagegen',
      order: 900,
      text: () => promptText(normalize({}, state), mcpReady()),
    }),
    'artclaw-imagegen prompt section',
  )

  // Every agent gets its own section in its own scope, which shadows the global
  // one above. That is what makes the three-state switch per conversation: the
  // text is resolved from `state.sessions[agent.id]` at assembly time.
  // `agent/created` is dispatched with `this` bound to that agent's scope, so the
  // listener must be a real function: an arrow would lose the scoped context.
  ctx.on('agent/created', function (payload) {
    try {
      const agent = payload && payload.agent
      const session = agent && typeof agent.id === 'string' ? agent.id : null
      if (!session) return
      const scoped = (this && this.ctx) || (agent && agent.ctx) || null
      if (!scoped || typeof scoped.effect !== 'function') return
      scoped.effect(() => {
        const service = scoped.systemPrompt
          ?? (typeof scoped.get === 'function' ? scoped.get('systemPrompt') : null)
        if (!service || typeof service.section !== 'function') return () => {}
        return service.section({
          name: 'artclaw-imagegen',
          order: 900,
          text: () => promptText(settingsOf(state, session), mcpReady()),
        })
      }, 'artclaw-imagegen prompt section')
    } catch {
      // `agent/created` is serial and awaited: a throw here would fail the whole
      // creation, so the fallback is to let the global section speak for it.
    }
  })
}

export { MODELS, normalize, promptText, settingsOf, readState, recordCost }
export function replaceModels(models) {
  if (!Array.isArray(models) || !models.some(model => model.available !== false)) throw new Error('No available image models')
  MODELS = models
}
