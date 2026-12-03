/**
 * 打包并生成 latest.json。
 *
 *   node scripts/release.mjs            # 用 package.json 的 version
 *   node scripts/release.mjs 0.12.2     # 顺手改版本号
 *
 * 产物写两份：
 *   ../dist/artclaw-imagegen-<version>.zip   本地留档
 *   releases/artclaw-imagegen-<version>.zip  进仓库，给 jsDelivr
 *   latest.json                              version / url / sha256 / size / notes / publishedAt
 *
 * 为什么要有 releases/：jsDelivr 只能镜像 git 里真实存在的文件，而 GitHub raw
 * 与 release assets 在国内网络下不可达。所以包必须进仓库，url 指向 jsDelivr。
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
import { execFileSync, spawnSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const pluginDir = resolve(here, '..')
const distDir = resolve(pluginDir, '..', 'dist')
/** Inside the repo on purpose: this is the copy jsDelivr serves. */
const packDir = join(pluginDir, 'releases')
/** Publishing packs to keep in the repo; older ones are reported, never deleted. */
const KEEP_PACKS = 2

const pkgPath = join(pluginDir, 'package.json')
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
const wanted = process.argv[2]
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
const zipName = `artclaw-imagegen-${version}.zip`
const zipPath = join(distDir, zipName)
if (existsSync(zipPath)) writeFileSync(zipPath, Buffer.alloc(0))

// Compress-Archive 会把目录一起打进去，插件解压后需要能找到 artclaw-imagegen/index.js。
// 显式列文件，不要用 'releases' 或工作区通配：那会把已发布的包再打进新包，体积翻倍。
execFileSync('powershell.exe', [
  '-NoProfile', '-Command',
  `Compress-Archive -Path '${join(pluginDir, 'index.js')}','${join(pluginDir, 'client.js')}',` +
  `'${join(pluginDir, 'package.json')}','${join(pluginDir, 'cordis.patch.yml')}',` +
  `'${join(pluginDir, 'icon.svg')}','${join(pluginDir, 'LICENSE')}','${join(pluginDir, 'README.md')}',` +
  `'${join(pluginDir, 'AGENTS.md')}','${join(pluginDir, 'KNOWN-LIMITATIONS.md')}',` +
  `'${join(pluginDir, 'locale')}','${join(pluginDir, 'docs')}' ` +
  `-DestinationPath '${zipPath}' -CompressionLevel Optimal -Force`,
], { stdio: 'inherit' })

const sha = await new Promise((ok, fail) => {
  const hash = createHash('sha256')
  createReadStream(zipPath)
    .on('data', (chunk) => hash.update(chunk))
    .on('end', () => ok(hash.digest('hex')))
    .on('error', fail)
})
const size = statSync(zipPath).size

copyFileSync(zipPath, join(packDir, zipName))

/**
 * Every host that carries this zip, in the order the plugin tries them.
 *
 * The order is measured, not assumed. Without any system proxy (the common case in
 * mainland China):
 *
 *   github.com/.../releases/download/...   200, 140 kB, ~8 s, sha ok   <- works
 *   cdn.jsdelivr.net                       301 to raw every single time  <- dead
 *   raw.githubusercontent.com              unreachable                  <- dead
 *
 * jsDelivr does **not** cache .zip files: it redirects them to raw on every request,
 * forever. Warming the CDN therefore cannot help, and putting it first means every
 * update starts by failing. The GitHub release asset only works because the pack is
 * uploaded as a release asset — skip that upload and source 1 is a hard 404.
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

async function warmOne(url) {
  const proxy = proxyEnv()
  const order = proxy ? [warmCurl, warmFetch] : [warmFetch, warmCurl]
  const reasons = []
  for (const carrier of order) {
    const result = await carrier(url)
    if (result.ok) return result
    reasons.push(result.why)
  }
  return { ok: false, status: 0, ms: 0, why: reasons.join(' / ') }
}

console.log(`\nwarm    ${zipName} (${proxyEnv() ? `proxy ${proxyEnv()}` : 'no proxy in env'})`)
const measured = []
for (const [index, url] of packSources.entries()) {
  const result = await warmOne(url)
  measured.push(result.ok)
  const size = result.ok ? `${result.bytes} B` : '-'
  const status = result.status ? String(result.status) : '000'
  const how = result.ok ? 'ok' : result.why
  console.log(`warm    ${index + 1}. ${mirrorLabel(url).padEnd(14)} ${status.padStart(3)}  ${size.padStart(10)}  ${String(result.ms).padStart(6)} ms  ${how}`)
}

if (measured.some(Boolean)) {
  console.log('warm    at least one mirror serves the pack and the sha256 matches')
} else if (proxyEnv()) {
  console.log('warm    FAILED: no mirror answered through the configured proxy — check the proxy, then rerun this line by hand')
} else {
  console.log('warm    FAILED: no mirror answered without a proxy')
  console.log('warm    note — npm-ci users without a proxy will fail at the download step; the release asset is the only mirror that normally survives, so make sure the zip is uploaded as a release asset')
}

console.log('')
console.log('下一步（推送由人执行；commit 推送不等于 tag 推送）：')
console.log(`  git add latest.json releases/ && git commit -m "release v${version}"`)
console.log(`  git tag -a v${version} -m "v${version}"`)
console.log('  git push                    # commit')
console.log(`  git push origin v${version}  # tag —— 漏了这步，@latest 不会移动，用户会安静地看到上一版的 feed`)
console.log(`  gh release create v${version} --title "v${version}" releases/${zipName}  # 只有这条源在无代理时可达`)
