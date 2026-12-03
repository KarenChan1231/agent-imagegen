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
 * One URL is not enough. jsDelivr answers 301 to raw.githubusercontent.com for
 * `.zip` files until it has them cached, and raw is unreachable from mainland
 * China — so a single-URL feed means "updates only while the machine happens to
 * have a proxy". GitHub's own release download is a third path that some networks
 * reach when raw does not.
 */
const packSources = [
  `${jsdelivrTag}/releases/${zipName}`,
  `https://github.com/${repo}/releases/download/v${version}/${zipName}`,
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
 * Fetch the zip once so jsDelivr stops redirecting it to raw.githubusercontent.com.
 *
 * Two carriers, because neither alone covers the cases: node's fetch follows the
 * 301 to raw (fine when raw is reachable, and fast once jsDelivr has cached the
 * file), while curl honours HTTPS_PROXY / ALL_PROXY by itself, which is how a
 * machine behind a local proxy warms the CDN.
 *
 * A miss is a warning and never a failure — the release is already published; what
 * is left is telling the person whether users without a proxy can install it.
 */
function proxyEnv() {
  return process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy || ''
}

async function warmFetch(url) {
  try {
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) })
    if (!response.ok) return { ok: false, why: `http-${response.status}` }
    const bytes = Buffer.from(await response.arrayBuffer())
    const got = createHash('sha256').update(bytes).digest('hex')
    const landed = (() => {
      try {
        return new URL(response.url).host
      } catch {
        return ''
      }
    })()
    if (got !== sha) return { ok: false, why: `sha mismatch (${got.slice(0, 12)}… vs ${sha.slice(0, 12)}…)` }
    return { ok: true, bytes: bytes.length, why: '', landed }
  } catch (error) {
    return { ok: false, why: String(error && error.message ? error.message : error) }
  }
}

function warmCurl(url) {
  const out = join(tmpdir(), `artclaw-warm-${process.pid}.zip`)
  const head = join(tmpdir(), `artclaw-warm-${process.pid}.headers`)
  const lastStatus = () => {
    try {
      const lines = readFileSync(head, 'utf8').split(/\r?\n/).filter((line) => line.startsWith('HTTP/'))
      const last = lines[lines.length - 1] || ''
      return last.split(' ')[1] || ''
    } catch {
      return ''
    }
  }
  try {
    const run = spawnSync('curl.exe', ['-sSL', '--max-time', '120', '-o', out, '-D', head, url], {
      stdio: 'ignore',
    })
    if (run.error) return { ok: false, why: `curl unavailable (${run.error.code || run.error.message})` }
    if (run.status !== 0) {
      const code = lastStatus()
      return { ok: false, why: code ? `http-${code}` : `curl exit ${run.status}` }
    }
    const bytes = statSync(out).size
    const got = createHash('sha256').update(readFileSync(out)).digest('hex')
    if (got !== sha) return { ok: false, why: `sha mismatch (${got.slice(0, 12)}… vs ${sha.slice(0, 12)}…)` }
    return { ok: true, bytes, why: '', landed: lastStatus() }
  } catch (error) {
    return { ok: false, why: error && error.message ? error.message : String(error) }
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

async function warm(url) {
  const proxy = proxyEnv()
  if (proxy) {
    const via = warmCurl(url)
    if (via.ok) return { ...via, how: `curl via ${proxy}` }
    const direct = await warmFetch(url)
    if (direct.ok) return { ...direct, how: 'fetch, system route' }
    return { ok: false, how: `curl via ${proxy} then fetch`, why: `${via.why}; then ${direct.why}` }
  }
  const direct = await warmFetch(url)
  if (direct.ok) return { ...direct, how: 'fetch, no proxy' }
  const via = warmCurl(url)
  if (via.ok) return { ...via, how: 'curl, no proxy' }
  return { ok: false, how: 'fetch then curl', why: `${direct.why}; then ${via.why}` }
}

console.log(`\nwarm    ${zipName} (${proxyEnv() ? 'proxy in env' : 'no proxy in env'})`)
const warmed = await warm(packSources[0])
if (warmed.ok) {
  console.log(`warm    ok — ${warmed.bytes} B, sha256 matches, via ${warmed.how}`)
  if (warmed.landed && !warmed.landed.includes('jsdelivr')) {
    console.log(`warm    note — served through ${warmed.landed}; jsDelivr 301s .zip to raw until it caches it, so the first install after this may still need raw`)
  }
} else {
  console.log(`warm    FAILED (${warmed.why})`)
  console.log('warm    CDN 未预热：无系统代理的用户首次更新会在"下载"这一步失败（jsDelivr 对 .zip 首次请求 301 回 raw）')
}

console.log('')
console.log('下一步（推送由人执行；commit 推送不等于 tag 推送）：')
console.log(`  git add latest.json releases/ && git commit -m "release v${version}"`)
console.log(`  git tag -a v${version} -m "v${version}"`)
console.log('  git push                    # commit')
console.log(`  git push origin v${version}  # tag —— 漏了这步，@latest 不会移动，用户会安静地看到上一版的 feed`)
