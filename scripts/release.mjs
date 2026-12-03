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
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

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

const feed = {
  version,
  url: `${jsdelivrTag}/releases/${zipName}`,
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

console.log(`\n下一步（推送由人执行）：`)
console.log(`  git add latest.json releases/ && git commit -m "release v${version}"`)
console.log(`  git tag v${version} && git push && git push --tags`)
