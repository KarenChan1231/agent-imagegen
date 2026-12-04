import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareGeneration, submissionRequest, stageSubmission } from '../skills/artclaw-imagegen/scripts/lib/generation.mjs'
import { readJson } from '../skills/artclaw-imagegen/scripts/lib/storage.mjs'
import { settle } from '../skills/artclaw-imagegen/scripts/lib/budgets.mjs'

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'artclaw-requests-'))
  const state = { policy: 'manual', model: 'image-model', mode: 'speed', ratio: '1:1', resolution: '1k', count: 2, maxEstimatedCost: 200 }
  const supported = { ratios: ['1:1', '16:9'], resolutions: ['1k', '2k'], maxReferences: 2 }
  const models = [{ id: 'image-model', available: true, modes: ['speed', 'quality'], countMax: 4, optionsByMode: { speed: supported, quality: supported }, prices: { speed: { '1k': 15, '2k': 20 }, quality: { '1k': 50, '2k': 55 } } }]
  const catalog = { verifiedAt: Date.now(), models: [{ id: 'image-model', supportedOptions: supported }] }
  const context = { state, models, catalog, settingsProfile: 'artclaw-global' }
  const input = { session: 'real-thread', prompt: ' A red vintage car. ', options: { count: 1 }, explicitOverrides:['count'], limit: 60 }
  return { directory, context, input }
}

const quote = plan => ({ type: 'image', model: plan.quoteRequest.model, mode: plan.quoteRequest.options.mode, quoteId: 'fixture-quote', estimatedCost: 15, fallbackEstimatedCost: 50, maxEstimatedCost: plan.quoteRequest.options.maxEstimatedCost, expiresAt: new Date(Date.now() + 60000).toISOString() })

test('缺 prompt 在本地失败；完整报价请求包含公共字段和面板参数', () => {
  const { directory, context, input } = fixture()
  assert.throws(() => prepareGeneration(directory, { ...input, prompt: '  ' }, context), /prompt/)
  assert.throws(() => prepareGeneration(directory, { ...input, prompt: undefined }, context), /prompt/)
  assert.equal(existsSync(join(directory, 'plans')), false)
  const plan = prepareGeneration(directory, input, context)
  assert.deepEqual(plan.quoteRequest, { type: 'image', model: 'image-model', prompt: 'A red vintage car.', options: { mode: 'speed', ratio: '1:1', resolution: '1k', count: 1, maxEstimatedCost: 50 } })
  assert.equal(plan.session, 'real-thread')
  assert.equal(plan.settingsProfile, 'artclaw-global')
  assert.equal(existsSync(join(directory, 'budgets.json')), false)
})

test('报价到提交保留全部参数、参考图、quoteId 和幂等键', () => {
  const { directory, context, input } = fixture()
  const plan = prepareGeneration(directory, { ...input, references: ['asset-one'] }, context)
  const receipt = { content: [{ type: 'text', text: JSON.stringify(quote(plan)) }] }
  const request = submissionRequest(plan, receipt)
  const { quoteId, idempotencyKey, ...same } = request
  assert.deepEqual(same, plan.quoteRequest)
  assert.equal(quoteId, 'fixture-quote')
  assert.equal(idempotencyKey, plan.requestId)
  assert.deepEqual(request.references, ['asset-one'])
})

test('拒绝错误模型、过期报价、上游错误和超预算报价，且不占用预算', () => {
  const { directory, context, input } = fixture()
  const plan = prepareGeneration(directory, input, context)
  for (const bad of [{ ...quote(plan), model: 'wrong' }, { ...quote(plan), expiresAt: '2000-01-01' }, { ...quote(plan), estimatedCost: 99 }, { ...quote(plan), maxEstimatedCost: 100 }]) {
    assert.throws(() => stageSubmission(directory, { session: input.session, requestId: plan.requestId, quote: bad }, context.state))
  }
  assert.throws(() => submissionRequest(plan, { isError: true, content: [{ type: 'text', text: '-32602 参数无效' }] }), /32602/)
  assert.equal(existsSync(join(directory, 'budgets.json')), false)
})

test('请求锁定、重试复用预算和幂等键，已结算请求不可重开', () => {
  const { directory, context, input } = fixture()
  const plan = prepareGeneration(directory, input, context)
  const argument = { session: input.session, requestId: plan.requestId, quote: quote(plan) }
  const first = stageSubmission(directory, argument, context.state)
  const again = stageSubmission(directory, argument, context.state)
  assert.equal(first.submitted, false)
  assert.deepEqual(again.submitRequest, first.submitRequest)
  assert.equal(again.budget.committed, 50)
  assert.equal(again.budget.reused, true)
  assert.throws(() => prepareGeneration(directory, { ...input, requestId: plan.requestId, prompt: 'Changed prompt' }, context), /requestId/)
  assert.throws(() => stageSubmission(directory, { ...argument, quote: { ...quote(plan), quoteId: 'different' } }, context.state), /原 quoteId/)
  assert.throws(() => stageSubmission(directory, { ...argument, session: 'other-thread' }, context.state), /本聊天/)
  settle(join(directory, 'budgets.json'), { session: plan.session, taskId: plan.taskId, requestId: plan.requestId, status: 'completed', actualCost: 15 })
  assert.throws(() => stageSubmission(directory, argument, context.state), /已结束/)
  const next = prepareGeneration(directory, { ...input, taskId: plan.taskId }, context)
  assert.equal(next.quoteRequest.options.maxEstimatedCost, 45)
  assert.equal(next.limit, 60)
})

test('能力、关闭策略、聊天身份和累计预算均在远程报价前检查', () => {
  const { directory, context, input } = fixture()
  for (const change of [{ session: 'artclaw-global' }, { session: 'app-ui' }, { options: { ratio: '9:16' } }, { options: { count: 3 } }, { options: { mode: 'quality' } }, { options: { maxEstimatedCost: 999 } }, { model: 'missing' }, { references: ['a', 'b', 'c'] }, { limit: 10 }]) {
    assert.throws(() => prepareGeneration(directory, { ...input, ...change }, context))
  }
  assert.throws(() => prepareGeneration(directory, input, { ...context, state: { ...context.state, policy: 'off' } }), /关闭/)
  assert.throws(() => prepareGeneration(directory, input, { ...context, catalog: { ...context.catalog, verifiedAt: Date.now() - 600000 } }), /models_list/)
  const plan = prepareGeneration(directory, input, context)
  assert.throws(() => stageSubmission(directory, { session: input.session, requestId: plan.requestId, quote: quote(plan) }, { ...context.state, maxEstimatedCost: 20 }), /预算/)
  assert.equal(readJson(join(directory, 'budgets.json'), { tasks: {} }).tasks[plan.taskId], undefined)
})
