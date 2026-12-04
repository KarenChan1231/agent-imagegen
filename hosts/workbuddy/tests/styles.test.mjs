import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  clampStyleIds, createStyleCatalog, LIBRARY_STYLE_LIMIT, STYLE_READ_ONLY_TOOLS,
} from '../extension/lib/styles.mjs'

const root = () => mkdtemp(join(tmpdir(), 'aci-wb-styles-'))

test('风格上限是 1，历史多个收敛到第一个（去空、trim、去重）', () => {
  assert.equal(LIBRARY_STYLE_LIMIT, 1)
  assert.deepEqual(clampStyleIds(['a', ' a ', 'b', 'c', 42, '', null]), ['a'])
  assert.deepEqual(clampStyleIds(['  x  ', 'y']), ['x'])
  assert.deepEqual(clampStyleIds([]), [])
  assert.deepEqual(clampStyleIds('not-a-list'), [])
})

test('绝不自己建风格：extract_style / style_action 不在只读白名单', () => {
  assert.equal(STYLE_READ_ONLY_TOOLS.has('mori_list_library_styles'), true)
  assert.equal(STYLE_READ_ONLY_TOOLS.has('mori_get_library_style'), true)
  assert.equal(STYLE_READ_ONLY_TOOLS.has('mori_read_library_image'), true)
  assert.equal(STYLE_READ_ONLY_TOOLS.has('mori_extract_style'), false)
  assert.equal(STYLE_READ_ONLY_TOOLS.has('mori_style_action'), false)
})

test('目录一次 MCP 调用 + 磁盘缓存；第二次不再联网', async () => {
  const dir = await root()
  const calls = []
  const call = async (tool) => {
    calls.push(tool)
    if (tool === 'mori_list_library_styles') {
      return { styles: [{ id: 's1', name: '暗调', description: '低调产品光', referenceCount: 2 }] }
    }
    throw new Error('unexpected ' + tool)
  }
  const c = createStyleCatalog({ root: dir, call })
  const first = await c.list()
  assert.equal(first.source, 'mcp')
  assert.equal(first.styles[0].id, 's1')
  const second = await c.list()
  assert.equal(second.source, 'disk')
  assert.equal(calls.length, 1, 'catalog must be cached on disk')
  assert.equal((await readFile(join(dir, 'artclaw-imagegen', 'style-cache', 'catalog.json'), 'utf8')).includes('s1'), true)
})

test('封面按需两跳，只在 miss 时调用，命中磁盘后零调用', async () => {
  const dir = await root()
  const calls = []
  const call = async (tool, args) => {
    calls.push([tool, args])
    if (tool === 'mori_get_library_style') return { style: { coverAssetId: 'asset-1', referenceIds: [] } }
    if (tool === 'mori_read_library_image') {
      assert.deepEqual(args, { assetId: 'asset-1' })
      return { __image: Buffer.from('cover-bytes'), mime: 'image/jpeg' }
    }
    throw new Error('unexpected ' + tool)
  }
  const c = createStyleCatalog({ root: dir, call })
  const a = await c.cover('style-1')
  assert.equal(a.ok, true)
  assert.equal(a.source, 'mcp')
  assert.equal(a.bytes.toString(), 'cover-bytes')
  assert.deepEqual(calls.map((x) => x[0]), ['mori_get_library_style', 'mori_read_library_image'])
  const b = await c.cover('style-1')
  assert.equal(b.source, 'disk')
  assert.equal(calls.length, 2, 'a cached cover must not hit MCP again')
  await stat(b.file)
})

test('77 条目录不触发任何封面调用（不预热）', async () => {
  const dir = await root()
  const calls = []
  const rows = Array.from({ length: 77 }, (_, i) => ({ id: 's' + i, name: '风格' + i, description: '' }))
  const c = createStyleCatalog({ root: dir, call: async (tool) => {
    calls.push(tool)
    if (tool === 'mori_list_library_styles') return { styles: rows }
    throw new Error('cover fetched without a hover')
  } })
  const list = await c.list()
  assert.equal(list.styles.length, 77)
  assert.equal(calls.length, 1)
})

test('没有 coverAssetId 时退回 referenceIds[0]；无封面失败可见', async () => {
  const dir = await root()
  const withRef = createStyleCatalog({ root: dir, call: async (tool, args) => {
    if (tool === 'mori_get_library_style') return { style: { referenceIds: ['ref-9'] } }
    if (tool === 'mori_read_library_image') {
      assert.deepEqual(args, { assetId: 'ref-9' })
      return { __image: Buffer.from('x') }
    }
    throw new Error('unexpected')
  } })
  assert.equal((await withRef.cover('style-ref')).ok, true)
  const none = createStyleCatalog({ root: dir, call: async () => ({ style: {} }) })
  const miss = await none.cover('style-none')
  assert.equal(miss.ok, false)
  assert.equal(miss.reason, 'no-cover')
})
