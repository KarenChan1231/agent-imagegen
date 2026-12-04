import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { readJson, writeJson } from './storage.mjs'

const run = promisify(execFile)
export const VERSION = '0.7.0'
const repo = 'KarenChan1231/artclaw-imagegen'
const releaseApi = 'https://api.github.com/repos/' + repo + '/releases/latest'
const versionPattern = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/
const maxZipSize = 64 * 1024 * 1024
const agent = 'artclaw-codex/' + VERSION

export function compareVersions(a, b) {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2]
}

function releaseUrls(tag, file, repositoryPath = file) {
  return [
    'https://github.com/' + repo + '/releases/download/' + tag + '/' + file,
    'https://cdn.jsdelivr.net/gh/' + repo + '@' + tag + '/' + repositoryPath,
    'https://raw.githubusercontent.com/' + repo + '/' + tag + '/' + repositoryPath,
  ]
}

function validateFeed(feed) {
  if (typeof feed?.version !== 'string' || !versionPattern.test(feed.version) ||
      typeof feed.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(feed.sha256) ||
      !Number.isSafeInteger(feed.size) || feed.size <= 0 || feed.size > maxZipSize ||
      typeof feed.notes !== 'string' || typeof feed.publishedAt !== 'string') {
    throw new Error('invalid latest-codex.json')
  }
  const file = 'artclaw-imagegen-codex-' + feed.version + '.zip'
  const sources = releaseUrls('v' + feed.version, file, 'releases/' + file)
  if (!Array.isArray(feed.sources) || feed.sources.length !== 3 || feed.url !== sources[0] ||
      !sources.every(url => feed.sources.includes(url))) throw new Error('invalid version-pinned sources')
  return { ...feed, sources }
}

async function curl(url, { output, maxSize = 256 * 1024 } = {}) {
  const args = [
    '--disable', '--silent', '--show-error', '--fail', '--location', '--max-redirs', '5',
    '--proto', '=https', '--proto-redir', '=https', '--connect-timeout', '8',
    '--max-time', output ? '60' : '15', '--max-filesize', String(maxSize),
    '--user-agent', agent, '--header', 'Accept: application/vnd.github+json',
  ]
  if (output) args.push('--output', output, '--write-out', '%{size_download}')
  try {
    const { stdout } = await run('curl.exe', [...args, url], { windowsHide: true, maxBuffer: 512 * 1024 })
    return output ? Number(stdout) : JSON.parse(stdout)
  } catch (error) {
    // Curl's default error message can include the proxy address.
    const status = error.stderr?.match(/returned error: (\d{3})/)?.[1]
    if (status) throw new Error('http-' + status)
    if (error instanceof SyntaxError) throw new Error('invalid JSON')
    if (error.code === 63) throw new Error('size limit')
    if (error.code === 'ENOENT') throw new Error('curl.exe unavailable')
    throw new Error(error.killed ? 'timeout' : 'curl exit ' + (error.code ?? 'unknown'))
  }
}

async function probe(urls, read) {
  return Promise.all(urls.map(async (url, index) => {
    const host = new URL(url).hostname
    try {
      const { value, status } = await read(url, index)
      return { url, value, detail: host + ': ' + status }
    } catch (error) {
      return { url, error: error.message, detail: host + ': ' + error.message }
    }
  }))
}

async function discover(request) {
  let tag
  try {
    const release = await request(releaseApi)
    tag = typeof release?.tag_name === 'string' ? release.tag_name.trim() : ''
    if (typeof tag !== 'string' || !tag.startsWith('v') || !versionPattern.test(tag.slice(1))) {
      throw new Error('invalid tag_name')
    }
  } catch (error) {
    return { ok: false, reason: 'network', detail: 'api.github.com: ' + error.message }
  }

  const rows = await probe(releaseUrls(tag, 'latest-codex.json'), async url => {
    const value = validateFeed(await request(url))
    return { value, status: value.version }
  })
  const detail = ['api.github.com: ' + tag, ...rows.map(row => row.detail)].join('\n')
  const available = rows.filter(row => row.value).sort((a, b) => compareVersions(b.value.version, a.value.version))
  if (!available.length) return { ok: false, reason: 'network', detail }
  const [latest] = available
  if (available.some(({ value }) => value.version === latest.value.version &&
      (value.size !== latest.value.size || value.sha256.toLowerCase() !== latest.value.sha256.toLowerCase()))) {
    return { ok: false, reason: 'checksum', detail: detail + '\n' + latest.value.version + ': conflicting checksum or size' }
  }
  return { ok: true, feed: latest.value, source: new URL(latest.url).hostname, detail }
}

async function sha256(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

const powershell = (script, args) => run('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args,
], { windowsHide: true, timeout: 180_000, maxBuffer: 8 * 1024 * 1024 })

async function installArchive(file, staging, version, current) {
  const expand = fileURLToPath(new URL('../expand-update.ps1', import.meta.url))
  const unpacked = join(staging, 'unpacked')
  await powershell(expand, ['-Archive', file, '-Destination', unpacked])
  const root = join(unpacked, 'artclaw-imagegen')
  const manifest = JSON.parse((await readFile(join(root, '.codex-plugin/plugin.json'), 'utf8')).replace(/^\uFEFF/, ''))
  if (manifest.name !== 'artclaw-imagegen' || manifest.version !== version) throw new Error('package identity/version mismatch')
  await powershell(join(root, 'scripts/install.ps1'), ['-Update', '-Float', '-ExpectedVersion', current])
}

export function createUpdater({
  codexRoot = process.env.CODEX_HOME || join(homedir(), '.codex'),
  request = curl,
  install = installArchive,
} = {}) {
  const installRoot = resolve(codexRoot, 'skills', 'artclaw-imagegen')
  const updateRoot = resolve(codexRoot, 'artclaw-updates')
  const resultFile = join(updateRoot, 'last-result.json')
  function installedVersion() {
    const version = readJson(join(installRoot, 'installed-version.json'), null)?.version ?? VERSION
    if (typeof version !== 'string' || !versionPattern.test(version)) throw new Error('invalid installed version')
    return version
  }

  async function check() {
    const current = installedVersion()
    const found = await discover(request)
    if (!found.ok) return { ...found, current }
    const { version: latest, url, sources, notes, publishedAt } = found.feed
    return { ok: true, current, latest, newer: compareVersions(latest, current) > 0, url, sources, notes, publishedAt, source: found.source, detail: found.detail }
  }

  async function apply() {
    await mkdir(updateRoot, { recursive: true })
    let staging
    const save = result => {
      writeJson(resultFile, result)
      return result
    }
    try {
      const current = installedVersion()
      const found = await discover(request)
      if (!found.ok) return save({ ...found, current })
      const feed = found.feed
      if (compareVersions(feed.version, current) <= 0) return save({ ok: true, current, latest: feed.version, newer: false, applied: false, detail: found.detail })

      staging = await mkdtemp(join(updateRoot, 'stage-'))
      const downloads = await probe(feed.sources, async (url, index) => {
        const value = join(staging, 'mirror-' + index + '.zip')
        let downloaded
        try {
          downloaded = await request(url, { output: value, maxSize: feed.size + 1 })
        } catch (error) {
          if (error.message === 'size limit') throw new Error('checksum (size)')
          throw error
        }
        if (downloaded !== feed.size || (await stat(value)).size !== feed.size) throw new Error('checksum (size)')
        if ((await sha256(value)) !== feed.sha256.toLowerCase()) throw new Error('checksum (sha256)')
        return { value, status: 'verified ' + feed.version }
      })
      const detail = downloads.map(row => row.detail).join('\n')
      if (downloads.some(row => row.error?.startsWith('checksum'))) return save({ ok: false, current, reason: 'checksum', detail })
      const valid = downloads.find(row => row.value)
      if (!valid) return save({ ok: false, current, reason: 'network', detail })

      const beforeSwitch = installedVersion()
      if (compareVersions(feed.version, beforeSwitch) <= 0) return save({ ok: true, current: beforeSwitch, latest: feed.version, newer: false, applied: false, detail })
      try {
        await install(valid.value, staging, feed.version, current)
        if (installedVersion() !== feed.version) throw new Error('installed version did not change')
      } catch (error) {
        // Report the installer error without returning its full stdout (which can contain user settings).
        const message = (error.stderr || error.message).trim().split(/\r?\n/).slice(0, 4).join('\n')
        return save({ ok: false, current: installedVersion(), reason: 'install', detail: detail + '\n' + message })
      }
      return save({ ok: true, applied: true, current: feed.version, previous: current, latest: feed.version, detail })
    } finally {
      if (staging) await rm(staging, { recursive: true, force: true })
    }
  }
  return { check, apply }
}
