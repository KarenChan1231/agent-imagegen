/**
 * WorkBuddy port of agent-imagegen v0.12.0 prompt layer.
 * The prompt text is copied verbatim from upstream index.js.
 * Host-specific adaptations (all outside promptText's wording):
 *   - the gallery-drop snippet's `$d = ...` directory is rebased to this workspace
 *   - `session=<会话id>` replaces DSH's `$env:DSH_SESSION_ID`
 *   - the CLI resolves state from params.mjs (panel-state.json > state.json)
 *     instead of DSH's Host-injected settingsOf(state, session) alone
 * Upstream: KarenChan1231/agent-imagegen, AGPL-3.0-or-later.
 */
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { resolveEffective, panelFile } from './params.mjs'

const PENDING_DIR = process.env.ARTCLAW_PENDING_DIR || join(resolve(process.env.ARTCLAW_WORKSPACE || process.cwd()), 'agent-imagegen', 'pending')

/**
 * Where a freshly generated image is dropped. The panel's "下载目录" field is
 * authoritative: it is synced to agent-imagegen/panel-state.json by the local
 * bridge, and effective.mjs merges it ahead of state.json. An explicit
 * ARTCLAW_PENDING_DIR env override still wins (operator escape hatch).
 * Only the `$d = ...` line of the prompt ever changes, so prompt parity holds.
 */
function resolveSaveDir(state) {
  if (process.env.ARTCLAW_PENDING_DIR) return process.env.ARTCLAW_PENDING_DIR
  const fromState = typeof state?.saveDir === 'string' ? state.saveDir.trim() : ''
  let raw = fromState
  if (!raw) {
    try {
      const root = resolve(process.env.ARTCLAW_WORKSPACE || process.cwd())
      const file = panelFile(root) // resolves legacy artclaw-imagegen path too
      if (existsSync(file)) {
        const j = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
        const v = j?.patch?.saveDir
        if (typeof v === 'string') raw = v.trim()
      }
    } catch { /* fall back to the default */ }
  }
  if (!raw) return PENDING_DIR
  const root = resolve(process.env.ARTCLAW_WORKSPACE || process.cwd())
  return isAbsolute(raw) ? raw : join(root, raw)
}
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

function channelLabel(mode) {
  return mode === 'quality' ? 'quality（仅官方快速）' : 'speed（低价慢速，失败后仅在预算内转官方）'
}

/**
 * `sessionId` is injected by the WorkBuddy UserPromptSubmit hook (the hook has
 * `session_id` on stdin). With no id the upstream literal `<会话id>` is kept so
 * check_parity still byte-matches the 0.12.x baseline; with a real id we write
 * a quoted PowerShell string, which is what the bridge uses to scope gallery.
 */
function dropSnippet(jobId, index, dir, sessionId) {
  const id = typeof sessionId === 'string' ? sessionId.trim() : ''
  const sessionValue = id ? `'${id.replace(/'/g, "''")}'` : '<会话id>'
  return [
    '```powershell',
    `$d = ${JSON.stringify(dir)}`,
    `New-Item -ItemType Directory -Force -Path $d | Out-Null`,
    `$j = @{ jobId='${jobId}'; index=${index}; count=<张数>; cost=<actualCost>; file='<该图本地路径>'; session=${sessionValue} } | ConvertTo-Json -Compress`,
    `[IO.File]::WriteAllText((Join-Path $d '${jobId}-${index}.json'), $j, [Text.UTF8Encoding]::new($false))`,
    '```',
    '',
    '（必须用 `[IO.File]::WriteAllText` 写，不要用 `Set-Content -Encoding utf8`：PowerShell 5.1 会加 BOM，JSON 解析会失败。）',
  ].join('\n')
}

/** Shared tail for every mode that may actually spend credits. */
function tailSection(dir, sessionId) {
  return [
    '',
    '## 逐张返图（重要，不要攒批）',
    '',
    '多张时不许等全部出完再给用户看。generation_status 的 results 每多出一条新图，就立刻做完这三步再继续轮询：',
    '',
    '1. `generation_result(jobId, index)` 取这一张，把图片直接贴进对话；',
    '2. 记下它返回的本地路径，写入画廊投递文件：',
    '',
    dropSnippet('JOB_ID', 0, dir, sessionId),
    '',
    '   把 `<张数>`、`<该图本地路径>` 换成真实值，`<actualCost>` 用 generation_status 返回的本任务实际消耗积分（最后一张时给最终值，重复写同一个 jobId 不会重复计账）。`session` 必须原样保留——历史记录按会话隔离。' + (sessionId
      ? '本会话 id 已由宿主写入投递片段，直接用，不要换成别的值。面板会轮询本地参数桥，约两秒内把它显示成缩略图，不必点「刷新快照」。'
      : '控制条会在两秒内把它显示成缩略图，用户不必等整批结束。'),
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
      : '- 审美风格库：未选')
  }
  lines.push(`- 单次预算上限：${state.maxEstimatedCost} ${platform.budgetUnit}`)
  return lines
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

function promptText(state, ready = { artclaw: true, mori: false }, sessionId = '') {
  // Converge a stale multi-selection BEFORE any consumer sees it, including
  // paramLines(): otherwise the parameter block would still list 3 ids while
  // the style section correctly shows only one.
  state = { ...state, libraryStyleIds: clampHistoryStyleIds(state.libraryStyleIds) }
  const policy = state.policy ?? 'off'
  const saveDir = resolveSaveDir(state)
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
      ...tailSection(saveDir, sessionId),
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
    ...tailSection(saveDir, sessionId),
  ].join('\n')
}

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
 * The order fix, synced from DSH v0.15.1. Placed before the gate on purpose:
 * reading the forms is what makes a gate answerable. Without it the agent
 * writes the tool list first and only then discovers the images it planned
 * around do not exist.
 */
function toolFormSection() {
  return [
    '## 出清单之前：先把候选工具的输入读完',
    '',
    '**硬动作**：写清单之前，必须对每个候选调 `mori_get_smart_tool`，读 `inputs` 的 `required` 与 `maxImages`，逐项对：哪张图已在画布上、哪张还缺、哪个空槽可留空。这张对照就是清单「素材：」行的来源——**抄进去，别在脑子里过一遍就算**。**跳过这步，清单就是猜的。**',
    '',
    '顺序：`mori_list_smart_tools` → **逐个 `mori_get_smart_tool`** → 清单与三选 → prepare → run。写在读表单之前，等于先定工具、再发现没有它要的输入。',
  ].join('\n')
}

function pipelineGateSection() {
  return [
    '## 长任务开跑前：先停一次，给三个选择',
    '',
    '**命中任一条就停**：① 要 ≥2 个阶段 ② 要连跑 ≥2 个工具 ③ 预估 >25 积分。**三条是"或"，不是"且"**——成立一条就是长任务，别用"才几分、不到 25"把自己说服过去。**裁格放大（`mori_image_action` 的 regions / upscale）不算一个阶段**——它是取图的收尾动作，不单独触发这道闸门。**这类任务在读完候选表单之后再停下来**，把下面四行给他（不是问"要不要继续"，是给选择）：',
    '',
    '```',
    '阶段：（每阶段写：做什么 · 用哪个工具 · 它要求什么输入 · 我现在有没有）',
    '素材：（每个阶段工具的必填图槽，标 ✓/✗，并写清怎么补：画布已有 / mori_import_image / 等上一阶段产出）',
    '预估：（每阶段写：大概几分 · 合计）· 预计多久',
    '请选：1 全自动 ｜ 2 审核首张锚图 ｜ 3 审核每轮',
    '```',
    '',
    '**工具名必须来自这一轮现查的表单。** 模板故意不给：给了就被抄进清单，等发现素材没有时闸门已过。',
    '',
    '**闸门给在第一个扣积分的动作之前**：`prepare` 零积分，`analyze` 与 `run` 都扣。普通工具：读表单 → prepare 算价 → 三选 → run；带 `analysisTasks` 的：读表单 → **三选** → `analyze` → `prepare` → `run`。别为拿准价先 analyze，那是把付费挪到闸门前。',
    '',
    '**prepare 之前逐槽核对素材。** 平台会在 `prepare` 时拦下缺的必填图槽并报「请添加 XX」（不是静默收下空槽）；清单里的「素材：」行不是复述模板，是从每个候选工具的 `inputs` 里把 `required && type === \'image\'` 的槽位抄出来，逐个标 ✓/✗，缺的写明怎么补（画布已有 / `mori_import_image` / 等上一阶段产出）。**补不上的阶段不要写进清单**——承诺一个素材拿不到的阶段，比少给一项更糟。**先自查是为了省一轮往返**，不是因为平台不拦。',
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
    '其余情况（一两张概念图、指定风格出图）直接用 `mori_generate_image`，不要为了用工具而用。**智能工具不吃 `libraryStyleIds`**：它的模型 / 比例 / 分辨率 / 张数在 prepare 时就绑进工具自己的 `settings` 了，风格只能靠工具自己的参考图槽位表达；需要某种观感就先带风格用 `mori_generate_image` 出一张锚图，再拿它当工具的参考图。',
    '',
    toolFormSection(),
    '',
    pipelineGateSection(),
    '',
    toolCueSection(),
    '',
    '流程：`mori_list_smart_tools`（id 会滚动，别记死）→ **逐个 `mori_get_smart_tool`** → 填槽（图要已在画布上，或先 `mori_import_image`）→ prepare → run → 轮询 → `mori_read_image`。',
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
    '- **跨图一致靠锚图 + 复述描述，不要自己建风格**：`mori_extract_style` / `mori_style_action` 会花积分跑异步分析、并往用户风格库里写东西，而平台没有删除接口。本移植没有接这条链路，绝不为"统一观感"去调它。',
    '- 一条消息只推进**一个阶段**：要么出锚图，要么在锚图上派生一批，不要跳阶段；总价超 `maxEstimatedCost` 就停下来说清楚。',
  ].join('\n')
}

/**
 * Read-time convergence: an older client (or another host sharing the state
 * file) may have written 2-3 ids. Collapse to the first one before it reaches
 * the prompt; never let a stale multi-selection into a paid generation call.
 */
function clampHistoryStyleIds(value) {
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

/**
 * How the agent may touch the account's aesthetic library on its own.
 * Semantics synced from DSH mainline v0.15.1: a style is per-image, and
 * carrying none is the normal case. An empty pick means "you may choose" ONLY
 * in auto mode — manual stays a hard gate. Two absolute rules hold in every
 * mode: never invent an id, never build a style of your own. The WorkBuddy
 * panel is single-select, so only one id is ever passed even though the wire
 * accepts three.
 */
function styleRules() {
  return [
    '1. **风格是按图算的，不是按任务算的；不带是常态。** 挑之前先看清这一轮要出哪几张图、各自干什么用：**要求中性**的图（形态/结构比较、白底三视图、CMF 本色对照、色卡）**这一次就不带**——一张图统一了氛围，九格发散就只剩"同一种灯光下的九种外形"，CMF 也看不出材质本色；**要求观感**的图（场景渲染、包装平铺、海报、氛围主视觉）才带。判断只来自"这张图的用途"，不能来自"我觉得哪个好看"。**说不出名字的观感就不带**——多数任务整轮不带风格，这不是没判断力。说不出用途差异时，整轮用同一个值，别为每张找不同理由。',
    '2. **怎么挑**：先 `mori_list_library_styles` 读账号的风格库（只读、零积分）。每行只有 `id` / `name` / `description` / `version` / `status` / `scope` / `referenceCount`，**没有封面图、没有 asset id**，按名字和那一句说明判断；看不清就先 `mori_get_library_style` 看它的 features。',
    '3. **怎么传**：只传列表里**真实存在**的 `id`，**每次调用最多 1 个**，放在 `libraryStyleIds`（在 settings 外面；`mori_quote_image` 只收 settings，不要给它带）。平台协议上收 3 个，但两个以上会互相打架，产品上只给一个：面板选的那个是**默认值**，不是命令——多数图照它走；按第 1 条判定该中性的图，**这次调用索性不传这个字段**（不是换成别的风格，是不带）。绝不编造 id，绝不传占位值。报「请授权审美风格与智能工具库」就是账号没开 `mori:library`，如实说，不要偷偷去掉风格重试。',
    '4. **用户明说了偏好**（"要暗调""要莫兰迪色""像无印良品那种"）时，按他的说法去库里找最接近的；库里没有就直说没有，不要硬凑一个近似的糊过去。',
    '5. **要交代，而且逐张交代**：交付时每张图后面写清「风格：默认「X」／未用（形态比较）／换成「Y」（场景氛围）」。只写"用了 X"而实际有几张没用，等于让他以为全程统一。他说"不要风格"就立刻去掉重新提交。',
    '6. **绝不自己建风格**：`mori_extract_style` / `mori_style_action` 这条链路本移植没有接，它会花积分跑异步分析、往用户的风格库里写东西，而平台没有 `delete_style`。要跨图一致就靠同一张锚图 + 复述同一段形态/结构/CMF 描述。他要求"把这个存成风格"时，告诉他现在只能在 mori 网页上做。',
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

  // One style, not the wire's three. Three ids are legal on the protocol but
  // fight each other, and the web app is single-select for the same reason.
  // An empty pick is a gate: auto MAY choose, manual may NOT — otherwise
  // "strictly follow the panel" turns into a lie the moment the field is empty.
  const styleIds = clampHistoryStyleIds(state.libraryStyleIds)
  const styleLine = styleIds.length
    ? [
        `**审美风格库已选 1 个：** \`${styleIds[0]}\`。`,
        `调用 \`mori_generate_image\` 时带上 \`libraryStyleIds: ["${styleIds[0]}"]\`（每次最多 1 个；这一项在 settings 外面，放进 settings 会 400）。\`mori_quote_image\` 只收 settings，**不要**给它带风格。`,
        // Auto overrules the panel per image, but only BEFORE it renders: the
        // failure this prevents is shipping a whole first board through a
        // mismatch, seeing it was wrong, and only then dropping the style.
        // Manual stays a hard command — see styleRules() for the per-image test.
        policy === 'auto'
          ? '**自动模式：风格按每张图的用途定。** 面板这个是**默认值**，不是命令——多数图照它走；要求中性的图（形态比较、白底三视图、CMF 对照）这一次就不带这个字段；需要另一种观感的图（场景、包装）可以换成库里更合适的那个，并说明为什么。**开工前就把"哪几张带、哪几张不带"想清楚**，一句话交代清楚再往下走。**绝不许先用它出一版、看到不对再回头纠正**：那版图白花积分，用户还会以为是你判断错了。'
          : '**手动模式：这就是命令**，这一轮每张图都用它，不替换、不加第二个、也不按图区分——要按图分配风格就切到自动。看出不搭可以提一句，但照它出。',
        '风格只决定观感与质感，不替代 prompt 里对形态、结构、CMF 的描述——prompt 该怎么写还怎么写。',
        '风格库需要 `mori:library` 权限；报「请授权审美风格与智能工具库」时，是账号没开这个 scope，如实告诉用户，不要偷偷去掉风格重试。',
        styleRules(),
      ].join('\n')
    : policy === 'auto'
      ? ['面板没选审美风格。**自动模式下这一轮可以自己挑，但按下面的规矩来：**', styleRules()].join('\n')
      : '面板没选审美风格。**手动模式：不要自己加风格**，按平台默认观感出图；若任务明显需要某种观感，在报告里说明"面板没选风格"，由用户决定要不要选。这一轮不要传 `libraryStyleIds`，**也绝不编造 id、不要自己建风格**——`mori_extract_style` / `mori_style_action` 会花积分并往用户风格库里写东西（平台没有删除接口），本移植没有接这条链路，绝不为"统一观感"去调它。'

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
/** Accept both `--key=value` and `--key value` (docs and agents use both). */
function parseArgs(argv) {
  const out = { session: '', ready: null, patch: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--session') out.session = argv[++i] || ''
    else if (arg.startsWith('--session=')) out.session = arg.slice(10)
    else if (arg === '--ready') out.ready = argv[++i] || ''
    else if (arg.startsWith('--ready=')) out.ready = arg.slice(8)
    else if (arg === '--patch') out.patch = JSON.parse(argv[++i] || '{}')
    else if (arg.startsWith('--patch=')) out.patch = JSON.parse(arg.slice(8))
  }
  return out
}

/**
 * DSH probes the live tool registry (probeTools / mcpReady). WorkBuddy cannot
 * enumerate lazily-loaded MCP tools from a plain Node script, so the default
 * reflects this deployment (both MCPs wired) and can be narrowed with
 * --ready / ARTCLAW_MCP_READY. Naming only one platform reproduces upstream's
 * "未接入 <platform> MCP" branch when that tool is genuinely absent.
 */
function resolveReady(explicit) {
  const raw = explicit ?? process.env.ARTCLAW_MCP_READY ?? 'artclaw,mori'
  const list = String(raw).split(/[,\s]+/).filter(Boolean)
  return { artclaw: list.includes('artclaw'), mori: list.includes('mori') }
}

function renderPrompt(state, ready = { artclaw: true, mori: false }, sessionId = '') {
  return promptText(state, ready, sessionId)
}

/**
 * Host-only footnote appended by the CLI (never by promptText itself, so the
 * prompt body stays byte-for-byte identical to upstream for parity).
 * DSH's control bar consumes pending/*.json live; WorkBuddy's panel only reads
 * a local snapshot, so promising "thumbnail in two seconds" would be a lie.
 */
const HOST_NOTE = [
  '',
  '---',
  '',
  '## WorkBuddy 宿主附注（不改变以上策略与流程）',
  '',
  '- **「把下面四行原样给他」怎么理解**：四行的结构、「阶段 / 素材 / 预估 / 请选」这四个标签、以及「请选」那行的文案原样保留。「阶段」里的工具名必须是这一轮 `mori_get_smart_tool` 现读出来的，不是模板里的示例；「素材」按每个候选的 `inputs` 里 `required && type === \'image\'` 的槽位逐项标 ✓/✗，缺的写清怎么补；「预估」按本次任务**真实的阶段数与量级**给对。这四行都必须是真查出来的，模板里是占位符，没有可照抄的答案。',
  '- 上面「两秒内显示成缩略图」在本移植同样成立：`agent-imagegen/pending/` 的投递文件由本地参数桥按本会话读取，面板每两秒轮询一次，写完投递文件即出现缩略图，不必点「刷新快照」。`session` 字段务必用片段里宿主注入的真实会话 id（不要写占位符、不要留空），否则画廊不会把这张图算进本会话。**逐张贴图照做**。',
  '- 上面「插件在生成完成后会自动把原图存到本地」同样是 DSH 的宿主能力；**本移植不会自动落盘**。需要交付原件时直接用 `mori_read_image` 的 `mode:"original"` 主动导出，或按面板下载目录取回，不要花时间核对是否已有自动落盘文件。',
  '- 参数与 MCP 就绪状态来自本地文件 / `--ready`，不会在用户拨动面板的瞬间推送；下一次生图前重新读取即为最新值。',
].join('\n')

if (process.argv[1] && process.argv[1].endsWith('prompt.mjs')) {
  const args = parseArgs(process.argv.slice(2))
  // Same merge as effective.mjs: the injected text MUST describe the parameters
  // the next generation will actually use, not DEFAULTS out of state.json.
  const effective = resolveEffective({ session: args.session, extraPatch: args.patch })
  const ready = resolveReady(args.ready)
  const text = renderPrompt(effective.params, ready, args.session)
  // policy=off injects nothing at all — not even the footnote (DSH parity).
  process.stdout.write(text + (text.trim() ? HOST_NOTE : '') + '\n')
}

export { promptText, renderPrompt, paramLines, DEFAULTS, PLATFORMS, MODELS, MORI_MODELS, PENDING_DIR }