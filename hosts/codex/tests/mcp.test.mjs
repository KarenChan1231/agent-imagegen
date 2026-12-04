import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { ContextController, modelContext } from '../skills/artclaw-imagegen/web/context-controller.mjs'

test('打包的 MCP 面板共用全局参数，不再提供历史和图像读取入口', async () => {
  const data = await mkdtemp(join(tmpdir(), 'artclaw-mcp-'))
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['skills/artclaw-imagegen/scripts/mcp-server.mjs'],
    env: { ...process.env, ARTCLAW_CODEX_DATA: data }, stderr: 'pipe',
  })
  let stderr = ''
  transport.stderr.on('data', chunk => { stderr += chunk })
  const client = new Client({ name: 'artclaw-integration-test', version: '1' })
  try {
    await client.connect(transport)
    const tools = (await client.listTools()).tools
    const panel = tools.find(tool => tool.name === 'artclaw_panel')
    const popup = tools.find(tool => tool.name === 'artclaw_popup')
    assert.ok(tools.find(tool => tool.name === 'artclaw_float'))
    assert.ok(popup)
    assert.equal(popup._meta?.ui?.resourceUri, undefined)
    assert.deepEqual(panel._meta['openai/ui'].entrypoints, [{ type: 'thread' }])
    assert.deepEqual(tools.find(tool => tool.name === 'artclaw_ui')._meta.ui.visibility, ['app'])
    const resource = (await client.readResource({ uri: panel._meta.ui.resourceUri })).contents[0]
    assert.equal(resource.mimeType, 'text/html;profile=mcp-app')
    assert.match(resource.text, /ArtClaw/)
    assert.deepEqual(resource._meta.ui.csp.connectDomains, [])
    const shared = (await client.callTool({ name: 'artclaw_context', arguments: {} })).structuredContent
    assert.equal(shared.settingsProfile, 'artclaw-global')
    assert.equal(shared.state.policy, 'off')
    const a = (await client.callTool({ name: 'artclaw_panel', arguments: {} })).structuredContent
    const b = (await client.callTool({ name: 'artclaw_panel', arguments: {} })).structuredContent
    assert.equal(a.session, 'artclaw-global')
    assert.equal(b.session, a.session)
    assert.equal(a.state.policy, 'off')
    const updated = await client.callTool({ name: 'artclaw_ui', arguments: { method: 'set', session: a.session, patch: { policy: 'manual', ratio: '9:16', maxEstimatedCost: 85 } } })
    assert.equal(updated.structuredContent.state.ratio, '9:16')
    const contextA = (await client.callTool({ name: 'artclaw_context', arguments: { session: a.session, settingsProfile: a.session } })).structuredContent
    assert.equal(contextA.state.maxEstimatedCost, 85)
    assert.match(contextA.instructions, /手动|artclaw 连接未验证/)
    assert.equal((await client.callTool({ name: 'artclaw_context', arguments: { session: 'different-thread' } })).structuredContent.state.policy, 'manual')
    const contextB = (await client.callTool({ name: 'artclaw_context', arguments: { session: b.session } })).structuredContent
    assert.equal(contextB.state.policy, 'manual')
    assert.equal(contextB.state.ratio, '9:16')
    assert.equal(tools.some(tool => tool.name === 'artclaw_image'), false)
    const forbidden = await client.callTool({ name: 'artclaw_ui', arguments: { session: a.session, method: 'gallery' } })
    assert.equal(forbidden.isError, true)
    assert.equal(stderr, '')
  } finally {
    await client.close()
    const runtime = JSON.parse(await readFile(join(data, 'runtime.json'), 'utf8'))
    try { process.kill(runtime.pid) } catch {}
  }
})

test('上下文按实例恢复，重复同步去重，移除后不自动重新附加', async () => {
  const calls = []
  const app = { updateModelContext: async value => { calls.push(value) }, callServerTool: async () => assert.fail('跨会话调用不得进入宿主') }
  const state = { policy: 'manual', ratio: '1:1', resolution: '2k', count: 1 }
  const value = { session: 'app-a', state, instructions: '仅为本聊天生效' }
  const controller = new ContextController(app)
  assert.equal(controller.restore({ 'openai/modelContext': { updateId: 'x', ...modelContext(value) } }), 'app-a')
  await controller.publish(value)
  await controller.publish(value)
  assert.equal(calls.length, 1)
  assert.match(calls[0].content[0]._meta['openai/title'], /手动.*1:1.*2K/)
  await assert.rejects(controller.call('state', { session: 'app-b' }), /会话不匹配/)
  controller.hostChanged({ 'openai/modelContext': null })
  await controller.publish({ ...value, state: { ...state, ratio: '16:9' } })
  assert.equal(calls.length, 1)
  await controller.publish(value, { force: true })
  assert.equal(calls.length, 2)
  await assert.rejects(controller.publish({ ...value, session: 'app-b' }), /其他会话/)
  const remounted = new ContextController(app)
  remounted.session = value.session
  remounted.restore({ 'openai/modelContext': null })
  await remounted.publish(value)
  assert.equal(calls.length, 2)
})
