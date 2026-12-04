import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { promptText, DEFAULTS } from '../skills/artclaw-imagegen/scripts/prompt.mjs'

const ready = { artclaw: false, mori: true }
const state = (patch) => ({ ...DEFAULTS, platform: 'mori', ...patch })

test('历史里存了多个风格，提示词只带第一个 id', () => {
  const text = promptText(state({ policy: 'auto', libraryStyleIds: ['first-id', 'second-id', 'third-id'] }), ready)
  assert.match(text, /first-id/)
  assert.doesNotMatch(text, /second-id/)
  assert.doesNotMatch(text, /third-id/)
  assert.match(text, /只能 1 个/)
  assert.doesNotMatch(text, /最多 3 个/)
})

test('面板已选：直接用、不替换、不加第二个、绝不编造 id / 自建风格', () => {
  const text = promptText(state({ policy: 'auto', libraryStyleIds: ['picked-id'] }), ready)
  assert.match(text, /审美风格库已选 1 个/)
  assert.match(text, /libraryStyleIds: \["picked-id"\]/)
  assert.match(text, /不要替换成别的，也不要再加第二个/)
  assert.match(text, /绝不编造 id/)
  assert.match(text, /绝不自己建风格/)
  assert.match(text, /mori_quote_image/)
  assert.match(text, /给它带风格/)
})

test('手动模式 + 面板没选：不许自己加风格，也不许规定任何 id', () => {
  const text = promptText(state({ policy: 'manual', libraryStyleIds: [] }), ready)
  assert.match(text, /手动模式：不要自己加风格/)
  assert.match(text, /面板没选风格/)
  assert.match(text, /不要自己建风格/)
  assert.doesNotMatch(text, /libraryStyleIds: \[/)
  assert.doesNotMatch(text, /自动模式下这一轮可以自己挑/)
})

test('自动模式 + 面板没选：可以自己挑，但必须先读库、只传真 id、交代挑了哪个', () => {
  const text = promptText(state({ policy: 'auto', libraryStyleIds: [] }), ready)
  assert.match(text, /自动模式下这一轮可以自己挑/)
  assert.match(text, /mori_list_library_styles/)
  assert.match(text, /真实存在/)
  assert.match(text, /只传列表里/)
  assert.match(text, /报告里写清/)
  assert.doesNotMatch(text, /手动模式：不要自己加风格/)
  assert.doesNotMatch(text, /libraryStyleIds: \[/)
})

test('两种模式都不许自建风格：不再出现「抽成风格」的诱导句', () => {
  for (const policy of ['auto', 'manual']) {
    const text = promptText(state({ policy, libraryStyleIds: [] }), ready)
    assert.doesNotMatch(text, /抽成风格/)
    assert.match(text, /绝不自己建风格|不要自己建风格/)
    assert.match(text, /mori_extract_style/)
    assert.match(text, /mori_style_action/)
  }
})

test('风格不在 settings 里、不影响报价，且封面字段事实写对', () => {
  const text = promptText(state({ policy: 'auto', libraryStyleIds: [] }), ready)
  assert.match(text, /在 settings 外面/)
  assert.match(text, /referenceCount/)
  assert.match(text, /没有封面图、没有 asset id/)
})
