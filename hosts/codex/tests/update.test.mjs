import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, writeFile, readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createUpdater } from '../skills/agent-imagegen/scripts/lib/update.mjs'

const repo = 'KarenChan1231/agent-imagegen'
const bytes = Buffer.from('update fixture')

function feed(version) {
  const prefix = version === '0.7.4' ? 'artclaw-imagegen' : 'agent-imagegen'
  const file = prefix + '-codex-' + version + '.zip'
  const sources = [
    'https://github.com/' + repo + '/releases/download/codex-v' + version + '/' + file,
    'https://cdn.jsdelivr.net/gh/' + repo + '@codex-v' + version + '/releases/codex/' + file,
    'https://raw.githubusercontent.com/' + repo + '/codex-v' + version + '/releases/codex/' + file,
  ]
  return {
    version, url: sources[0], sources, size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    publishedAt: '2026-12-04T00:00:00Z', notes: '新增插件更新入口。',
  }
}

async function fixture({ failure, staleOnly = false, feedConflict = false } = {}) {
  const codexRoot = await mkdtemp(join(tmpdir(), 'artclaw-update-test-'))
  const skill = join(codexRoot, 'skills', 'agent-imagegen')
  await mkdir(skill, { recursive: true })
  const marker = join(skill, 'installed-version.json')
  const save = version => writeFile(marker, JSON.stringify({ version }))
  await save('0.7.0')
  const latest = feed('0.10.0')
  const calls = []
  let installs = 0
  const updater = createUpdater({
    codexRoot,
    async request(url, options) {
      calls.push(url)
      const host = new URL(url).hostname
      if (host === 'api.github.com') {
        assert.equal(url, 'https://api.github.com/repos/' + repo + '/releases?per_page=100')
        return [
          { tag_name: 'v0.13.0' },
          { tag_name: 'codex-v0.9.9' },
          { tag_name: 'codex-v0.10.0' },
          { tag_name: 'codex-v0.11.0', prerelease: true },
          { tag_name: 'codex-v0.12.0', draft: true },
          { tag_name: 'codex-v0.13.0-rc.1' },
        ]
      }
      if (!options) {
        assert.match(url, /codex-v0\.10\.0\/latest-codex\.json$/)
        if (host === 'raw.githubusercontent.com') throw new Error('http-404')
        if (staleOnly || (host === 'github.com' && !feedConflict)) return feed('0.9.9')
        if (host === 'github.com') return { ...latest, size: latest.size + 1 }
        return latest
      }
      assert.ok(latest.sources.includes(url))
      if (host === 'raw.githubusercontent.com') throw new Error('http-503')
      const content = host === 'github.com' && failure === 'sha256' ? Buffer.alloc(bytes.length, 1)
        : host === 'github.com' && failure === 'size' ? bytes.subarray(0, -1) : bytes
      await writeFile(options.output, content)
      return content.length
    },
    async install(file, stage, version, current) {
      installs++
      assert.equal(version, '0.10.0')
      assert.equal(current, '0.7.0')
      assert.deepEqual(await readFile(file), bytes)
      assert.equal(calls.filter(url => url.endsWith('.zip')).length, 3)
      await save(version)
    },
  })
  return { updater, calls, marker, codexRoot, installs: () => installs }
}

test('选择最高的稳定 Codex 发行，核对三个固定 tag 的 feed，且只读', async () => {
  const { updater, calls, codexRoot } = await fixture()
  const result = await updater.check()
  assert.equal(result.latest, '0.10.0')
  assert.equal(result.newer, true)
  assert.match(result.detail, /api\.github\.com: codex-v0\.10\.0/)
  assert.match(result.detail, /github\.com: feed version 0\.9\.9 does not match codex-v0\.10\.0/)
  assert.match(result.detail, /raw\.githubusercontent\.com: http-404/)
  assert.equal(calls.length, 4)
  await assert.rejects(readFile(join(codexRoot, 'artclaw-updates', 'last-result.json')), { code: 'ENOENT' })
})

test('镜像只有旧 feed 时提示来源错误', async () => {
  const { updater } = await fixture({ staleOnly: true })
  const result = await updater.check()
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'feed')
  assert.match(result.detail, /cdn\.jsdelivr\.net: feed version 0\.9\.9 does not match codex-v0\.10\.0/)
})

test('改名后的仓库可继续读取 0.7.4 的原发行包名',async()=>{
  const legacy = feed('0.7.4')
  const updater = createUpdater({
    async request(url) {
      assert.match(url,/KarenChan1231\/agent-imagegen/)
      return url.startsWith('https://api.github.com/')
        ? [{tag_name:'codex-v0.7.4'}]
        : legacy
    },
  })
  const result = await updater.check()
  assert.equal(result.ok,true)
  assert.deepEqual(result.sources,legacy.sources)
})

test('同发行版的分发清单校验值冲突时中止下载', async () => {
  const { updater, calls, installs } = await fixture({ feedConflict: true })
  const result = await updater.apply()
  assert.equal(result.reason, 'checksum')
  assert.match(result.detail, /cdn\.jsdelivr\.net: checksum or size differs from github\.com/)
  assert.equal(installs(), 0)
  assert.equal(calls.length, 4)
})

test('更新尝试所有下载镜像，网络故障不阻止已校验的副本，重复调用不会重新安装', async () => {
  const { updater, calls, installs } = await fixture()
  const result = await updater.apply()
  assert.equal(result.applied, true)
  assert.match(result.detail, /raw\.githubusercontent\.com: http-503/)
  assert.equal(installs(), 1)
  const again = await updater.apply()
  assert.equal(again.applied, false)
  assert.equal(installs(), 1)
  assert.equal(calls.filter(url => url.endsWith('.zip')).length, 3)
})

for (const failure of ['sha256', 'size']) {
  test('镜像校验失败即保留旧版，即使另一个镜像正确 · ' + failure, async () => {
    const { updater, installs, calls, marker } = await fixture({ failure })
    const result = await updater.apply()
    assert.equal(result.reason, 'checksum')
    assert.ok(result.detail.includes('github.com: checksum (' + failure + ')'))
    assert.equal(installs(), 0)
    assert.equal(calls.filter(url => url.endsWith('.zip')).length, 3)
    assert.equal(JSON.parse(await readFile(marker, 'utf8')).version, '0.7.0')
  })
}
