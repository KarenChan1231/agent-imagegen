import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.ARTCLAW_CODEX_DATA = mkdtempSync(join(tmpdir(), 'artclaw-server-'))
const { startServer } = await import('../skills/agent-imagegen/scripts/server.mjs')
let server
before(async () => { server = await startServer() })
after(async () => { await server.close() })

async function request(path, payload = {}, extra = {}) {
  const response = await fetch(`${server.origin}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-artclaw-local': server.token, ...extra }, body: JSON.stringify(payload),
  })
  return { status: response.status, ...await response.json() }
}
const host = (method, payload) => request(`/artclaw-imagegen/api/${method}`, payload)
const api = (method, payload) => request(`/api/codex/${method}`, payload)

test('拒绝未认证和跨站请求，静态页可建立本地会话', async () => {
  assert.equal((await fetch(`${server.origin}/api/codex/meta`, { method: 'POST' })).status, 403)
  assert.equal((await request('/api/codex/meta', {}, { origin: 'https://example.com' })).status, 403)
  const response = await fetch(`${server.origin}/?session=chat-a`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/)
  assert.match(await response.text(), /<title>Agent ImageGen · Codex<\/title>/)
})

test('首次升级复制当前参数到全局，保留旧设置且不重复迁移', async () => {
  await host('set', { session: 'migration-old', patch: { ratio: '3:2', count: 2 } })
  const first = await api('profile', { initialize: true, seedFrom: 'migration-old' })
  assert.equal(first.value.session, 'artclaw-global')
  assert.equal(first.value.state.ratio, '3:2')
  await host('set', { session: 'artclaw-global', patch: { ratio: '4:3' } })
  await api('profile', { initialize: true, seedFrom: 'migration-old' })
  assert.equal((await host('state', {})).value.state.ratio, '4:3')
  assert.equal((await host('state', { session: 'migration-old' })).value.state.ratio, '3:2')
})

test('仅使用全局参数，旧方案输入不再生效且旧数据不被删除', async () => {
  await host('set', { patch: { ratio: '16:9', count: 2 } })
  await api('context', { session: 'chat-a', label: '聊天 A', mcpReady: true })
  await api('context', { session: 'chat-b', label: '聊天 B' })
  await host('set', { session: 'chat-a', patch: { policy: 'manual', ratio: '9:16' } })
  assert.equal((await host('state', { session: 'chat-a' })).value.state.ratio, '9:16')
  assert.equal((await host('state', { session: 'chat-b' })).value.state.ratio, '16:9')
  assert.equal((await host('state', {})).value.state.ratio, '16:9')
  const context = (await api('context', { session: 'chat-a' })).value
  assert.equal(context.session, 'chat-a')
  assert.equal(context.settingsProfile, 'artclaw-global')
  assert.equal(context.state.ratio, '16:9')
  assert.match(context.url, /session=artclaw-global/)
  const independent = (await api('context', { session: 'chat-a', settingsProfile: 'chat-a' })).value
  assert.equal(independent.settingsProfile, 'artclaw-global')
  assert.equal(independent.state.ratio, '16:9')
  await api('profile', { profile: 'chat-a' })
  const selected = (await api('context', { session: 'chat-b' })).value
  assert.equal(selected.session, 'chat-b')
  assert.equal(selected.settingsProfile, 'artclaw-global')
  assert.equal(selected.state.ratio, '16:9')
  await api('profile', { profile: 'artclaw-global' })
  await host('set', { session: 'artclaw-global', patch: { ratio: '2:3' } })
  for (const session of ['new-chat-c', 'new-chat-d']) {
    const fresh = (await api('context', { session })).value
    assert.equal(fresh.state.ratio, '2:3')
    assert.equal(fresh.state.sessions[session], undefined)
    assert.equal((await api('meta')).value.sessions[session], undefined)
  }
  assert.equal((await host('state', { session: 'chat-a' })).value.state.ratio, '9:16')
})

test('模型目录更新价格，按后台可用状态禁用模型', async () => {
  const result = await api('models', { models: [
    { id: 'gemini-3.1-flash-image', name: '新价格', type: 'image', available: true, mode: 'speed', modes: [{ mode: 'speed', available: true, pricing: { base: 7, cost2k: 9 }, supportedOptions: { ratios: ['1:1'], resolutions: ['1k', '2k'], countMax: 2 } }], supportedOptions: { ratios: ['1:1'], resolutions: ['1k', '2k'], countMax: 2 } },
    { id: 'unavailable', type: 'image', available: false, mode: 'speed', pricing: { base: 1 } },
  ] })
  assert.equal(result.ok, true)
  const state = (await host('state', { session: 'chat-a' })).value
  assert.equal(state.models[0].prices.speed['2k'], 9)
  assert.equal(state.models[1].available, false)
  assert.equal(state.state.ratio, '1:1')
  await host('set', { session: 'chat-a', patch: { count: 4 } })
  assert.equal((await host('state', { session: 'chat-a' })).value.state.count, 2)
})

test('逐张导入、历史隔离、文件鉴权、重复投递与积分去重', async () => {
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6a8AAAAASUVORK5CYII='
  const base = { session: 'chat-a', jobId: 'real-interface-test', count: 2 }
  await api('push', { ...base, status: 'running', prompt: '测试图' })
  const first = await api('result', { ...base, index: 0, mcpResult: { content: [{ type: 'image', mimeType: 'image/png', data: image }] } })
  assert.equal(first.ok, true)
  let gallery = (await host('gallery', { session: 'chat-a' })).value
  assert.equal(gallery.jobs[0].items.length, 1)
  assert.equal(gallery.jobs[0].status, 'running')
  await api('result', { ...base, index: 1, content: [{ type: 'image', data: image }], cost: 7 })
  await api('push', { ...base, cost: 7, status: 'completed' })
  gallery = (await host('gallery', { session: 'chat-a' })).value
  assert.equal(gallery.jobs[0].items.length, 2)
  assert.equal(gallery.jobs[0].status, 'completed')
  assert.equal((await host('gallery', { session: 'chat-b' })).value.jobs.length, 0)
  assert.equal((await host('state', { session: 'chat-a' })).value.spend.spent, 7)
  assert.equal((await api('push', { ...base, session: 'chat-b' })).ok, false)
  const picture = await fetch(`${server.origin}/artclaw-imagegen/api/img?f=${encodeURIComponent(first.value.file)}`, { headers: { 'x-artclaw-local': server.token } })
  assert.equal(picture.status, 200)
  assert.equal(picture.headers.get('content-type'), 'image/png')
  const unauthorized = await fetch(`${server.origin}/artclaw-imagegen/api/img?f=${encodeURIComponent(import.meta.filename)}`, { headers: { 'x-artclaw-local': server.token } })
  assert.equal(unauthorized.status, 403)
  assert.equal(readFileSync(first.value.file)[0], 137)
})

test('关闭模式不允许新预留', async () => {
  const denied = await api('reserve', { session: 'chat-b', taskId: 'off-task', requestId: 'off-batch', maxCost: 1 })
  assert.equal(denied.ok, false)
  assert.match(denied.error.message, /关闭/)
})

test('共用方案约束预算，任务和全局画廊仍保留真实聊天归属', async () => {
  await host('set', { session: 'artclaw-global', patch: { policy: 'manual', maxEstimatedCost: 12 } })
  await host('set', { session: 'budget-chat-a', patch: { policy: 'manual', maxEstimatedCost: 500 } })
  assert.equal((await api('reserve', { session: 'budget-chat-a', taskId: 'shared-task', requestId: 'too-much', maxCost: 13 })).ok, false)
  assert.equal((await api('reserve', { session: 'artclaw-global', taskId: 'bad-global', requestId: 'bad', maxCost: 1 })).ok, false)
  const allowed = await api('reserve', { session: 'budget-chat-a', taskId: 'shared-task', requestId: 'within-limit', maxCost: 11 })
  assert.equal(allowed.value.limit, 12)
  assert.equal((await api('reserve', { session: 'budget-chat-b', taskId: 'shared-task', requestId: 'wrong-owner', maxCost: 1 })).ok, false)
  await api('push', { session: 'budget-chat-a', jobId: 'shared-job-a', status: 'running' })
  await api('push', { session: 'budget-chat-b', jobId: 'shared-job-b', status: 'running' })
  assert.equal((await api('push', { session: 'artclaw-global', jobId: 'bad-global-job' })).ok, false)
  assert.equal((await host('gallery', { session: 'budget-chat-a' })).value.jobs[0].session, 'budget-chat-a')
  assert.equal((await host('gallery', { session: 'budget-chat-b' })).value.jobs[0].session, 'budget-chat-b')
  const all = (await host('gallery', { session: 'artclaw-global' })).value.jobs
  assert.ok(all.some(job => job.jobId === 'shared-job-a'))
  assert.ok(all.some(job => job.jobId === 'shared-job-b'))
  assert.equal((await host('clear', { session: 'artclaw-global' })).ok, false)
  assert.equal((await host('gallery', { session: 'budget-chat-a' })).value.jobs.length, 1)
})

test('prepare 到 submit-request HTTP 链路补全公共字段并预留相同费用上限', async () => {
  await host('set', { session: 'artclaw-global', patch: { policy: 'manual', model: 'gemini-3.1-flash-image', ratio: '1:1', resolution: '1k', count: 1, maxEstimatedCost: 100 } })
  const prepared = await api('prepare', { session: 'pipeline-thread', prompt: 'A miniature car', catalog: { models: [{ id: 'gemini-3.1-flash-image', type: 'image', available: true, mode: 'speed', pricing: { base: 15 }, supportedOptions: { ratios: ['1:1'], resolutions: ['1k'], countMax: 1 } }] } })
  assert.equal(prepared.ok, true)
  const plan = prepared.value
  assert.equal(plan.quoteRequest.prompt, 'A miniature car')
  assert.equal(plan.quoteRequest.model, 'gemini-3.1-flash-image')
  const receipt = { type: 'image', model: plan.quoteRequest.model, mode: 'speed', quoteId: 'http-fixture', estimatedCost: 15, maxEstimatedCost: 15, expiresAt: new Date(Date.now() + 60000).toISOString() }
  const ready = await api('submit-request', { session: 'pipeline-thread', requestId: plan.requestId, quote: { structuredContent: receipt } })
  assert.equal(ready.ok, true)
  assert.equal(ready.value.submitRequest.prompt, plan.quoteRequest.prompt)
  assert.equal(ready.value.submitRequest.quoteId, 'http-fixture')
  assert.equal(ready.value.submitRequest.idempotencyKey, plan.requestId)
  assert.equal(ready.value.budget.committed, ready.value.submitRequest.options.maxEstimatedCost)
  assert.equal(ready.value.submitted, false)
  const beforeHistory = (await host('gallery', { session: 'artclaw-global' })).value.jobs.length
  const beforeSpend = (await host('state', {})).value.spend.spent
  const settlement = { session: 'pipeline-thread', taskId: plan.taskId, requestId: plan.requestId, jobId: 'settled-without-history', status: 'completed', actualCost: 15 }
  assert.equal((await api('settle', settlement)).ok, true)
  assert.equal((await api('settle', settlement)).ok, true)
  assert.equal((await host('state', {})).value.spend.spent, beforeSpend + 15)
  assert.equal((await host('gallery', { session: 'artclaw-global' })).value.jobs.length, beforeHistory)
})

test('Mori HTTP 链路不混用 ArtClaw 的字段、价格和费用账本',async()=>{
  const prior=(await host('state',{})).value.state
  const artSpend=(await host('state',{})).value.spend.spent
  await host('set',{session:'artclaw-global',patch:{platform:'mori',policy:'manual',model:'gpt-image-2.6-flare',quality:'max',ratio:'1:1',resolution:'2k',count:1,canvasId:'canvas-test',libraryStyleIds:['http-style'],maxEstimatedCost:50}})
  const context=(await api('context',{session:'mori-http-thread'})).value
  assert.equal(context.state.platform,'mori');assert.equal(context.models.some(model=>model.id==='gpt-image-2.6-flare'),true)
  const prepared=await api('prepare',{session:'mori-http-thread',prompt:'test product',quote:{totalPoints:.5},canvasId:'canvas-test'})
  assert.equal(prepared.ok,true)
  const ready=await api('submit-request',{session:'mori-http-thread',requestId:prepared.value.requestId,canvas:{id:'canvas-test',revision:9}})
  assert.equal(ready.ok,true);assert.equal(ready.value.submitRequest.expectedRevision,9);assert.equal(ready.value.submitRequest.settings.quality,'max');assert.equal(ready.value.submitRequest.options,undefined)
  assert.deepEqual(ready.value.submitRequest.libraryStyleIds,['http-style']);assert.equal(ready.value.submitRequest.settings.libraryStyleIds,undefined)
  await api('settle',{session:'mori-http-thread',taskId:prepared.value.taskId,requestId:prepared.value.requestId,jobId:'mori-decimal-ledger',status:'completed',actualCost:.5})
  assert.equal((await host('state',{})).value.spend.spent,.5)
  const smart=await api('prepare',{session:'mori-http-thread',taskId:prepared.value.taskId,canvasId:'canvas-test',smartPreparation:{preparationId:'mori-prepared-tool',quote:{totalPoints:.9}}})
  assert.equal(smart.ok,true,smart.error?.message)
  const approved=await api('submit-request',{session:'mori-http-thread',requestId:smart.value.requestId,canvas:{id:'canvas-test',revision:10}})
  assert.equal(approved.ok,true,approved.error?.message)
  assert.equal(approved.value.tool,'mori_run_smart_tool')
  assert.equal(approved.value.submitRequest.preparationId,'mori-prepared-tool')
  assert.equal(approved.value.submitRequest.maxPoints,.9)
  assert.equal(approved.value.budget.committed,1.4)
  const settled=await api('settle',{session:'mori-http-thread',taskId:smart.value.taskId,requestId:smart.value.requestId,jobId:'mori-run:canvas-test:fixture-run',status:'completed',actualCost:.8})
  assert.equal(settled.ok,true,settled.error?.message)
  assert.equal(settled.value.committed,1.3)
  const analysis={operation:'mori-analysis',session:'mori-http-thread',taskId:'mori-http-analysis',requestId:'mori-http-analysis-01',stage:0,maxCost:.25}
  assert.equal((await api('reserve',analysis)).ok,false)
  assert.equal((await api('approve-pipeline',{session:analysis.session,taskId:analysis.taskId,mode:'each',stage:0,limit:1})).ok,true)
  const reserved=await api('reserve',analysis)
  assert.equal(reserved.ok,true,reserved.error?.message)
  assert.equal(reserved.value.committed,.25)
  await host('set',{session:'artclaw-global',patch:{platform:'artclaw'}})
  assert.equal((await host('state',{})).value.spend.spent,artSpend)
  assert.equal((await host('state',{})).value.state.model,prior.model)
})
