import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import {
  RELEASE_API, RELEASE_LIST_API, TAG_PREFIX, compareVersions,
  parseReleaseTag, validateFeed, versionPinnedSources, feedSources,
  createUpdater, failureMessage, resolveInstallLayout, installPack,
} from '../extension/lib/update.mjs'

const bytes = Buffer.from('workbuddy pack fixture')
const sha = createHash('sha256').update(bytes).digest('hex')

function feed(version, body = bytes) {
  const tag = TAG_PREFIX + version
  const sources = versionPinnedSources(tag, version)
  return {
    version, url: sources[0], sources,
    size: body.length,
    sha256: createHash('sha256').update(body).digest('hex'),
    publishedAt: '2026-12-04T00:00:00Z',
    notes: 'WorkBuddy 首个独立发版',
  }
}

async function fixture({
  latestTag = 'codex-v0.7.2',
  staleMirror = true,
  rawFeedFails = true,
  zipByHost = {},
  installFails = false,
} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'aci-wb-update-'))
  await writeFile(join(root, 'installed-version.json'), JSON.stringify({ version: '0.1.0' }))
  const calls = []
  let installs = 0
  const newest = feed('0.2.0')
  const stale = feed('0.1.5')
  const updater = createUpdater({
    installRoot: root,
    version: '0.1.0',
    async request(url, opts) {
      calls.push({ url, opts })
      const host = new URL(url).hostname
      if (url === RELEASE_API) return { tag_name: latestTag }
      if (url === RELEASE_LIST_API) {
        return [{ tag_name: 'workbuddy-v0.2.0' }, { tag_name: 'workbuddy-v0.1.5' }]
      }
      if (!opts) {
        if (rawFeedFails && host === 'raw.githubusercontent.com') throw new Error('http-503')
        if (staleMirror && host === 'cdn.jsdelivr.net') return stale
        return newest
      }
      const mode = zipByHost[host]
      if (mode === 'fail') throw new Error('http-404')
      const content = mode === 'sha' ? Buffer.alloc(bytes.length, 7) : bytes
      await writeFile(opts.output, content)
      return content.length
    },
    async install(file, staging, f, target) {
      installs += 1
      assert.equal(f.version, '0.2.0')
      assert.equal(target, root)
      assert.deepEqual(await readFile(file), bytes)
      if (installFails) throw new Error('installer exploded')
      await writeFile(join(target, 'installed-version.json'), JSON.stringify({ version: f.version }))
    },
  })
  return { updater, calls, root, installs: () => installs }
}

test('compareVersions 按数值段比较', () => {
  assert.ok(compareVersions('0.2.0', '0.1.9') > 0)
  assert.ok(compareVersions('0.10.0', '0.9.9') > 0)
  assert.equal(compareVersions('0.1.0', '0.1.0'), 0)
})

test('tag 前缀校验：别人的 tag 一律 ignored 并跳过', () => {
  for (const tag of ['codex-v0.7.2', 'v0.13.4', 'workbuddy-v0.2.0-rc.1', '']) {
    const r = parseReleaseTag({ tag_name: tag })
    assert.equal(r.ok, false, tag)
    assert.equal(r.ignored, true, tag)
  }
  const own = parseReleaseTag({ tag_name: 'workbuddy-v0.2.0' })
  assert.equal(own.ok, true)
  assert.equal(own.version, '0.2.0')
  assert.match(parseReleaseTag({ tag_name: 'codex-v0.7.2' }).detail, /ignored/)
})

test('sources 逐字钉在 @workbuddy-v<tag>：第一源不是 jsDelivr，raw 不是唯一源', () => {
  const tag = 'workbuddy-v0.2.0'
  const s = versionPinnedSources(tag, '0.2.0')
  assert.equal(s.length, 3)
  assert.ok(s[0].startsWith('https://github.com/'))
  assert.ok(s[1].includes('cdn.jsdelivr.net'))
  assert.ok(s[2].includes('raw.githubusercontent.com'))
  for (const u of s) {
    assert.ok(u.includes('@workbuddy-v0.2.0') || u.includes('/workbuddy-v0.2.0/'))
    assert.doesNotMatch(u, /@main|@latest/)
  }
  const fs = feedSources(tag)
  assert.equal(fs.length, 3)
  assert.ok(fs[0].includes('/releases/download/workbuddy-v0.2.0/'))
})

test('把 sources 写成 @main 必须自己报错', () => {
  const bad = feed('0.2.0')
  bad.sources[1] = 'https://cdn.jsdelivr.net/gh/KarenChan1231/agent-imagegen@main/releases/workbuddy/x.zip'
  assert.throws(() => validateFeed(bad, '0.2.0'), /moving ref/)
  const badUrl = feed('0.2.0')
  badUrl.url = 'https://cdn.jsdelivr.net/gh/KarenChan1231/agent-imagegen@main/releases/workbuddy/x.zip'
  assert.throws(() => validateFeed(badUrl, '0.2.0'), /moving ref/)
  const short = feed('0.2.0')
  short.sources = short.sources.slice(0, 2)
  assert.throws(() => validateFeed(short, '0.2.0'), /version-pinned sources/)
  assert.ok(validateFeed(feed('0.2.0'), '0.2.0').sources.length === 3)
  assert.throws(() => validateFeed(feed('0.1.5'), '0.2.0'), /does not match/)
})

test('check：外国 tag 标 ignored；三源全试，取 version 最大者而不是第一个成功', async () => {
  const { updater, calls } = await fixture()
  const r = await updater.check()
  assert.equal(r.ok, true)
  assert.equal(r.latest, '0.2.0', 'jsDelivr only had 0.1.5; the newest feed must win')
  assert.equal(r.newer, true)
  assert.equal(r.source, 'github.com')
  assert.equal(r.ignored, 'codex-v0.7.2')
  assert.match(r.detail, /codex-v0\.7\.2.*ignored/)
  assert.match(r.detail, /raw\.githubusercontent\.com: http-503/)
  const feeds = calls.filter((c) => !c.opts && c.url.includes('latest-workbuddy.json'))
  assert.equal(feeds.length, 3, 'every mirror must be probed')
})

test('check 结果必须落盘：面板启动才知道上次检查时间与结论', async () => {
  const { updater, root } = await fixture()
  const r = await updater.check()
  const saved = JSON.parse(await readFile(join(root, 'update-result.json'), 'utf8'))
  assert.equal(saved.action, 'check')
  assert.equal(saved.ok, true)
  assert.equal(saved.latest, r.latest)
  assert.equal(saved.at, r.at)
  assert.match(saved.at, /^\d{4}-\d{2}-\d{2}T/)
})

test('check 失败也落盘并带可读原因，重开面板不会再假装已是最新', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aci-wb-checkfail-'))
  await writeFile(join(root, 'installed-version.json'), JSON.stringify({ version: '0.2.0' }))
  const u = createUpdater({
    installRoot: root,
    request: async () => { throw new Error('offline') },
    install: async () => {},
  })
  const r = await u.check()
  assert.equal(r.ok, false)
  assert.equal(r.action, 'check')
  assert.match(r.message, /连不上更新源/)
  const saved = JSON.parse(await readFile(join(root, 'update-result.json'), 'utf8'))
  assert.equal(saved.action, 'check')
  assert.equal(saved.ok, false)
  assert.equal(saved.message, r.message)
  assert.ok(saved.at)
})

test('apply：三源全试、逐源回退、备份旧目录、报告命中源', async () => {
  const { updater, root, calls, installs } = await fixture({ zipByHost: { 'raw.githubusercontent.com': 'fail' } })
  const r = await updater.apply()
  assert.equal(r.action, 'apply')
  assert.equal(r.applied, true)
  assert.equal(r.current, '0.2.0')
  assert.equal(r.previous, '0.1.0')
  assert.equal(r.source, 'github.com')
  assert.equal(installs(), 1)
  assert.equal(calls.filter((c) => c.opts && c.opts.output).length, 3)
  assert.equal(existsSync(join(root, '.backup', '0.1.0')), true)
  assert.equal(JSON.parse(await readFile(join(root, 'installed-version.json'), 'utf8')).version, '0.2.0')
  assert.match(r.detail, /raw\.githubusercontent\.com: http-404/)
})

test('sha256 不匹配：不覆盖、保持原版本可用、原因可见', async () => {
  const { updater, root, installs } = await fixture({
    zipByHost: {
      'github.com': 'sha',
      'cdn.jsdelivr.net': 'sha',
      'raw.githubusercontent.com': 'sha',
    },
  })
  const r = await updater.apply()
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'checksum')
  assert.equal(r.applied, false)
  assert.equal(installs(), 0)
  assert.equal(JSON.parse(await readFile(join(root, 'installed-version.json'), 'utf8')).version, '0.1.0')
  assert.match(r.detail, /checksum \(sha256\)/)
  assert.match(failureMessage(r), /更新失败 · 校验不通过/)
})

test('一个源 sha 不匹配、另一个源正确：用正确的，且失败原因仍带回', async () => {
  const { updater, installs } = await fixture({ zipByHost: { 'github.com': 'sha' } })
  const r = await updater.apply()
  assert.equal(r.applied, true)
  assert.equal(r.source, 'cdn.jsdelivr.net')
  assert.equal(installs(), 1)
  assert.match(r.detail, /github\.com: checksum \(sha256\)/)
  assert.match(r.detail, /cdn\.jsdelivr\.net: verified/)
})

test('安装中途失败：从 .backup/<old-version> 整个回滚', async () => {
  const { updater, root, installs } = await fixture({ installFails: true })
  const r = await updater.apply()
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'install')
  assert.equal(installs(), 1)
  assert.equal(existsSync(join(root, '.backup', '0.1.0')), true)
  assert.equal(JSON.parse(await readFile(join(root, 'installed-version.json'), 'utf8')).version, '0.1.0')
  assert.match(failureMessage(r), /更新失败 · 安装失败/)
})

test('全部下载源都断：原因可见且原版本不变', async () => {
  const { updater, root, installs } = await fixture({
    zipByHost: {
      'github.com': 'fail',
      'cdn.jsdelivr.net': 'fail',
      'raw.githubusercontent.com': 'fail',
    },
  })
  const r = await updater.apply()
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'network')
  assert.equal(installs(), 0)
  assert.equal(JSON.parse(await readFile(join(root, 'installed-version.json'), 'utf8')).version, '0.1.0')
  assert.match(failureMessage(r), /更新失败 · 连不上更新源/)
  assert.match(r.detail, /http-404/)
})

test('已是最新版时不重复安装', async () => {
  const { updater, root, installs } = await fixture()
  await writeFile(join(root, 'installed-version.json'), JSON.stringify({ version: '0.2.0' }))
  const r = await updater.apply()
  assert.equal(r.applied, false)
  assert.equal(r.newer, false)
  assert.equal(installs(), 0)
})

test('版本回退：老安装没有 marker 时从 extension.json 读真实版本', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aci-wb-ver-'))
  await writeFile(join(root, 'extension.json'), JSON.stringify({ version: '0.1.1' }))
  const u = createUpdater({
    installRoot: root,
    version: '0.1.0',
    request: async () => { throw new Error('no network in this test') },
    install: async () => {},
  })
  assert.equal(u.installedVersion(), '0.1.1')
})

test('安装布局解析：源码树与已装扩展分别定位 pack / extension / skill', async () => {
  const pack = await mkdtemp(join(tmpdir(), 'aci-wb-layout-src-'))
  await mkdirSync(join(pack, 'extension'), { recursive: true })
  await writeFile(join(pack, 'extension', 'extension.json'), '{}')
  await writeFile(join(pack, 'extension', 'distribution.json'), '{}')
  await writeFile(join(pack, 'package.json'), JSON.stringify({ name: '@local/agent-imagegen-workbuddy' }))
  await mkdirSync(join(pack, 'skills', 'agent-imagegen'), { recursive: true })
  const source = resolveInstallLayout(join(pack, 'extension'))
  assert.equal(source.extensionRoot, resolve(join(pack, 'extension')))
  assert.equal(source.packRoot, pack)
  assert.equal(source.skillRoot, join(pack, 'skills', 'agent-imagegen'))

  const installed = await mkdtemp(join(tmpdir(), 'aci-wb-layout-inst-'))
  await writeFile(join(installed, 'extension.json'), '{}')
  await writeFile(join(installed, 'distribution.json'), '{}')
  const target = resolveInstallLayout(installed)
  assert.equal(target.extensionRoot, installed)
  assert.notEqual(target.extensionRoot, resolve(installed, '..'))
  assert.ok(target.skillRoot.endsWith(join('.workbuddy', 'skills', 'agent-imagegen')))
})

test('安装映射：extension 与 skill 分开落盘，保留工作区配置并写 marker', async () => {
  const pack = await mkdtemp(join(tmpdir(), 'aci-wb-installpack-'))
  await mkdirSync(join(pack, 'extension'), { recursive: true })
  await writeFile(join(pack, 'extension', 'extension.json'), JSON.stringify({ version: '0.2.0' }))
  await writeFile(join(pack, 'extension', 'bridge-service.json'), JSON.stringify({ workspace: 'C:/pack-default' }))
  await mkdirSync(join(pack, 'skills', 'agent-imagegen'), { recursive: true })
  await writeFile(join(pack, 'skills', 'agent-imagegen', 'SKILL.md'), 'new skill')

  const oldExt = await mkdtemp(join(tmpdir(), 'aci-wb-old-ext-'))
  await writeFile(join(oldExt, 'extension.json'), JSON.stringify({ version: '0.1.1' }))
  await writeFile(join(oldExt, 'bridge-service.json'), JSON.stringify({ workspace: 'C:/my-workspace', nodeExe: '' }))
  const oldSkill = await mkdtemp(join(tmpdir(), 'aci-wb-old-skill-'))
  await writeFile(join(oldSkill, 'SKILL.md'), 'old skill')
  await mkdirSync(join(oldSkill, 'assets', 'extension'), { recursive: true })
  await writeFile(join(oldSkill, 'assets', 'extension', 'bridge-service.json'),
    JSON.stringify({ workspace: 'C:/my-workspace', nodeExe: '' }))

  installPack(pack, { extensionRoot: oldExt, skillRoot: oldSkill }, '0.2.0')
  assert.equal(JSON.parse(await readFile(join(oldExt, 'extension.json'), 'utf8')).version, '0.2.0')
  assert.equal(JSON.parse(await readFile(join(oldExt, 'installed-version.json'), 'utf8')).version, '0.2.0')
  assert.equal(JSON.parse(await readFile(join(oldExt, 'bridge-service.json'), 'utf8')).workspace, 'C:/my-workspace')
  assert.equal(await readFile(join(oldSkill, 'SKILL.md'), 'utf8'), 'new skill')
  const skillConfig = join(oldSkill, 'assets', 'extension', 'bridge-service.json')
  assert.equal(JSON.parse(await readFile(skillConfig, 'utf8')).workspace, 'C:/my-workspace')
})
