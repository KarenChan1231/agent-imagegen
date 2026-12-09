import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VERSION_PATTERN, versionPinnedSources, TAG_PREFIX } from '../extension/lib/update.mjs'

const H = resolve(fileURLToPath(new URL('..', import.meta.url)))
const read = (p) => readFileSync(join(H, p), 'utf8')

test('本版自己持有版本号，与 installed-version.json 一致', () => {
  const pkg = JSON.parse(read('package.json'))
  const marker = JSON.parse(read('installed-version.json'))
  // One identity since 0.3.0: no legacy npm name kept for 0.1.x updaters.
  assert.equal(pkg.name, '@local/agent-imagegen-workbuddy')
  assert.match(pkg.version, VERSION_PATTERN)
  assert.equal(marker.version, pkg.version)
  assert.equal(pkg.workbuddy.tagPrefix, TAG_PREFIX)
})

test('三条 sources 钉在 @workbuddy-v<version>，没有 @main / @latest', () => {
  const version = JSON.parse(read('package.json')).version
  const tag = TAG_PREFIX + version
  const s = versionPinnedSources(tag, version)
  assert.equal(s.length, 3)
  assert.ok(s.every((u) => u.includes(`@${tag}`) || u.includes(`/${tag}/`)))
  assert.ok(s.every((u) => !/@main|@latest/.test(u)))
  assert.ok(s[0].includes(`/releases/download/${tag}/`))
})

test('文档写明参数是全局一份，并有 KNOWN-LIMITATIONS 类比段落', () => {
  const readme = read('README.md')
  const guide = read('GUIDE.md')
  const limits = read('KNOWN-LIMITATIONS.md')
  assert.match(readme, /全局一份/)
  assert.match(readme, /不是会话级/)
  assert.match(limits, /参数只能全局一份/)
  assert.match(limits, /不是会话级/)
  assert.match(limits, /关掉浮窗.*不等于.*关闭策略|关掉浮窗/)
  assert.match(guide, /workbuddy-v/)
  assert.match(guide, /latest-workbuddy\.json/)
  assert.match(guide, /releases\/workbuddy/)
})

test('不复制 DSH 的 index.js / client.js，代码里不使用 cordis 服务名', () => {
  const files = ['package.json', 'extension/bridge.mjs', 'extension/lib/update.mjs', 'extension/lib/styles.mjs']
  for (const f of files) {
    const text = read(f)
    assert.doesNotMatch(text, /cordis/, f)
    assert.doesNotMatch(text, /require\(['"]\.\.\/index\.js|from ['"]\.\.\/index\.js/, f)
  }
  assert.equal(existsSync(join(H, 'index.js')), false)
  assert.equal(existsSync(join(H, 'client.js')), false)
})

test('面板：风格上限提示、置灰、更新失败可见 + 重试按钮', () => {
  for (const f of ['extension/window.html', 'extension/panel.html']) {
    const html = read(f)
    assert.match(html, /已满 1 个/, f)
    assert.match(html, /disabled title="已满 1 个/, f)
    assert.match(html, /STYLE_LIMIT = 1/, f)
    assert.match(html, /id="updateCheck"/, f)
    assert.match(html, /id="updateRetry"/, f)
    assert.match(html, /更新失败/, f)
    assert.match(html, /\/styles\/cover\?styleId=/, f)
    assert.match(html, /\/update\/check|\/update\/' \+ action/, f)
    assert.match(html, /UPDATE_CHECK_TTL_MS/, f)
    assert.match(html, /freshCheck\(s\)/, f)
    assert.match(html, /return updateCall\('check'\)/, f)
    assert.match(html, /已检查/, f)
  }
})

test('桥：更新三个端点 + 按需封面端点 + capabilities', () => {
  const bridge = read('extension/bridge.mjs')
  assert.match(bridge, /\/update\/check/)
  assert.match(bridge, /\/update\/apply/)
  assert.match(bridge, /\/update\/status/)
  assert.match(bridge, /\/styles\/cover/)
  assert.match(bridge, /'styles', 'update'/)
  assert.match(bridge, /clampStyleIds\(strings\)/)
})

test('桥：本会话画廊两个端点 + session 读取', () => {
  const bridge = read('extension/bridge.mjs')
  assert.match(bridge, /url\.pathname === '\/gallery'/)
  assert.match(bridge, /url\.pathname === '\/gallery\/image'/)
  assert.match(bridge, /readSession\(WORKSPACE\)/)
  assert.match(bridge, /resolveDropImage\(/)
  assert.match(bridge, /import \{ buildGallery, clearGallery, readSession, resolveDropImage \} from '\.\/lib\/gallery\.mjs'/)
})

test('面板：最近生成只读本会话桥路由，图槽候选仍用画布快照', () => {
  for (const f of ['extension/window.html', 'extension/panel.html']) {
    const html = read(f)
    assert.match(html, /loadSessionGallery\(\)/, f)
    assert.match(html, /fetch\(BRIDGE_URL \+ '\/gallery'/, f)
    assert.match(html, /setInterval\(loadSessionGallery, 2000\)/, f)
    assert.match(html, /gallerySessionId/, f)
    assert.match(html, /最近生成 · 本会话/, f)
    assert.match(html, /canvasId = String\(s\.canvasId \|\| ''\)/, f)
    assert.match(html, /assetId: String\(it\.assetId \|\| ''\)/, f)
  }
})

test('运行时缓存不进源码树', () => {
  assert.equal(existsSync(join(H, 'skills/agent-imagegen/assets/cache')), false)
  assert.equal(existsSync(join(H, 'node_modules')), false)
  assert.match(read('.gitignore'), /assets\/cache\//)
})

test('包内必须带会话产出图所需的新文件（lib 目录与双 hook）', () => {
  const files = [
    'extension/lib/agent-images.mjs',
    'extension/lib/host-events.mjs',
    'extension/lib/image-store.mjs',
    'skills/agent-imagegen/scripts/observe-tool.mjs',
    'skills/agent-imagegen/scripts/observe-tool.cmd',
    'skills/agent-imagegen/assets/hooks/PostToolUse.settings.json',
  ]
  for (const f of files) {
    assert.equal(existsSync(join(H, f)), true, f + ' missing from package')
    assert.ok(read(f).length > 0, f + ' is empty')
  }
  const pkg = JSON.parse(read('package.json'))
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('extension'), 'package.json files must include extension')
  assert.ok(pkg.files.includes('skills'), 'package.json files must include skills')
  const install = read('install.ps1')
  assert.match(install, /PostToolUse\.settings\.json/)
  assert.match(install, /observe-tool\.cmd/)
})

test('判定契约照抄 DSH：尾词匹配、资产集合、排除内置读图', () => {
  const mod = read('extension/lib/agent-images.mjs')
  assert.match(mod, /suffix === known \|\| suffix\.endsWith\('_' \+ known\)/)
  assert.match(mod, /'generation_submit'/)
  assert.match(mod, /'generation_result'/)
  assert.match(mod, /assetIds/)
  assert.match(mod, /slice\(-200\)/)
  assert.match(mod, /perSession = 40, total = 240/)
  const host = read('extension/lib/host-events.mjs')
  assert.match(host, /unwrapTool/)
  assert.match(host, /image_blob_ref/)
})
