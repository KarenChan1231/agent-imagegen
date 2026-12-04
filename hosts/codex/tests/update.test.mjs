import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, writeFile, readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createUpdater } from '../skills/artclaw-imagegen/scripts/lib/update.mjs'

const repo = 'KarenChan1231/artclaw-imagegen'
const bytes = Buffer.from('update fixture')

function feed(version) {
  const file = 'artclaw-imagegen-codex-' + version + '.zip'
  const sources = [
    'https://github.com/' + repo + '/releases/download/v' + version + '/' + file,
    'https://cdn.jsdelivr.net/gh/' + repo + '@v' + version + '/releases/' + file,
    'https://raw.githubusercontent.com/' + repo + '/v' + version + '/releases/' + file,
  ]
  return {
    version, url: sources[0], sources, size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    publishedAt: '2026-12-04T00:00:00Z', notes: '新增插件更新入口。',
  }
}

async function fixture({ failure, reuse = false } = {}) {
  const codexRoot = await mkdtemp(join(tmpdir(), 'artclaw-update-test-'))
  const skill = join(codexRoot, 'skills', 'artclaw-imagegen')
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
        assert.ok(url.endsWith('/releases/latest'))
        return { tag_name: 'v0.12.10' }
      }
      if (!options) {
        assert.match(url, /v0\.12\.10\/latest-codex\.json$/)
        if (host === 'raw.githubusercontent.com') throw new Error('http-404')
        if (host === 'github.com') return feed('0.9.9')
        return latest
      }
      assert.ok(latest.sources.includes(url))
      if (host === 'raw.githubusercontent.com' && !reuse) throw new Error('http-503')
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

test('更新检查比较所有固定 tag 的 feed，且只读', async () => {
  const { updater, calls, codexRoot } = await fixture()
  const result = await updater.check()
  assert.equal(result.latest, '0.10.0')
  assert.equal(result.newer, true)
  assert.match(result.detail, /github\.com: 0\.9\.9/)
  assert.match(result.detail, /raw\.githubusercontent\.com: http-404/)
  assert.equal(calls.length, 4)
  await assert.rejects(readFile(join(codexRoot, 'artclaw-updates', 'last-result.json')), { code: 'ENOENT' })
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
