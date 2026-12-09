/**
 * Single-identity contract: everything user-visible AND every release URL uses
 * agent-imagegen. The 0.1.x compatibility exceptions were removed in 0.3.0
 * because the host had not been officially released. Only per-host version
 * channels (workbuddy-v tag, latest-workbuddy.json feed) and MCP protocol names
 * remain intentionally unchanged.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  REPO, TAG_PREFIX, FEED_NAME, PACK_PREFIX,
  PACKAGE_NAMES, versionPinnedSources, feedSources,
} from '../extension/lib/update.mjs'
import { panelFile } from '../skills/agent-imagegen/scripts/params.mjs'

const H = resolve(fileURLToPath(new URL('..', import.meta.url)))
const read = (p) => readFileSync(join(H, p), 'utf8')

test('单一身份：包名 / 插件 id / 显示名全是 agent-imagegen', () => {
  assert.equal(JSON.parse(read('package.json')).name, '@local/agent-imagegen-workbuddy')
  for (const p of ['extension/extension.json', 'extension/distribution.json',
    'skills/agent-imagegen/assets/extension/extension.json',
    'skills/agent-imagegen/assets/extension/distribution.json']) {
    assert.match(read(p), /agent-imagegen/, p)
  }
  assert.equal(JSON.parse(read('extension/extension.json')).name, 'Agent Imagegen')
  assert.equal(JSON.parse(read('extension/extension.json')).ui.entry.title, 'Agent Imagegen')
  assert.equal(JSON.parse(read('skills/agent-imagegen/assets/extension/extension.json')).name, 'Agent Imagegen')
})

test('技能目录只有新名，包内没有旧目录', () => {
  assert.ok(existsSync(join(H, 'skills', 'agent-imagegen', 'SKILL.md')))
  assert.ok(!existsSync(join(H, 'skills', 'artclaw-imagegen')), '旧 skill 目录必须整棵移除')
})

test('hook 模板指向新路径，安装过滤同时清新旧名', () => {
  const tpl = read('skills/agent-imagegen/assets/hooks/UserPromptSubmit.settings.json')
  const cmd = JSON.parse(tpl).hooks.UserPromptSubmit[0].hooks[0].command
  assert.match(cmd, /agent-imagegen/)
  assert.doesNotMatch(cmd, /artclaw-imagegen/)
  const install = read('INSTALL-FOR-AGENT.md')
  assert.match(install, /agent-imagegen\|artclaw-imagegen/)
})

test('版本通道保留：tag / feed 名；仓库与 zip 前缀换成新名', () => {
  assert.equal(TAG_PREFIX, 'workbuddy-v')
  assert.equal(FEED_NAME, 'latest-workbuddy.json')
  assert.equal(REPO, 'KarenChan1231/agent-imagegen')
  assert.equal(PACK_PREFIX, 'agent-imagegen-workbuddy-')
  assert.deepEqual(PACKAGE_NAMES, ['@local/agent-imagegen-workbuddy'])
})

test('feed 三源钉在新仓库 + 新 zip 名，发现 API 用同一仓库', () => {
  const tag = TAG_PREFIX + '0.3.0'
  const sources = versionPinnedSources(tag, '0.3.0')
  assert.equal(sources.length, 3)
  assert.ok(sources.every((u) => u.includes('KarenChan1231/agent-imagegen')))
  assert.ok(sources.every((u) => u.includes('agent-imagegen-workbuddy-0.3.0.zip')))
  assert.ok(feedSources(tag).every((u) => u.includes(FEED_NAME)))
  assert.match(read('extension/lib/update.mjs'), /api\.github\.com\/repos\/\$\{REPO\}/)
  assert.doesNotMatch(read('extension/lib/update.mjs'), /DISCOVERY_REPO/)
})

test('发布脚本只产出一个新名 zip，feed 指向它', () => {
  const version = JSON.parse(read('package.json')).version
  const rel = resolve(H, '..', '..', 'releases', 'workbuddy')
  const pack = join(rel, `agent-imagegen-workbuddy-${version}.zip`)
  assert.ok(existsSync(pack), '新名 zip 必须存在')
  assert.ok(!existsSync(join(rel, `artclaw-imagegen-workbuddy-${version}.zip`)), '不得再发布旧名资产')
  const feed = JSON.parse(readFileSync(resolve(H, '..', '..', 'latest-workbuddy.json'), 'utf8'))
  assert.equal(feed.version, version)
  assert.ok(feed.sources.every((u) => u.includes(`agent-imagegen-workbuddy-${version}.zip`)))
  assert.ok(feed.sources.every((u) => u.includes('KarenChan1231/agent-imagegen')))
})

test('安装器不写旧 hook shim，且 install.ps1 是唯一推荐安装路径', () => {
  const src = read('extension/lib/update.mjs')
  assert.doesNotMatch(src, /legacyShim/)
  assert.doesNotMatch(src, /'skills', 'artclaw-imagegen'/)
  const ps = read('install.ps1')
  assert.match(ps, /extensions.*agent-imagegen/)
  assert.match(ps, /UserPromptSubmit/)
  assert.match(ps, /mcp\.json/)
  assert.match(ps, /install-backup/)
  assert.match(ps, /DryRun/)
  assert.match(ps, /restartRequired/)
  assert.match(ps, /-ExecutionPolicy Bypass -File/)
  assert.match(read('README.md'), /install\.ps1/)
})

test('状态与面板参数读旧目录回退（仅保护开发机旧参数）', () => {
  const state = read('skills/agent-imagegen/scripts/state.mjs')
  assert.match(state, /LEGACY_STATE_FILE/)
  assert.match(state, /artclaw-imagegen', 'state\.json'/)
  assert.match(state, /writeJson\(STATE_WRITE_FILE/)
  const params = read('skills/agent-imagegen/scripts/params.mjs')
  assert.match(params, /artclaw-imagegen', 'panel-state\.json'/)

  const fresh = mkdtempSync(join(tmpdir(), 'aimgen-fresh-'))
  assert.match(panelFile(fresh), /agent-imagegen.*panel-state\.json/)
  assert.doesNotMatch(panelFile(fresh), /artclaw-imagegen/)

  const legacy = mkdtempSync(join(tmpdir(), 'aimgen-legacy-'))
  mkdirSync(join(legacy, 'artclaw-imagegen'), { recursive: true })
  writeFileSync(join(legacy, 'artclaw-imagegen', 'panel-state.json'), '{}')
  assert.match(panelFile(legacy), /artclaw-imagegen.*panel-state\.json/)
})

test('新装日志目录会被创建（INSTALL 的验收步骤依赖它）', () => {
  const hook = read('skills/agent-imagegen/scripts/inject-prompt.mjs')
  assert.match(hook, /mkdirSync\(dirname\(file\), \{ recursive: true \}\)/)
})

test('MCP 平台名与桥协议保持原样（不是插件身份，不能改）', () => {
  const skill = read('skills/agent-imagegen/SKILL.md')
  assert.match(skill, /mcp__ArtClaw__/)
  assert.match(skill, /mcp__mori__/)
  const bridge = read('extension/bridge.mjs')
  assert.match(bridge, /artclaw-imagegen-bridge-v1/)
  const html = read('extension/panel.html')
  assert.match(html, /artclaw-imagegen-panel/)
})
