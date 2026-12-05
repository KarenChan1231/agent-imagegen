/**
 * WorkBuddy port of agent-imagegen v0.12.0 state layer.
 * normalize/session logic copied verbatim from upstream index.js.
 * Persistence moved from $DSH_HOME/agent-imagegen/state.json to this workspace.
 * Upstream: KarenChan1231/agent-imagegen, AGPL-3.0-or-later.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Renamed artclaw-imagegen -> agent-imagegen. A 0.1.x install may still have
 * its state under the old directory; read it if the new file is absent so an
 * in-place update never silently drops the user's canvas / saveDir / sessions.
 * Writes always go to the new path, which migrates the state on first save.
 */
const NEW_STATE_FILE = join(process.cwd(), 'agent-imagegen', 'state.json')
const LEGACY_STATE_FILE = join(process.cwd(), 'artclaw-imagegen', 'state.json')
const STATE_FILE = process.env.ARTCLAW_STATE_FILE ||
  (existsSync(NEW_STATE_FILE) || !existsSync(LEGACY_STATE_FILE) ? NEW_STATE_FILE : LEGACY_STATE_FILE)
/** The path writes always target (new name), even when reading the legacy file. */
export const STATE_WRITE_FILE = process.env.ARTCLAW_STATE_FILE || NEW_STATE_FILE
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
const MODELS = [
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

/**
 * mori（morinet.chat）模型盘，字段直接照 `mori_models` 抄下来（2026-12-01 实测）。
 *
 * 两边的差别是结构性的，不是换个名字：
 *  - mori 没有 `speed | quality` 渠道；`settings` 是 strict schema，多带一个
 *    `mode` 会直接 400，所以这个平台不能有渠道控件；
 *  - `qualities` 是空数组表示该模型不吃质量参数（传了也被静默忽略，价格不变）；
 *    `gpt-image-2`/`2.5` 只有低中高三档，传 `max` 会被服务端拒绝，所以刻度必须
 *    跟着模型走，不能固定画五个；
 *  - 合法比例随模型变：香蕉 10 个、GPT 系 13 个、Midjourney 7 个；
 *  - 分辨率只有 1K/2K/4K，没有 auto；
 *  - Midjourney 按组出图（每组 4 张，`batchUnit: "组"`），且只出 1K。
 */
const MORI_QUALITY_LABELS = { low: '低', medium: '中', high: '高', xhigh: '超高', max: '极致' }
const MORI_QUALITY_IDS = ['low', 'medium', 'high', 'xhigh', 'max']
const MORI_QUALITY_3 = ['low', 'medium', 'high']
const MORI_QUALITY_5 = ['low', 'medium', 'high', 'xhigh', 'max']

const MORI_BANANA_ASPECTS = ['1:1', '3:2', '4:3', '5:4', '16:9', '21:9', '2:3', '3:4', '4:5', '9:16']
const MORI_GPT_ASPECTS = ['1:1', '2:1', '3:2', '4:3', '5:4', '16:9', '21:9', '1:2', '2:3', '3:4', '4:5', '9:16', '9:21']
const MORI_MJ_ASPECTS = ['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16']

const MORI_MODELS = [
  {
    id: 'gemini-3.1-flash-image', label: 'Nano Banana 2', hint: '香蕉 · 快速创作', badge: 'B',
    ratios: MORI_BANANA_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: [],
  },
  {
    id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1', hint: '香蕉 · 渠道 2.1', badge: 'B',
    ratios: MORI_BANANA_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: [],
  },
  {
    id: 'gemini-3.0-pro-image', label: 'Nano Banana Pro', hint: '香蕉 · 精细创作', badge: 'B',
    ratios: MORI_BANANA_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: [],
  },
  {
    id: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 · 快速', hint: 'OpenAI · Flare · 快速出图', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_5,
  },
  {
    id: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 · 精修', hint: 'OpenAI · Sunburst · 精准编辑', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_5,
  },
  {
    id: 'gpt-image-2', label: 'GPT Image 2.0', hint: 'OpenAI · 图像创作', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_3,
  },
  {
    id: 'gpt-image-2.5', label: 'GPT Image 2.5', hint: 'OpenAI · 通用创作', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_3,
  },
  {
    id: 'gpt-image-2.5-flare', label: 'GPT Image 2.5 · 快速', hint: 'OpenAI · Flare · 快速出图', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_5,
  },
  {
    id: 'gpt-image-2.5-sunburst', label: 'GPT Image 2.5 · 精修', hint: 'OpenAI · Sunburst · 精准编辑', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_5,
  },
  {
    id: 'midjourney/midjourney-v8.2', label: 'Midjourney V8.2', hint: '每组 4 张 · 按组计价', badge: 'M',
    ratios: MORI_MJ_ASPECTS, resolutions: ['1k'], qualities: [], batchUnit: '组',
  },
]

/** mori 的比例/分辨率池 = 所有模型合法值的并集；模型不收的由面板置灰。 */
function unionOf(models, key) {
  const out = []
  for (const model of models) {
    for (const value of model[key] ?? []) if (!out.includes(value)) out.push(value)
  }
  return out
}

const PLATFORM_IDS = ['artclaw', 'mori']

const PLATFORMS = {
  artclaw: {
    id: 'artclaw',
    label: 'artclaw',
    models: MODELS,
    ratios: ALL_RATIOS,
    resolutions: ALL_RESOLUTIONS,
    // artclaw 的 `mode` 是渠道（低价慢速 / 官方快速），mori 那边没有这个东西。
    hasChannel: true,
    hasQuality: false,
    budgetKey: 'maxEstimatedCost',
    budgetUnit: '积分',
    budgetHint: '只约束 agent 自主多轮的累计花费，不影响你手选的这一轮',
    toolPrefix: 'mcp__artclaw__',
    endpoint: 'https://artclaw.cc/api/external/mcp',
    tokenName: 'ARTCLAW_AGENT_TOKEN',
  },
  mori: {
    id: 'mori',
    label: 'mori',
    models: MORI_MODELS,
    ratios: unionOf(MORI_MODELS, 'ratios'),
    resolutions: unionOf(MORI_MODELS, 'resolutions'),
    hasChannel: false,
    hasQuality: true,
    budgetKey: 'maxPoints',
    budgetUnit: '积分',
    budgetHint: 'mori 按模型×分辨率×张数计费，出图前我会先 quote 报价',
    toolPrefix: 'mcp__mori__',
    endpoint: 'https://morinet.chat/mcp',
    tokenName: 'MORI_MCP_TOKEN',
  },
}

function platformOf(id) {
  return PLATFORMS[id] ?? PLATFORMS.artclaw
}
function modelIn(platformId, modelId) {
  return platformOf(platformId).models.find((model) => model.id === modelId)
}

const LIBRARY_STYLE_LIMIT = 1

const POLICY_IDS = ['off', 'auto', 'manual']

const DEFAULTS = {
  // policy off    — behave exactly like a DSH without this plugin (never call artclaw)
  // policy auto   — the agent decides model / ratio / resolution / channel / count
  // policy manual — follow the panel parameters strictly and treat any
  //                 image-shaped request as a trigger to generate
  // (`mode` further down stays the *channel*: speed | quality. It only means
  //  something on artclaw — mori has no such axis and rejects the field.)
  platform: 'artclaw',
  policy: 'off',
  model: 'gemini-3.1-flash-image',
  ratio: 'auto',
  resolution: 'auto',
  mode: 'speed',
  // mori only: 低/中/高/超高/极致, and only for the models that declare any.
  quality: 'high',
  // mori only: the canvas generation appends to. '' = the account's default.
  canvasId: '',
  canvasName: '',
  // mori only: the canvas this conversation's agent was last TOLD to write into.
  // It differs from canvasId whenever the panel lets the agent create a board of
  // its own, or when a run takes the account default. The gallery poll reads this
  // one first, because it is where the images actually land.
  agentCanvasId: '',
  // mori only: a smart-tool plan the panel prepared but has NOT run. The panel no
  // longer fires the run itself — it hands the plan over and says one short
  // sentence in the conversation, so the generation shows up as a real tool call
  // and survives closing the panel.
  toolPlan: null,
  // mori only:审美风格库 ids (mori_list_library_styles), at most 3. They ride
  // along as `libraryStyleIds` on mori_generate_image; the platform does the
  // rest, so this is the one style feature that needs no write API of our own.
  libraryStyleIds: [],
  count: 1,
  maxEstimatedCost: 200,
  // Snapshot the user typed in from the artclaw site; the ledger only knows
  // what happened here, so the number is an estimate between calibrations.
  credits: null,
  creditsAt: null,
}

function limitsOf(model, platform) {
  const active = model ?? platform.models[0]
  return {
    ratios: active.ratios ?? platform.ratios,
    resolutions: active.resolutions ?? platform.resolutions,
    modes: platform.hasChannel ? (active.modes ?? ['speed']) : [],
    qualities: active.qualities ?? [],
  }
}

function normalize(patch, base) {
  const next = { ...base }
  // Per-conversation overrides live beside the account-wide defaults.
  if (!next.sessions || typeof next.sessions !== 'object' || Array.isArray(next.sessions)) {
    next.sessions = {}
  }
  // Legacy state files carried a boolean `enabled`; map it once so existing
  // users keep their behaviour instead of dropping back to `off`.
  if (next.policy === undefined && typeof next.enabled === 'boolean') {
    next.policy = next.enabled ? 'manual' : 'off'
  }
  const p = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}

  // `sessions: null` drops every per-conversation override and makes the global
  // values apply everywhere again.
  if (p.sessions === null) next.sessions = {}
  if (POLICY_IDS.includes(p.policy)) next.policy = p.policy
  else if (typeof p.enabled === 'boolean') next.policy = p.enabled ? 'manual' : 'off'

  // Download directory for saved originals. Empty means "decide per session":
  // the session workspace, or the harness default when there is none.
  if (typeof p.saveDir === 'string') next.saveDir = p.saveDir.trim().slice(0, 400)
  else if (typeof next.saveDir !== 'string') next.saveDir = ''

  // Platform first: everything below is validated against that platform's own
  // catalogue, so a switch re-clamps model / ratio / resolution / quality onto
  // values the new platform actually accepts. Leaving artclaw values in place
  // while pointing at mori tools is exactly the bug this ordering prevents.
  if (PLATFORM_IDS.includes(p.platform)) next.platform = p.platform
  if (!PLATFORM_IDS.includes(next.platform)) next.platform = 'artclaw'
  const platform = platformOf(next.platform)

  // Each platform keeps its own parameters, so flipping between them restores
  // what you had instead of re-clamping artclaw's numbers onto mori on the way
  // there and again on the way back. The snapshot is stored beside the fields
  // (not inside `sessions`) so a session override carries it too.
  const remembered = { ...(next.remembered && typeof next.remembered === 'object' ? next.remembered : {}) }
  const previousPlatform = PLATFORM_IDS.includes(base && base.platform) ? base.platform : null
  if (previousPlatform !== null && previousPlatform !== next.platform) {
    remembered[previousPlatform] = {
      model: base.model,
      ratio: base.ratio,
      resolution: base.resolution,
      quality: base.quality,
      mode: base.mode,
    }
    next.remembered = remembered
    const recall = remembered[next.platform]
    if (recall && typeof recall === 'object') {
      if (p.model === undefined && modelIn(next.platform, recall.model)) next.model = recall.model
      if (p.ratio === undefined && recall.ratio !== undefined) next.ratio = recall.ratio
      if (p.resolution === undefined && recall.resolution !== undefined) next.resolution = recall.resolution
      if (p.quality === undefined && recall.quality !== undefined) next.quality = recall.quality
      if (platform.hasChannel && p.mode === undefined && recall.mode !== undefined) next.mode = recall.mode
    }
  }

  const wanted = p.model !== undefined ? p.model : next.model
  const picked = modelIn(next.platform, wanted)
  const active = picked && picked.available !== false ? picked : platform.models[0]
  next.model = active.id

  if (platform.ratios.includes(p.ratio)) next.ratio = p.ratio
  if (platform.resolutions.includes(p.resolution)) next.resolution = p.resolution
  if (p.mode === 'speed' || p.mode === 'quality') next.mode = p.mode
  if (MORI_QUALITY_IDS.includes(p.quality)) next.quality = p.quality
  if (Number.isFinite(p.count)) next.count = Math.min(4, Math.max(1, Math.round(p.count)))
  if (Number.isFinite(p.maxEstimatedCost)) {
    next.maxEstimatedCost = Math.min(9007199254740991, Math.max(1, Math.round(p.maxEstimatedCost)))
  }
  if (p.credits === null) {
    next.credits = null
    next.creditsAt = null
  } else if (Number.isFinite(p.credits)) {
    next.credits = Math.max(0, Math.round(p.credits))
    next.creditsAt = Date.now()
  }

  // Keep every parameter inside what the selected model accepts.
  const limits = limitsOf(active, platform)
  if (platform.hasChannel) {
    if (!limits.modes.includes(next.mode)) next.mode = limits.modes[0]
  }
  if (!limits.ratios.includes(next.ratio)) {
    next.ratio = limits.ratios.includes('auto') ? 'auto' : limits.ratios[0]
  }
  if (!limits.resolutions.includes(next.resolution)) {
    next.resolution = limits.resolutions.includes('auto') ? 'auto' : limits.resolutions[0]
  }
  // Only mori has a quality axis, and only some of its models accept one. When
  // the model declares none the field is parked at null so the panel hides it;
  // artclaw has no axis at all, and its value lives in `remembered` anyway.
  if (platform.hasQuality) {
    if (!limits.qualities.length) next.quality = null
    else if (!limits.qualities.includes(next.quality)) {
      next.quality = limits.qualities.includes('high') ? 'high' : limits.qualities[0]
    }
  } else {
    next.quality = null
  }

  // mori writes into a canvas, so the destination is a parameter. Empty means
  // "whatever canvas the account calls default right now" — kept lax on purpose
  // because a canvas id that no longer exists is a fact only the platform knows.
  if (typeof p.canvasId === 'string') next.canvasId = p.canvasId.trim()
  if (typeof next.canvasId !== 'string' || next.canvasId.length > 120) next.canvasId = ''
  if (typeof p.canvasName === 'string') next.canvasName = p.canvasName.trim()
  if (typeof next.canvasName !== 'string' || next.canvasName.length > 120) next.canvasName = ''
  // The board handed to the agent is written by the Host, never by a form, so it
  // is sanitised but never derived: an id this plugin invented is worse than no
  // id at all (it makes every poll read the wrong canvas and report nothing).
  if (typeof p.agentCanvasId === 'string') next.agentCanvasId = p.agentCanvasId.trim()
  if (typeof next.agentCanvasId !== 'string' || next.agentCanvasId.length > 120) next.agentCanvasId = ''
  // Aesthetic library ids are opaque platform uuids. Unlike canvas ids they come
  // straight from `mori_list_library_styles`, so a stale one is only a dead
  // style — sanitised by shape, capped at the 3 the platform accepts.
  if (Array.isArray(p.libraryStyleIds)) {
    next.libraryStyleIds = [...new Set(p.libraryStyleIds
      .filter((id) => typeof id === 'string')
      .map((id) => id.trim().slice(0, 120))
      .filter((id) => id !== ''))].slice(0, LIBRARY_STYLE_LIMIT)
  }
  if (!Array.isArray(next.libraryStyleIds)) next.libraryStyleIds = []
  next.libraryStyleIds = next.libraryStyleIds
    .filter((id) => typeof id === 'string' && id !== '')
    .slice(0, LIBRARY_STYLE_LIMIT)
  if (p.toolPlan !== undefined) {
    const plan = p.toolPlan
    const usable = plan && typeof plan === 'object'
      && typeof plan.preparationId === 'string' && plan.preparationId !== ''
      && typeof plan.toolId === 'string' && plan.toolId !== ''
    next.toolPlan = usable
      ? {
          toolId: String(plan.toolId).slice(0, 120),
          title: String(plan.title ?? '').slice(0, 120),
          preparationId: String(plan.preparationId).slice(0, 120),
          // The board this plan will draw on: the handoff already knew it, and
          // without it the prompt has to describe the canvas in prose.
          canvasId: typeof plan.canvasId === 'string' ? plan.canvasId.trim().slice(0, 120) : '',
          totalPoints: Number.isFinite(plan.totalPoints) ? plan.totalPoints : null,
          at: Number.isFinite(plan.at) ? plan.at : Date.now(),
        }
      : null
  }

  if (!POLICY_IDS.includes(next.policy)) next.policy = 'off'
  delete next.enabled
  return next
}

const SESSION_KEYS = ['platform', 'policy', 'model', 'ratio', 'resolution', 'mode', 'quality', 'count', 'canvasId', 'canvasName', 'agentCanvasId', 'toolPlan', 'libraryStyleIds', 'maxEstimatedCost', 'remembered', 'saveDir']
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

function loadState() {
  return normalize({}, readJson(STATE_FILE, DEFAULTS))
}

function saveState(state) {
  // Always persist under the new name; reading may still come from the legacy
  // file until the first write migrates it.
  writeJson(STATE_WRITE_FILE, state)
  return state
}

function patchState(patch, session = "") {
  const base = loadState()
  if (!session) return saveState(normalize(patch, base))
  const next = normalize(patch, settingsOf(base, session))
  return saveState(storeSession(base, session, next))
}

function resetState() {
  return saveState(normalize({}, DEFAULTS))
}

if (process.argv[1] && process.argv[1].endsWith("state.mjs")) {
  const [cmd, payload, session] = process.argv.slice(2)
  if (cmd === "get") {
    process.stdout.write(JSON.stringify(settingsOf(loadState(), session || ""), null, 2) + "\n")
  } else if (cmd === "set") {
    process.stdout.write(JSON.stringify(patchState(JSON.parse(payload || "{}"), session || ""), null, 2) + "\n")
  } else if (cmd === "reset") {
    process.stdout.write(JSON.stringify(resetState(), null, 2) + "\n")
  } else {
    process.stdout.write(JSON.stringify({ stateFile: STATE_FILE, usage: "get [session] | set <json> [session] | reset" }, null, 2) + "\n")
  }
}

export { normalize, loadState, saveState, patchState, resetState, settingsOf, storeSession, DEFAULTS, PLATFORMS, MODELS, MORI_MODELS, STATE_FILE, SESSION_KEYS, SESSION_LIMIT }