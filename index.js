/**
 * artclaw 生图控制条 — Host half.
 *
 * Owns three things:
 *  1. the preference record (model / ratio / resolution / channel / count / budget),
 *     persisted under $DSH_HOME;
 *  2. a gallery of recent runs, fed by `/push` so the strip can show each image
 *     the moment it lands instead of waiting for the whole batch;
 *  3. a prompt section so the model never has to ask for these parameters.
 */
import {
  closeSync,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

import { createAgentImageLog } from './lib/agent-images.js'

export const inject = ['webServer', 'connection', 'systemPrompt']

const ROUTE_PREFIX = '/agent-imagegen/api'
const LOCAL_HEADER = 'x-artclaw-local'

/* ------------------------------------------------------------------ updates
 * The plugin updates itself from a `latest.json` committed to main: it holds the
 * published version + a zip URL + its sha256, and `update/apply` swaps the files
 * in place (backing up the old ones first). Nothing here needs a token.
 *
 * Three mirrors, and the ref in each URL is a deliberate choice:
 *   - `@latest` (the tag alias) is fetched fresh. jsDelivr caches a *branch* ref
 *     like `@main` for about 12 hours, so right after a release `@main` still
 *     serves the previous latest.json — the user is told "you are up to date"
 *     while a new version exists. Purging does not help: it is throttled to
 *     roughly once an hour, and `?t=` does not bypass the cache either.
 *   - `@main` stays as the second try: stale by up to 12 hours, but a fallback.
 *   - GitHub raw is unreachable from mainland ISPs (fetch fails in ~50 ms with no
 *     HTTP status at all), while jsDelivr serves the same file from a CDN those
 *     networks reach; the reverse holds for some overseas users.
 * Every mirror is tried and every failure is named, because a single dead host
 * must never look like "you are up to date".
 *
 * Finding a version happens in two stages, and the order matters:
 *
 *   1. `api.github.com/releases/latest` says which release *exists*. It is the
 *      only source that knows about one the CDNs have not cached yet — jsDelivr
 *      serves `@latest` from a cache that lags releases by minutes to hours, so
 *      using it as the primary source once hid a whole update behind "up to date".
 *   2. That tag's own `latest.json`, on the immutable `@v<tag>` path, carries the
 *      sha256 and the zip mirrors. A tag path can never be a pre-release snapshot.
 *
 * Anything left is a fallback list, and the *newest* answer wins rather than the
 * first: a stale mirror that returns 200 must not outrank a fresh one behind it.
 *
 * The zip URL inside latest.json is pinned to the *tag* (`@v<version>`), never a
 * branch: a branch snapshot is the tree from before the release, so `@main` would
 * 404 for every freshly published pack. A tag path is immutable and cache-safe.
 */
const REPO = 'KarenChan1231/agent-imagegen'
const GITHUB_API = `https://api.github.com/repos/${REPO}/releases/latest`
// `/releases/latest` answers with the most recently *published* release, whichever
// host line it belongs to: once the Codex or WorkBuddy line ships, it points at
// their tag and the DSH line's own release is invisible from that endpoint. The
// list endpoint is the way back — one page of 100 covers years of releases here,
// and it is only called on the runs where `/releases/latest` gave us nothing.
const GITHUB_API_LIST = `https://api.github.com/repos/${REPO}/releases?per_page=100`
const GITHUB_API_HOST = 'api.github.com'
const UPDATE_FEEDS = [
  `https://cdn.jsdelivr.net/gh/${REPO}@latest/latest.json`,
  `https://cdn.jsdelivr.net/gh/${REPO}@main/latest.json`,
  `https://raw.githubusercontent.com/${REPO}/main/latest.json`,
]
/** The immutable feed for one tag, e.g. `…/gh/KarenChan1231/agent-imagegen@v0.12.7/latest.json`. */
function tagFeedUrl(tag) {
  return `https://cdn.jsdelivr.net/gh/${REPO}@${String(tag || '').trim()}/latest.json`
}
/**
 * The same immutable feed from both hosts, raw first.
 *
 * A tag that was published minutes ago is not on jsDelivr yet — it has to fetch it
 * once, and until then it answers 404 for a file that plainly exists in the repo.
 * raw has no such step, so stage 2 asks raw first and keeps jsDelivr as the mirror
 * for the case where raw is the blocked one.
 */
function tagFeedUrls(tag) {
  const t = String(tag || '').trim()
  if (t === '') return []
  return [
    `https://raw.githubusercontent.com/${REPO}/${t}/latest.json`,
    `https://cdn.jsdelivr.net/gh/${REPO}@${t}/latest.json`,
  ]
}
/**
 * The highest version among the answers we got, ties going to the earlier one.
 *
 * Separate from the fetch loop so it can be proved: "first answer wins" is the
 * bug this replaced, and feeding two fake feeds is a cheaper proof than DNS.
 */
function newestFeed(candidates) {
  const list = Array.isArray(candidates) ? candidates : []
  let winner = null
  for (const item of list) {
    if (!item || !item.feed || typeof item.feed.version !== 'string') continue
    if (!winner || cmpVersion(item.feed.version, winner.feed.version) > 0) winner = item
  }
  return winner
}
const UPDATE_TTL_MS = 6 * 60 * 60 * 1000
/**
 * Host plus ref — two jsDelivr URLs differing only in `@latest` / `@main` would
 * otherwise both report as "cdn.jsdelivr.net" and the panel could not tell the
 * reader which one was stale.
 */
function feedHost(url) {
  try {
    const parsed = new URL(url)
    const ref = /^\/gh\/[^/]+\/[^/]+@([^/]+)\//.exec(parsed.pathname)
    return ref && ref[1] ? `${parsed.host}@${ref[1]}` : parsed.host
  } catch {
    return String(url)
  }
}
const SELF_DIR = dirname(fileURLToPath(import.meta.url))
/**
 * Which URLs to try for one release's zip, in order.
 *
 * A feed may list `sources` (new) or only `url` (older feeds, and anything a user
 * hand-edited). Both are honoured, `sources` first, duplicates dropped: the same
 * zip mirrored on three hosts is the reason an update can survive a blocked CDN.
 */
function updateSources(info) {
  const list = []
  const push = (url) => {
    const text = typeof url === 'string' ? url.trim() : ''
    if (text !== '' && !list.includes(text)) list.push(text)
  }
  if (Array.isArray(info.sources)) for (const url of info.sources) push(url)
  push(info.url)
  return list
}
/** Files that may be replaced by an update; anything else in the folder is left alone. */
const UPDATE_FILES = ['index.js', 'client.js', 'package.json', 'cordis.patch.yml', 'icon.svg']
const UPDATE_DIRS = ['locale', 'docs']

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

/**
 * mori prices by model × resolution × count with per-model rules no local table
 * survives: `gpt-image-2` is 0.1 points at 1K and 0.5 at 4K, the quality step is
 * free, and the two banana models ignore quality entirely. So the panel asks the
 * platform instead of guessing. One stateless `tools/call` to /mcp, ~550 ms here,
 * cached for a minute per parameter set — cheap enough to run on every change.
 */
const QUOTE_TTL_MS = 60_000
const QUOTE_TIMEOUT_MS = 8_000
const quoteCache = new Map()

/** Read one plain-text entry from the credential store DSH keeps beside state. */
function readCredential(name) {
  try {
    const home = process.env.DSH_HOME || join(homedir(), '.dsh')
    const text = readFileSync(join(home, '.credentials.yaml'), 'utf8')
    for (const line of text.split(/\r?\n/)) {
      const at = line.indexOf(':')
      if (at < 0) continue
      if (line.slice(0, at).trim() !== name) continue
      const value = line.slice(at + 1).trim().replace(/^['"]|['"]$/g, '')
      if (value !== '') return value
    }
  } catch {
    /* no store, no quote — the panel says so instead of inventing a number */
  }
  return null
}

/** Streamable HTTP answers as SSE (`event: message` + `data: {…}`); accept JSON too. */
function parseRpcBody(text) {
  try {
    const trimmed = String(text ?? '').trim()
    if (trimmed === '') return null
    if (trimmed.startsWith('{')) return JSON.parse(trimmed)
    const data = trimmed.split(/\r?\n/).filter((line) => line.startsWith('data:'))
    if (data.length === 0) return null
    return JSON.parse(data[data.length - 1].slice(5).trim())
  } catch {
    return null
  }
}

/** One JSON-RPC tools/call against mori's stateless streamable-HTTP endpoint. */
async function moriCall(name, args, timeoutMs = QUOTE_TIMEOUT_MS) {
  const platform = PLATFORMS.mori
  const token = readCredential(platform.tokenName)
  if (!token) return { ok: false, reason: 'no-credential' }
  try {
    const response = await fetch(platform.endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const envelope = parseRpcBody(await response.text())
    if (!envelope) return { ok: false, reason: 'bad-response' }
    const call = envelope.result
    if (!call) {
      return { ok: false, reason: 'rpc-error', detail: String(envelope.error?.message ?? '') }
    }
    if (call.isError) {
      const message = Array.isArray(call.content) && call.content[0] && typeof call.content[0].text === 'string'
        ? call.content[0].text
        : ''
      return { ok: false, reason: 'platform', detail: message }
    }
    let value = call.structuredContent
    if (!value && Array.isArray(call.content) && call.content[0] && typeof call.content[0].text === 'string') {
      try {
        value = JSON.parse(call.content[0].text)
      } catch {
        value = null
      }
    }
    if (!value) return { ok: false, reason: 'bad-response' }
    return { ok: true, value }
  } catch (error) {
    return { ok: false, reason: 'network', detail: String(error && error.message ? error.message : error) }
  }
}

async function quoteMori(settings) {
  const key = JSON.stringify(settings)
  const hit = quoteCache.get(key)
  if (hit && Date.now() - hit.at < QUOTE_TTL_MS) return hit.value
  const call = await moriCall('mori_quote_image', { settings })
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  const value = {
    ok: true,
    unitPoints: Number(call.value.unitPoints) || 0,
    totalPoints: Number(call.value.totalPoints) || 0,
    asOf: Date.now(),
  }
  quoteCache.set(key, { at: Date.now(), value })
  return value
}

const CANVAS_TTL_MS = 15_000
const canvasCache = new Map()

/**
 * The canvas is a destination, not a render setting: generation appends nodes to
 * it and every submit has to carry the revision read moments earlier. The panel
 * only needs names and revisions, so the list is enough.
 */
async function listCanvases(fresh = false) {
  const hit = canvasCache.get('list')
  if (!fresh && hit && Date.now() - hit.at < CANVAS_TTL_MS) return hit.value
  const call = await moriCall('mori_list_canvases', {})
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  const rows = Array.isArray(call.value.canvases) ? call.value.canvases : []
  const value = {
    ok: true,
    defaultCanvasId: typeof call.value.defaultCanvasId === 'string' ? call.value.defaultCanvasId : '',
    canvases: rows.map((row) => ({
      id: String(row.id ?? ''),
      name: String(row.name ?? ''),
      revision: Number(row.revision) || 0,
      assets: Number(row.assetCount) || 0,
      nodes: Number(row.nodeCount) || 0,
      live: !row.deletedAt,
      // Names are not unique on the platform, so "the newest one with this
      // name" is how a name-based canvas resolves to one id. ISO strings sort
      // lexicographically, so no Date parsing is needed.
      updated: String(row.updatedAt ?? ''),
      // Created-at separates "a board this task just made" from "a board with a
      // year of history": the first one's existing nodes are this run's output.
      // Passed through as the platform gave it (ISO string or epoch number);
      // youngCanvasIds accepts both.
      created: row.createdAt ?? '',
    })).filter((row) => row.id !== ''),
  }
  canvasCache.set('list', { at: Date.now(), value })
  return value
}

/**
 * 审美风格库 (aesthetic library). The platform resolves the styles itself when
 * `libraryStyleIds` arrives on generate_image, so the panel only needs the
 * catalogue: id + name + the one-line description that tells two similar styles
 * apart. No thumbnails — `mori_list_library_styles` does not publish any, and
 * fetching 77 snapshots to draw a dropdown would burn the library scope for
 * nothing.
 */
// One, not the platform's three. Three ids are legal on the wire, but they fight
// each other — the web app is single-select for the same reason — so the panel and
// the agent both stop at one. `mori_generate_image` still accepts an array.
const LIBRARY_STYLE_LIMIT = 1
const STYLES_TTL_MS = 5 * 60_000
const styleCache = new Map()

async function listStyles(fresh = false) {
  const hit = styleCache.get('list')
  if (!fresh && hit && Date.now() - hit.at < STYLES_TTL_MS) return hit.value
  const call = await moriCall('mori_list_library_styles', {})
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  const rows = Array.isArray(call.value.styles) ? call.value.styles : []
  const value = {
    ok: true,
    styles: rows.map((row) => ({
      id: String(row.id ?? ''),
      name: String(row.name ?? ''),
      description: String(row.description ?? ''),
      // public = shipped with the account, private = the user's own copy.
      scope: String(row.scope ?? ''),
      references: Number(row.referenceCount) || 0,
    })).filter((row) => row.id !== ''),
  }
  styleCache.set('list', { at: Date.now(), value })
  return value
}

/**
 * A row of the catalogue carries only `referenceCount`; the asset ids behind
 * that count live in `mori_get_library_style`, so a thumbnail costs one extra
 * round trip per style. Cached by id — the panel asks on hover, and the same
 * three or four styles get asked again and again.
 */
async function styleCover(styleId) {
  const key = `cover:${styleId}`
  const hit = styleCache.get(key)
  if (hit && Date.now() - hit.at < STYLES_TTL_MS) return hit.value
  const call = await moriCall('mori_get_library_style', { styleId })
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  const detail = call.value && call.value.style ? call.value.style : (call.value || {})
  const refs = Array.isArray(detail.referenceIds) ? detail.referenceIds : []
  const cover = String(detail.coverAssetId ?? '') || String(refs[0] ?? '')
  const value = cover === '' ? { ok: false, reason: 'no-cover' } : { ok: true, cover }
  styleCache.set(key, { at: Date.now(), value })
  return value
}

// ---------------------------------------------------------------------------
// Smart tools (智能工具)
//
// Everything below rides on tools the platform already exposes: list, get,
// prepare, run, status, cancel. Nothing is inferred — `inputs` is the raw
// ToolInput array the server publishes, so the panel renders exactly the slots
// the tool declares and nothing else. Fields that the platform does not publish
// (workflow.rules, parameterBindings) are not guessed: prepare is the single
// source of truth for what will actually be sent.
// ---------------------------------------------------------------------------

const TOOLS_TTL_MS = 5 * 60_000
const TOOL_TIMEOUT_MS = 30_000
const toolCache = new Map()

function newId(prefix) {
  const tail = globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}-${tail}`
}

/** One row of the tool catalogue — only what the card needs. */
function toolRow(raw) {
  const inputs = Array.isArray(raw?.inputs) ? raw.inputs : []
  return {
    id: String(raw?.id ?? ''),
    title: String(raw?.title ?? ''),
    description: String(raw?.description ?? ''),
    category: String(raw?.category ?? ''),
    designKind: String(raw?.designKind ?? ''),
    version: Number(raw?.version) || 0,
    creator: String(raw?.creator ?? ''),
    status: String(raw?.status ?? ''),
    hasAnalysis: Boolean(raw?.hasAnalysis),
    settingsEditable: raw?.settingsEditable !== false,
    inputCount: inputs.length,
    imageCount: inputs.filter((item) => item && item.type === 'image').length,
    requiredCount: inputs.filter((item) => item && item.required).length,
  }
}

async function listTools(fresh = false) {
  const hit = toolCache.get('list')
  if (!fresh && hit && Date.now() - hit.at < TOOLS_TTL_MS) return hit.value
  const call = await moriCall('mori_list_smart_tools', {}, TOOL_TIMEOUT_MS)
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  const rows = Array.isArray(call.value.tools) ? call.value.tools : Array.isArray(call.value) ? call.value : []
  const tools = rows.map(toolRow).filter((row) => row.id !== '')
  const categories = []
  for (const row of tools) {
    if (row.category === '' || categories.includes(row.category)) continue
    categories.push(row.category)
  }
  const value = { ok: true, tools, categories }
  toolCache.set('list', { at: Date.now(), value })
  return value
}

/**
 * The detail payload is the contract: inputs carry their own visibility rules
 * and option lists. Tool ids rotate (a community tool can be withdrawn between
 * sessions), so this is fetched live and a miss is reported instead of cached.
 */
async function getToolDetail(toolId) {
  const call = await moriCall('mori_get_smart_tool', { toolId }, TOOL_TIMEOUT_MS)
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  return { ok: true, tool: call.value }
}

async function readCanvasState(canvasId) {
  const call = await moriCall('mori_read_canvas', { canvasId }, TOOL_TIMEOUT_MS)
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  const nodes = Array.isArray(call.value.nodes) ? call.value.nodes : []
  return { ok: true, revision: Number(call.value.revision) || 0, nodes }
}

/**
 * How many canvas images an image slot offers.
 *
 * A board with a year of work holds hundreds of assets, and a dropdown of all
 * of them is worse than useless: the picture the user actually wants to edit is
 * the one they just made. Ten is enough to cover a run and still be scannable.
 */
const ASSET_SLOT_LIMIT = 10

/**
 * The newest `limit` entries of a platform-ordered asset list, newest first.
 *
 * `mori_list_assets` returns assets in the order they were added (checked
 * against `mori_read_canvas`'s `appliedCommandIds`), so the tail is the newest —
 * the opposite of what a picker wants to show first. A list at or under the
 * limit keeps the platform's own order: that order is a platform fact, and
 * reversing a short list would only be churn.
 */
function tailNewest(all, limit) {
  const rows = Array.isArray(all) ? all : []
  if (!(limit > 0) || rows.length <= limit) return { rows: rows.slice(), truncated: false }
  return { rows: rows.slice(-limit).reverse(), truncated: true }
}

/**
 * Image slots are filled from what already lives on this canvas, plus whatever the panel uploads.
 */
async function listAssets(canvasId, limit = 0) {
  const call = await moriCall('mori_list_assets', { canvasId }, TOOL_TIMEOUT_MS)
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  const rows = Array.isArray(call.value.assets) ? call.value.assets : []
  const all = rows
    .map((row) => ({ id: String(row.assetId ?? row.id ?? ''), name: String(row.name ?? ''), url: String(row.url ?? '') }))
    .filter((row) => row.id !== '')
  const picked = tailNewest(all, limit)
  return { ok: true, assets: picked.rows, total: all.length, truncated: picked.truncated }
}

/**
 * Uploads go through mori_import_image: it stores the file against the canvas
 * and returns an asset id. That id is already a valid reference for
 * prepare/run, but the file does not show up in mori_list_assets (which lists
 * canvas nodes), so the panel keeps uploaded ids in its own candidate list and
 * the reference still resolves.
 */
async function importAsset({ canvasId, name, dataUrl } = {}) {
  if (typeof canvasId !== 'string' || canvasId === '') {
    return { ok: false, reason: 'canvas', detail: '没有选定画布' }
  }
  if (typeof dataUrl !== 'string' || !/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
    return { ok: false, reason: 'image', detail: '只支持 PNG / JPEG / WebP' }
  }
  if (dataUrl.length > 12 * 1024 * 1024) {
    return { ok: false, reason: 'too-big', detail: '图片太大（上限 8 MB）' }
  }
  const call = await moriCall('mori_import_image', {
    canvasId,
    name: typeof name === 'string' && name !== '' ? name.slice(0, 120) : `upload-${Date.now()}.png`,
    dataUrl,
  }, 60_000)
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  const row = call.value || {}
  const id = String(row.id ?? row.assetId ?? '')
  if (id === '') return { ok: false, reason: 'image', detail: '平台没有返回图片 id' }
  return {
    ok: true,
    asset: {
      id,
      name: String(row.name ?? name ?? ''),
      url: String(row.url ?? ''),
      width: Number(row.width) || 0,
      height: Number(row.height) || 0,
    },
  }
}

/** Drop the new nodes to the right of whatever is already on the canvas. */
function nextSpot(nodes) {
  let right = 100
  let top = 100
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue
    const x = Number(node.position?.x) || 0
    const y = Number(node.position?.y) || 0
    const width = Number(node.style?.width) || 500
    if (x + width > right) right = x + width
    if (y < top) top = y
  }
  return { x: Math.round(right + 80), y: Math.round(Math.max(top, 100)) }
}

/** Client-sent values win; published defaults fill the rest so a slot the user never touched still submits. */
function mergeValues(defaults, values) {
  const base = defaults && typeof defaults === 'object' ? defaults : {}
  const patch = values && typeof values === 'object' ? values : {}
  const out = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    out[key] = value
  }
  return out
}

async function prepareTool(input) {
  const toolId = String(input?.toolId ?? '')
  if (toolId === '') return { ok: false, reason: 'no-tool', detail: 'toolId required' }
  const canvasId = String(input?.canvasId ?? '')
  if (canvasId === '') return { ok: false, reason: 'no-canvas', detail: 'canvasId required' }
  const detail = await getToolDetail(toolId)
  if (!detail.ok) return detail
  const args = {
    canvasId,
    toolId,
    values: mergeValues(detail.tool.defaults, input?.values),
    // `expectedVersion` is the TOOL version, not the canvas revision: prepare
    // compares it with the published definition and answers 409
    // 智能工具已更新，请重新准备方案 when the tool moved on. The canvas only
    // matters at submit time.
    expectedVersion: Number(detail.tool.version) || 1,
  }
  if (input?.settings && typeof input.settings === 'object') args.settings = input.settings
  if (Array.isArray(input?.analysisRunIds) && input.analysisRunIds.length > 0) {
    args.analysisRunIds = input.analysisRunIds.filter((id) => typeof id === 'string' && id !== '')
  }
  const call = await moriCall('mori_prepare_smart_tool', args, TOOL_TIMEOUT_MS)
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  return { ok: true, value: call.value }
}

async function runTool(input) {
  const preparationId = String(input?.preparationId ?? '')
  if (preparationId === '') return { ok: false, reason: 'no-preparation', detail: 'preparationId required' }
  const canvasId = String(input?.canvasId ?? '')
  if (canvasId === '') return { ok: false, reason: 'no-canvas', detail: 'canvasId required' }
  const canvas = await readCanvasState(canvasId)
  if (!canvas.ok) return canvas
  const maxPoints = Number(input?.maxPoints)
  if (!Number.isFinite(maxPoints) || maxPoints <= 0) {
    return { ok: false, reason: 'no-budget', detail: 'maxPoints required' }
  }
  const args = {
    canvasId,
    preparationId,
    expectedRevision: canvas.revision,
    clientRequestId: typeof input?.clientRequestId === 'string' && input.clientRequestId !== ''
      ? input.clientRequestId
      : newId('tool'),
    maxPoints,
    position: nextSpot(canvas.nodes),
  }
  const call = await moriCall('mori_run_smart_tool', args, TOOL_TIMEOUT_MS)
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  return { ok: true, value: call.value }
}

async function toolRunStatus(canvasId, runId) {
  const call = await moriCall('mori_get_creation_run', { canvasId, runId }, TOOL_TIMEOUT_MS)
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  return { ok: true, value: call.value }
}

async function cancelToolRun(canvasId, runId) {
  const call = await moriCall('mori_cancel_creation_run', { canvasId, runId }, TOOL_TIMEOUT_MS)
  if (!call.ok) return { ok: false, reason: call.reason, detail: call.detail ?? '' }
  return { ok: true, value: call.value }
}

/**
 * The read tools answer with an image content block, not with JSON, so they
 * need their own call path: moriCall() deliberately treats "no text payload" as
 * a bad response. Two tools land here: `mori_read_image` (canvas asset, needs a
 * canvas id) and `mori_read_library_image` (aesthetic-style reference, asset id
 * only — no canvas involved).
 */
async function imageBlock(toolName, args) {
  const platform = PLATFORMS.mori
  const token = readCredential(platform.tokenName)
  if (!token) return { ok: false, reason: 'no-credential' }
  try {
    const response = await fetch(platform.endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      }),
      signal: AbortSignal.timeout(TOOL_TIMEOUT_MS),
    })
    const envelope = parseRpcBody(await response.text())
    const call = envelope && envelope.result
    if (!call) return { ok: false, reason: 'bad-response' }
    if (call.isError) {
      const message = Array.isArray(call.content) && call.content[0] && typeof call.content[0].text === 'string'
        ? call.content[0].text
        : ''
      return { ok: false, reason: 'platform', detail: message }
    }
    const block = Array.isArray(call.content)
      ? call.content.find((entry) => entry && entry.type === 'image' && typeof entry.data === 'string')
      : null
    if (!block) return { ok: false, reason: 'no-image' }
    return { ok: true, data: block.data, mime: String(block.mimeType ?? 'image/jpeg') }
  } catch (error) {
    return { ok: false, reason: 'network', detail: String(error && error.message ? error.message : error) }
  }
}

async function moriImage(assetId, canvasId) {
  return imageBlock('mori_read_image', { canvasId, assetId, mode: 'preview' })
}

/**
 * A style's reference images are library assets, so this is the one read that
 * takes no canvas: `mori_read_library_image` accepts the asset id alone.
 */
async function moriLibraryImage(assetId) {
  return imageBlock('mori_read_library_image', { assetId })
}

/**
 * The original bytes are reachable now: `mode:'original'` answers with a

 * Bearer-authenticated media URL (e.g. 4096×4096, ~5 MB) instead of the ≤1024 px
 * preview. Fetch it straight from the URL it hands back.
 */
async function moriOriginal(assetId, canvasId) {
  const platform = PLATFORMS.mori
  const token = readCredential(platform.tokenName)
  if (!token) return { ok: false, reason: 'no-credential' }
  try {
    const response = await fetch(platform.endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'mori_read_image', arguments: { canvasId, assetId, mode: 'original' } },
      }),
      signal: AbortSignal.timeout(TOOL_TIMEOUT_MS),
    })
    const envelope = parseRpcBody(await response.text())
    const call = envelope && envelope.result
    if (!call) return { ok: false, reason: 'bad-response' }
    if (call.isError) return { ok: false, reason: 'platform' }
    const structured = call.structuredContent || {}
    const url = structured.download && typeof structured.download.url === 'string' ? structured.download.url : ''
    if (url === '') return { ok: false, reason: 'no-url' }
    const media = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TOOL_TIMEOUT_MS),
    })
    if (!media.ok) return { ok: false, reason: 'media', detail: String(media.status) }
    const bytes = Buffer.from(await media.arrayBuffer())
    return { ok: true, bytes, mime: String(structured.mimeType || 'image/jpeg') }
  } catch (error) {
    return { ok: false, reason: 'network', detail: String(error && error.message ? error.message : error) }
  }
}

/**
 * Where a download lands: the session's own workspace, unless that workspace is
 * the harness default — then the panel's configured directory, because a default
 * workspace is a scratch area rather than a project.
 */
function resolveSaveDir(ctx, state, sessionId) {
  let fallback = ''
  try {
    const configured = typeof state?.saveDir === 'string' ? state.saveDir.trim() : ''
    fallback = configured
  } catch (error) {
    fallback = ''
  }
  let ownPath = ''
  let isDefault = false
  try {
    const registry = ctx.get('workspaceRegistry')
    if (registry && typeof registry.list === 'function') {
      const list = registry.list() || []
      const owning = list.find((entry) => Array.isArray(entry.sessionIds) && entry.sessionIds.includes(sessionId))
      const defaultId = registry.defaultWorkspaceId
        || (registry.state && registry.state.defaultWorkspaceId)
        || ''
      if (owning && typeof owning.path === 'string' && owning.path !== '') {
        ownPath = owning.path
        isDefault = defaultId !== '' && owning.id === defaultId
      }
    }
  } catch (error) {
    ownPath = ''
  }
  if (ownPath !== '' && !isDefault) return { dir: ownPath, source: 'workspace' }
  if (fallback !== '') return { dir: fallback, source: 'default' }
  const guess = join(homedir(), 'Pictures', 'agent-imagegen')
  return { dir: ownPath || guess, source: ownPath ? 'workspace' : 'home' }
}

/**
 * Raise the OS folder picker. The host lives on the same machine as the window,
 * so this is the only place in the chain that can turn "pick a folder" into a
 * real path — a browser dialog would hand back a handle without a path.
 * Windows only; elsewhere the panel keeps the text field.
 */
function pickFolder(initial) {
  if (process.platform !== 'win32') return Promise.resolve({ ok: false, reason: 'unsupported' })
  const start = String(initial || '').replace(/'/g, "''")
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
    'Add-Type -AssemblyName System.Drawing | Out-Null',
    '$top = New-Object System.Windows.Forms.Form',
    "$top.Text='agent-imagegen'",
    '$top.TopMost = $true',
    '$top.ShowInTaskbar = $false',
    "$top.FormBorderStyle='None'",
    "$top.StartPosition='Manual'",
    '$top.Size = New-Object System.Drawing.Size(1,1)',
    '$top.Location = New-Object System.Drawing.Point(-32000,-32000)',
    '$top.Show() | Out-Null',
    '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
    "$dialog.Description = '选择图片保存目录'",
    '$dialog.ShowNewFolderButton = $true',
    `if ('${start}' -ne '') { try { $dialog.SelectedPath = '${start}' } catch {} }`,
    '$result = $dialog.ShowDialog($top)',
    '$top.Close()',
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "if ($result -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }",
  ].join('; ')
  return new Promise((settle) => {
    let child
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command', script], {
        windowsHide: true,
      })
    } catch (error) {
      settle({ ok: false, reason: 'failed', detail: String(error && error.message ? error.message : error) })
      return
    }
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      try { child.kill() } catch {}
      settle({ ok: false, reason: 'timeout' })
    }, 180000)
    child.stdout?.on('data', (chunk) => { out += String(chunk) })
    child.stderr?.on('data', (chunk) => { err += String(chunk) })
    child.on('error', (error) => {
      clearTimeout(timer)
      settle({ ok: false, reason: 'failed', detail: String(error && error.message ? error.message : error) })
    })
    child.on('close', () => {
      clearTimeout(timer)
      const dir = out.trim()
      if (dir !== '') settle({ ok: true, dir })
      else settle({ ok: false, reason: err.trim() !== '' ? 'failed' : 'cancelled', detail: err.trim().slice(0, 200) })
    })
  })
}

function writeSaved(dir, name, bytes) {
  try {
    mkdirSync(dir, { recursive: true })
    const clean = String(name || 'image').replace(/[^\w.-]+/g, '-').slice(0, 80)
    const target = join(dir, clean)
    writeFileSync(target, bytes)
    return { ok: true, path: target }
  } catch (error) {
    return { ok: false, detail: String(error && error.message ? error.message : error) }
  }
}

/**
 * A smart-tool run paints on the canvas and tells nobody. Pull the finished
 * previews down and register them as a gallery job: that is what makes the
 * images appear in the panel strip (and gives /img a whitelisted path to
 * serve). Original bytes never leave mori, so these are ≤1024 px previews.
 */
async function captureRunImages(canvasId, run, saveTarget) {
  const ids = Array.isArray(run && run.assetIds) ? run.assetIds.filter((id) => typeof id === 'string' && id !== '') : []
  if (ids.length === 0) return []
  const jobId = `tool-${String(run.id ?? run.runId ?? newId('run'))}`
  const captured = []
  for (let index = 0; index < ids.length; index += 1) {
    const image = await moriImage(ids[index], canvasId)
    if (!image.ok) continue
    let buffer
    try {
      buffer = Buffer.from(image.data, 'base64')
    } catch {
      continue
    }
    if (buffer.length < 64) continue
    const ext = image.mime === 'image/png' ? '.png' : '.jpg'
    const dir = join(dataDir(), 'media')
    const file = join(dir, `${ids[index]}${ext}`)
    try {
      if (!existsSync(file)) {
        mkdirSync(dir, { recursive: true })
        writeFileSync(file, buffer)
      }
    } catch {
      continue
    }
    // The preview above is only ≤1024 px; the canvas holds the real thing and
    // mori now hands out the original bytes, so park one next to the preview.
    let saved = ''
    if (saveTarget && saveTarget.dir) {
      const original = await moriOriginal(ids[index], canvasId)
      if (original.ok) {
        const written = writeSaved(saveTarget.dir, `mori-${ids[index].slice(0, 8)}-${index + 1}${ext}`, original.bytes)
        if (written.ok) saved = written.path
      }
    }
    upsert(jobId, { model: 'mori', status: 'running', count: ids.length, item: { file, index } })
    captured.push({ assetId: ids[index], file, saved })
  }
  if (captured.length > 0) upsert(jobId, { status: 'completed', count: ids.length })
  return captured
}

/**
 * The gallery used to be fed only by runs that pass through this plugin, so an
 * image produced by the agent's own MCP calls never showed up in 最近生成. Watch
 * the session canvas instead: any image node we have not seen before is pulled
 * back as a preview and recorded, whoever generated it.
 */
const seenCanvasNodes = new Map()

async function syncCanvas(canvasId, saveTarget, options = {}) {
  const read = await moriCall('mori_read_canvas', { canvasId }, TOOL_TIMEOUT_MS)
  if (!read.ok) return { ok: false, reason: read.reason, detail: read.detail }
  const canvas = read.value || {}
  const nodes = Array.isArray(canvas.nodes) ? canvas.nodes : []
  const imageNodes = nodes.filter(
    (node) => node && node.type === 'image' && node.data && typeof node.data.assetId === 'string' && node.data.assetId !== '',
  )
  const current = new Set(imageNodes.map((node) => node.id))
  const before = seenCanvasNodes.get(canvasId)
  seenCanvasNodes.set(canvasId, current)
  // First sighting of a canvas normally only learns what is already there;
  // recording a hundred old nodes as "just generated" would be worse than
  // showing none. A canvas the agent created minutes ago is the exception: its
  // handful of nodes were drawn for this very request, so a first sighting on a
  // young board reports them instead of swallowing the first round.
  if (before === undefined && options.reportSeed !== true) {
    return { ok: true, seeded: true, revision: canvas.revision ?? null, total: current.size, fresh: [] }
  }
  const fresh = []
  for (const node of imageNodes) {
    if (before && before.has(node.id)) continue
    const assetId = node.data.assetId
    // A run that already passed through this plugin captured the same asset
    // under a `tool-…` job; one thumbnail per asset is enough.
    const known = (gallery && Array.isArray(gallery.jobs) ? gallery.jobs : []).some((job) =>
      (Array.isArray(job.items) ? job.items : []).some((item) => typeof item.file === 'string' && item.file.includes(assetId)),
    )
    if (known) continue
    const image = await moriImage(assetId, canvasId)
    if (!image.ok) continue
    let buffer
    try {
      buffer = Buffer.from(image.data, 'base64')
    } catch {
      continue
    }
    if (buffer.length < 64) continue
    const ext = image.mime === 'image/png' ? '.png' : '.jpg'
    const dir = join(dataDir(), 'media')
    const file = join(dir, `${assetId}${ext}`)
    try {
      if (!existsSync(file)) {
        mkdirSync(dir, { recursive: true })
        writeFileSync(file, buffer)
      }
    } catch {
      continue
    }
    let saved = ''
    if (saveTarget && saveTarget.dir) {
      const original = await moriOriginal(assetId, canvasId)
      if (original.ok) {
        const written = writeSaved(saveTarget.dir, `mori-${assetId.slice(0, 8)}${ext}`, original.bytes)
        if (written.ok) saved = written.path
      }
    }
    upsert(`mori-${assetId}`, { model: 'mori', status: 'completed', count: 1, item: { file, index: 0 }, session: null })
    fresh.push({ assetId, file, saved })
  }
  return { ok: true, seeded: false, revision: canvas.revision ?? null, total: current.size, fresh }
}

/** Reading more than a few boards per poll costs more than it can ever show. */
const SYNC_CANVAS_LIMIT = 3

/**
 * A board created this recently holds this task's images; one with a year of
 * history does not. An hour is generous enough to cover a long generation run
 * and short enough to never catch yesterday's session.
 */
const YOUNG_CANVAS_MS = 60 * 60_000

/**
 * Which canvases one poll should read, most-likely first.
 *
 * The old order started at `defaultCanvasId`, which is a literal old board
 * rather than "the one being drawn on", so a run that wrote anywhere else left
 * 最近生成 empty. The agent's own board comes first now: it is the only id that
 * follows the images. Then what the user pinned, then whatever the caller named,
 * and the account default last, so its behaviour is still covered.
 */
function canvasCandidates(settings, requested, fallback) {
  const out = []
  const push = (id) => {
    const value = typeof id === 'string' ? id.trim() : ''
    if (value === '' || value.length > 120 || out.includes(value)) return
    out.push(value)
  }
  push(settings && settings.agentCanvasId)
  push(settings && settings.toolPlan && settings.toolPlan.canvasId)
  push(settings && settings.canvasId)
  for (const id of Array.isArray(requested) ? requested : []) push(id)
  push(fallback)
  return out.slice(0, SYNC_CANVAS_LIMIT)
}

/** The boards this account created so recently that their images are new. */
function youngCanvasIds(listed, now = Date.now()) {
  const ids = new Set()
  if (!listed || !listed.ok) return ids
  for (const row of listed.canvases) {
    // The platform has answered with both an ISO string and an epoch number
    // across versions; an unreadable value means "unknown age", never "young".
    const at = typeof row.created === 'number' ? row.created : Date.parse(String(row.created ?? ''))
    if (Number.isFinite(at) && now - at <= YOUNG_CANVAS_MS && now >= at) ids.add(row.id)
  }
  return ids
}

/**
 * Find the board the agent made for this conversation.
 *
 * The prompt tells the agent to create a canvas named X when the panel only has
 * a name; the id it gets back never travels to the panel, so the poll could not
 * follow it. The name is exact and user-chosen, and names are not unique on the
 * platform, so the newest live match is the one this turn used.
 */
async function canvasByName(name) {
  const wanted = typeof name === 'string' ? name.trim() : ''
  if (wanted === '') return ''
  const listed = await listCanvases(false)
  if (!listed.ok) return ''
  let best = null
  for (const row of listed.canvases) {
    if (row.live === false || row.name !== wanted) continue
    if (!best || row.updated > best.updated) best = row
  }
  return best ? best.id : ''
}

/**
 * Resolve every canvas one poll should read.
 *
 * `returned` is what the panel sent; `settings` is the session's effective view.
 * `adopted` is a canvas found by name — the caller stores it, because only the
 * apply() closure owns the cached state.
 */
async function resolveSyncCanvases(settings, returned) {
  const effective = { ...settings }
  const adopted = await canvasByName(effective.agentCanvasId ? '' : effective.canvasName)
  if (adopted !== '') effective.agentCanvasId = adopted
  let fallback = ''
  const paths = canvasCandidates(effective, returned, '')
  if (paths.length === 0) {
    const listed = await listCanvases(true)
    fallback = listed.ok ? String(listed.defaultCanvasId || '') : ''
  }
  return { ids: canvasCandidates(effective, returned, fallback), adopted }
}

/**
 * Remember the board the agent was told to use.
 *
 * Called from the two places that hand a canvas over (prompt assembly and the
 * smart-tool handoff). Returns the new state to store, or null when nothing
 * changed. Pure enough to be called from a prompt callback: it never throws, and
 * a bookmark that cannot be written must not break a prompt.
 */
function noteAgentCanvas(session, canvasId) {
  const id = typeof canvasId === 'string' ? canvasId.trim() : ''
  if (id === '' || id.length > 120) return null
  try {
    const disk = readState()
    const current = settingsOf(disk, session)
    if (current.agentCanvasId === id) return null
    if (current.platform !== 'mori') return null
    const next = storeSession({ ...disk }, session, normalize({ agentCanvasId: id }, current))
    writeState(next)
    return next
  } catch {
    return null
  }
}

const POLICY_IDS = ['off', 'auto', 'manual']

/* ------------------------------------------------------------------ updates */

/** Compare dotted versions; returns 1 / 0 / -1. */
function cmpVersion(a, b) {
  const pa = String(a || '0').split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = String(b || '0').split('.').map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

/**
 * The newest DSH tag in a `/releases` page, or '' when that page has none.
 *
 * The list endpoint is *published order*, so the first usable row is the wrong
 * answer: it is version-ordered here, and the host tags (`codex-v…`,
 * `workbuddy-v…`) are filtered out by shape rather than by name, so a new host
 * line needs no change here.
 */
function pickDshTag(releases) {
  const tags = (Array.isArray(releases) ? releases : [])
    .map((row) => String((row && row.tag_name) || '').trim())
    .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag))
  if (tags.length === 0) return ''
  return tags.reduce((best, tag) => (cmpVersion(tag.slice(1), best.slice(1)) > 0 ? tag : best))
}

/** The version this process was started from (replaced files only count after a restart). */
function selfVersion() {
  try {
    return String(JSON.parse(readFileSync(join(SELF_DIR, 'package.json'), 'utf8')).version || '0.0.0')
  } catch {
    return '0.0.0'
  }
}

let feedCache = { at: 0, value: null }

const JSON_HEADERS = { accept: 'application/json', 'cache-control': 'no-cache' }

/**
 * One GET, reduced to `{ ok, value | why, ms }`.
 *
 * Timing is part of the answer: "network" told the reader nothing, and the whole
 * point of the three-stage lookup is that the stages fail at different speeds.
 */
async function timedJson(url, headers, timeoutMs) {
  const started = Date.now()
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
    const ms = Date.now() - started
    if (!response.ok) return { ok: false, why: `http-${response.status}`, ms }
    return { ok: true, value: await response.json(), ms }
  } catch (error) {
    return { ok: false, why: String(error && error.message ? error.message : error), ms: Date.now() - started }
  }
}

/**
 * Reads the newest published feed, in three stages, and reports every stage.
 *
 * `fresh` skips the 6h cache. A failed check is *reported*, never thrown: the
 * panel renders the reason and offers a retry. `detail` carries one line per
 * source — `host: version` when it answered, `host: http-404` when it did not —
 * so a stale mirror and a blocked one are told apart by the text, not by luck.
 */
async function fetchFeed(fresh) {
  const now = Date.now()
  if (!fresh && feedCache.value && now - feedCache.at < UPDATE_TTL_MS) return feedCache.value
  const notes = []
  const candidates = []

  // Stage 1: which release exists. Unauthenticated GitHub API calls are limited
  // to 60/hour per IP, so a 403 is expected on a busy day and simply falls through.
  const api = await timedJson(
    GITHUB_API,
    { accept: 'application/vnd.github+json', 'user-agent': 'agent-imagegen' },
    8000,
  )
  const tag = api.ok ? String((api.value && api.value.tag_name) || '').trim() : ''
  // `/releases/latest` orders by publish time, not by version, and this repo also
  // carries the Codex and WorkBuddy lines (`codex-v<ver>` / `workbuddy-v<ver>`).
  // Taking such a tag would point stage 2 at a feed path that belongs to another
  // host — it only looks harmless because the feeds happen to sit at the repo root.
  // Accept DSH tags only.
  let dshTag = /^v\d+\.\d+\.\d+$/.test(tag) ? tag : ''
  const tagNote = api.ok ? (tag === '' ? 'no-tag' : dshTag ? dshTag : `${tag} (not a DSH tag, ignored)`) : api.why
  notes.push(`${GITHUB_API_HOST}: ${tagNote} (${api.ms} ms)`)

  // Stage 1b: `/releases/latest` belongs to another host line, or the call failed.
  // Ask the list endpoint which DSH tag exists instead of letting stage 2 go dark —
  // that empty stage is exactly how "a new version shows up as no update at all".
  if (dshTag === '') {
    const list = await timedJson(
      GITHUB_API_LIST,
      { accept: 'application/vnd.github+json', 'user-agent': 'agent-imagegen' },
      8000,
    )
    if (!list.ok) {
      notes.push(`${GITHUB_API_HOST} releases: ${list.why} (${list.ms} ms)`)
    } else {
      const rows = Array.isArray(list.value) ? list.value.length : 0
      const picked = pickDshTag(list.value)
      if (picked === '') notes.push(`${GITHUB_API_HOST} releases: no DSH tag in ${rows} (${list.ms} ms)`)
      else {
        dshTag = picked
        notes.push(`${GITHUB_API_HOST} releases: ${picked} (best of ${rows}) (${list.ms} ms)`)
      }
    }
  }

  // Stage 2: that tag's own feed, on the immutable path. Both hosts, because this
  // is the only stage that can see a release the moving mirrors have not indexed
  // yet; losing it to a single 404 is exactly how a user "does not get the update".
  for (const url of tagFeedUrls(dshTag)) {
    const got = await timedJson(`${url}?t=${now}`, JSON_HEADERS, 10_000)
    const host = feedHost(url)
    if (got.ok && got.value && typeof got.value.version === 'string') {
      notes.push(`${host}: ${got.value.version} (${got.ms} ms)`)
      candidates.push({ feed: got.value, source: host })
    } else {
      notes.push(`${host}: ${got.ok ? 'bad-feed' : got.why} (${got.ms} ms)`)
    }
  }

  // Stage 3: the fallback list, all of it — the winner is the newest version, not
  // the first 200. A mirror that lags three releases must not decision the answer.
  for (const feedUrl of UPDATE_FEEDS) {
    const host = feedHost(feedUrl)
    const got = await timedJson(`${feedUrl}?t=${now}`, JSON_HEADERS, 10_000)
    if (!got.ok) {
      notes.push(`${host}: ${got.why} (${got.ms} ms)`)
      continue
    }
    if (!got.value || typeof got.value.version !== 'string') {
      notes.push(`${host}: bad-feed (${got.ms} ms)`)
      continue
    }
    notes.push(`${host}: ${got.value.version} (${got.ms} ms)`)
    candidates.push({ feed: got.value, source: host })
  }

  const winner = newestFeed(candidates)
  if (!winner) return { ok: false, reason: 'network', detail: notes.join('; ') }
  feedCache = { at: now, value: { ok: true, feed: winner.feed, source: winner.source, detail: notes.join('; ') } }
  return feedCache.value
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/**
 * Minimal ZIP reader: walks the central directory and inflates stored/deflated
 * entries. No dependency, no shelling out to Expand-Archive (which is Windows
 * only). Rejects anything that would escape the target directory.
 */
function unzipTo(buffer, target) {
  const read = (offset, length) => buffer.subarray(offset, offset + length)
  let eocd = -1
  for (let i = buffer.length - 22; i >= 0 && i > buffer.length - 65_557; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('not a zip')
  const count = buffer.readUInt16LE(eocd + 10)
  let pointer = buffer.readUInt32LE(eocd + 16)
  const written = []
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(pointer) !== 0x02014b50) break
    const method = buffer.readUInt16LE(pointer + 10)
    const compressedSize = buffer.readUInt32LE(pointer + 20)
    const nameLength = buffer.readUInt16LE(pointer + 28)
    const extraLength = buffer.readUInt16LE(pointer + 30)
    const commentLength = buffer.readUInt16LE(pointer + 32)
    const localOffset = buffer.readUInt32LE(pointer + 42)
    const name = buffer.toString('utf8', pointer + 46, pointer + 46 + nameLength)
    pointer += 46 + nameLength + extraLength + commentLength
    if (name.endsWith('/')) continue
    const clean = name.replace(/\\/g, '/')
    if (clean.startsWith('/') || clean.split('/').includes('..')) throw new Error('unsafe path')
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) continue
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const start = localOffset + 30 + localNameLength + localExtraLength
    const raw = read(start, compressedSize)
    const bytes = method === 0 ? raw : inflateRawSync(raw)
    const full = join(target, ...clean.split('/'))
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, bytes)
    written.push(clean)
  }
  if (!written.length) throw new Error('empty zip')
  return written
}

function listFiles(dir, prefix, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) listFiles(full, relative, out)
    else out.push(relative)
  }
  return out
}

/**
 * Downloads the published zip, verifies its sha256, then replaces this plugin's
 * own files. The previous files are kept under `.backup/<version>/` so a bad
 * release can be rolled back by hand. Requires a DSH restart to take effect:
 * the running Host keeps the modules it already imported.
 */
async function applyUpdate(info) {
  if (!info) return { ok: false, reason: 'no-url' }
  // A release is published on three hosts and only some of them work from a given
  // network: jsDelivr answers 301 to raw.githubusercontent.com for .zip files until
  // it has the file cached, and raw is unreachable from mainland China. So the feed
  // lists every mirror and we take the first one that hands back bytes with the
  // right checksum. `url` is still honoured for older feeds.
  const urls = updateSources(info)
  if (urls.length === 0) return { ok: false, reason: 'no-url' }
  const current = selfVersion()
  if (cmpVersion(info.version, current) <= 0) return { ok: false, reason: 'not-newer', current }

  let buffer = null
  const failures = []
  for (const url of urls) {
    const host = feedHost(url)
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
      if (!response.ok) {
        failures.push(`${host}: http-${response.status}`)
        continue
      }
      const bytes = Buffer.from(await response.arrayBuffer())
      if (typeof info.sha256 === 'string' && info.sha256 !== '' && sha256(bytes) !== info.sha256.toLowerCase()) {
        failures.push(`${host}: checksum`)
        continue
      }
      buffer = bytes
      break
    } catch (error) {
      failures.push(`${host}: ${String(error && error.message ? error.message : error)}`)
    }
  }
  if (buffer === null) {
    return {
      ok: false,
      reason: failures.some((line) => line.includes('checksum')) ? 'checksum' : 'network',
      detail: failures.join('; '),
    }
  }

  const staging = mkdtempSync(join(SELF_DIR, '.update-'))
  try {
    const names = unzipTo(buffer, staging)
    const root = names.some((name) => name.startsWith('agent-imagegen/'))
      ? join(staging, 'agent-imagegen')
      : staging
    const backup = join(SELF_DIR, '.backup', current)
    mkdirSync(backup, { recursive: true })
    for (const file of UPDATE_FILES) {
      const source = join(root, file)
      if (!existsSync(source)) continue
      const dest = join(SELF_DIR, file)
      if (existsSync(dest)) copyFileSync(dest, join(backup, file))
      copyFileSync(source, dest)
    }
    for (const dir of UPDATE_DIRS) {
      const source = join(root, dir)
      if (!existsSync(source)) continue
      mkdirSync(join(backup, dir), { recursive: true })
      for (const file of listFiles(source, '', [])) {
        const dest = join(SELF_DIR, dir, ...file.split('/'))
        if (existsSync(dest)) copyFileSync(dest, join(backup, dir, ...file.split('/')))
        mkdirSync(dirname(dest), { recursive: true })
        copyFileSync(join(source, ...file.split('/')), dest)
      }
    }
    feedCache = { at: 0, value: null }
    return { ok: true, from: current, to: info.version, backup }
  } catch (error) {
    return { ok: false, reason: 'unpack', detail: String(error && error.message ? error.message : error) }
  } finally {
    try { rmSync(staging, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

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

function homeDir() {
  return process.env.DSH_HOME ?? join(homedir(), '.dsh')
}

function dataDir() {
  return join(homeDir(), 'agent-imagegen')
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

function totalSpend(ledger, since) {
  let sum = 0
  for (const entry of ledger.entries) {
    if (!Number.isFinite(entry?.cost)) continue
    if (Number.isFinite(since) && !(entry.at > since)) continue
    sum += entry.cost
  }
  return sum
}

function recordCost(jobId, cost, at) {
  if (typeof jobId !== 'string' || jobId === '' || !Number.isFinite(cost)) return
  const ledger = readLedger()
  const rounded = Math.max(0, Math.round(cost))
  const entry = ledger.entries.find((item) => item.jobId === jobId)
  if (entry) {
    entry.cost = rounded
    entry.at = at
  } else {
    ledger.entries.push({ jobId, cost: rounded, at })
  }
  ledger.entries = ledger.entries.slice(-LEDGER_LIMIT)
  writeJson(ledgerPath(), ledger)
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
  // style — sanitised by shape, capped at one (see LIBRARY_STYLE_LIMIT).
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

/** Settings a conversation may override; everything else stays account-wide. */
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
  // The parsed file is the BASE, not a patch: `normalize` only honours
  // `p.sessions === null`, so passing the file as the patch silently dropped
  // every per-conversation override on each read — one `/set` in another
  // conversation, or a single `/sync` bookmark, was enough to reset the board,
  // the switch and the tool plan of every other conversation.
  return normalize({}, readJson(statePath(), DEFAULTS))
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
    let blown = false
    req.on('data', (chunk) => {
      if (blown) return
      size += chunk.length
      if (size > limit) {
        // Drain the rest instead of killing the socket: a destroyed request shows
        // up in the browser as an opaque "Failed to fetch", which tells nobody
        // which limit was hit.
        blown = true
        chunks.length = 0
        reject(new Error('too large'))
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

function dropSnippet(jobId, index) {
  return [
    '```powershell',
    `$d = Join-Path $env:DSH_HOME 'agent-imagegen\\pending'`,
    `New-Item -ItemType Directory -Force -Path $d | Out-Null`,
    `$j = @{ jobId='${jobId}'; index=${index}; count=<张数>; cost=<actualCost>; file='<该图本地路径>'; session=$env:DSH_SESSION_ID } | ConvertTo-Json -Compress`,
    `[IO.File]::WriteAllText((Join-Path $d '${jobId}-${index}.json'), $j, [Text.UTF8Encoding]::new($false))`,
    '```',
    '',
    '（必须用 `[IO.File]::WriteAllText` 写，不要用 `Set-Content -Encoding utf8`：PowerShell 5.1 会加 BOM，JSON 解析会失败。）',
  ].join('\n')
}

/** Shared tail for every mode that may actually spend credits. */
function tailSection() {
  return [
    '',
    '## 逐张返图（重要，不要攒批）',
    '',
    '多张时不许等全部出完再给用户看。generation_status 的 results 每多出一条新图，就立刻做完这三步再继续轮询：',
    '',
    '1. `generation_result(jobId, index)` 取这一张，把图片直接贴进对话；',
    '2. 记下它返回的本地路径，写入画廊投递文件：',
    '',
    dropSnippet('JOB_ID', 0),
    '',
    '   把 `<张数>`、`<该图本地路径>` 换成真实值，`<actualCost>` 用 generation_status 返回的本任务实际消耗积分（最后一张时给最终值，重复写同一个 jobId 不会重复计账）。`session` 必须原样保留——历史记录按会话隔离。控制条会在两秒内把它显示成缩略图，用户不必等整批结束。',
    '3. 回去再查 generation_status，重复直到全部出完。',
    '',
    '全部完成后报告 jobId、实际消耗积分与图片落盘目录。',
  ]
}

function paramLines(state) {
  const platform = platformOf(state.platform)
  const model = modelIn(state.platform, state.model) ?? platform.models[0]
  const lines = [
    `- 平台：${platform.label}（工具前缀 ${platform.toolPrefix}）`,
    `- 模型：${model.label}（${model.id}）`,
    `- 宽高比：${state.ratio}`,
    `- 分辨率：${String(state.resolution).toUpperCase()}`,
  ]
  if (platform.hasChannel) lines.push(`- 渠道：${channelLabel(state.mode)}`)
  if (platform.hasQuality && state.quality) {
    lines.push(`- 质量：${MORI_QUALITY_LABELS[state.quality] ?? state.quality}（${state.quality}）`)
  }
  lines.push(`- 批量张数：${state.count}`)
  if (platform.id === 'mori') {
    lines.push(`- 画布：${state.canvasId
      ? `${state.canvasId}（面板已指定）`
      : state.canvasName
        ? `新建「${state.canvasName}」`
        : '新建（名字由你定）'}`)
    const styles = Array.isArray(state.libraryStyleIds) ? state.libraryStyleIds : []
    lines.push(styles.length
      ? `- 审美风格库：${styles.length} 个（${styles.join('、')}）`
      : '- 审美风格库：未选（任务明确对应某种观感时，可以自己从库里挑，见下面的规矩）')
  }
  lines.push(`- 单次预算上限：${state.maxEstimatedCost} ${platform.budgetUnit}`)
  return lines
}

/**
 * Which image MCPs are actually wired into this deployment? The panel and the
 * prompt are useless without the matching server, so both layers report the
 * answer instead of promising tools that will fail as UNKNOWN_TOOL.
 */
function probeTools(ctx) {
  const ready = { artclaw: false, mori: false }
  try {
    const tools = ctx.get('tools')
    const list = tools && typeof tools.definitions === 'function'
      ? tools.definitions()
      : tools && typeof tools.schemas === 'function' ? tools.schemas() : []
    if (Array.isArray(list)) {
      for (const tool of list) {
        const name = typeof tool?.name === 'string' ? tool.name : ''
        if (name.startsWith('mcp__artclaw__')) ready.artclaw = true
        else if (name.startsWith('mcp__mori__')) ready.mori = true
      }
    }
  } catch {
    /* an unreadable registry means "not ready", never "assume ready" */
  }
  return ready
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

/** The panel is a settings surface, not a command channel. */function panelNoiseSection() {
  return [
    '## 面板改动不是生图指令',
    '',
    '那个悬浮按钮是他的**操作面板**，不是命令通道。他调比例、分辨率、质量、张数、画布、开关策略，都只是把参数拨到他想要的位置——**那不是"再出一张"的授权**。',
    '',
    '- **一条消息一次出图。** 他这句话里没有画面 / 图片需求，就不生图，哪怕面板这一轮被拨了十次。',
    '- **已提交的任务不追。** 一个任务提交之后，面板再变只影响"下一次"出图的取值，不要因为参数变了就补一版给他对比——除非他明确说「再来一版」「换这个参数再试」。',
    '- **等图时他拨面板，是无聊，不是下单。** 这时唯一该做的是把已提交那次等到、看准、报清楚；不要在等待期间追加提交。',
    '- 参数变化有没有被记住，一句话说明就够（例如「质量已切到极致，下次出图按这个走」），**不要用一次生图去证明它**。',
  ].join('\n')
}

function promptText(state, ready = { artclaw: true, mori: false }) {
  const policy = state.policy ?? 'off'
  // Off must be indistinguishable from a DSH without this plugin: inject nothing.
  if (policy === 'off') return ''

  const platform = platformOf(state.platform)
  const wired = Boolean(ready && ready[platform.id])

  // The panel is on but this deployment has no MCP for the chosen platform: say
  // so instead of sending the agent after tools that fail as UNKNOWN_TOOL — and
  // say it loudly enough that it does not quietly fall back to the other one.
  if (!wired) {
    return [
      `# 生图控制条（未接入 ${platform.label} MCP）`,
      '',
      `用户把控制条切到了「${policy === 'auto' ? '自动' : '手动'}」，平台选的是 ${platform.label}，但本会话里没有 ${platform.toolPrefix}* 工具，说明这台 DSH 还没接入 ${platform.label} MCP。`,
      '',
      `这一轮**不要尝试调用 ${platform.label} 相关工具**，也不要假装能生图，更不要改用一个平台的工具凑合——他选的就是 ${platform.label}。按用户这一轮的真实需求正常完成工作，然后在末尾用一句话说明：控制条已开启但缺少 ${platform.label} MCP，需要在 DSH 的 MCP 设置里接上 \`${platform.endpoint}\` 并配好 ${platform.tokenName}，或者把控制条切回关闭。`,
      '',
      '不要反复提醒，一次足够。',
    ].join('\n')
  }

  const banned = `\n\n**跨平台**：这一轮只用 ${platform.toolPrefix}* 的工具，不要调用另一个平台的生图工具，也不要为了"试试哪个好用"两个都调。`

  if (platform.id === 'mori') return moriPrompt(state, policy, banned)

  const flow = '执行方式：models_list 确认可用 → generation_quote（type=image，带上 model/ratio/resolution/mode/count 与 maxEstimatedCost）→ 用返回的 quoteId 调 generation_submit → generation_status 轮询 → generation_result 取图。prompt 文案由你撰写。'

  if (policy === 'auto') {
    return [
      '# artclaw 生图控制条（自动模式：参数由你决定）',
      '',
      '用户把出图的决定权交给了你。判断标准只有一个：这一轮对话是否真的需要一张图。需要就生，不需要就不要为了用工具而生图。',
      '',
      '**参数由你定。** 按任务实际需要选模型、宽高比、分辨率、渠道、张数；控制条上的值只是他的历史偏好，与任务冲突时以你的判断为准（比如任务明显要竖构图，而面板停在横构图，就用竖的）。',
      '',
      '面板上展示的偏好（仅供参照）：',
      ...paramLines(state),
      '',
      flow,
      '',
      scenarioSection(),
      '',
      '## 三类场景怎么处理',
      '',
      '- **A**：判断生图有必要就直接生；拿不准他要不要图、或这是新会话第一次可能出图，就先给一句话方案（模型 / 比例 / 分辨率 / 张数 / 预计积分）再动手。',
      '- **B**：**流畅优先**。任务推进到需要图就先生，别停下来问，参数自己配到位（按载体定比例、按内容定张数和风格）。只有累计会超预算时才停。',
      '- **C**：不生图，也不要问。这类任务给了图反而是噪音。',
      '',
      `**预算是硬约束。** 累计预计消耗不得超过 ${state.maxEstimatedCost} 积分；装不下就自己降档（减张数、降分辨率、换更便宜的模型），并在报告里说明降了什么。`,
      banned,
      ...tailSection(),
    ].join('\n')
  }

  return [
    '# artclaw 生图控制条（手动模式：面板参数为准，载体可让位）',
    '',
    '用户已把控制条切到手动模式。面板上这些值是他定的基准，默认照用，不要反问这些选项：',
    '',
    ...paramLines(state),
    '',
    flow,
    '只有当他本轮明确要求换模型、换比例、换分辨率或换张数时才覆盖上面的值，并在结果里说明你改了哪一项。',
    '',
    scenarioSection(),
    '',
    '## 三类场景怎么处理',
    '',
    '### A 单图型 —— 直接生，严格按面板',
    '',
    '只要他这句话可以被理解为想要一张图——给出一个产品或场景名词、要求设计 / 渲染 / 画 / 出图 / 看效果、描述画面——就**直接生**，不要先问能不能生。参数一个不动。',
    '',
    '例外：他明确说不要图、或让你这轮只做文字 / 代码部分时，不生。',
    '',
    '### B 任务型 —— 面板是画布基准，不是逐张铁律',
    '',
    '这类任务里，图幅和数量由载体决定，硬套面板参数会产出废图（给 PPT 塞一张竖图、给产品主图塞 21:9）。所以要按下面的优先级让位，而不是死守：',
    '',
    '- **比例 / 分辨率**：载体优先。PPT / 演示页用 16:9，网页 hero 用 21:9 或 16:9，产品主图与图标用 1:1，移动界面截图用 9:16，印刷物料按版面定。载体没要求时（比如只是做一页封面）才回落到面板值。',
    '- **张数**：面板张数是**每批上限**，不是总量。任务需要 6 张就分两批提交（每批不超过面板值，且每批单独 quote 一次）。',
    '- **模型 / 渠道**：保持面板值。这是他的成本与画质偏好，和载体无关。',
    '- **预算**：硬约束，跨批累计计算。',
    '',
    '**让位要事前声明，不要事后解释。** 任务一开头就说清楚计划：要出几张、什么比例、为什么这么定、预计花多少积分。一句话即可，然后继续干活，不要等批复。',
    '只有载体客观要求不同图幅时才让位；如果他只是要"一张图"而没有载体约束，就老老实实按面板。',
    '',
    '### C 无关型 —— 不生，但可以问一句',
    '',
    '写代码、讲原理、查资料这类任务不生图。但如果图能让解释明显更好懂（机制示意、结构拆解、流程对比），可以在交付完文字之后附一句询问：要不要我出一张图解？',
    '',
    '**这句问话不许阻塞交付**：先把文字内容完整给出，问句放在末尾，然后继续做后面的工作，不要停下来等他回答。',
    '',
    `**预算是硬约束。** 累计预计消耗不得超过 ${state.maxEstimatedCost} 积分；超了就按上面的优先级降到预算内（先减张数，再降分辨率），并在结果里说明；实在装不下再停下来问他。`,
    '',
    panelNoiseSection(),
    '',
    banned,
    ...tailSection(),
  ].join('\n')
}

/**
 * mori half of the prompt.
 *
 * The two platforms do not share a call shape, so this is not the artclaw text
 * with a different tool prefix: mori需要先有 canvas 和 revision、预算字段叫
 * maxPoints、没有渠道、质量档随模型变、而且原图不出画布。把 artclaw 的流程换个
 * 前缀套过来，第一次调用就会因为缺 canvasId/expectedRevision 失败。
 */
/**
 * Smart tools are pre-written multi-step workflows with tuned prompts. Paying
 * their token cost once beats writing an equivalent 1500-character prompt, but
 * only when the task actually matches one. In manual mode the entry points stay
 * the user's (the panel hands over a preparationId), so the agent must not
 * prepare plans on its own.
 */
/**
 * Which tool for which job, in one screen. Written from a live scan of all 22
 * tools (id + title + inputs + bound settings), because the ids roll over and the
 * listings say "创意造型" without telling you it wants a shape reference and a
 * scenario. Match on the title, never on the id.
 */
function toolCueSection() {
  return [
    '## 22 个工具各自要什么（查表用的，不是任务清单）',
    '',
    '- **从零出方向**：优先能接受空图槽（只吃文字方向）的工具；要图的先看它要几张、我有没有。发散板一格是一个不同方案，选完必须裁格放大。',
    '- **换角度**：`正交多视角`（要 product → 出三视图）、`视角探索者 Shot Explorer`（要 product）',
    '- **结构 / 部件**：`部件拆解与再设计工作室`（要 product，可带 7 张参考）、`产品部件拆解与再设计工作室`（builtin，字段最全：拆分依据 / 部件组合 / 手动框选 / 融合权重 / 锁定项）',
    '- **局部改造**：`局部细节融合`（product + detail + region 文字）',
    '- **形态融合**：`AI 产品原型设计师`（product + ≤2 张参考）',
    '- **场景与布光**（都只吃 1 张 product）：`商业场景渲染`（+风格图）、`场景元素编辑`（增 / 删 / 换元素）、`暗调氛围布光`、`标准影棚布光`、`液体塑光`',
    '- **包装**：`包装设计工作室 PackageForge Pro`（product + designConfig）、`标签再设计`（product + label）',
    '- **CMF**：`CMF 材质实验室`（product + reference）',
    '- **线稿**：`线稿约束设计`（sketch + 方向）、`CAD 线稿转换器`（product → 线稿）',
    '- **品牌样机**：`样机工坊 Mockup Studio`（product + target）',
    '',
    '三条容易踩的：①上面前九类的比例 / 分辨率是**工具绑死的**（多为 4:5·2K 或 16:9·1K），面板参数对它无效，别去改；②社区系列吃 `designConfig` JSON——按 `defaults` 改关键项，**不要整段重写**；③发散板不是"天然一致"，选完不裁格就派生，后续会带进九格版式。',
    '',
    '这张表只是"要用的时候查它要什么"。**别拿它当任务清单对着找活干**——一次任务整张表都不用，是正常结果。',
  ].join('\n')
}

/**
 * The order fix. Everything else in this section assumes the agent already knows
 * what each candidate needs; without this step it writes the tool list first and
 * only then discovers the reference images it plans around do not exist. Stated
 * before the gate on purpose — reading the forms is what makes a gate answerable.
 */
function toolFormSection() {
  return [
    '## 出清单之前：先把候选工具的输入读完',
    '',
    '**硬动作**：写清单之前，必须对每个候选调 `mori_get_smart_tool`，读 `inputs` 的 required 与 maxImages，逐项对：哪张图已在画布上、哪张还缺、哪个空槽可留空。这张对照就是清单「素材：」行的来源——**抄进去，别在脑子里过一遍就算**。**跳过这步，清单就是猜的。**',
    '',
    '顺序：`mori_list_smart_tools` → **逐个 `mori_get_smart_tool`** → 清单与三选 → prepare → run。写在读表单之前，等于先定工具、再发现没有它要的输入。',
  ].join('\n')
}

/**
 * Long autonomous runs need consent. Without this gate the agent happily chains
 * anchor → crop → views → CMF and the user only sees the bill, which is exactly
 * what happened the first time. The prompt has to name the exception to its own
 * "don't stop to ask" rule, or the two instructions just cancel out.
 */
function pipelineGateSection() {
  return [
    '## 长任务开跑前：先停一次，给三个选择',
    '',
    '**命中任一条就停**：① 要 ≥2 个阶段 ② 要连跑 ≥2 个工具 ③ 预估 >25 积分。**三条是"或"，不是"且"**——成立一条就是长任务，别用"才几分、不到 25"把自己说服过去。**裁格放大（`mori_image_action` 的 regions / upscale）不算一个阶段**——它是取图的收尾动作，不单独触发这道闸门。**这类任务在读完候选表单之后再停下来**，把下面三行给他（不是问"要不要继续"，是给选择）：',
    '',
    '```',
    '阶段：（每阶段写：做什么 · 用哪个工具 · 它要求什么输入 · 我现在有没有）',
    '素材：（每个阶段工具的必填图槽，标 ✓/✗，并写清怎么补：画布已有 / 本会话已产出（面板「最近生成」里能直接选到 assetId）/ mori_import_image / 等上一阶段产出）',
    '预估：（每阶段写：大概几分 · 合计）· 预计多久',
    '请选：1 全自动 ｜ 2 审核首张锚图 ｜ 3 审核每轮',
    '```',
    '',
    '**工具名必须来自这一轮现查的表单。** 模板故意不给：给了就被抄进清单，等发现素材没有时闸门已过。',
    '',
    '**闸门给在第一个扣积分的动作之前**：`prepare` 零积分，`analyze` 与 `run` 都扣。普通工具：读表单 → prepare 算价 → 三选 → run；带 `analysisTasks` 的：读表单 → **三选** → `analyze` → `prepare` → `run`。别为拿准价先 analyze，那是把付费挪到闸门前。',
    '',
    '**prepare 之前逐槽核对素材。** 平台会在 `prepare` 时拦下缺的必填图槽并报「请添加 XX」。清单里的「素材：」行不是复述上面的模板，是从每个候选工具的 `inputs` 里把 `required && type === \'image\'` 的槽位抄出来，逐个标 ✓/✗，缺的写明怎么补（画布已有 / 本会话已产出、面板「最近生成」里能直接选 / `mori_import_image` / 等上一阶段产出）。**补不上的阶段不要写进清单**——承诺一个素材拿不到的阶段，比少给一项更糟。',
    '',
    '**执行中可以换工具。** 跑起来发现不匹配，**只要交付范围、预算、审核方式没变**，可以直接换并说明换了什么、为什么；加预算或改范围才回来问。',
    '',
    '**预估口径**：能 prepare 就先 prepare（零积分）用返回的 `totalPoints`；带识别的闸门时**拿不到准价**（`analyze` 自己扣分且不单报），按"1 张 ≈1.5 × 张数 + 识别费"估，写明「粗估，识别费另计」。量级必须对。',
    '',
    '**这一条例外高于「流畅优先、别停下来问」。** 他选完之后：',
    '',
    '- **1 全自动**：一路跑到底，只在失败、超预算、或需要他挑图时才停。但**每个阶段落地就顺手把这一阶段的图发出来**——消息不打断执行，攒到最后一次返图，他会以为卡死了。',
    '- **2 审核首张锚图**：跑完第一阶段（出锚图那步，含裁格放大）就停，把图给他点头；之后不再停。',
    '- **3 审核每轮**：每个阶段结束都停一次，把该阶段的图和积分报出来再继续。',
    '',
    '报成果时**发散板要编号**（"第 1 行第 2 列"），他要指定"用第 5 格"时才知道裁哪块；裁完先看一眼，**裁偏就重新裁格**（按行列重算 0–1 坐标），**仍偏就暂停依赖这张锚图的阶段**并说明卡在哪。**不要退回整板当锚图**——整板会把九格版式带进后续，锚图链当场断。',
    '',
    '**阶段之间必做两件事**：重读 `mori_read_canvas` 拿新 `revision`（run 落图会把 revision 推 2）；确认上一阶段产出已是画布上的节点、拿到新的 `assetId` 才能当下一阶段的输入。**任一阶段失败就停**——锚图没定下来就派生，后面全是废图。',
    '',
    '**锚图必须真的被用上，否则不许往下走。** 发散板出来后当场裁决：',
    '',
    '- 挑中一格 → 裁格放大 → **这一格的 `assetId` 就是后续每一张图的参考图**（正交、CMF、场景、拆解都带它当 input）。终稿必须能指认"来自第 N 格"；说不出出处，说明发散白跑了。',
    '- **九格都不合格** → 换措辞/换风格**重跑一次**发散（最多一次）。再花 0.5 积分，比让后面五张全跑偏便宜得多。',
    '- 重跑仍不合格 → 把最接近的一格摆给用户挑，**不要跳过发散直接凭提示词画终稿**。那样终稿与发散无血缘关系，九宫格等于白买，用户也会问"那九格是干嘛的"。',
    '',
    '**开头列的交付范围是承诺，产出要逐项兑现。** 清单里的工具可以换（见上），**范围不能静默缩水**：任一项要合并、替换或跳过（例如把"暗调商业场景"并进"包装开箱"，或没做），**报告里单独一行说明**：`第 N 项：改为 X / 未做，原因 Y`。不许静默替换——用户是按那个范围点"全自动"的。',
  ].join('\n')
}

function smartToolSection(policy) {
  if (policy !== 'auto') {
    return [
      '## 智能工具',
      '',
      '面板在工具卡里备好方案时会给你 `preparationId`（见上方 toolPlan），照它 `mori_run_smart_tool` 执行即可。**手动模式不要自己 prepare 新方案**——工具的入口由他点。',
    ].join('\n')
  }
  return [
    '## 智能工具：它更省事时才用，不是默认走这条路',
    '',
    'mori 的智能工具 = 预置好提示词的多步工作流。**先自问一句：普通生成（`mori_generate_image`）能不能做？能就别动工具。** 工具不是"更高级"的通道，它有明确代价：模型 / 比例 / 分辨率 / 张数在 `prepare` 时被锁死（一批工具绑死 4:5·2K）、带识别的要多一步付费与等待、你的描述会被它的 prompt 骨架改写掉一部分。**用户没要求"整套物料"，也没提多视角 / CMF / 包装 / 分镜时，默认直出。**一次任务一个工具都不用，是正常结果，不是偷懒。',
    '',
    '工具真正占优、且几乎只有它能做好的场景：',
    '',
    '- 要**一整套**物料（外观 + 多视角 + 场景 + CMF + 包装），或明确强调跨图一致；',
    '- 要**多视角 / 三视图 / 正交视图**；',
    '- 要 **CMF、材质分区、部件拆解、包装结构**；',
    '- 要九宫格、分镜、故事板这类**单图多分镜**（一次生成比九次更稳）。',
    '',
    '其余情况（一两张概念图、指定风格出图）直接用 `mori_generate_image`，不要为了用工具而用。**智能工具不吃 `libraryStyleIds`**：它的模型/比例/分辨率/张数在 prepare 时就绑进工具自己的 `settings` 了，风格只能靠工具自己的参考图槽位表达；需要某种观感就先带风格用 `mori_generate_image` 出一张锚图，再拿它当工具的参考图。',
    '',
    toolFormSection(),
    '',
    pipelineGateSection(),
    '',
    toolCueSection(),
    '',
    '流程：`mori_list_smart_tools`（id 会滚动）→ **逐个 `mori_get_smart_tool`** → 填槽（图要已在画布上，或先 `mori_import_image`）→ prepare → run → 轮询 → `mori_read_image`。',
    '',
    '- **prepare 零积分**，只算报价并返回编译好的 prompt/settings/imagePlan：先 prepare 报总价，再决定 run。真正花钱的是 `run`，**以及带识别工具的那次 `mori_analyze_smart_tool`**（它调视觉模型，同样扣积分）。',
    '- prepare **不收** `clientRequestId`；`expectedVersion` 是**工具 version**，不是画布 revision；同参数重复 prepare 会拿回同一个 `preparationId`。',
    '- **带识别的工具要先识别**：`CMF 材质实验室`、`正交多视角`、`包装设计工作室`、`部件拆解与再设计`、`工业设计概念室`、`AI 产品原型设计师` 都带 `analysisTasks`，先 `mori_analyze_smart_tool` 把结果填进 `designConfig` / `cmfConfig` 的 `analysis` 槽，否则 prepare 报「工具识别尚未完成，不能填入替代分析」。（识别扣积分，排在闸门之后。）',
    '- **改过 config 就要重新 prepare**：`preparationId` 跟参数绑定，改了任何槽位都不要复用旧 id。',
    '- `maxPoints` 是**这一阶段这次 run** 的报价，不是整个任务的总价；多阶段时逐次给当阶段的总积分。',
    '- run 的幂等域是「`clientRequestId` + 画布」；撞了报「请求标识已用于另一项创作」，换新串而不是重试。',
    '- **一致性靠锚图，所以从零开始时必须串行**：先只跑一次拿到锚图，**不要**把外观 / 视角 / 场景 / CMF 塞进同一个 `mori_start_batch`——批次里各项互相独立、只共享提示词，出来会谁也不像谁。锚图定下来之后，后续各项都以它为参考，这时才可以同批提交。',
    '- **多格图分两类，别混**：*发散板*（外观 3×3、10 张造型）一格是**一个不同的方案**，用来让用户挑；*同物板*（正交多视角、渲染分镜）是同一产品换角度 / 换镜头，那才是内部一致的。发散板不等于"天然一致"。',
    '- 用发散板出候选后，**把选中的那一格裁出来当锚图**：`mori_image_action` 的 `regions` 按原图 0–1 坐标框住该格（3×3 就是 1/3 宽 × 1/3 高），必要时再 `upscale`，然后才拿去派生。**不要**把整张九宫格塞进参考槽，那会把九格版式一起带进后续。',
    '- 需要跨图一致时，靠**同一张锚图 + 复述同一段形态/结构/CMF 描述**，不要指望"抽个风格"省事：`mori_extract_style` / `mori_style_action` 这条链路插件没有接，它会花积分、往用户的风格库里写东西，而风格库没有删除接口。用户要求"把这个存成风格"时，告诉他现在只能在 mori 网页上做。',
    '- 一条消息只推进**一个阶段**：要么出锚图，要么在锚图上派生一批，不要跳阶段；总价超 `maxEstimatedCost` 就停下来说清楚。',
  ].join('\n')
}

// How the agent may touch the account's aesthetic library on its own. Stated once
// and reused by both branches of the style line: an empty pick means "you may
// choose", not "send nothing" — but every id still has to come back from
// list_library_styles, and nothing may be written into the library.
function styleRules() {
  return [
    '1. **风格是按图算的，不是按任务算的；不带是常态。** 挑之前先看清这一轮要出哪几张图、各自干什么用：**要求中性**的图（形态/结构比较、白底三视图、CMF 本色对照、色卡）**这一次就不带**——一张图统一了氛围，九格发散就只剩"同一种灯光下的九种外形"，CMF 也看不出材质本色；**要求观感**的图（场景渲染、包装平铺、海报、氛围主视觉）才带。判断只来自"这张图的用途"，不能来自"我觉得哪个好看"。**说不出名字的观感就不带**——多数任务整轮不带风格，这不是没判断力。说不出用途差异时，整轮用同一个值，别为每张找不同理由。',
    '2. **怎么挑**：先 `mori_list_library_styles` 读账号的风格库（只读、零积分）。每行只有 `id` / `name` / `description` / `scope`，**没有缩略图**，按名字和那一句说明判断；看不清就先 `mori_get_library_style` 看它的 features。',
    '3. **怎么传**：只传列表里**真实存在**的 `id`，每次调用**最多 1 个**，放在 `libraryStyleIds`（在 settings 外面；`mori_quote_image` 只收 settings，不要给它带）。面板选的那个是**默认值**，不是命令：多数图照它走；按第 1 条判定该中性的图，**这次调用索性不传这个字段**（不是换成别的风格，是不带）。平台虽然收 3 个，但两个以上会互相打架，所以永远只给一个。绝不编造 id，绝不传占位值。报「请授权审美风格与智能工具库」就是账号没开 `mori:library`，如实说，不要偷偷去掉风格重试。',
    '4. **用户明说了偏好**（"要暗调""要莫兰迪色""像无印良品那种"）时，按他的说法去库里找最接近的；库里没有就直说没有，不要硬凑一个近似的糊过去。',
    '5. **要交代，而且逐张交代**：交付时每张图后面写清「风格：默认「X」／未用（形态比较）／换成「Y」（场景氛围）」。只写"用了 X"而实际有几张没用，等于让他以为全程统一。他说"不要风格"就立刻去掉重新提交。',
    '6. **不要自己建风格**：`mori_extract_style` / `mori_style_action` 这条链路插件没有接，它会花积分、往用户的风格库里写东西，而风格库没有删除接口。要跨图一致就靠同一张锚图 + 复述同一段形态/结构/CMF 描述。他要求"把这个存成风格"时，告诉他现在只能在 mori 网页上做。',
  ].join('\n')
}

function moriPrompt(state, policy, banned) {
  const platform = platformOf('mori')
  const model = modelIn('mori', state.model) ?? platform.models[0]
  const qualities = model.qualities ?? []
  const qualityLine = qualities.length
    ? `settings.quality 是必填字符串，当前模型只接受 ${qualities.join(' / ')}（完整档位）；传别的会被服务端拒绝。`
    : '`settings.quality` 同样是**必填字符串**（缺了报 `expected string, received undefined`）；当前模型不吃它，固定传 `"high"`，不影响价格。'

  // Two destinations only: a canvas the user pinned, or a brand-new one under
  // the panel's name (or a name you pick). Never resolve a name to an existing
  // canvas — mori allows duplicates, so that would be a guess.
  const canvasLine = state.canvasId
    ? `**画布锁定在面板选定的那张：\`${state.canvasId}\`。** 不要改用 defaultCanvasId，也不要自己新建画布；这张若已进回收站，先用 mori_list_canvases 换一张可用的，并在结果里说明换成了哪张。`
    : state.canvasName
      ? [
          `**画布要新建：\`${state.canvasName}\`。** 不管平台上有没有同名画布，都 \`mori_create_canvas\` 建一张新的（clientRequestId 用稳定串），拿它返回的 id 继续——用户要的是"这会话自己的画布"，复用同名画布会把新图追加到别人的板上。`,
          '建完用这个新 id 现读 `mori_read_canvas` 拿 revision；提交时带这个 id 和 revision，并在最后报告里写出画布名与 id。',
        ].join('\n')
      : [
          '**画布要新建，名字由你定。** 面板没给名字时，用一个能认出这个会话的短名调 `mori_create_canvas` 新建（clientRequestId 用稳定串），不要复用既有画布。',
          '建完用新 id 现读 `mori_read_canvas` 拿 revision；提交时带这个 id 和 revision，并在最后报告里写出画布名与 id。',
        ].join('\n')

  // A prepared plan the user has not fired yet. The panel hands it over and says
  // one short sentence in the conversation; running it is the agent's job, so the
  // call is visible and survives the panel being closed.
  const plan = state.toolPlan
  // A plan older than half an hour is stale: its preparation may have expired on
  // the platform side, and a stale line here would make every later turn look
  // like it is still waiting for a render.
  const planFresh = plan && plan.preparationId && Date.now() - (Number(plan.at) || 0) < 30 * 60 * 1000
  const planLine = planFresh
    ? [
        `**面板已备好一版智能工具方案，只等你执行：**工具「${plan.title || plan.toolId}」（toolId \`${plan.toolId}\`），preparationId \`${plan.preparationId}\`${plan.totalPoints === null ? '' : `，预计 ${plan.totalPoints} 积分`}。`,
        '用户说"渲染 / 出图 / 用这个工具生图"时，**直接** `mori_run_smart_tool`（`canvasId` 用本会话画布、`preparationId` 用上面这个、`clientRequestId` 用稳定串、`maxPoints` ≥ 预计积分），不要再 `mori_prepare_smart_tool`——重准备会把方案换掉、白花一次准备。',
        '跑起来后按小节里的轮询方式等它完成，把落图的画布和预览告诉用户。',
      ].join('\n')
    : ''

  // Aesthetic styles from the account's own library. They are platform catalogue
  // ids resolved server-side, and only `mori_generate_image` accepts them
  // (quote_image is strict-schema `settings` only) — so they go on the generate
  // call and nowhere else.
  //
  // In auto the agent may pick a look as long as it names it, reads the library,
  // and only passes ids that came back from it. Manual is a gate: the panel did
  // not pick one, so the agent does not either — otherwise "严格照面板" would be a
  // lie the moment the style field happened to be empty. What it may never do is
  // invent an id or build a style of its own.
  const styleIds = Array.isArray(state.libraryStyleIds) ? state.libraryStyleIds : []
  const styleLine = styleIds.length
    ? [
        `**审美风格库已选 ${styleIds.length} 个：** \`${styleIds.join('`、`')}\`。`,
        `调用 \`mori_generate_image\` 时带 \`libraryStyleIds: [${styleIds.map((id) => `"${id}"`).join(', ')}]\`（每次最多 1 个；这一项在 settings 外面，放进 settings 会 400）。**这是默认值**：按第 1 条判定该中性的那张图，那次调用就不带这个字段。\`mori_quote_image\` 只收 settings，**不要**给它带风格。`,
        // Auto may overrule the panel's style per image, but only BEFORE it
        // renders. The failure this prevents: a session whose brief said "dark
        // industrial exoskeleton" shipped its first 3x3 through the panel's
        // "warm home interior" style, saw it was wrong, and only then dropped
        // it. That whole first board was wasted credits and looked like a
        // misread — and the mirror-image mistake (one style welded onto every
        // frame of a task that needed neutral sheets) is just as expensive.
        policy === 'auto'
          ? '**自动模式：风格按每张图的用途定。** 面板这个是**默认值**，不是命令——多数图照它走；要求中性的图（形态比较、白底三视图、CMF 对照）这一次就不带；需要另一种观感的图（场景、包装）可以换成库里更合适的那个，并说明为什么。**开工前就把"哪几张带、哪几张不带"想清楚**，一句话交代清楚再往下走。**绝不许先用它出一版、看到不对再回头纠正**：那版图白花积分，用户还会以为是你判断错了。'
          : '**手动模式：这就是命令**，这一轮每张图都用它，不替换、不加第二个、也不按图区分——要按图分配风格就切到自动。看出不搭可以提一句，但照它出。',
        styleRules(),
      ].join('\n')
    : policy === 'auto'
      ? ['面板没选审美风格。**自动模式下这一轮可以自己挑，但按下面的规矩来：**', styleRules()].join('\n')
      : '面板没选审美风格。**手动模式：不要自己加风格**，按平台默认观感出图；若任务明显需要某种观感，在报告里说明"面板没选风格"，由用户决定要不要选。这一轮不要传 `libraryStyleIds`，**也绝不编造 id、不要自己建风格**。'

  const flow = [
    '执行方式（顺序不能乱）：',
    '',
    '1. `mori_models` 确认模型还在；',
    '2. 画布：面板指定了就用 `mori_list_canvases` 确认那张还在（`deletedAt` 非空就是已进回收站）；要新建的用 `mori_create_canvas` 建，拿它返回的 id；',
    '3. `mori_read_canvas` 读当前 `revision` —— 后面提交必须带这个数；',
    '4. `mori_quote_image`（settings: model / aspect / resolution / quality / count）拿 `unitPoints` 与 `totalPoints`；',
    '5. `mori_generate_image`（canvasId、expectedRevision、clientRequestId、settings、prompt、maxPoints ≥ totalPoints）→ 返回 jobId；',
    '6. `mori_get_job` 轮询，完成后 `mori_read_image` 看预览。',
    '',
    canvasLine,
    planLine === '' ? '' : planLine,
    styleLine,
    '',
    '**settings 是 strict schema**：里面只能有 model / aspect / resolution / quality / count。多带 `mode`、`channel` 或任何 artclaw 的字段都会 400。',
    '',
    qualityLine,
    '',
    '**clientRequestId** 用稳定的 `[\\w-]{8,100}` 串，重试沿用同一个；但服务端会把它改写成自己的 id，所以断线前先用 `mori_get_job` 查，别盲重发。',
    '',
    '**expectedRevision 撞了会 409**：报错就重新 `mori_read_canvas` 再提交，不要猜 revision。',
    '',
    '**原图可下**：`mori_read_image` 传 `mode:"original"` 拿 4K 字节，`preview` 只给 ≤1024px。插件在生成完成后会自动把原图存到本地（会话工作区优先，否则面板里的下载目录），报告里带上路径即可。',
  ].join('\n')

  if (policy === 'auto') {
    return [
      '# mori 生图控制条（自动模式：参数由你决定）',
      '',
      '用户把出图的决定权交给了你，平台固定在 mori。判断标准只有一个：这一轮对话是否真的需要一张图。需要就生，不需要就不要为了用工具而生图。',
      '',
      '**参数由你定。** 按任务实际需要选模型、比例、分辨率、质量、张数；控制条上的值只是他的历史偏好，与任务冲突时以你的判断为准。',
      '',
      '面板上展示的偏好（仅供参照）：',
      ...paramLines(state),
      '',
      flow,
      '',
      scenarioSection(),
      '',
      '## 三类场景怎么处理',
      '',
      '- **A**：判断生图有必要就直接生；拿不准他要不要图、或这是新会话第一次可能出图，就先给一句话方案（模型 / 比例 / 分辨率 / 张数 / 预计积分）再动手。',
      '- **B**：**流畅优先**。任务推进到需要图就先生，别停下来问，参数自己配到位。只有累计会超预算时才停。',
      '- **C**：不生图，也不要问。这类任务给了图反而是噪音。',
      '',
      `**预算是硬约束。** 累计预计消耗不得超过 ${state.maxEstimatedCost} 积分（对应 \`maxPoints\`）；装不下就自己降档（减张数、换更便宜的模型），并在报告里说明降了什么。`,
      '',
      smartToolSection(policy),
      '',
      banned,
    ].join('\n')
  }

  return [
    '# mori 生图控制条（手动模式：面板参数为准，载体可让位）',
    '',
    '用户已把控制条切到手动模式，平台固定在 mori。面板上这些值是他定的基准，默认照用，不要反问这些选项：',
    '',
    ...paramLines(state),
    '',
    flow,
    '只有当他本轮明确要求换模型、换比例、换分辨率、换质量或换张数时才覆盖上面的值，并在结果里说明你改了哪一项。',
    '',
    scenarioSection(),
    '',
    '## 三类场景怎么处理',
    '',
    '### A 单图型 —— 直接生，严格按面板',
    '',
    '只要他这句话可以被理解为想要一张图——给出一个产品或场景名词、要求设计 / 渲染 / 画 / 出图 / 看效果、描述画面——就**直接生**，不要先问能不能生。参数一个不动。',
    '',
    '例外：他明确说不要图、或让你这轮只做文字 / 代码部分时，不生。',
    '',
    '### B 任务型 —— 面板是画布基准，不是逐张铁律',
    '',
    '- **比例 / 分辨率**：载体优先。PPT / 演示页用 16:9，网页 hero 用 21:9 或 16:9，产品主图与图标用 1:1，移动界面截图用 9:16。载体没要求时才回落到面板值。',
    '- **张数**：面板张数是**每批上限**。任务需要 6 张就分两批（每批单独 quote 一次）。',
    '- **模型 / 质量**：保持面板值。这是他的成本与画质偏好，和载体无关。',
    '- **预算**：硬约束，跨批累计计算。',
    '',
    '**让位要事前声明，不要事后解释。** 任务一开头就说清楚计划：要出几张、什么比例、为什么这么定、预计花多少积分。一句话即可，然后继续干活，不要等批复。',
    '',
    '### C 无关型 —— 不生，但可以问一句',
    '',
    '写代码、讲原理、查资料这类任务不生图。但如果图能让解释明显更好懂（机制示意、结构拆解、流程对比），可以在交付完文字之后附一句询问：要不要我出一张图解？',
    '',
    '**这句问话不许阻塞交付**：先把文字内容完整给出，问句放在末尾，然后继续做后面的工作，不要停下来等他回答。',
    '',
    `**预算是硬约束。** 累计预计消耗不得超过 ${state.maxEstimatedCost} 积分（对应 \`maxPoints\`）；超了就降到预算内（先减张数，再换便宜模型），并在结果里说明。`,
    '',
    smartToolSection(policy),
    '',
    panelNoiseSection(),
    '',
    banned,
  ].join('\n')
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

/**
 * `<home>/attachments/v1/objects/ab/ab12…` — the host's own content-addressed
 * store for images the agent saw or made.
 *
 * Why this has to be readable: 最近生成 shows images that never passed through
 * this panel's gallery, so the old "must be a gallery item" whitelist refused
 * every one of them (403, and an <img> that renders as a broken icon). The store
 * is safe to expose because it is not a directory walk: the leaf must be a
 * 64-hex object name, and the path must resolve inside that exact root.
 */
function isAttachmentObject(target) {
  const root = resolve(homeDir(), 'attachments', 'v1', 'objects')
  if (!target.startsWith(root + sep)) return false
  return /^[0-9a-f]{64}$/i.test(basename(target))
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
  // An attachment object carries no extension, so the filename table cannot name
  // its type; sniff the bytes instead.
  if (!member) {
    if (!isAttachmentObject(target)) return null
    return sniffMedia(target)
  }
  const byExtension = IMAGE_MEDIA[extname(file).toLowerCase()]
  return byExtension ?? sniffMedia(target)
}

function serveFileBytes(res, file) {
  const media = sniffMedia(file)
  res.writeHead(200, {
    'content-type': media ?? 'application/octet-stream',
    'content-length': statSync(file).size,
    'cache-control': 'private, max-age=86400',
  })
  createReadStream(file).pipe(res)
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

  // 「最近生成」的第二个来源，也是更准的那个：这个会话里 agent 自己产出的图。
  // 与上面的 gallery 分开存 —— 那是插件自己发起的运行，这是 agent 的 MCP 调用，
  // 两者各自成表，谁也不覆盖谁。
  const agentImages = createAgentImageLog({
    file: join(dataDir(), 'agent-images.json'),
    home: homeDir(),
  })

  // Probing the tool registry on every assemble is wasteful; half a minute of
  // staleness is plenty for a value that only changes when an MCP is wired up.
  let probe = { at: 0, ready: { artclaw: false, mori: false } }
  function mcpReady() {
    const now = Date.now()
    if (now - probe.at < 30000) return probe.ready
    probe = { at: now, ready: probeTools(ctx) }
    return probe.ready
  }

  function upsert(jobId, patch) {
    const now = Date.now()
    let job = gallery.jobs.find((entry) => entry.jobId === jobId)
    if (!job) {
      job = {
        jobId,
        // History is per conversation: the drop carries $env:DSH_SESSION_ID.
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

      // GET only: preview of *any* canvas asset, for the hover thumbnails in the
      // smart-tool form. Unlike /img this is not gallery-whitelisted — the whole
      // point is assets that never passed through this panel. mori only gives
      // ≤1024 px, and the bytes are cached on disk after the first fetch.
      if (method === 'preview') {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return send(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'use GET' } })
        }
        const assetId = search.get('asset') ?? ''
        const canvasId = search.get('canvas') ?? ''
        if (assetId === '' || canvasId === '') {
          return send(res, 400, {
            ok: false,
            error: { code: 'bad-request', message: 'missing asset or canvas' },
          })
        }
        const dir = join(dataDir(), 'previews')
        for (const hit of ['.jpg', '.png']) {
          const cached = join(dir, `${assetId}${hit}`)
          if (existsSync(cached)) return serveFileBytes(res, cached)
        }
        const image = await moriImage(assetId, canvasId)
        if (!image.ok) {
          return send(res, 502, {
            ok: false,
            error: { code: 'preview-failed', message: String(image.reason ?? 'unknown') },
          })
        }
        const ext = image.mime === 'image/png' ? '.png' : '.jpg'
        const file = join(dir, `${assetId}${ext}`)
        try {
          mkdirSync(dir, { recursive: true })
          writeFileSync(file, Buffer.from(image.data, 'base64'))
        } catch {
          return send(res, 500, { ok: false, error: { code: 'internal', message: 'cannot cache preview' } })
        }
        return serveFileBytes(res, file)
      }

      // GET only: the hover thumbnail of one aesthetic style. A catalogue row
      // does not carry an asset id, so the style is resolved to its cover first
      // (cached per style), then the library image is fetched once and cached on
      // disk exactly like /preview. Not gallery-whitelisted — these library
      // assets never pass through this panel.
      if (method === 'style/preview') {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return send(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'use GET' } })
        }
        let assetId = search.get('asset') ?? ''
        if (assetId === '') {
          const styleId = search.get('style') ?? ''
          if (styleId === '') {
            return send(res, 400, {
              ok: false,
              error: { code: 'bad-request', message: 'missing style or asset' },
            })
          }
          const cover = await styleCover(styleId)
          if (!cover.ok) {
            return send(res, 404, {
              ok: false,
              error: { code: 'no-cover', message: String(cover.reason ?? 'no-cover') },
            })
          }
          assetId = cover.cover
        }
        const dir = join(dataDir(), 'previews')
        for (const hit of ['.jpg', '.png']) {
          const cached = join(dir, `style-${assetId}${hit}`)
          if (existsSync(cached)) return serveFileBytes(res, cached)
        }
        const image = await moriLibraryImage(assetId)
        if (!image.ok) {
          return send(res, 502, {
            ok: false,
            error: { code: 'preview-failed', message: String(image.reason ?? 'unknown') },
          })
        }
        const ext = image.mime === 'image/png' ? '.png' : '.jpg'
        const file = join(dir, `style-${assetId}${ext}`)
        try {
          mkdirSync(dir, { recursive: true })
          writeFileSync(file, Buffer.from(image.data, 'base64'))
        } catch {
          return send(res, 500, { ok: false, error: { code: 'internal', message: 'cannot cache preview' } })
        }
        return serveFileBytes(res, file)
      }

      // Three routes read bytes instead of taking a JSON body: /img and
      // /preview serve gallery and canvas assets, /style/preview serves the
      // cover of a catalogued style. They were handled above, where the method
      // is still checked per route so a POST to them says "use GET".
      if (req.method !== 'POST') {
        return send(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'use POST' } })
      }

      if (method === 'state') {
        const body = await readJsonBody(req)
        const session = typeof body?.session === 'string' && body.session !== '' ? body.session : null
        // The panel always shows what this conversation will actually use, so a
        // session override reads back as the current values.
        const effective = settingsOf(state, session)
        const ledger = readLedger()
        const spent = totalSpend(ledger, null)
        const since = Number.isFinite(state.creditsAt) ? totalSpend(ledger, state.creditsAt) : spent
        const ready = mcpReady()
        const active = platformOf(effective.platform)
        // Both platforms ship in one payload: the switcher needs the other one's
        // catalogue before the user ever clicks it, or the panel would blink
        // through an empty state on switch.
        const platforms = PLATFORM_IDS.map((id) => {
          const item = PLATFORMS[id]
          return {
            id: item.id,
            label: item.label,
            models: item.models,
            ratios: item.ratios,
            resolutions: item.resolutions,
            hasChannel: item.hasChannel,
            hasQuality: item.hasQuality,
            qualityLabels: item.hasQuality ? MORI_QUALITY_LABELS : {},
            budgetHint: item.budgetHint,
            endpoint: item.endpoint,
            ready: Boolean(ready[item.id]),
          }
        })
        return send(res, 200, {
          ok: true,
          value: {
            state: { ...effective },
            session,
            override: Boolean(session && Object.hasOwn(sessionMap(state), session)),
            platform: active.id,
            platforms,
            models: active.models,
            ratios: active.ratios,
            resolutions: active.resolutions,
            policies: POLICY_IDS,
            // In `auto` the agent owns the parameters; the panel stays read-only.
            locked: effective.policy === 'auto',
            mcpReady: Boolean(ready[active.id]),
            mcpReadyByPlatform: ready,
            spend: {
              spent,
              since,
              remaining: Number.isFinite(state.credits) ? Math.max(0, state.credits - since) : null,
              runs: ledger.entries.length,
            },
          },
        })
      }

      if (method === 'quote') {
        const body = await readJsonBody(req)
        const raw = body && typeof body.settings === 'object' && body.settings ? body.settings : null
        if (!raw) {
          return send(res, 400, { ok: false, error: { code: 'bad-request', message: 'settings required' } })
        }
        // mori wants `1K`, the panel stores artclaw-style `1k`. `quality` is a
        // required string in the quote schema even for the models that declare no
        // quality axis (the two bananas), so an absent one becomes the default
        // high — the platform ignores it there instead of rejecting the call.
        const settings = {
          model: String(raw.model ?? ''),
          aspect: String(raw.aspect ?? '1:1'),
          resolution: String(raw.resolution ?? '1K').toUpperCase(),
          quality: typeof raw.quality === 'string' && raw.quality !== '' ? raw.quality : 'high',
          count: Math.max(1, Number(raw.count) || 1),
        }
        const value = await quoteMori(settings)
        return send(res, 200, { ok: true, value })
      }

      if (method === 'save/pick') {
        // A path you have to type by hand is a path you get wrong. The host runs
        // on the same machine as the window, so it can raise the real picker.
        const body = await readJsonBody(req)
        const picked = await pickFolder(typeof body?.initial === 'string' ? body.initial : '')
        return send(res, 200, { ok: true, value: picked })
      }

      if (method === 'save/dir') {
        const body = await readJsonBody(req)
        const session = typeof body?.session === 'string' ? body.session : ''
        const current = settingsOf(state, session)
        return send(res, 200, { ok: true, value: resolveSaveDir(ctx, current, session) })
      }

      if (method === 'save/media') {
        // mori: fetch the 4K original straight from the media URL it hands back.
        const body = await readJsonBody(req)
        const session = typeof body?.session === 'string' ? body.session : ''
        const assetId = String(body?.assetId ?? '')
        const canvasId = String(body?.canvasId ?? '')
        if (assetId === '' || canvasId === '') {
          return send(res, 400, { ok: false, error: { code: 'bad-request', message: 'assetId and canvasId required' } })
        }
        const image = await moriOriginal(assetId, canvasId)
        if (!image.ok) return send(res, 200, { ok: true, value: { ok: false, reason: image.reason, detail: image.detail } })
        const target = resolveSaveDir(ctx, settingsOf(state, session), session)
        const ext = /png/i.test(image.mime) ? 'png' : 'jpg'
        const named = writeSaved(target.dir, String(body?.name || `mori-${assetId.slice(0, 8)}.${ext}`), image.bytes)
        return send(res, 200, {
          ok: true,
          value: named.ok
            ? { ok: true, path: named.path, bytes: image.bytes.length, dir: target.dir, source: target.source }
            : { ok: false, reason: 'write', detail: named.detail },
        })
      }

      if (method === 'save/gallery') {
        // artclaw: the file already sits in our own media directory.
        const body = await readJsonBody(req)
        const session = typeof body?.session === 'string' ? body.session : ''
        const file = String(body?.file ?? '')
        if (!/^[A-Za-z0-9._-]+$/.test(file)) {
          return send(res, 400, { ok: false, error: { code: 'bad-request', message: 'file required' } })
        }
        const source = join(dataDir(), 'media', file)
        if (!existsSync(source)) return send(res, 200, { ok: true, value: { ok: false, reason: 'missing' } })
        const target = resolveSaveDir(ctx, settingsOf(state, session), session)
        const named = writeSaved(target.dir, body?.name || file, readFileSync(source))
        return send(res, 200, {
          ok: true,
          value: named.ok
            ? { ok: true, path: named.path, dir: target.dir, source: target.source }
            : { ok: false, reason: 'write', detail: named.detail },
        })
      }

      if (method === 'update/check') {
        const body = await readJsonBody(req)
        const feed = await fetchFeed(body?.fresh === true)
        const current = selfVersion()
        if (!feed.ok) {
          return send(res, 200, {
            ok: true,
            value: { ok: false, reason: feed.reason, detail: feed.detail || '', current },
          })
        }
        const latest = feed.feed
        return send(res, 200, {
          ok: true,
          value: {
            ok: true,
            current,
            latest: latest.version,
            newer: cmpVersion(latest.version, current) > 0,
            notes: typeof latest.notes === 'string' ? latest.notes : '',
            publishedAt: typeof latest.publishedAt === 'string' ? latest.publishedAt : '',
            url: typeof latest.url === 'string' ? latest.url : '',
            sources: updateSources(latest),
            source: feed.source || '',
            detail: feed.detail || '',
          },
        })
      }

      if (method === 'update/apply') {
        const body = await readJsonBody(req)
        const feed = await fetchFeed(body?.fresh === true)
        if (!feed.ok) {
          return send(res, 200, {
            ok: true,
            value: { ok: false, reason: feed.reason, detail: feed.detail || '' },
          })
        }
        const result = await applyUpdate(feed.feed)
        return send(res, 200, { ok: true, value: result })
      }

      if (method === 'canvases') {
        // The reload button must reach the platform, not the 15 s cache — a
        // canvas created two seconds ago is exactly why the user pressed it.
        const body = await readJsonBody(req)
        const value = await listCanvases(body && body.fresh === true)
        return send(res, 200, { ok: true, value })
      }

      if (method === 'styles') {
        // The catalogue, not a selection: it changes only when the user keeps or
        // deletes a style on the site, so the 5 min cache is enough.
        const body = await readJsonBody(req)
        const value = await listStyles(body && body.fresh === true)
        return send(res, 200, { ok: true, value })
      }

      if (method === 'tools') {
        const body = await readJsonBody(req)
        const value = await listTools(body && body.fresh === true)
        return send(res, 200, { ok: true, value })
      }

      if (method === 'tool') {
        const body = await readJsonBody(req)
        const toolId = String(body?.toolId ?? '')
        if (toolId === '') {
          return send(res, 400, { ok: false, error: { code: 'bad-request', message: 'toolId required' } })
        }
        const value = await getToolDetail(toolId)
        return send(res, 200, { ok: true, value })
      }

      if (method === 'assets') {
        const body = await readJsonBody(req)
        const canvasId = String(body?.canvasId ?? '')
        const session = String(body?.session ?? '')

        // 先看这个会话里 agent 自己产出过什么。那才是"我要改这张"的默认来源：
        // 用户若把图扔进画布，说明他打算在画布上动手，那不该由这里替他决定。
        // 行里带着平台 assetId，所以能直接填进 mori 的图片槽。
        if (session !== '') {
          try {
            await agentImages.ensure(session)
          } catch {
            /* a failed backfill still leaves whatever the table already holds */
          }
          const rows = agentImages
            .read(session)
            .filter((row) => typeof row.asset === 'string' && row.asset !== '')
            .slice(0, ASSET_SLOT_LIMIT)
          if (rows.length > 0) {
            return send(res, 200, {
              ok: true,
              value: {
                ok: true,
                source: 'session',
                assets: rows.map((row) => ({
                  id: row.asset,
                  name: row.tool,
                  url: '',
                  thumbnail: `/agent-imagegen/api/img?f=${encodeURIComponent(row.file)}`,
                })),
                total: rows.length,
                truncated: false,
              },
            })
          }
        }

        if (canvasId === '') {
          // Nothing generated in this conversation and no canvas picked: an empty
          // picker is the honest answer, not an error.
          return send(res, 200, { ok: true, value: { ok: true, source: 'none', assets: [], total: 0, truncated: false } })
        }
        const value = await listAssets(canvasId, ASSET_SLOT_LIMIT)
        return send(res, 200, { ok: true, value: { ...value, source: 'canvas' } })
      }

      if (method === 'asset/import') {
        // Uploads arrive as data URLs, so the default 1 MB body cap would reject
        // most real photos with an opaque socket reset.
        let body = null
        try {
          body = await readJsonBody(req, 12 * 1024 * 1024)
        } catch (cause) {
          const tooLarge = String(cause && cause.message) === 'too large'
          return send(res, 200, {
            ok: true,
            value: {
              ok: false,
              reason: tooLarge ? 'too-big' : 'body',
              detail: tooLarge ? '图片太大（上限 8 MB）' : '请求体无法解析',
            },
          })
        }
        const value = await importAsset(body)
        return send(res, 200, { ok: true, value })
      }

      if (method === 'tool/prepare') {
        const body = await readJsonBody(req)
        const value = await prepareTool(body)
        return send(res, 200, { ok: true, value })
      }

      if (method === 'tool/handoff') {
        // The panel prepared a plan but will not run it. Record the plan on the
        // conversation so the prompt section can tell the agent exactly which
        // preparationId to execute when the user says "render".
        const body = await readJsonBody(req)
        const plan = body?.plan
        const session = typeof body?.session === 'string' ? body.session : ''
        const ok = plan && typeof plan === 'object' && typeof plan.preparationId === 'string' && plan.preparationId !== ''
        if (!ok) {
          return send(res, 400, { ok: false, error: { code: 'bad-request', message: 'plan.preparationId required' } })
        }
        const next = storeSession(state, session, normalize({ toolPlan: plan }, settingsOf(state, session)))
        state = next
        writeState(state)
        // The plan says which canvas it will draw on, so that is now the board
        // this conversation's output lands on. Remembering it here means the
        // gallery poll follows the run without waiting for a prompt to re-derive
        // it — and the prompt gets to name a concrete canvas instead of prose.
        const planCanvas = typeof plan.canvasId === 'string' ? plan.canvasId.trim() : ''
        if (planCanvas !== '') {
          const stored = noteAgentCanvas(session, planCanvas)
          if (stored) state = stored
        }
        return send(res, 200, { ok: true, value: { ok: true, plan: settingsOf(state, session).toolPlan } })
      }

      if (method === 'canvas/create') {
        // Create the canvas from the panel instead of asking the agent to do it.
        // The agent used to be told "new canvas named X" and could get the name
        // wrong or skip the call entirely; here the id lands in the session state
        // and the next generation is pinned to it.
        const body = await readJsonBody(req)
        const session = typeof body?.session === 'string' ? body.session : ''
        const name = String(body?.name ?? '').trim().slice(0, 80)
        if (name === '') {
          return send(res, 400, { ok: false, error: { code: 'bad-request', message: 'name required' } })
        }
        const created = await moriCall('mori_create_canvas', { name, clientRequestId: `aci-canvas-${Date.now()}` })
        if (!created.ok) {
          return send(res, 200, { ok: true, value: { ok: false, reason: created.reason, detail: created.detail ?? '' } })
        }
        const payload = created.value
        const id = String(payload?.id ?? payload?.canvasId ?? '')
        if (id === '') {
          return send(res, 200, { ok: true, value: { ok: false, reason: 'platform', detail: '平台没有返回画布 id' } })
        }
        canvasCache.delete('list')
        state = storeSession(state, session, normalize({ canvasId: id, canvasName: name }, settingsOf(state, session)))
        writeState(state)
        return send(res, 200, { ok: true, value: { ok: true, id, name } })
      }

      if (method === 'tool/run') {
        const body = await readJsonBody(req)
        const value = await runTool(body)
        return send(res, 200, { ok: true, value })
      }

      if (method === 'tool/status') {
        const body = await readJsonBody(req)
        const canvasId = String(body?.canvasId ?? '')
        const runId = String(body?.runId ?? '')
        if (canvasId === '' || runId === '') {
          return send(res, 400, { ok: false, error: { code: 'bad-request', message: 'canvasId and runId required' } })
        }
        const value = await toolRunStatus(canvasId, runId)
        // Terminal run with results: pull the previews down so the panel (and the
        // strip above the composer) can show what actually happened.
        if (value && value.ok && value.value) {
          const run = value.value
          const status = String(run.status ?? '')
          const done = status === 'completed' || status === 'partial' || status === 'failed' || status === 'interrupted'
          const settled = Array.isArray(run.assetIds) && run.assetIds.length > 0
          if (done && settled && !Array.isArray(run.files)) {
            const session = typeof body?.session === 'string' ? body.session : ''
            const target = resolveSaveDir(ctx, settingsOf(state, session), session)
            const files = await captureRunImages(canvasId, run, target)
            if (files.length > 0) value.value = { ...run, files, savedDir: target.dir, savedSource: target.source }
          }
        }
        return send(res, 200, { ok: true, value })
      }

      if (method === 'tool/cancel') {
        const body = await readJsonBody(req)
        const canvasId = String(body?.canvasId ?? '')
        const runId = String(body?.runId ?? '')
        if (canvasId === '' || runId === '') {
          return send(res, 400, { ok: false, error: { code: 'bad-request', message: 'canvasId and runId required' } })
        }
        const value = await cancelToolRun(canvasId, runId)
        return send(res, 200, { ok: true, value })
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
        const session = typeof body?.session === 'string' && body.session !== '' ? body.session : null
        if (session) {
          // Read-modify-write against the file, not against this process's
          // in-memory copy: a second window (or a restart racing a write) would
          // otherwise have its whole block erased by our stale snapshot.
          const disk = readState()
          const effective = normalize(patch, settingsOf(disk, session))
          state = storeSession({ ...disk }, session, effective)
          // The platform is a habit, not a per-conversation secret: a launch
          // that lands in a fresh conversation id should still open on the one
          // the user last picked, so mirror it into the account defaults.
          if (Object.hasOwn(patch, 'platform')) state = normalize({ platform: effective.platform }, state)
          writeState(state)
          return send(res, 200, { ok: true, value: { state: { ...settingsOf(state, session) }, session } })
        }
        state = normalize(patch, state)
        writeState(state)
        return send(res, 200, { ok: true, value: { state: { ...state }, session: null } })
      }

      if (method === 'sync') {
        const body = await readJsonBody(req)
        const session = typeof body?.session === 'string' && body.session !== '' ? body.session : null
        const effective = settingsOf(state, session)
        // More than one board is normal: the agent draws on the one it was
        // handed, while the user may have pinned another in the panel. Reading
        // only one of them is why a run could finish with nothing in 最近生成.
        const returned = []
        if (Array.isArray(body?.canvasIds)) returned.push(...body.canvasIds)
        if (typeof body?.canvasId === 'string' && body.canvasId !== '') returned.push(body.canvasId)
        const picked = await resolveSyncCanvases(effective, returned)
        if (picked.adopted !== '') {
          const stored = noteAgentCanvas(session, picked.adopted)
          if (stored) state = stored
        }
        if (picked.ids.length === 0) return send(res, 200, { ok: true, value: { ok: false, reason: 'no-canvas' } })
        const listed = await listCanvases(false)
        const young = youngCanvasIds(listed)
        const saveTarget = resolveSaveDir(ctx, effective, session)
        const results = []
        for (const canvasId of picked.ids) {
          // A board created minutes ago already holds this run's images, so its
          // first sighting reports them; an old board is only seeded.
          const value = await syncCanvas(canvasId, saveTarget, { reportSeed: young.has(canvasId) })
          results.push({ canvasId, ...value })
        }
        const fresh = []
        for (const result of results) for (const item of result.fresh || []) fresh.push(item)
        const first = results[0] || {}
        const failed = results.find((result) => result.ok === false)
        return send(res, 200, {
          ok: true,
          value: {
            ok: fresh.length > 0 || results.some((result) => result.ok !== false),
            reason: failed ? failed.reason : undefined,
            detail: failed ? failed.detail : undefined,
            canvasId: first.canvasId ?? '',
            canvasIds: results.map((result) => result.canvasId),
            revision: first.revision ?? null,
            total: results.reduce((sum, result) => sum + (Number(result.total) || 0), 0),
            seeded: results.every((result) => result.seeded === true),
            fresh,
          },
        })
      }

      if (method === 'gallery') {
        const body = await readJsonBody(req)
        const wanted = typeof body?.session === 'string' && body.session !== '' ? body.session : null
        // Runs recorded before history became per-session have no owner; the
        // first conversation that asks claims them once instead of showing the
        // same thumbnails in every conversation.
        let changed = false
        if (wanted) {
          for (const job of gallery.jobs) {
            if (!job.session) {
              job.session = wanted
              changed = true
            }
          }
        }
        if (changed) writeGallery(gallery)
        const jobs = gallery.jobs
          .filter((job) => (wanted ? job.session === wanted : !job.session))
          // Newest first, always: the list used to mix disk order (newest first)
          // with in-memory append order (oldest first), so a fresh run could slip
          // past the visible cap while older ones stayed on screen.
          .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
        // `images` is this conversation's agent-made output, newest first. It is
        // separate from `jobs` on purpose: those are runs this plugin drove, these
        // are the agent's own MCP calls, and mixing them would put two different
        // things under one "recent runs" heading.
        //
        // ensure() backfills from the session's own log the first time this
        // conversation is asked about — session/event only reports what happens
        // after the plugin starts, and the images a user wants to see first are
        // usually the ones already in the transcript.
        if (wanted) await agentImages.ensure(wanted)
        const images = wanted ? agentImages.read(wanted) : []
        return send(res, 200, { ok: true, value: { jobs, images, updatedAt: gallery.updatedAt } })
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
        const jobId = typeof body?.jobId === 'string' ? body.jobId : ''
        if (jobId) {
          gallery.jobs = gallery.jobs.filter((job) => job.jobId !== jobId)
        } else {
          // Without a session id this wipes every conversation's history.
          const wanted = typeof body?.session === 'string' && body.session !== '' ? body.session : null
          gallery.jobs = wanted ? gallery.jobs.filter((job) => job.session !== wanted) : []
          agentImages.clear(wanted ?? '')
        }
        writeGallery(gallery)
        return send(res, 200, { ok: true, value: { jobs: gallery.jobs, images: [] } })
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
    'agent-imagegen routes',
  )

  ctx.effect(() => {
    const timer = setInterval(drainPending, 1500)
    if (typeof timer.unref === 'function') timer.unref()
    drainPending()
    return () => clearInterval(timer)
  }, 'agent-imagegen gallery drain')

  // Observing the session stream is the whole of 最近生成 for agent-made images:
  // no canvas reads, no polling, naturally scoped to one conversation.
  ctx.effect(() => agentImages.attach(ctx), 'agent-imagegen agent images')

  // How many agents managed to register their own section. Stays 0 only when the
  // scope API is missing for every agent, which is exactly when the fallback above
  // has to speak.
  let scopedSections = 0

  // A global section and a per-agent section of the same name are NOT deduped by
  // the assembler: both land in the prompt. That was invisible while both read
  // the same account-wide settings, but with two platforms it literally says
  // "use artclaw" and "use mori" in the same breath. So the global one only
  // speaks while no agent has registered its own — a fallback for total failure.
  ctx.effect(
    () => ctx.systemPrompt.section({
      name: 'agent-imagegen',
      order: 900,
      text: () => (scopedSections > 0 ? '' : promptText(normalize({}, state), mcpReady())),
    }),
    'agent-imagegen prompt section (fallback)',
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
          name: 'agent-imagegen',
          order: 900,
          text: () => {
            // Assembling the prompt is the moment this conversation's canvas is
            // handed to the agent — the only moment the Host learns it before any
            // image exists. Remembering it here is what lets the gallery poll
            // read the board the run writes into instead of the account default.
            const effective = settingsOf(state, session)
            const stored = noteAgentCanvas(session, effective.canvasId)
            if (stored) state = stored
            return promptText(stored ? settingsOf(state, session) : effective, mcpReady())
          },
        })
      }, 'agent-imagegen prompt section')
      scopedSections += 1
    } catch {
      // `agent/created` is serial and awaited: a throw here would fail the whole
      // creation, so the fallback is to let the global section speak for it.
    }
  })
}

/**
 * Test surface for scripts/selftest.mjs — not part of the plugin API and never
 * read by the Host. It exists because the decisions worth asserting (which
 * canvas a poll reads, how a state patch is sanitised, what the prompt says, how
 * a zip is read) are pure functions that no browser needs to prove.
 */
export const __test = {
  DEFAULTS,
  normalize,
  promptText,
  canvasCandidates,
  youngCanvasIds,
  tailNewest,
  // The second source `/img` is allowed to serve: host attachment objects.
  // Exported because the boundary (a 64-hex leaf *inside* objects/) is the
  // whole safety argument, and a boundary nobody tests is a guess.
  isAttachmentObject,
  unzipTo,
  cmpVersion,
  // Update discovery: the order of the stages, the immutable tag path, and the
  // "newest wins, not first" rule are all provable without touching the network.
  newestFeed,
  tagFeedUrl,
  UPDATE_FEEDS,
  GITHUB_API,
  // Stage 1b: when `/releases/latest` is another host line's release, the DSH tag
  // has to come from the list endpoint — and "first row wins" would be the same
  // bug as "first feed wins", so the picker is asserted directly.
  GITHUB_API_LIST,
  pickDshTag,
  fetchFeed,
  seenCanvasNodes,
  // Disk round-trip: `readState` used to hand the parsed file to `normalize` as
  // a *patch*, which dropped every per-conversation override on each read.
  readState,
  writeState,
  settingsOf,
  storeSession,
  // The mirror list a release carries, and the two ref shapes that decide it.
  updateSources,
}
