/**
 * 打包并生成 latest.json。
 *
 *   node scripts/release.mjs            # 用 package.json 的 version
 *   node scripts/release.mjs 0.10.1     # 顺手改版本号
 *
 * 产物写到 ../dist/：
 *   artclaw-imagegen-<version>.zip
 *   latest.json   （version / url / sha256 / size / notes / publishedAt）
 *
 * 然后：
 *   git tag v<version> && git push --tags
 *   gh release create v<version> ../dist/artclaw-imagegen-<version>.zip --title v<version> --notes-file ../dist/notes.md
 *   git add latest.json && git commit -m "release v<version>" && git push
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const pluginDir = resolve(here, '..')
const distDir = resolve(pluginDir, '..', 'dist')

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

mkdirSync(distDir, { recursive: true })
const zipName = `artclaw-imagegen-${version}.zip`
const zipPath = join(distDir, zipName)
if (existsSync(zipPath)) writeFileSync(zipPath, Buffer.alloc(0))

// Compress-Archive 会把目录一起打进去，插件解压后需要能找到 artclaw-imagegen/index.js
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

const feed = {
  version,
  url: `https://github.com/${repo}/releases/download/v${version}/${zipName}`,
  sha256: sha,
  size,
  publishedAt: new Date().toISOString(),
  notes: process.env.RELEASE_NOTES || '',
  minDsh: '',
}
writeFileSync(join(pluginDir, 'latest.json'), `${JSON.stringify(feed, null, 2)}\n`, 'utf8')
mkdirSync(distDir, { recursive: true })
if (feed.notes) writeFileSync(join(distDir, 'notes.md'), `${feed.notes}\n`, 'utf8')

console.log(`\nzip     ${zipPath}`)
console.log(`size    ${(size / 1024).toFixed(1)} KB`)
console.log(`sha256  ${sha}`)
console.log(`feed    ${join(pluginDir, 'latest.json')}`)
console.log(`\n下一步：`)
console.log(`  git add latest.json && git commit -m "release v${version}"`)
console.log(`  git tag v${version} && git push && git push --tags`)
console.log(`  gh release create v${version} "${zipPath}" --title v${version} --notes "..."`)
