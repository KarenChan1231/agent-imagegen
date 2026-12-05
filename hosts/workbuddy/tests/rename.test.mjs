/**
 * Rename compatibility contract: artclaw-imagegen -> agent-imagegen.
 *
 * The visible identity changed everywhere, but three things are deliberately
 * frozen so a 0.1.x install can still discover, verify and install 0.2.0:
 * the workbuddy-v tag, the legacy feed name, and the legacy repo/zip prefix in
 * feed sources. Disk state and the pinned hook path must keep working too.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  REPO, DISCOVERY_REPO, TAG_PREFIX, FEED_NAME, PACK_PREFIX,
  PACKAGE_NAMES, versionPinnedSources, feedSources,
} from '../extension/lib/update.mjs'
import { panelFile, resolveRoot } from '../skills/agent-imagegen/scripts/params.mjs'

const H = resolve(fileURLToPath(new URL('..', import.meta.url)))
const read = (p) => readFileSync(join(H, p), 'utf8')

test('新身份：插件 id / 显示名是 agent-imagegen，npm 包名冻结为兼容契约', () => {
  // The npm name is deliberately NOT renamed: 0.1.x defaultInstall checks it.
  assert.equal(JSON.parse(read('package.json')).name, '@local/artclaw-imagegen-workbuddy')
  for (const p of ['extension/extension.json', 'extension/distribution.json',
    'skills/agent-imagegen/assets/extension/extension.json',
    'skills/agent-imagegen/assets/extension/distribution.json']) {
    assert.match(read(p), /agent-imagegen/, p)
  }
  assert.equal(JSON.parse(read('extension/extension.json')).name, 'Agent Imagegen')
  assert.equal(JSON.parse(read('extension/extension.json')).ui.entry.title, 'Agent Imagegen')
  assert.equal(JSON.parse(read('skills/agent-imagegen/assets/extension/extension.json')).name, 'Agent Imagegen')
})

test('skill 目录已改名，旧路径只留 hook 转发 shim', () => {
  assert.ok(existsSync(join(H, 'skills', 'agent-imagegen', 'SKILL.md')))
  const shim = join(H, 'skills', 'artclaw-imagegen', 'scripts', 'inject-prompt.cmd')
  assert.ok(existsSync(shim), '旧 skill 路径必须有 hook shim')
  assert.match(readFileSync(shim, 'utf8'), /agent-imagegen/)
  // The shim must not drag a second copy of the whole skill into the pack.
  assert.ok(!existsSync(join(H, 'skills', 'artclaw-imagegen', 'SKILL.md')))
})

test('hook 模板指向新路径，安装过滤同时清新旧名', () => {
  const tpl = read('skills/agent-imagegen/assets/hooks/UserPromptSubmit.settings.json')
  const cmd = JSON.parse(tpl).hooks.UserPromptSubmit[0].hooks[0].command
  assert.match(cmd, /agent-imagegen/)
  assert.doesNotMatch(cmd, /artclaw-imagegen/)
  const install = read('INSTALL-FOR-AGENT.md')
  assert.match(install, /agent-imagegen\|artclaw-imagegen/)
})

test('更新协议冻结：tag / feed 名 / 旧仓库 / 旧 zip 前缀', () => {
  assert.equal(TAG_PREFIX, 'workbuddy-v')
  assert.equal(FEED_NAME, 'latest-workbuddy.json')
  assert.equal(REPO, 'KarenChan1231/artclaw-imagegen')
  assert.equal(DISCOVERY_REPO, 'KarenChan1231/agent-imagegen')
  assert.equal(PACK_PREFIX, 'artclaw-imagegen-workbuddy-')
  assert.ok(PACKAGE_NAMES.includes('@local/agent-imagegen-workbuddy'))
  assert.ok(PACKAGE_NAMES.includes('@local/artclaw-imagegen-workbuddy'))
})

test('feed 三源钉在旧仓库 + 旧 zip 名，发现 API 用新仓库', () => {
  const tag = TAG_PREFIX + '0.2.0'
  const sources = versionPinnedSources(tag, '0.2.0')
  assert.equal(sources.length, 3)
  assert.ok(sources.every((u) => u.includes('KarenChan1231/artclaw-imagegen')))
  assert.ok(sources.every((u) => u.includes('artclaw-imagegen-workbuddy-0.2.0.zip')))
  assert.ok(feedSources(tag).every((u) => u.includes(FEED_NAME)))
  assert.match(read('extension/lib/update.mjs'), /api\.github\.com\/repos\/\$\{DISCOVERY_REPO\}/)
})

test('发布脚本同时产出新旧两个 zip 名，字节相同', () => {
  const rel = resolve(H, '..', '..', 'releases', 'workbuddy')
  const legacy = join(rel, 'artclaw-imagegen-workbuddy-0.2.0.zip')
  const brand = join(rel, 'agent-imagegen-workbuddy-0.2.0.zip')
  assert.ok(existsSync(legacy) && existsSync(brand))
  assert.deepEqual(readFileSync(legacy), readFileSync(brand))
  const feedPath = resolve(H, '..', '..', 'latest-workbuddy.json')
  const feed = JSON.parse(readFileSync(feedPath, 'utf8'))
  assert.equal(feed.version, '0.2.0')
  assert.ok(feed.sources.every((u) => u.includes('artclaw-imagegen-workbuddy-0.2.0.zip')))
})

test('安装器写入旧 hook shim，保证原地更新后注入不中断', () => {
  const src = read('extension/lib/update.mjs')
  assert.match(src, /artclaw-imagegen', 'scripts', 'inject-prompt\.cmd'/)
  assert.match(src, /copyFileSync\(legacyShim/)
})

test('状态与面板参数读旧目录回退', () => {
  const state = read('skills/agent-imagegen/scripts/state.mjs')
  assert.match(state, /LEGACY_STATE_FILE/)
  assert.match(state, /artclaw-imagegen', 'state\.json'/)
  assert.match(state, /writeJson\(STATE_WRITE_FILE/)
  const params = read('skills/agent-imagegen/scripts/params.mjs')
  assert.match(params, /artclaw-imagegen', 'panel-state\.json'/)

  // Fresh workspace: panelFile returns the new path (no legacy file present).
  const fresh = mkdtempSync(join(tmpdir(), 'aimgen-fresh-'))
  assert.match(panelFile(fresh), /agent-imagegen.*panel-state\.json/)
  assert.doesNotMatch(panelFile(fresh), /artclaw-imagegen/)

  // Legacy file present: panelFile reads it rather than dropping prefs.
  const legacy = mkdtempSync(join(tmpdir(), 'aimgen-legacy-'))
  mkdirSync(join(legacy, 'artclaw-imagegen'), { recursive: true })
  writeFileSync(join(legacy, 'artclaw-imagegen', 'panel-state.json'), '{}')
  assert.match(panelFile(legacy), /artclaw-imagegen.*panel-state\.json/)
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
