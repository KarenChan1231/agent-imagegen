import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import {
  GALLERY_LIMIT, sessionFile, readSession, resolvePendingDirs,
  buildGallery, resolveDropImage, clearGallery,
} from '../extension/lib/gallery.mjs'

// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwADhQGAWjR9awAAAABJRU5ErkJggg==', 'base64')

async function ws() { return mkdtemp(join(tmpdir(), 'aci-wb-gallery-')) }

async function drop(root, name, record, imageBytes = PNG) {
  const dir = join(root, 'agent-imagegen', 'pending')
  await mkdir(dir, { recursive: true })
  if (imageBytes) await writeFile(join(dir, 'img.png'), imageBytes)
  await writeFile(join(dir, name), JSON.stringify(record))
}

test('readSession：无 marker 返回空串，合法 id 返回真值', async () => {
  const root = await ws()
  assert.equal(readSession(root), '')
  await mkdir(join(root, 'agent-imagegen'), { recursive: true })
  await writeFile(sessionFile(root), JSON.stringify({ sessionId: 'sess-123', updatedAt: 'x' }))
  assert.equal(readSession(root), 'sess-123')
  await writeFile(sessionFile(root), JSON.stringify({ sessionId: 'bad id !' }))
  assert.equal(readSession(root), '')
})

test('buildGallery：没有 session 时绝不返回任何会话的图', async () => {
  const root = await ws()
  await drop(root, 'a-0.json', { jobId: 'a', index: 0, count: 1, session: 'sess-1', file: 'img.png' })
  const r = buildGallery({ workspace: root, sessionId: '' })
  assert.equal(r.ok, true)
  assert.equal(r.jobs.length, 0)
  assert.match(r.reason, /no session/)
})

test('buildGallery：只收本会话投递，按 jobId 聚合并按时间倒序', async () => {
  const root = await ws()
  await drop(root, 'mine-0.json', { jobId: 'mine', index: 0, count: 2, cost: 3, session: 'sess-1', file: 'img.png' })
  await drop(root, 'mine-1.json', { jobId: 'mine', index: 1, count: 2, cost: 4, session: 'sess-1', file: 'img.png' })
  await drop(root, 'other-0.json', { jobId: 'other', index: 0, count: 1, session: 'sess-2', file: 'img.png' })
  await writeFile(join(root, 'agent-imagegen', 'pending', 'broken.json'), '{not json')
  const r = buildGallery({ workspace: root, sessionId: 'sess-1' })
  assert.equal(r.jobs.length, 1)
  assert.equal(r.jobs[0].jobId, 'mine')
  assert.equal(r.jobs[0].cost, 7)
  assert.equal(r.jobs[0].items.length, 2)
  assert.deepEqual(r.jobs[0].items.map((i) => i.index), [0, 1])
  assert.ok(r.jobs[0].items[0].file.startsWith('/gallery/image?drop='))
  assert.equal(r.scanned, 4, 'all drops counted, broken one skipped')
})

test('buildGallery：保留最近 8 条，不把图槽快照混进来', async () => {
  const root = await ws()
  for (let i = 0; i < 12; i += 1) {
    await writeFile(join(root, `job-${i}-0.json`), '')
  }
  const dir = join(root, 'agent-imagegen', 'pending')
  await mkdir(dir, { recursive: true })
  for (let i = 0; i < 12; i += 1) {
    await writeFile(join(dir, `job-${i}-0.json`), JSON.stringify({
      jobId: `job-${i}`, index: 0, count: 1, session: 'sess-1', file: 'img.png',
    }))
  }
  const r = buildGallery({ workspace: root, sessionId: 'sess-1' })
  assert.equal(r.jobs.length, GALLERY_LIMIT)
  assert.ok(!r.jobs.some((j) => j.jobId.includes('snapshot')))
})

test('resolvePendingDirs：跟随 panel-state 与 state.json 会话级 saveDir', async () => {
  const root = await ws()
  await mkdir(join(root, 'agent-imagegen'), { recursive: true })
  await writeFile(join(root, 'agent-imagegen', 'state.json'), JSON.stringify({
    saveDir: 'shared-drops',
    sessions: { 'sess-1': { saveDir: 'D:/custom/drops' } },
  }))
  const dirs = resolvePendingDirs(root, { patch: { saveDir: 'panel-drops' } }, 'sess-1')
  assert.ok(dirs.includes(join(root, 'agent-imagegen', 'pending')))
  assert.ok(dirs.includes(join(root, 'panel-drops')))
  assert.ok(dirs.includes(join(root, 'shared-drops')))
  assert.ok(dirs.includes(resolve('D:/custom/drops')))
})

test('resolveDropImage：只认本会话 token，图片根限制在允许目录内', async () => {
  const root = await ws()
  await drop(root, 'mine-0.json', { jobId: 'mine', index: 0, count: 1, session: 'sess-1', file: 'img.png' })
  const ok = resolveDropImage({ workspace: root, sessionId: 'sess-1', drop: 'mine-0.json' })
  assert.equal(ok.ok, true)
  assert.equal(ok.mime, 'image/png')
  assert.equal(ok.bytes.length, PNG.length)

  assert.equal(resolveDropImage({ workspace: root, sessionId: 'sess-2', drop: 'mine-0.json' }).ok, false)
  assert.equal(resolveDropImage({ workspace: root, sessionId: 'sess-1', drop: '../evil.json' }).ok, false)
  assert.equal(resolveDropImage({ workspace: root, sessionId: 'sess-1', drop: 'missing.json' }).ok, false)

  // A drop pointing outside the workspace must be rejected, before any read.
  const outside = join(tmpdir(), 'aci-wb-outside-image.png')
  writeFileSync(outside, PNG)
  await writeFile(join(root, 'agent-imagegen', 'pending', 'escape-0.json'), JSON.stringify({
    jobId: 'escape', index: 0, count: 1, session: 'sess-1', file: outside,
  }))
  const escaped = resolveDropImage({ workspace: root, sessionId: 'sess-1', drop: 'escape-0.json' })
  assert.equal(escaped.ok, false)
  assert.equal(escaped.status, 403)
})


test('clearGallery：只清本会话投递记录，不碰其他会话', async () => {
  const root = await ws()
  await drop(root, 'mine-0.json', { jobId: 'mine', index: 0, count: 1, session: 'sess-1', file: 'img.png' })
  await drop(root, 'other-0.json', { jobId: 'other', index: 0, count: 1, session: 'sess-2', file: 'img.png' })
  const removed = clearGallery({ workspace: root, sessionId: 'sess-1' })
  assert.equal(removed, 1)
  assert.equal(buildGallery({ workspace: root, sessionId: 'sess-1' }).jobs.length, 0)
  assert.equal(buildGallery({ workspace: root, sessionId: 'sess-2' }).jobs.length, 1)
  assert.equal(clearGallery({ workspace: root, sessionId: '' }), 0)
})
