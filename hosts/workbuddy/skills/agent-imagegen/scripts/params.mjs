/**
 * Single source of truth for "what parameters does the next generation use?".
 *
 * On DSH the panel patches `state.json` through the Host's /api/state route, so
 * `settingsOf(state, session)` alone is enough for the systemPrompt section.
 * On WorkBuddy the panel writes `agent-imagegen/panel-state.json` through the
 * loopback bridge instead. Both `effective.mjs` (agent-facing parameter report)
 * and `prompt.mjs` (the injected prompt text) MUST resolve from this one
 * function, otherwise the prompt can describe `policy: off` while the actual
 * run uses the panel's `policy: manual`.
 *
 * Priority: explicit CLI patch > panel-state.json > state.json session override
 *           > state.json global > DEFAULTS.
 * All values pass through upstream normalize() so invalid panel data cannot
 * reach a paid generation call.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { loadState, settingsOf, normalize, SESSION_KEYS, STATE_FILE } from './state.mjs'

/** Exactly the keys the panel submits. Keep in sync with bridge.mjs PATCH_KEYS. */
export const PANEL_KEYS = [
  'platform', 'policy', 'model', 'ratio', 'resolution', 'mode', 'quality',
  'count', 'maxEstimatedCost', 'canvasId', 'canvasName', 'libraryStyleIds',
  'saveDir',
]

export const DEFAULT_STALE_MS = 30 * 60 * 1000

export function resolveRoot() {
  return resolve(process.env.ARTCLAW_WORKSPACE || process.cwd())
}

export function panelFile(root = resolveRoot()) {
  const current = join(root, 'agent-imagegen', 'panel-state.json')
  if (existsSync(current)) return current
  const legacy = join(root, 'artclaw-imagegen', 'panel-state.json')
  // A 0.1.x bridge may still be writing the old path during the update window.
  // Read it rather than dropping the user's panel parameters on the floor.
  return existsSync(legacy) ? legacy : current
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

function pickParams(effective) {
  const params = {}
  for (const key of SESSION_KEYS) {
    if (Object.hasOwn(effective, key)) params[key] = effective[key]
  }
  return params
}

function baseInfo() {
  return { file: STATE_FILE, exists: existsSync(STATE_FILE) }
}

/**
 * @param {{session?: string, root?: string, extraPatch?: object|null, staleMs?: number}} options
 * @returns {{session: string|null, source: string, priority: string,
 *            panel: object|null, base: object, params: object, warnings: string[]}}
 */
export function resolveEffective({
  session = '',
  root = resolveRoot(),
  extraPatch = null,
  staleMs = Number(process.env.ARTCLAW_PANEL_STALE_MS || DEFAULT_STALE_MS),
} = {}) {
  const state = loadState()
  const base = settingsOf(state, session)
  const warnings = []
  const file = panelFile(root)
  const panelRaw = readJson(file)

  if (!panelRaw || typeof panelRaw !== 'object' || !panelRaw.patch || typeof panelRaw.patch !== 'object') {
    warnings.push('面板状态文件缺失或格式无效：本次将只用 state.json 的参数。若你刚在面板改过参数，先确认同步桥已启动、面板显示「已同步」。')
    const effective = extraPatch ? normalize(extraPatch, base) : base
    return {
      session: session || null,
      source: 'state-only',
      priority: 'state.json (session override) > DEFAULTS',
      panel: null,
      base: baseInfo(),
      params: pickParams(effective),
      warnings,
    }
  }

  const patch = {}
  for (const key of PANEL_KEYS) {
    if (Object.hasOwn(panelRaw.patch, key)) patch[key] = panelRaw.patch[key]
  }
  // An explicit CLI --patch is an operator override, applied last.
  if (extraPatch && typeof extraPatch === 'object') Object.assign(patch, extraPatch)

  const ageMs = Number.isFinite(panelRaw.updatedAtMs) ? Date.now() - panelRaw.updatedAtMs : null
  const stale = ageMs === null || ageMs > staleMs
  if (stale) {
    warnings.push(
      `面板参数已超过 ${Math.round(staleMs / 60000)} 分钟未更新（${panelRaw.updatedAt ?? '无时间戳'}）。` +
      '可能面板未打开或同步桥未启动；出图前请向用户确认是否仍沿用这些参数。',
    )
  }

  const effective = normalize(patch, base)
  return {
    session: session || null,
    source: 'panel+state',
    priority: 'panel-state.json > state.json (session override) > DEFAULTS',
    panel: {
      file,
      updatedAt: panelRaw.updatedAt ?? null,
      ageMs,
      stale,
      fields: Object.keys(patch),
    },
    base: baseInfo(),
    params: pickParams(effective),
    warnings,
  }
}
