import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { zstdCompressSync } from 'node:zlib'
import { setTimeout as delay } from 'node:timers/promises'
import {
  attachmentObject,
  createAgentImages,
  imageMime,
  isImageTool,
  toolSuffix,
} from '../skills/agent-imagegen/scripts/lib/agent-images.mjs'

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9])

function eventPair(session, id, name, args, content, time) {
  return [{
    type: 'event_msg',
    timestamp: new Date(time).toISOString(),
    payload: {
      type: 'item_completed',
      thread_id: session,
      completed_at_ms: time,
      item: { type: 'McpToolCall', id, server: 'mori', tool: name, arguments: args, result: { content } },
    },
  }]
}

async function fixture(compressed = false) {
  const home = await mkdtemp(join(tmpdir(), 'agent-images-home-'))
  const data = await mkdtemp(join(tmpdir(), 'agent-images-data-'))
  const session = 'session-agent-images'
  const digest = createHash('sha256').update(jpeg).digest('hex')
  const object = join(home, 'attachments', 'v1', 'objects', digest.slice(0, 2), digest)
  await mkdir(join(home, 'sessions', 'workspace', session), { recursive: true })
  await mkdir(dirname(object), { recursive: true })
  await writeFile(object, jpeg)
  const rows = [
    ...eventPair(session, 'call-generate', 'mori_generate_image', { prompt: 'one' }, [
      { type: 'text', text: JSON.stringify({ assetIds: ['asset-one'] }) },
      { type: 'image', attachment: { attachmentId: 'sha256:' + digest, width: 100, height: 80, bytes: jpeg.length } },
    ], 10),
    ...eventPair(session, 'call-read', 'mori_read_image', { assetId: 'asset-one' }, [
      { type: 'image', attachment: { attachmentId: 'sha256:' + digest, width: 100, height: 80, bytes: jpeg.length } },
    ], 20),
    ...eventPair(session, 'call-foreign', 'mori_read_image', { assetId: 'canvas-user-asset' }, [
      { type: 'image', attachment: { attachmentId: 'sha256:' + digest, width: 100, height: 80, bytes: jpeg.length } },
    ], 30),
    ...eventPair(session, 'call-list', 'mori_list_assets', {}, [
      { type: 'image', attachment: { attachmentId: 'sha256:' + digest, width: 100, height: 80, bytes: jpeg.length } },
    ], 40),
    ...eventPair(session, 'call-local', 'read_image', { assetId: 'asset-one' }, [
      { type: 'image', attachment: { attachmentId: 'sha256:' + digest } },
    ], 50),
    { type: 'user/message', data: { content: [{ type: 'image', attachment: { attachmentId: 'sha256:' + digest } }] } },
  ]
  const text = rows.map(row => JSON.stringify(row)).join('\n') + '\n'
  const file = compressed
    ? join(home, 'sessions', 'workspace', session, 'session.v4.jsonl.zstd')
    : join(home, 'sessions', '2026', 'rollout-2026-12-09T00-00-00-' + session + '.jsonl')
  if (!compressed) await mkdir(join(home, 'sessions', '2026'), { recursive: true })
  const bytes = compressed
    ? Buffer.concat(rows.map(row => zstdCompressSync(Buffer.from(JSON.stringify(row) + '\n'))))
    : Buffer.from(text)
  await writeFile(file, bytes)
  return { home, data, session, digest, file }
}

for (const compressed of [false, true]) {
  test('Codex 日志回填和 zstd 帧切分 · ' + (compressed ? 'zstd' : 'jsonl'), async () => {
    const { home, data, session } = await fixture(compressed)
    const observed = []
    const log = createAgentImages({ home, data, onImage: result => observed.push(result) })
    assert.equal(log.ensure(session), 1)
    const rows = log.read(session)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].assetId, 'asset-one')
    assert.equal(rows[0].tool, 'mori_read_image')
    assert.equal(rows[0].at, 20)
    assert.equal(imageMime(jpeg), 'image/jpeg')
    assert.equal(rows.every(row => row.file), true)
    const before = await readFile(join(data, 'agent-images.json'))
    assert.equal(log.ensure(session), 1)
    assert.deepEqual(await readFile(join(data, 'agent-images.json')), before)
    assert.equal(observed.filter(row => row.claimed).length, 2)
    assert.deepEqual(observed.filter(row => !row.claimed).map(row => row.tool), ['mori_read_image', 'mori_list_assets', 'read_image'])
    log.close()
  })
}

test('尾词规则不误收读图工具', () => {
  assert.equal(toolSuffix('mcp__mori__mori_generate_image'), 'mori_generate_image')
  assert.equal(isImageTool('mcp__mori__mori_generate_image'), true)
  assert.equal(isImageTool('mcp__mori__mori_run_smart_tool'), true)
  assert.equal(isImageTool('mcp__mori__mori_read_image'), false)
  assert.equal(isImageTool('mcp__mori__mori_list_assets'), false)
})

test('不存在会话不写 filled，附件路径必须在对象根且叶子为 64 位 hex', async () => {
  const { home, data } = await fixture()
  const log = createAgentImages({ home, data })
  assert.equal(log.ensure('missing-session'), 0)
  await assert.rejects(readFile(join(data, 'agent-images.json')), { code: 'ENOENT' })
  const root = join(home, 'attachments', 'v1', 'objects')
  const good = join(root, 'aa', 'a'.repeat(64))
  await mkdir(join(root, 'aa'), { recursive: true })
  await writeFile(good, jpeg)
  assert.equal(attachmentObject(good, [root]), good)
  assert.equal(attachmentObject(root, [root]), null)
  assert.equal(attachmentObject(join(root, 'aa', 'a'.repeat(63)), [root]), null)
  assert.equal(attachmentObject(join(root, 'aa', 'not-hex'), [root]), null)
  assert.equal(attachmentObject([root, 'aa', '..', 'a'.repeat(64)].join(sep), [root]), null)
  assert.equal(attachmentObject(join(home, 'a'.repeat(64)), [root]), null)
  log.close()
})

test('日志追加会被 watcher 读取，清空同时移除会话资产归因', async t => {
  const { home, data, session, file } = await fixture()
  const initial = createAgentImages({ home, data })
  assert.equal(initial.ensure(session), 1)
  initial.close()
  const log = createAgentImages({ home, data })
  t.after(() => log.close())
  assert.equal(log.ensure(session), 1)
  const image = { type: 'image', data: Buffer.concat([jpeg, Buffer.from('new')]).toString('base64') }
  const events = eventPair(session, 'live-call', 'mori_read_image', { assetId: 'asset-one' }, [
    { type: 'text', text: JSON.stringify({ content: [image] }) },
  ], 100)
  await appendFile(file, events.map(event => JSON.stringify(event) + '\n').join(''))
  const persisted = join(data, 'agent-images.json')
  let rows
  for (let tries = 0; tries < 50; tries++) {
    rows = JSON.parse(await readFile(persisted, 'utf8')).sessions[session]
    if (rows.length === 2) break
    await delay(20)
  }
  assert.equal(rows.length, 2)
  assert.equal(rows[0].at, 100)
  assert.equal(rows[0].assetId, 'asset-one')
  assert.ok((await readFile(rows[0].file)).subarray(0, jpeg.length).equals(jpeg))
  log.clear(session)
  assert.deepEqual(log.read(session), [])
})

test('每会话保留 40 张，全局 240 张，新会话优先，产出资产集合限 200', async t => {
  const { home, data } = await fixture()
  const log = createAgentImages({ home, data })
  t.after(() => log.close())
  for (let index = 0; index < 7; index++) {
    const session = 'capacity-' + index
    const file = join(home, 'sessions', 'rollout-fixture-' + session + '.jsonl')
    const ids = Array.from({ length: 210 }, (_, asset) => 'asset-' + asset)
    const content = [{ type: 'text', text: JSON.stringify({ assetIds: ids }) }]
    for (let image = 0; image < 41; image++) {
      content.push({ type: 'image', data: Buffer.concat([jpeg, Buffer.from([index, image])]).toString('base64') })
    }
    const rows = eventPair(session, 'generation', 'mori_generate_image', {}, content, index + 1)
    await writeFile(file, rows.map(row => JSON.stringify(row) + '\n').join(''))
    assert.equal(log.ensure(session), 40)
  }
  const saved = JSON.parse(await readFile(join(data, 'agent-images.json'), 'utf8'))
  assert.deepEqual(Object.keys(saved.sessions), Array.from({ length: 6 }, (_, index) => 'capacity-' + (index + 1)))
  assert.equal(Object.values(saved.sessions).flat().length, 240)
  assert.equal(saved.assets['capacity-6'].length, 200)
  assert.equal(saved.assets['capacity-6'][0], 'asset-10')
})
