/**
 * 打包并生成 latest.json。
 *
 *   node scripts/release.mjs            # 用 package.json 的 version
 *   node scripts/release.mjs 0.12.2     # 顺手改版本号
 *
 * 产物写两份：
 *   ../dist/agent-imagegen-<version>.zip   本地留档
 *   releases/agent-imagegen-<version>.zip  进仓库，给 jsDelivr
 *   latest.json                              version / url / sha256 / size / notes / publishedAt
 *
 * 为什么要有 releases/：jsDelivr 只能镜像 git 里真实存在的文件。三条源各有各的死法
 * （见表 packSources），互补才有意义：release 资产在走代理时可能失败，jsDelivr 与 raw
 * 在没有代理时未必可达，直连时资产最稳。
 *
 * 包是可复现的：entry 按路径排序、时间戳固定、压缩级别固定，同一棵树连打两次 sha 相同
 * ——这条由 selftest 守着，因为不可复现的包会让 feed 与线上资产永久错配。
 *
 * 打完会自动 purge 一次 jsDelivr 缓存（只警告，不会中断发版）。
 *
 * 然后（推送仍由人来做）：
 *   git add latest.json releases/ && git commit -m "release v<version>"
 *   git tag v<version> && git push && git push --tags
 */
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { crc32, deflateRawSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const pluginDir = resolve(here, '..')
const distDir = resolve(pluginDir, '..', 'dist')
/** Inside the repo on purpose: this is the copy jsDelivr serves. */
const packDir = join(pluginDir, 'releases')
/** Publishing packs to keep in the repo; older ones are reported, never deleted. */
const KEEP_PACKS = 2

const pkgPath = join(pluginDir, 'package.json')
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
const packOnlyAt = process.argv.indexOf('--pack-only')
const wanted = process.argv[2] && process.argv[2] !== '--pack-only' ? process.argv[2] : ''
if (wanted) {
  pkg.version = wanted
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
}
const version = pkg.version

const repo = String(pkg.repository?.url || '')
  .replace(/^git\+/, '')
  .replace(/^https:\/\/github\.com\//, '')
  .replace(/\.git$/, '')
if (!repo.includes('/')) {
  console.error('package.json 里没有可用的 repository.url，无法拼出下载地址')
  process.exit(1)
}

// 下载地址必须钉在 tag 上（@v<version>），不能写 @main：@main 是分支引用，
// jsDelivr 会缓存约 12 小时，而新版本刚发布时 @main 的快照还不包含这个 zip → 404。
// tag 路径不可变，也没有缓存滞后问题。
const jsdelivrTag = `https://cdn.jsdelivr.net/gh/${repo}@v${version}`
// feed 读的是 @latest（tag 别名，即时）；purge 也打这条。
const jsdelivrFeed = `https://cdn.jsdelivr.net/gh/${repo}@latest`

mkdirSync(distDir, { recursive: true })
mkdirSync(packDir, { recursive: true })
const zipName = `agent-imagegen-${version}.zip`
const zipPath = join(distDir, zipName)

// 打包自己写，不用 Compress-Archive：.NET 那个会把每个文件的 mtime 写进 zip，
// 而 git checkout 恢复 releases/*.zip 会把 mtime 刷成「现在」——于是同一棵树连打
// 三次得到三个 sha，feed 与线上资产就永久错配，用户更新必定校验失败。
// 这里 entry 按路径排序、时间戳固定成 2020-01-01、压缩级别固定，结果是纯函数。
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1
const DOS_TIME = 0

/** Every file that belongs in the pack, sorted by its path inside the zip. */
function packEntries() {
  const names = [
    'index.js',
    'client.js',
    'package.json',
    'cordis.patch.yml',
    'icon.svg',
    'LICENSE',
    'README.md',
    'AGENTS.md',
    'KNOWN-LIMITATIONS.md',
  ]
  const walk = (rel) => {
    const entries = readdirSync(join(pluginDir, rel), { withFileTypes: true })
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const child = `${rel}/${entry.name}`
      if (entry.isDirectory()) walk(child)
      else if (entry.isFile()) names.push(child)
    }
  }
  // 显式列目录，不要用 'releases' 或工作区通配：那会把已发布的包再打进新包，体积翻倍。
  walk('lib')
  walk('locale')
  walk('docs')
  names.sort()
  return names.map((name) => ({ name, data: readFileSync(join(pluginDir, ...name.split('/'))) }))
}

/** A zip with no clock and no filesystem metadata in it. */
function buildZip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8')
    const deflated = deflateRawSync(entry.data, { level: 9 })
    const stored = deflated.length >= entry.data.length
    const body = stored ? entry.data : deflated
    const method = stored ? 0 : 8
    const crc = crc32(entry.data) >>> 0

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(DOS_TIME, 10)
    local.writeUInt16LE(DOS_DATE, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(entry.data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(DOS_TIME, 12)
    central.writeUInt16LE(DOS_DATE, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(entry.data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)

    locals.push(local, nameBytes, body)
    centrals.push(central, nameBytes)
    offset += local.length + nameBytes.length + body.length
  }
  const directory = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(directory.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...locals, directory, eocd])
}

const packBytes = buildZip(packEntries())
if (packOnlyAt >= 0) {
  // 只打包，不写 feed、不预热、不动 package.json：selftest 用它连打两次比 sha，
  // 也让人能手工验一次「这台机器打出来的包是不是同一个」。
  const out = process.argv[packOnlyAt + 1]
  if (!out) {
    console.error('--pack-only 需要一个输出路径')
    process.exit(1)
  }
  writeFileSync(out, packBytes)
  console.log(`pack-only ${out} ${packBytes.length} B ${createHash('sha256').update(packBytes).digest('hex')}`)
  process.exit(0)
}

// 已经发布过的版本是不可变的：它的下载地址钉在 tag 上，feed 里的 sha256 就是更新路径
// 校验的凭据。所以同一个版本号重跑，不能在没有任何提示的情况下换掉那串字节——0.14.1
// 的 zip 和 latest.json 就是这么被覆盖过一次，恢复靠的是 git checkout。
// 允许两种情况：打出来的字节与已发布的完全一致（纯幂等，不写任何东西），
// 或明确加 --force（说明已发布那份是错的，你就是要换掉它）。
const publishedZip = join(packDir, zipName)
if (existsSync(publishedZip)) {
  const published = readFileSync(publishedZip)
  const was = createHash('sha256').update(published).digest('hex')
  const now = createHash('sha256').update(packBytes).digest('hex')
  if (!published.equals(packBytes)) {
    if (!process.argv.includes('--force')) {
      console.error(`${zipName} 已经发布过，字节不同，拒绝覆盖`)
      console.error(`  已发布   ${published.length} B  ${was}`)
      console.error(`  本次生成 ${packBytes.length} B  ${now}`)
      console.error('  版本号必须往上走：node scripts/release.mjs <新版本号>')
      console.error('  确定已发布那份是错的，再加 --force 覆盖')
      process.exit(1)
    }
    console.error(`${zipName} 已发布字节不同，--force 覆盖：${was} → ${now}`)
  } else {
    const feedPath = join(pluginDir, 'latest.json')
    console.log(`${zipName} 与已发布的字节完全一致（${published.length} B ${now.slice(0, 16)}…）`)
    console.log('同一版本的字节不可变：不重写 zip，也不重写 latest.json 的 publishedAt。')
    if (existsSync(feedPath)) {
      const feed = JSON.parse(readFileSync(feedPath, 'utf8'))
      console.log(`现有 feed 指向 v${feed.version}，${feed.size} B，${String(feed.sha256).slice(0, 16)}…`)
    }
    process.exit(0)
  }
}

// 过了这道闸才落盘：dist 的副本留着给本地看，仓库的副本才是被 jsDelivr 拿去发的那份。
writeFileSync(zipPath, packBytes)

const sha = createHash('sha256').update(packBytes).digest('hex')
const size = packBytes.length

copyFileSync(zipPath, join(packDir, zipName))

/**
 * Every host that carries this zip, in the order the plugin tries them.
 *
 * Measured both ways on the same release (v0.12.6, 141,143 B):
 *
 *                        with proxy                    without proxy
 *   release asset        000, 3.1 s, failed            200, 141 kB, 3.4 s, sha ok
 *   cdn.jsdelivr.net     200, 2.5 s, sha ok            200, 141 kB, 1.6 s, sha ok
 *   raw.githubusercontent 200, 0.7 s, sha ok            000, 0.02 s, unreachable
 *
 * So no single URL is "the one that works": the asset is the one that survives a
 * direct connection, jsDelivr is the one that survives a proxied one. That is what
 * the list is for, and why the client tries all of them instead of trusting the first.
 *
 * jsDelivr *does* cache .zip — but the first request for an uncached pack answers 301
 * to raw (fetching it from origin needs raw to be reachable), and the cached 200 only
 * appears tens of seconds later. Warming therefore works, it just cannot be confirmed
 * in the same breath: read a 301 as "still fetching from origin, ask again shortly".
 */
const packSources = [
  `https://github.com/${repo}/releases/download/v${version}/${zipName}`,
  `${jsdelivrTag}/releases/${zipName}`,
  `https://raw.githubusercontent.com/${repo}/v${version}/releases/${zipName}`,
]

const feed = {
  version,
  // Kept for older clients that only know `url`; new ones read `sources`.
  url: packSources[0],
  sources: packSources,
  sha256: sha,
  size,
  publishedAt: new Date().toISOString(),
  notes: process.env.RELEASE_NOTES || '',
  minDsh: '',
}
writeFileSync(join(pluginDir, 'latest.json'), `${JSON.stringify(feed, null, 2)}\n`, 'utf8')
if (feed.notes) writeFileSync(join(distDir, 'notes.md'), `${feed.notes}\n`, 'utf8')

/**
 * Purge the copy the plugin actually reads (`@latest`). Best effort: jsDelivr
 * throttles purges to roughly one an hour and it can answer `"throttled": true`
 * while doing nothing, so a failed purge must not fail the release — the tag and
 * the commit are what make a version reachable at all.
 *
 * The zip needs no purge: its URL is pinned to an immutable tag, so there is no
 * stale copy to invalidate.
 */
async function purge(relPath, ref = '@latest') {
  const url = `https://purge.jsdelivr.net/gh/${repo}${ref}/${relPath}`
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) })
    const text = await response.text()
    console.log(`purge   ${response.status} ${ref}/${relPath}${response.ok ? '' : ` — ${text.slice(0, 160)}`}`)
    return response.ok
  } catch (error) {
    console.warn(`purge   failed ${ref}/${relPath}: ${error && error.message ? error.message : error}`)
    return false
  }
}

console.log(`\nzip     ${zipPath}`)
console.log(`pack    ${join(packDir, zipName)}   (committed, served by jsDelivr)`)
console.log(`size    ${(size / 1024).toFixed(1)} KB`)
console.log(`sha256  ${sha}`)
console.log(`feed    ${join(pluginDir, 'latest.json')}`)
console.log(`url     ${feed.url}`)

const packs = readdirSync(packDir).filter((name) => name.endsWith('.zip'))
if (packs.length > KEEP_PACKS) {
  console.log(`\n注意：releases/ 里有 ${packs.length} 个包（约定最多留 ${KEEP_PACKS} 个）。最老的可以删掉再提交：`)
  for (const name of packs.slice(0, packs.length - KEEP_PACKS)) console.log(`  ${join(packDir, name)}`)
}

console.log('')
await purge('latest.json', '@latest')
// 分支引用 @main 是第二个 feed 源，滞后可以接受；能 purge 就顺带清一次，清不掉不算事。
await purge('latest.json', '@main')

/**
 * Ask every mirror for the zip and say what each one answered.
 *
 * Warming cannot fix jsDelivr (it 301s .zip on every request, cached or not), so
 * the useful thing at release time is not "did the first URL work" but "which URLs
 * work at all" — the feed is only as good as the reachable ones. The verdict is
 * "at least one mirror served bytes with the right sha256".
 *
 * curl comes first when a proxy is configured: curl reads HTTPS_PROXY / ALL_PROXY by
 * itself and follows the redirect chain, while node's fetch does neither.
 */
function proxyEnv() {
  return process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy || ''
}

function mirrorLabel(url) {
  if (url.includes('/releases/download/')) return 'release asset'
  if (url.includes('cdn.jsdelivr.net')) return 'jsDelivr'
  if (url.includes('raw.githubusercontent.com')) return 'raw'
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

async function warmFetch(url) {
  const started = Date.now()
  try {
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) })
    const ms = Date.now() - started
    if (!response.ok) return { ok: false, status: response.status, ms, why: `http-${response.status}` }
    const bytes = Buffer.from(await response.arrayBuffer())
    const got = createHash('sha256').update(bytes).digest('hex')
    if (got !== sha) return { ok: false, status: response.status, ms, why: `sha mismatch (${got.slice(0, 12)}…)` }
    return { ok: true, status: response.status, bytes: bytes.length, ms, why: '' }
  } catch (error) {
    return { ok: false, status: 0, ms: Date.now() - started, why: 'unreachable' }
  }
}

function warmCurl(url) {
  const out = join(tmpdir(), `artclaw-warm-${process.pid}.zip`)
  const head = join(tmpdir(), `artclaw-warm-${process.pid}.headers`)
  const started = Date.now()
  const lastStatus = () => {
    try {
      const lines = readFileSync(head, 'utf8').split(/\r?\n/).filter((line) => line.startsWith('HTTP/'))
      const last = lines[lines.length - 1] || ''
      return Number(last.split(' ')[1]) || 0
    } catch {
      return 0
    }
  }
  try {
    const run = spawnSync('curl.exe', ['-sSL', '--max-time', '120', '-o', out, '-D', head, url], {
      stdio: 'ignore',
    })
    const ms = Date.now() - started
    if (run.error) return { ok: false, status: 0, ms, why: `curl unavailable (${run.error.code || run.error.message})` }
    if (run.status !== 0) {
      const code = lastStatus()
      return { ok: false, status: code, ms, why: code ? `http-${code}` : 'unreachable' }
    }
    const bytes = statSync(out).size
    const got = createHash('sha256').update(readFileSync(out)).digest('hex')
    if (got !== sha) return { ok: false, status: lastStatus(), ms, why: `sha mismatch (${got.slice(0, 12)}…)` }
    return { ok: true, status: lastStatus(), bytes, ms, why: '' }
  } catch (error) {
    return { ok: false, status: 0, ms: Date.now() - started, why: 'unreachable' }
  } finally {
    for (const file of [out, head]) {
      try {
        rmSync(file, { force: true })
      } catch {
        /* a leftover temp file is not worth failing a release over */
      }
    }
  }
}

/** Ask a mirror whether it is going to redirect us (a 301 means "not cached yet"). */
async function warmProbe(url) {
  try {
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000) })
    return response.status
  } catch {
    return 0
  }
}

async function warmOne(url) {
  const proxy = proxyEnv()
  const order = proxy ? [warmCurl, warmFetch] : [warmFetch, warmCurl]
  const reasons = []
  for (const carrier of order) {
    const result = await carrier(url)
    if (result.ok) return result
    reasons.push(result.why)
  }
  // A redirect is the CDN populating itself from origin, not a dead mirror: it is
  // worth one retry rather than a red line that reads like a broken release.
  const probe = await warmProbe(url)
  if (probe >= 300 && probe < 400) {
    return { ok: false, warming: true, status: probe, ms: 0, why: `${probe} — still fetching from origin` }
  }
  return { ok: false, status: probe, ms: 0, why: reasons.join(' / ') }
}

const RETRY_AFTER_MS = 30_000
async function warmAll() {
  const results = []
  for (const url of packSources) results.push(await warmOne(url))
  const stuck = results.filter((result) => !result.ok && result.warming)
  if (results.every((result) => !result.ok) && stuck.length > 0) {
    console.log(`warm    ${stuck.length} mirror(s) are still fetching from origin — retrying in ${RETRY_AFTER_MS / 1000} s`)
    await new Promise((done) => setTimeout(done, RETRY_AFTER_MS))
    for (const [index, result] of results.entries()) {
      if (result.ok || !result.warming) continue
      results[index] = await warmOne(packSources[index])
    }
  }
  return results
}

console.log(`\nwarm    ${zipName} (${proxyEnv() ? `proxy ${proxyEnv()}` : 'no proxy in env'})`)
const measured = await warmAll()
for (const [index, result] of measured.entries()) {
  const size = result.ok ? `${result.bytes} B` : '-'
  const status = result.status ? String(result.status) : '000'
  const how = result.ok ? 'ok' : result.warming ? `${result.why} (not a failure)` : result.why
  console.log(`warm    ${index + 1}. ${mirrorLabel(packSources[index]).padEnd(14)} ${status.padStart(3)}  ${size.padStart(10)}  ${String(result.ms).padStart(6)} ms  ${how}`)
}

if (measured.some((result) => result.ok)) {
  console.log('warm    at least one mirror serves the pack and the sha256 matches')
} else {
  console.log('warm    FAILED: no mirror served the pack with the right sha256')
  console.log('warm    check in order: is the zip uploaded as a release asset, is the tag pushed, is there a proxy in env')
}

console.log('')
console.log('下一步（推送由人执行；commit 推送不等于 tag 推送）：')
console.log(`  git add latest.json releases/ && git commit -m "release v${version}"`)
console.log(`  git tag -a v${version} -m "v${version}"`)
console.log('  git push                    # commit')
console.log(`  git push origin v${version}  # tag —— 漏了这步，@latest 不会移动，用户会安静地看到上一版的 feed`)
console.log(`  gh release create v${version} --title "v${version}" releases/${zipName}  # 只有这条源在无代理时可达`)
