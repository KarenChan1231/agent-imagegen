import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const H = resolve(fileURLToPath(new URL('..', import.meta.url)))
const read = (p) => readFileSync(join(H, p), 'utf8')

test('发行包带一份给 agent 的安装说明，含「装完说这一句」', () => {
  const doc = read('INSTALL-FOR-AGENT.md')
  assert.match(doc, /给 agent/)
  assert.match(doc, /装完说这一句/)
  assert.match(doc, /只说一次/)
  assert.match(doc, /只在「自动」模式下、且只在 mori 平台发生/)
  assert.match(doc, /mcp\.json/)
  assert.match(doc, /不要读取、修改、新增或删除它/)
  assert.match(doc, /重启一次 WorkBuddy/)
  for (const n of [1, 2, 3, 4, 5]) {
    assert.match(doc, new RegExp(`> ${n}\\. \\*\\*`), `missing action line ${n}`)
  }
})

test('README 的「首次安装后的回复」与包内说明同口径', () => {
  const readme = read('README.md')
  const doc = read('INSTALL-FOR-AGENT.md')
  assert.match(readme, /首次安装后的回复/)
  assert.match(readme, /INSTALL-FOR-AGENT\.md/)
  for (const line of [
    '凡是「我自己判断」的部分，都只在「自动」模式下、且只在 mori 平台发生',
    '只说一次',
    '审美风格一次只选 1 个',
    '刷新快照',
  ]) {
    assert.ok(readme.includes(line), `README missing: ${line}`)
    assert.ok(doc.includes(line), `INSTALL-FOR-AGENT missing: ${line}`)
  }
})

test('hook 模板走自适应 launcher，不写死 node 版本路径', () => {
  const tpl = JSON.parse(read('skills/agent-imagegen/assets/hooks/UserPromptSubmit.settings.json'))
  const group = tpl.hooks.UserPromptSubmit[0]
  assert.equal(group.matcher, '*')
  const h = group.hooks[0]
  assert.equal(h.type, 'command')
  assert.match(h.command, /inject-prompt\.cmd/)
  assert.doesNotMatch(h.command, /binaries\/node\/versions\/\d/)
  assert.doesNotMatch(h.command, /\d+\.\d+\.\d+-6/)
  assert.doesNotMatch(h.command, /\.mjs/)
  assert.equal(h.timeout, 15)

  const cmd = read('skills/agent-imagegen/scripts/inject-prompt.cmd')
  assert.ok(cmd.includes('\\current'), 'launcher must read the current-node pointer')
  assert.match(cmd, /inject-prompt\.mjs/)
  assert.match(cmd, /where node/)
  assert.match(cmd, /exit \/b 0/)
})

test('刷新快照同步到版本化 WorkBuddy 扩展目录', () => {
  const src = read('extension/scripts/refresh-snapshot.mjs')
  assert.match(src, /workbuddyExtensionCaches\(\)/)
  assert.match(src, /readdirSync\(versionsDir, \{ withFileTypes: true \}\)/)
  assert.match(src, /'versions'/)
  assert.match(src, /'app\.asar\.unpacked'/)
  assert.match(src, /'extensions', 'agent-imagegen', 'cache'/)
  const panel = read('extension/panel.html')
  assert.match(panel, /<script src="\.\/cache\/panel-data\.js"><\/script>/)
})

test('画廊快照：最近 10 个画布各取最新 1 张，条目带 canvasId/assetId', () => {
  const src = read('extension/scripts/refresh-snapshot.mjs')
  assert.match(src, /GALLERY_CANVAS_LIMIT\s*=\s*10/)
  assert.match(src, /\.sort\(\(a, b\) => String\(b\.updatedAt \|\| b\.createdAt/)
  assert.match(src, /\.slice\(0, GALLERY_CANVAS_LIMIT\)/)
  assert.match(src, /assets\[assets\.length - 1\]/, 'last asset is the newest')
  assert.match(src, /canvasId: c\.id, assetId: String\(newest\.id\)/)
  assert.doesNotMatch(src, /assets\.slice\(0, 2\)/, 'no longer takes the first two assets')
  assert.doesNotMatch(src, /shots >= 8/, 'no 8-thumbnail cap')
})

test('图槽候选只取当前所选画布，交接写 assetId 而不是仅作参考', () => {
  const panel = read('extension/panel.html')
  assert.match(panel, /const canvasId = String\(s\.canvasId \|\| ''\)/)
  assert.match(panel, /String\(job\.canvasId \|\| ''\) !== canvasId\) return/)
  assert.match(panel, /kind: 'snapshot', persisted: true,[\s\S]{0,160}assetId: String\(it\.assetId \|\| ''\)/)
  assert.match(panel, /画布资产：assetId=' \+ c\.assetId/)
  assert.match(panel, /直接用此 assetId 填图槽/)
  assert.match(panel, /旧快照缩略图：/)
  assert.doesNotMatch(panel, /本地快照缩略图：' \+ c\.file \+ '（仅作参考）/)

  const skill = read('skills/agent-imagegen/SKILL.md')
  assert.match(skill, /只显示当前 UI 所选画布/)
  assert.match(skill, /直接用 assetId 填图槽/)
})

test('两份 bridge-service.json 指向同一个工作区', () => {
  const a = JSON.parse(read('extension/bridge-service.json'))
  const b = JSON.parse(read('skills/agent-imagegen/assets/extension/bridge-service.json'))
  assert.ok(a.workspace && b.workspace)
  assert.equal(a.workspace, b.workspace)
})

test('四处版本号一致（独立版本线，不写进根 package.json）', () => {
  const v = JSON.parse(read('package.json')).version
  assert.match(v, /^\d+\.\d+\.\d+$/)
  assert.equal(JSON.parse(read('installed-version.json')).version, v)
  assert.equal(JSON.parse(read('extension/extension.json')).version, v)
  assert.equal(JSON.parse(read('extension/distribution.json')).version, v)
})

test('refresh-snapshot.mjs 实际在 scripts/ 下，服务与桥都兼容该位置', () => {
  assert.ok(existsSync(join(H, 'extension/scripts/refresh-snapshot.mjs')))
  for (const f of ['extension/server/index.cjs', 'extension/bridge.mjs']) {
    const text = read(f)
    assert.match(text, /'scripts', 'refresh-snapshot\.mjs'/, f)
    assert.match(text, /existsSync\(p\)/, f)
  }
})

test('更新失败文案不重复追加 detail 首行', () => {
  for (const f of ['extension/window.html', 'extension/panel.html']) {
    const html = read(f)
    assert.match(html, /setUpdateLine\(msg, true\)/, f)
    assert.doesNotMatch(html, /const first = String\(\(r && r\.detail\)/, f)
  }
})

test('启动器只允许一个面板实例：先 list/focus 再 open', () => {
  const html = read('extension/launcher.html')
  assert.match(html, /wb\.windows\.list/)
  assert.match(html, /ownerModuleId === EXT/)
  assert.match(html, /wb\.windows\.focus/)
  assert.match(html, /function claimOpen/)
  assert.match(html, /切到面板/)
  assert.ok(html.indexOf('function listMine') < html.indexOf('function doOpen'), 'list must come before open')
  assert.match(html, /function focusOrOpen[\s\S]*?listMine\(\)[\s\S]*?doOpen\(\)/, 'focus path must run before open')
  assert.doesNotMatch(html, /again\.onclick = start/)
})

test('更新成功后显式提示重启，且运行版本落后时持续提示', () => {
  for (const f of ['extension/window.html', 'extension/panel.html']) {
    const html = read(f)
    assert.match(html, /请重启 WorkBuddy 后生效/, f)
    assert.match(html, /restartNeeded/, f)
    assert.match(html, /p && p\.update && p\.update\.version/, f)
  }
  const bridge = read('extension/bridge.mjs')
  assert.match(bridge, /const BRIDGE_VERSION = updater\.installedVersion\(\)/)
  assert.match(bridge, /restartNeeded: compareVersions\(current, BRIDGE_VERSION\) > 0/)
})

test('UI 不再误导用户去找 start-bridge.cmd', () => {
  for (const f of ['extension/launcher.html', 'extension/window.html', 'extension/panel.html']) {
    assert.doesNotMatch(read(f), /start-bridge\.cmd/, f)
  }
})
