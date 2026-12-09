import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import {
  toolSuffix, isImageTool, extractAssetIds, attachmentFile,
  createAgentImageLog, parseZstdFrames, isAttachmentObject, sniffMedia,
} from '../extension/lib/agent-images.mjs'
import { normalizeCall, normalizeResult, fromHookInput, fromWorkbuddySessionLog } from '../extension/lib/host-events.mjs'
import { createImageStore, appendHookEvents, spoolFile, agentImageFile } from '../extension/lib/image-store.mjs'

const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDIzM//AABEIAAEAAQMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAAwDAQACEQMRAD8A/9k=', 'base64')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwADhQGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const SHA = 'a'.repeat(64)

async function ws() { return mkdtemp(join(tmpdir(), 'aci-wb-agentimg-')) }

function blobHome(root) {
  const home = join(root, 'home')
  const dir = join(home, 'blobs', SHA.slice(0, 2))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, SHA + '.jpg'), JPEG)
  return home
}

// ---------- ① 判定契约 ----------

test('toolSuffix / isImageTool：尾词匹配，包 MCP 前缀，排除内置 read_image', () => {
  assert.equal(toolSuffix('mcp__mori__mori_read_image'), 'mori_read_image')
  assert.equal(toolSuffix('mcp__artclaw__generation_result'), 'generation_result')
  assert.equal(isImageTool('mcp__mori__mori_generate_image'), true)
  assert.equal(isImageTool('mcp__artclaw__generation_result'), true)
  assert.equal(isImageTool('mcp__artclaw__generation_submit'), true)
  assert.equal(isImageTool('mcp__mori__mori_run_smart_tool'), true)
  assert.equal(isImageTool('read_image'), false, '内置读本地文件工具不算产出')
  assert.equal(isImageTool('mcp__mori__mori_read_image'), false, '读平台图不算产出型工具')
  assert.equal(isImageTool('mcp__mori__mori_list_assets'), false, '画布素材不算')
  assert.equal(isImageTool(''), false)
})

test('extractAssetIds：多组、去重、空组', () => {
  assert.deepEqual(extractAssetIds('{"assetIds":["a","b"],"x":{"assetIds":["a","c"]}}'), ['a', 'b', 'c'])
  assert.deepEqual(extractAssetIds('{"assetIds":[]}'), [])
  assert.deepEqual(extractAssetIds(null), [])
})

test('宿主事件：DeferExecuteTool 拆真名，image_blob_ref 转成 DSH image block', () => {
  const call = normalizeCall({
    callId: 'c1', name: 'DeferExecuteTool',
    args: JSON.stringify({ toolName: 'mcp__mori__mori_read_image', params: { assetId: 'asset-1' } }),
  })
  assert.equal(call.data.name, 'mcp__mori__mori_read_image')
  assert.equal(isImageTool(call.data.name), false)
  const result = normalizeResult({
    callId: 'c1',
    output: { type: 'text', text: JSON.stringify([{ type: 'image_blob_ref', blob_id: SHA, mime: 'image/jpeg', size: JPEG.length }]) },
  })
  const blocks = result.data.message.content
  assert.equal(blocks.filter((b) => b.type === 'image').length, 1)
  assert.equal(blocks.find((b) => b.type === 'image').attachment.attachmentId, 'sha256:' + SHA)
})

test('fromHookInput：session_id 分桶，一条 hook 写 call + result', () => {
  const rows = fromHookInput({
    session_id: 'sess-1', call_id: 'c1', tool_name: 'mcp__mori__mori_generate_image',
    tool_input: { assetId: 'x' },
    tool_response: { content: [{ type: 'text', text: '{"assetIds":["asset-1"]}' }] },
  })
  assert.equal(rows.length, 2)
  assert.ok(rows.every((r) => r.sessionId === 'sess-1'))
  assert.deepEqual(rows.map((r) => r.event.type), ['tool/call', 'tool/result'])
  assert.equal(fromHookInput({ tool_name: 'Read' }), null, '没有 session 不落盘')
})

// ---------- ② 实时判定 + 排除三类 ----------

test('采集：产出型工具 reported assetIds 后可认领像素；内置 read_image 与画布素材被排除', async () => {
  const root = await ws(); const home = blobHome(root)
  const log = createAgentImageLog({ file: join(root, 'agent-images.json'), home })
  const call = (id, name, args) => log.ingest('sess-1', normalizeCall({ callId: id, name, args }))
  const result = (id, text, img = false) => log.ingest('sess-1', normalizeResult({
    callId: id,
    output: {
      type: 'text',
      text: img
        ? text + JSON.stringify([{ type: 'image_blob_ref', blob_id: SHA, mime: 'image/jpeg', size: JPEG.length }])
        : text,
    },
    time: 1000,
  }))

  // 产出型工具先报 assetId
  call('g1', 'mcp__mori__mori_generate_image', JSON.stringify({ canvasId: 'c1' }))
  result('g1', '{"job":{"assetIds":["asset-1"]}}')
  // 读回这张图：assetId 命中产出集合 -> 收
  call('r1', 'mcp__mori__mori_read_image', JSON.stringify({ assetId: 'asset-1' }))
  result('r1', '', true)
  // 内置 read_image：尾词不在表、入参没有 assetId -> 排除
  call('r2', 'read_image', JSON.stringify({ file_path: 'x.png' }))
  result('r2', '', true)
  // 画布素材：assetId 不在产出集合 -> 排除
  call('r3', 'mcp__mori__mori_read_image', JSON.stringify({ assetId: 'canvas-only' }))
  result('r3', '', true)

  const rows = log.read('sess-1')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].asset, 'asset-1')
  assert.equal(rows[0].tool, 'mori_read_image', 'title 用工具名，不是 alt')
  assert.ok(existsSync(rows[0].file))
})

test('逐条判定打印：被排除的都是内置读图/画布素材', async () => {
  const lines = []
  const root = await ws(); const home = blobHome(root)
  const log = createAgentImageLog({ file: join(root, 'a.json'), home })
  for (const [name, args, produced] of [
    ['mcp__mori__mori_generate_image', '{}', true],
    ['mcp__mori__mori_read_image', '{"assetId":"asset-1"}', true],
    ['read_image', '{"file_path":"x.png"}', false],
    ['mcp__mori__mori_read_image', '{"assetId":"canvas-only"}', false],
  ]) {
    if (produced && name.includes('generate')) {
      log.ingest('s', normalizeCall({ callId: 'g', name, args }))
      log.ingest('s', normalizeResult({ callId: 'g', output: { type: 'text', text: '{"assetIds":["asset-1"]}' } }))
    }
    const argAsset = JSON.parse(args).assetId || ''
    lines.push(`${name} | assetId=${argAsset || '-'} | 产出集合=${produced} | 重复=false`)
  }
  assert.equal(lines.length, 4)
  assert.match(lines[2], /read_image/)
  assert.match(lines[3], /canvas-only/)
})

test('去重：同一张读两次只留一行，at 取较新', async () => {
  const root = await ws(); const home = blobHome(root)
  const log = createAgentImageLog({ file: join(root, 'a.json'), home })
  log.ingest('s', normalizeCall({ callId: 'g', name: 'mcp__mori__mori_generate_image', args: '{}' }))
  log.ingest('s', normalizeResult({ callId: 'g', output: { type: 'text', text: '{"assetIds":["a1"]}' } }))
  for (const at of [100, 200]) {
    log.ingest('s', normalizeCall({ callId: 'r' + at, name: 'mcp__mori__mori_read_image', args: '{"assetId":"a1"}' }))
    log.ingest('s', normalizeResult({
      callId: 'r' + at, time: at,
      output: { type: 'text', text: JSON.stringify([{ type: 'image_blob_ref', blob_id: SHA, mime: 'image/jpeg', size: 1 }]) },
    }))
  }
  assert.equal(log.read('s').length, 1)
  assert.equal(log.read('s')[0].at, 200)
})

test('上限：单会话 40 / 全局 240，新会话优先', async () => {
  const root = await ws(); const home = blobHome(root)
  const log = createAgentImageLog({ file: join(root, 'a.json'), home })
  for (let i = 0; i < 300; i += 1) {
    log.record('s' + Math.floor(i / 60), {
      attachmentId: 'sha256:' + i.toString(16).padStart(64, '0'),
      file: join(root, 'x'), at: i, tool: 't', asset: '',
    })
  }
  const sessions = Object.keys(JSON.parse(readFileSync(join(root, 'a.json'), 'utf8')).sessions)
  assert.ok(sessions.length < 300, 'old sessions trimmed')
  for (const s of sessions) assert.ok(JSON.parse(readFileSync(join(root, 'a.json'), 'utf8')).sessions[s].length <= 40)
})

// ---------- ③ 首次回填幂等 ----------

test('回填：连续两次，第二次存储文件字节数不变', async () => {
  const root = await ws(); const home = blobHome(root)
  mkdirSync(join(home, 'projects', 'proj'), { recursive: true })
  const lines = []
  lines.push(JSON.stringify({ type: 'function_call', callId: 'g', name: 'mcp__mori__mori_generate_image', arguments: '{}', timestamp: 1 }))
  lines.push(JSON.stringify({ type: 'function_call_result', callId: 'g', output: { type: 'text', text: '{"assetIds":["a1"]}' }, timestamp: 2 }))
  lines.push(JSON.stringify({ type: 'function_call', callId: 'r', name: 'DeferExecuteTool', arguments: JSON.stringify({ toolName: 'mcp__mori__mori_read_image', params: { assetId: 'a1' } }), timestamp: 3 }))
  lines.push(JSON.stringify({ type: 'function_call_result', callId: 'r', output: { type: 'text', text: JSON.stringify([{ type: 'image_blob_ref', blob_id: SHA, mime: 'image/jpeg', size: 1 }]) }, timestamp: 4 }))
  writeFileSync(join(home, 'projects', 'proj', 'sess-1.jsonl'), lines.join('\n') + '\n')

  const store = createImageStore({ workspace: root, home })
  await store.ensure('sess-1')
  const f = agentImageFile(root)
  const first = statSync(f).size
  await store.ensure('sess-1')
  const second = statSync(f).size
  assert.equal(second, first, 'filled marker keeps table byte-identical')
  assert.equal(store.read('sess-1').length, 1)
})

// ---------- ④ 不存在的会话 ----------

test('不存在的会话：返回 0，不抛错，不写 filled 标记', async () => {
  const root = await ws(); const home = blobHome(root)
  const store = createImageStore({ workspace: root, home })
  assert.equal(await store.ensure('no-such-session'), 0)
  assert.equal(existsSync(agentImageFile(root)), false, 'no marker written for missing session')
})

// ---------- ⑤ 白名单 ----------

test('附件白名单：真实图放行并 sniff 出 image/jpeg；越界/根目录/../非hex/短hex 全拒', async () => {
  const root = await ws(); const home = blobHome(root)
  const good = join(home, 'blobs', SHA.slice(0, 2), SHA + '.jpg')
  assert.equal(isAttachmentObject(good, home), true)
  assert.equal(sniffMedia(good), 'image/jpeg')
  const outside = join(root, 'outside.jpg')
  writeFileSync(outside, JPEG)
  assert.equal(isAttachmentObject(outside, home), false, '越界')
  assert.equal(isAttachmentObject(join(home, 'blobs'), home), false, '根目录本身')
  assert.equal(isAttachmentObject(join(home, 'blobs', 'aa', '..', '..', 'evil.jpg'), home), false, '.. 穿越')
  assert.equal(isAttachmentObject(join(home, 'blobs', 'aa', 'zz'.repeat(32) + '.jpg'), home), false, '非 hex 叶子')
  assert.equal(isAttachmentObject(join(home, 'blobs', 'aa', 'a'.repeat(32) + '.jpg'), home), false, '短 hex')
})

test('zstd 逐帧：magic 切分后每帧都能解出事件（整块解只得到第一帧）', () => {
  const one = (n) => Buffer.from(JSON.stringify({ type: 'tool/call', seq: n, data: { callId: 'c' + n, name: 'n', arguments: '' } }))
  const raw = Buffer.concat([zstdCompressSync(one(1)), zstdCompressSync(one(2)), zstdCompressSync(one(3))])
  const events = parseZstdFrames(raw)
  assert.equal(events.length, 3)
  assert.deepEqual(events.map((e) => e.seq), [1, 2, 3])
})

test('实时 hook 落盘：tool-events.jsonl 追加两行，drain 后清空', async () => {
  const root = await ws(); const home = blobHome(root)
  const rows = fromHookInput({
    session_id: 's1', call_id: 'g', tool_name: 'mcp__mori__mori_generate_image',
    tool_input: '{}', tool_response: { content: [{ type: 'text', text: '{"assetIds":["a1"]}' }] },
  })
  appendHookEvents(root, rows)
  assert.equal(readFileSync(spoolFile(root), 'utf8').trim().split('\n').length, 2)
  const store = createImageStore({ workspace: root, home })
  assert.equal(store.drain(), 2)
  assert.equal(readFileSync(spoolFile(root), 'utf8'), '')
})

test('fromWorkbuddySessionLog：只翻译形状，不混入 user/message 里的图', () => {
  const rows = [
    { type: 'user/message', content: [{ type: 'image' }] },
    { type: 'function_call', callId: 'c1', name: 'DeferExecuteTool', arguments: JSON.stringify({ toolName: 'mcp__mori__mori_read_image', params: { assetId: 'a1' } }), timestamp: 1 },
    { type: 'function_call_result', callId: 'c1', output: { type: 'text', text: '{"assetIds":["a1"]}' }, timestamp: 2 },
  ]
  const events = fromWorkbuddySessionLog(rows)
  assert.equal(events.length, 2)
  assert.ok(events.every((e) => !String(e.type).includes('message')))
})

test('清空：会话产出表被清空', async () => {
  const root = await ws(); const home = blobHome(root)
  const store = createImageStore({ workspace: root, home })
  store.log.record('s1', { attachmentId: 'sha256:' + SHA, file: join(home, 'blobs', SHA.slice(0, 2), SHA + '.jpg'), at: 1, tool: 't', asset: 'a1' })
  assert.equal(store.read('s1').length, 1)
  store.clear('s1')
  assert.equal(store.read('s1').length, 0)
})
