import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readJson, requireId, writeJson } from './storage.mjs'
import { GLOBAL_PROFILE } from './profiles.mjs'
import { reserve } from './budgets.mjs'

function threadId(session) {
  requireId(session, 'session')
  if (session === GLOBAL_PROFILE || session.startsWith('app-')) throw new Error('生成任务需要真实聊天标识，不能使用参数方案或界面实例标识')
  return session
}

function amount(value, name) {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} 必须大于零`)
  return value
}

function signature(value) {
  if (Array.isArray(value)) return `[${value.map(signature).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => `${JSON.stringify(key)}:${signature(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}

function pathOf(directory, requestId) { return join(directory, 'plans', `${requireId(requestId, 'requestId')}.json`) }

function view(plan) {
  return { session: plan.session, settingsProfile: plan.settingsProfile, taskId: plan.taskId, requestId: plan.requestId, limit: plan.limit, quoteRequest: plan.quoteRequest }
}

export function readPlan(directory, input) {
  const plan = readJson(pathOf(directory, input.requestId), null)
  if (!plan || plan.session !== threadId(input.session)) throw new Error('找不到本聊天的生成请求')
  return plan
}

export function prepareGeneration(directory, input, { state, settingsProfile, models, catalog }) {
  const session = threadId(input.session)
  if (typeof input.prompt !== 'string' || !input.prompt.trim()) throw new Error('缺少必填 prompt：请提供要生成的画面描述')
  const prompt = input.prompt.trim()
  const requestId = requireId(input.requestId || randomUUID(), 'requestId')
  const fingerprint = signature({ prompt, options: input.options || {}, model: input.model, references: input.references || [], limit: input.limit, requestKind:input.requestKind, explicitOverrides:input.explicitOverrides, adjustmentReason:input.adjustmentReason })
  const previous = readJson(pathOf(directory, requestId), null)
  if (previous) {
    if (previous.session !== session || previous.fingerprint !== fingerprint || input.taskId && input.taskId !== previous.taskId) throw new Error('同一 requestId 不得改变聊天、任务或生成参数')
    return view(previous)
  }
  if (state.policy === 'off') throw new Error('当前参数方案已关闭生图')
  if (state.platform === 'mori') throw new Error('Mori 必须使用独立的画布、质量和 maxPoints 请求流程')
  if (!catalog?.verifiedAt || Date.now() - catalog.verifiedAt > 300000) throw new Error('请先用本次 models_list 的完整结果更新模型目录，或通过 catalog 传入 prepare')
  const taskId = requireId(input.taskId || randomUUID(), 'taskId')
  const overrides = input.options || {}
  for (const key of Object.keys(overrides)) if (!['mode', 'ratio', 'resolution', 'count'].includes(key)) throw new Error(`不支持的生图选项：${key}；预算使用 limit`)
  const modelId = input.model || state.model
  const model = models.find(item => item.id === modelId && item.available !== false)
  if (!model) throw new Error('所选图像模型不可用')
  const options = Object.fromEntries(['mode', 'ratio', 'resolution', 'count'].map(key => [key, overrides[key] ?? state[key]]))
  const explicit = input.explicitOverrides || []
  if (input.requestKind === 'unrelated') throw new Error('无关型任务不触发生图')
  if (state.policy === 'manual' && (input.requestKind || 'single') === 'single') {
    for (const key of ['ratio','resolution','count']) {
      if (options[key] === state[key] || explicit.includes(key)) continue
      const lower = input.adjustmentReason === 'budget' && key !== 'ratio' && options.count <= state.count && (model.prices?.[options.mode]?.[options.resolution] ?? Infinity) <= (model.prices?.[state.mode]?.[state.resolution] ?? -1)
      if (!lower) throw new Error('手动单图按面板参数；载体让位请标记 requestKind=task 并事前说明')
    }
  }
  if (state.policy === 'manual' && (modelId !== state.model && !explicit.includes('model') || options.mode !== state.mode && !explicit.includes('mode'))) throw new Error('手动模式保留面板模型与渠道；本轮明确修改时才覆盖')
  if (!model.modes.includes(options.mode)) throw new Error('模型不支持所选渠道')
  const supported = model.optionsByMode?.[options.mode] || model
  if (!supported.ratios.includes(options.ratio)) throw new Error('模型不支持所选比例')
  if (!supported.resolutions.includes(options.resolution)) throw new Error('模型不支持所选分辨率')
  if (!Number.isInteger(options.count) || options.count < 1 || options.count > Math.min(model.countMax, state.count)) throw new Error('张数超过面板每批上限或模型能力')
  const references = input.references || []
  const rawModel = catalog.models.find(item => item.id === modelId)
  const channel = rawModel?.modes?.find(item => item.mode === options.mode)
  const maxReferences = channel?.supportedOptions?.maxReferences ?? rawModel?.supportedOptions?.maxReferences ?? 8
  if (!Array.isArray(references) || references.length > maxReferences || references.some(item => typeof item !== 'string' || !item.trim())) throw new Error('references 必须是已上传参考图的 assetId 列表，且不能超过模型上限')
  const minReferences = channel?.supportedOptions?.minReferences ?? rawModel?.supportedOptions?.minReferences ?? 0
  if (references.length < minReferences) throw new Error('该模型需要参考图，请先上传并传入 assetId')
  const task = readJson(join(directory, 'budgets.json'), { tasks: {} }).tasks[taskId]
  if (task && task.session !== session) throw new Error('任务属于其他聊天')
  const limit = Math.min(amount(input.limit ?? state.maxEstimatedCost, 'limit'), state.maxEstimatedCost, task?.limit ?? Infinity)
  const committed = Object.values(task?.entries || {}).reduce((total, entry) => total + (entry.status === 'reserved' ? entry.reserved : entry.actualCost || 0), 0)
  const remaining = limit - committed
  if (remaining <= 0) throw new Error('本轮累计预算已用尽或被未结算任务占用')
  const price = model.prices?.[options.mode]?.[options.resolution]
  const fallbackPrice = options.mode === 'speed' ? model.prices?.quality?.[options.resolution] : undefined
  const known = [price, fallbackPrice].filter(Number.isFinite).map(cost => cost * options.count)
  if (Number.isFinite(price) && price * options.count > remaining) throw new Error('本批预计消耗超过本轮剩余预算，请降档后重新准备请求')
  options.maxEstimatedCost = Math.min(remaining, known.length && Number.isFinite(price) ? Math.max(...known) : remaining)
  amount(options.maxEstimatedCost, 'maxEstimatedCost')
  const quoteRequest = { type: 'image', model: modelId, prompt, ...(references.length ? { references } : {}), options }
  const plan = { session, settingsProfile, taskId, requestId, limit, quoteRequest, fingerprint, createdAt: Date.now() }
  writeJson(pathOf(directory, requestId), plan)
  return view(plan)
}

export function unwrapQuote(result) {
  if (result?.isError) throw new Error(result.content?.find(item => item.type === 'text')?.text || 'ArtClaw 报价失败')
  if (result?.quoteId) return result
  if (result?.structuredContent?.quoteId) return result.structuredContent
  for (const block of result?.content || []) {
    if (block.type !== 'text') continue
    try { const parsed = JSON.parse(block.text); if (parsed.quoteId) return parsed } catch {}
  }
  throw new Error('需要 generation_quote 的真实完整返回值')
}

export function submissionRequest(plan, result, now = Date.now()) {
  const quote = unwrapQuote(result)
  if (typeof quote.quoteId !== 'string' || !quote.quoteId.trim()) throw new Error('报价缺少有效 quoteId')
  if (quote.type !== 'image' || quote.model !== plan.quoteRequest.model || quote.mode !== plan.quoteRequest.options.mode) throw new Error('报价与原生成请求不匹配')
  if (!Number.isFinite(Date.parse(quote.expiresAt)) || Date.parse(quote.expiresAt) <= now) throw new Error('报价已过期或缺少有效期，请对尚未提交的请求重新报价')
  if (!Number.isFinite(quote.estimatedCost) || quote.estimatedCost < 0 || quote.estimatedCost > plan.quoteRequest.options.maxEstimatedCost) throw new Error('报价超出已准备的最高费用')
  if (!Number.isFinite(quote.maxEstimatedCost) || quote.maxEstimatedCost > plan.quoteRequest.options.maxEstimatedCost || quote.maxEstimatedCost < quote.estimatedCost) throw new Error('报价费用上限无效或高于已允许费用')
  return { ...plan.quoteRequest, quoteId: quote.quoteId, idempotencyKey: plan.requestId }
}

export function stageSubmission(directory, input, state) {
  const plan = readPlan(directory, input)
  if (state.policy === 'off') throw new Error('当前参数方案已关闭生图')
  const quote = unwrapQuote(input.quote)
  if (plan.submitRequest && plan.submitRequest.quoteId !== quote.quoteId) throw new Error('请求已准备提交，请保留原 quoteId 和 idempotencyKey 查询原任务')
  const submitRequest = plan.submitRequest || submissionRequest(plan, quote)
  const budget = reserve(join(directory, 'budgets.json'), { session: plan.session, taskId: plan.taskId, requestId: plan.requestId, maxCost: submitRequest.options.maxEstimatedCost, limit: plan.limit }, state.maxEstimatedCost)
  writeJson(pathOf(directory, plan.requestId), { ...plan, submitRequest })
  return { ...view(plan), submitRequest, budget, submitted: false }
}
