/**
 * Self-update for the WorkBuddy host. Independent tag line: workbuddy-v<version>,
 * feed <repo root>/latest-workbuddy.json, packs releases/workbuddy/*.zip.
 *
 * Four contracts shared by every host in this repo (do not invent a fifth):
 *  1. Discovery starts at /releases/latest and MUST validate the tag prefix.
 *     /releases/latest is ordered by publish time, so after a Codex or DSH
 *     release it happily returns codex-v0.7.2 / v0.13.4. A foreign tag is
 *     marked `ignored` and skipped, never used to build a feed path.
 *  2. Every zip URL is pinned to @<tag>. @main is a 12h jsDelivr snapshot and
 *     404s for a brand new tag. validateFeed() rejects it loudly.
 *  3. All mirrors are tried. The winner is the HIGHEST feed version, not the
 *     first success: jsDelivr @latest has been measured three versions behind.
 *     Each mirror's failure reason comes back, and a success says which source won.
 *  4. sha256 + size are verified before anything is replaced. The whole old
 *     install directory is copied to .backup/<old-version>/ first. Any failure
 *     leaves the old version working and the reason visible in the UI.
 *
 * Three paid-for lessons:
 *  - A fresh tag 404s (or returns a tiny error page) on cdn.jsdelivr.net @v<tag>
 *    for tens of seconds, so jsDelivr is NOT the first source.
 *  - raw.githubusercontent.com is often unreachable from mainland networks
 *    (curl exit 6), so it is never the only source.
 *  - Node fetch fails intermittently against these hosts while curl still gets
 *    200, so downloads go through curl with retries, and failures are never
 *    swallowed.
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { promisify } from 'node:util'

const run = promisify(execFile)

/**
 * One identity everywhere: agent-imagegen. The 0.1.x legacy names (old repo,
 * old zip prefix, second npm identity) were deliberately dropped in 0.3.0 —
 * this host had not been released yet, so there is no installed base to bridge.
 * Keeping one repo/prefix makes validateFeed() and the release script agree by
 * construction instead of by a compatibility table.
 *
 * The workbuddy-v tag line and latest-workbuddy.json feed name stay: they are
 * per-host version channels, not the old plugin identity.
 */
export const REPO = 'KarenChan1231/agent-imagegen'
export const TAG_PREFIX = 'workbuddy-v'
export const FEED_NAME = 'latest-workbuddy.json'
export const PACK_PREFIX = 'agent-imagegen-workbuddy-'
export const PACKAGE_NAMES = ['@local/agent-imagegen-workbuddy']
export const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`
export const RELEASE_LIST_API = `https://api.github.com/repos/${REPO}/releases?per_page=100`
export const VERSION_PATTERN = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/
export const MAX_PACK_SIZE = 64 * 1024 * 1024
const AGENT = 'artclaw-workbuddy'
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

export function compareVersions(a, b) {
  const left = String(a).split('.').map(Number)
  const right = String(b).split('.').map(Number)
  return (left[0] || 0) - (right[0] || 0) ||
    (left[1] || 0) - (right[1] || 0) ||
    (left[2] || 0) - (right[2] || 0)
}

export function packName(version) {
  return `${PACK_PREFIX}${version}.zip`
}

/** Release asset first: jsDelivr @v<new tag> 404s for tens of seconds. */
export function versionPinnedSources(tag, version = '') {
  const file = packName(version || String(tag).slice(TAG_PREFIX.length))
  return [
    `https://github.com/${REPO}/releases/download/${tag}/${file}`,
    `https://cdn.jsdelivr.net/gh/${REPO}@${tag}/releases/workbuddy/${file}`,
    `https://raw.githubusercontent.com/${REPO}/${tag}/releases/workbuddy/${file}`,
  ]
}

export function feedSources(tag) {
  const file = FEED_NAME
  return [
    `https://github.com/${REPO}/releases/download/${tag}/${file}`,
    `https://cdn.jsdelivr.net/gh/${REPO}@${tag}/${file}`,
    `https://raw.githubusercontent.com/${REPO}/${tag}/${file}`,
  ]
}

/** Strict: a moving ref (@main / @latest) in sources is a hard error. */
export function validateFeed(feed, expectedVersion = '') {
  if (!feed || typeof feed !== 'object') throw new Error('invalid feed: not an object')
  if (typeof feed.version !== 'string' || !VERSION_PATTERN.test(feed.version)) {
    throw new Error('invalid feed: bad version')
  }
  if (expectedVersion && feed.version !== expectedVersion) {
    throw new Error(`feed version ${feed.version} does not match ${TAG_PREFIX}${expectedVersion}`)
  }
  if (typeof feed.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(feed.sha256)) {
    throw new Error('invalid feed: bad sha256')
  }
  if (!Number.isSafeInteger(feed.size) || feed.size <= 0 || feed.size > MAX_PACK_SIZE) {
    throw new Error('invalid feed: bad size')
  }
  if (typeof feed.notes !== 'string' || typeof feed.publishedAt !== 'string') {
    throw new Error('invalid feed: missing notes/publishedAt')
  }
  const tag = TAG_PREFIX + feed.version
  const sources = versionPinnedSources(tag, feed.version)
  const moving = (feed.sources || []).find((u) => /@(main|latest)\b/.test(String(u))) ||
    (typeof feed.url === 'string' && /@(main|latest)\b/.test(feed.url) ? feed.url : '')
  if (moving) throw new Error(`invalid version-pinned sources: moving ref ${moving}`)
  if (!Array.isArray(feed.sources) || feed.sources.length !== 3 ||
      feed.url !== sources[0] || !sources.every((u) => feed.sources.includes(u))) {
    throw new Error('invalid version-pinned sources: must be the three @' + tag + ' URLs verbatim')
  }
  return { ...feed, sources, tag }
}

/**
 * Stage 1. A foreign tag is reported as ignored, never used for a feed path.
 * Falls back to scanning the release list for our own prefix so one busy
 * Codex/DSH publish does not hide a pending WorkBuddy update.
 */
export function parseReleaseTag(payload) {
  const tag = String(payload?.tag_name ?? '').trim()
  if (!tag) return { ok: false, ignored: true, tag: '', reason: 'no-tag', detail: 'releases/latest returned no tag' }
  if (!tag.startsWith(TAG_PREFIX)) {
    return { ok: false, ignored: true, tag, reason: 'foreign-tag', detail: `${tag} (not a ${TAG_PREFIX}* tag, ignored)` }
  }
  const version = tag.slice(TAG_PREFIX.length)
  if (!VERSION_PATTERN.test(version)) {
    return { ok: false, ignored: true, tag, reason: 'bad-tag', detail: `${tag} (malformed version, ignored)` }
  }
  return { ok: true, ignored: false, tag, version, detail: tag }
}

/** curl with retries. Failures are returned as reasons, never swallowed. */
async function curl(url, { output = '', maxSize = 256 * 1024, retries = 2 } = {}) {
  const args = [
    '--disable', '--silent', '--show-error', '--fail', '--location', '--max-redirs', '5',
    '--proto', '=https', '--proto-redir', '=https', '--connect-timeout', '8',
    '--max-time', output ? '90' : '20', '--max-filesize', String(maxSize),
    '--user-agent', AGENT,
  ]
  if (output) args.push('--output', output, '--write-out', '%{size_download}')
  let last
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const { stdout } = await run('curl.exe', [...args, url], {
        windowsHide: true, timeout: (output ? 100 : 25) * 1000, maxBuffer: 1024 * 1024,
      })
      if (output) return Number(String(stdout).trim())
      return JSON.parse(String(stdout))
    } catch (error) {
      const status = String(error?.stderr || '').match(/returned error: (\d{3})/)?.[1]
      last = status ? new Error('http-' + status) : new Error('curl exit ' + (error?.code ?? 'unknown'))
      if (attempt < retries) await sleep(350 * (attempt + 1))
    }
  }
  throw last || new Error('curl failed')
}

export async function sha256File(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

function hostOf(url) {
  try {
    return new URL(url).hostname
  } catch {
    return 'unknown'
  }
}

/**
 * Copy every installed entry into .backup/<old-version>/, skipping the backup
 * tree itself. cpSync(root, root/.backup/...) is rejected by Node as "copy to a
 * subdirectory of self", so enumerate the top level instead.
 */
function backupInstall(root, backup) {
  mkdirSync(backup, { recursive: true })
  for (const name of readdirSync(root)) {
    if (name === '.backup' || name.startsWith('.update-') || name === 'style-cache') continue
    const from = join(root, name)
    const to = join(backup, name)
    if (statSync(from).isDirectory()) cpSync(from, to, { recursive: true })
    else copyFileSync(from, to)
  }
}

/** Restore the pre-update state without deleting the backup itself. */
function restoreInstall(root, backup) {
  for (const name of readdirSync(root)) {
    if (name === '.backup') continue
    rmSync(join(root, name), { recursive: true, force: true })
  }
  for (const name of readdirSync(backup)) {
    const from = join(backup, name)
    const to = join(root, name)
    if (statSync(from).isDirectory()) cpSync(from, to, { recursive: true })
    else copyFileSync(from, to)
  }
}

/**
 * Work out where the packed files actually live at runtime.
 *
 * Source tree: scriptDir = hosts/workbuddy/extension -> pack root is its parent.
 * Installed tree: scriptDir = .../resources/extensions/agent-imagegen, whose
 * parent is the extensions/ container, NOT the install root. A fixed
 * resolve(scriptDir, '..') here used to make updates write the whole pack into
 * the wrong directory.
 */
export function resolveInstallLayout(scriptDir) {
  const base = resolve(scriptDir)
  const override = process.env.ARTCLAWBUDDY_INSTALL_ROOT
    ? resolve(process.env.ARTCLAWBUDDY_INSTALL_ROOT)
    : ''
  const candidates = override ? [override, join(override, 'extension')] : [base, join(base, 'extension')]
  let extensionRoot = ''
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'extension.json')) &&
        existsSync(join(candidate, 'distribution.json'))) {
      extensionRoot = candidate
      break
    }
  }
  if (!extensionRoot) extensionRoot = override || base
  const parent = resolve(extensionRoot, '..')
  let packRoot = base
  if (existsSync(join(parent, 'package.json'))) packRoot = parent
  else if (existsSync(join(base, 'package.json'))) packRoot = base
  else packRoot = extensionRoot
  let skillRoot = join(packRoot, 'skills', 'agent-imagegen')
  if (!existsSync(skillRoot)) {
    skillRoot = join(homedir(), '.workbuddy', 'skills', 'agent-imagegen')
  }
  return { extensionRoot, packRoot, skillRoot }
}

/**
 * The extension keeps bridge-service.json at its root, while the Skill keeps
 * the same config under assets/extension/. Preserve either location; losing the
 * Skill copy silently breaks the UserPromptSubmit hook's workspace resolution.
 */
const BRIDGE_CONFIG_PATHS = ['bridge-service.json', 'assets/extension/bridge-service.json']

function readBridgeConfig(root) {
  for (const rel of BRIDGE_CONFIG_PATHS) {
    try {
      const file = join(root, ...rel.split('/'))
      if (!existsSync(file)) continue
      const value = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
      if (value && typeof value.workspace === 'string' && value.workspace) {
        return { path: rel, workspace: value.workspace, nodeExe: value.nodeExe || '' }
      }
    } catch {
      /* try the next known location */
    }
  }
  return null
}

function writeBridgeConfig(root, saved) {
  if (!saved || !root) return
  for (const rel of [saved.path, ...BRIDGE_CONFIG_PATHS].filter(Boolean)) {
    try {
      const file = join(root, ...rel.split('/'))
      if (!existsSync(file)) continue
      const current = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
      writeFileSync(file, JSON.stringify({
        ...current,
        workspace: saved.workspace,
        nodeExe: saved.nodeExe || current.nodeExe || '',
      }, null, 2) + '\n', 'utf8')
      return
    } catch {
      /* a local config must never turn a verified update into a failure */
    }
  }
}

function copyTree(from, to) {
  if (!existsSync(from) || !to) return false
  mkdirSync(to, { recursive: true })
  cpSync(from, to, { recursive: true, force: true })
  return true
}

/** Map a verified pack (hosts/workbuddy/) onto the two real install targets. */
export function installPack(packRoot, layout, version) {
  const ext = join(packRoot, 'extension')
  const skill = join(packRoot, 'skills', 'agent-imagegen')
  if (!existsSync(join(ext, 'extension.json'))) throw new Error('pack missing extension/')
  const savedExt = readBridgeConfig(layout.extensionRoot)
  const savedSkill = readBridgeConfig(layout.skillRoot)
  if (!copyTree(ext, layout.extensionRoot)) throw new Error('pack missing extension/')
  if (existsSync(skill)) copyTree(skill, layout.skillRoot)
  // No legacy shim: the only supported install path is install.ps1, which also
  // rewrites the hook. An update can only ever replace files under these two
  // roots; it cannot fix a host-level settings.json pointing at an old path.
  writeBridgeConfig(layout.extensionRoot, savedExt)
  writeBridgeConfig(layout.skillRoot, savedSkill)
  mkdirSync(layout.extensionRoot, { recursive: true })
  writeFileSync(
    join(layout.extensionRoot, 'installed-version.json'),
    JSON.stringify({ version }, null, 2) + '\n',
    'utf8',
  )
}

/**
 * @param {object} options
 *   installRoot  - directory holding the installed extension files
 *   extraRoots   - additional directories backed up / restored with it
 *   version      - currently installed version (fallback)
 *   request      - (url, opts) => JSON | downloaded byte count; injectable
 *   install      - (zipFile, staging, feed) => void; injectable
 */
export function createUpdater({
  installRoot,
  extraRoots = [],
  version = '0.1.0',
  request = curl,
  install = defaultInstall,
} = {}) {
  const root = resolve(installRoot)
  const roots = [root, ...extraRoots.map((r) => resolve(r)).filter((r) => r !== root && existsSync(r))]
  const markerFile = join(root, 'installed-version.json')
  const resultFile = join(root, 'update-result.json')
  const backupRoot = join(root, '.backup')

  function installedVersion() {
    try {
      const v = JSON.parse(readFileSync(markerFile, 'utf8').replace(/^\uFEFF/, '')).version
      if (typeof v === 'string' && VERSION_PATTERN.test(v)) return v
    } catch {
      /* marker missing: fall through */
    }
    for (const name of ['extension.json', 'distribution.json']) {
      try {
        const v = JSON.parse(readFileSync(join(root, name), 'utf8').replace(/^\uFEFF/, '')).version
        if (typeof v === 'string' && VERSION_PATTERN.test(v)) return v
      } catch {
        /* keep looking */
      }
    }
    if (!VERSION_PATTERN.test(version)) throw new Error('invalid installed version')
    return version
  }

  function saveResult(result) {
    const stamped = { ...result, at: new Date().toISOString() }
    try {
      mkdirSync(root, { recursive: true })
      const tmp = resultFile + '.tmp'
      writeFileSync(tmp, JSON.stringify(stamped, null, 2) + '\n', 'utf8')
      renameSync(tmp, resultFile)
    } catch {
      /* a read-only install must not turn a successful update into a failure */
    }
    return stamped
  }

  /** Try every mirror, keep every reason, pick the HIGHEST version. */
  async function discover() {
    const detail = []
    let expected = ''
    let ignored = ''
    try {
      const latest = await request(RELEASE_API)
      const parsed = parseReleaseTag(latest)
      detail.push(`api.github.com: ${parsed.detail}`)
      if (parsed.ok) expected = parsed.version
      else ignored = parsed.tag
    } catch (error) {
      detail.push(`api.github.com: ${String(error?.message || error)}`)
    }
    try {
      const list = await request(RELEASE_LIST_API)
      if (Array.isArray(list)) {
        const own = list
          .filter((r) => r && !r.draft && !r.prerelease && typeof r.tag_name === 'string' && r.tag_name.startsWith(TAG_PREFIX))
          .map((r) => r.tag_name.slice(TAG_PREFIX.length))
          .filter((v) => VERSION_PATTERN.test(v))
          .sort((a, b) => compareVersions(b, a))
        if (own.length) {
          detail.push(`api.github.com/releases: highest ${TAG_PREFIX}${own[0]}`)
          if (compareVersions(own[0], expected || '0.0.0') > 0) expected = own[0]
        }
      }
    } catch (error) {
      detail.push(`api.github.com/releases: ${String(error?.message || error)}`)
    }
    if (!expected) {
      return { ok: false, reason: 'network', ignored, detail: detail.join('\n'), probes: [] }
    }

    const tag = TAG_PREFIX + expected
    const urls = feedSources(tag)
    const probes = []
    for (const url of urls) {
      const host = hostOf(url)
      try {
        const raw = await request(url)
        const feed = validateFeed(raw)
        probes.push({ url, host, feed, detail: `${host}: ${feed.version}` })
      } catch (error) {
        probes.push({ url, host, error: String(error?.message || error), detail: `${host}: ${String(error?.message || error)}` })
      }
    }
    detail.push(...probes.map((p) => p.detail))
    const usable = probes.filter((p) => p.feed)
    if (!usable.length) {
      return { ok: false, reason: 'network', ignored, tag, detail: detail.join('\n'), probes }
    }
    const winner = usable.sort((a, b) => compareVersions(b.feed.version, a.feed.version))[0]
    return {
      ok: true,
      feed: winner.feed,
      tag: TAG_PREFIX + winner.feed.version,
      source: winner.host,
      sourceUrl: winner.url,
      ignored,
      expected,
      probes,
      detail: detail.join('\n'),
    }
  }

  /**
   * Persist every check, not just successful applies. The panel reads this on
   * startup: without a persisted check it can only repeat the last apply's
   * stale "已是最新" forever. `action` lets the UI tell a check from an apply,
   * and `message` keeps a network failure visible after a panel reload.
   */
  async function check() {
    const current = installedVersion()
    const found = await discover()
    const result = found.ok
      ? {
          ok: true,
          action: 'check',
          current,
          latest: found.feed.version,
          newer: compareVersions(found.feed.version, current) > 0,
          url: found.feed.url,
          sources: found.feed.sources,
          notes: found.feed.notes,
          publishedAt: found.feed.publishedAt,
          source: found.source,
          ignored: found.ignored,
          detail: found.detail,
        }
      : { ok: false, action: 'check', current, ...found }
    if (!result.ok) result.message = failureMessage(result)
    return saveResult(result)
  }

  async function apply() {
    const current = installedVersion()
    const found = await discover()
    if (!found.ok) return saveResult({ ok: false, action: 'apply', current, ...found, applied: false })
    const feed = found.feed
    if (compareVersions(feed.version, current) <= 0) {
      return saveResult({ ok: true, action: 'apply', current, latest: feed.version, newer: false, applied: false, detail: found.detail })
    }

    const staging = join(root, '.update-' + Date.now())
    mkdirSync(staging, { recursive: true })
    const attempts = []
    let verified = null
    try {
      for (let i = 0; i < feed.sources.length; i += 1) {
        const url = feed.sources[i]
        const host = hostOf(url)
        const file = join(staging, 'mirror-' + i + '.zip')
        try {
          const reported = await request(url, { output: file, maxSize: feed.size + 1, retries: 2 })
          const size = (await stat(file)).size
          if (reported !== feed.size || size !== feed.size) {
            attempts.push({ host, ok: false, detail: `${host}: checksum (size)` })
            continue
          }
          const digest = await sha256File(file)
          if (digest !== feed.sha256.toLowerCase()) {
            attempts.push({ host, ok: false, detail: `${host}: checksum (sha256)` })
            continue
          }
          attempts.push({ host, ok: true, detail: `${host}: verified ${feed.version}` })
          if (!verified) verified = { file, host }
        } catch (error) {
          attempts.push({ host, ok: false, detail: `${host}: ${String(error?.message || error)}` })
        }
      }
      const detail = attempts.map((a) => a.detail).join('\n') + '\n' + found.detail
      if (!verified) {
        const checksum = attempts.some((a) => a.detail.includes('checksum'))
        return saveResult({
          ok: false, action: 'apply', current, latest: feed.version, applied: false,
          reason: checksum ? 'checksum' : 'network', detail, attempts,
        })
      }

      const backup = join(backupRoot, current)
      if (!existsSync(backup)) {
        roots.forEach((item, index) => backupInstall(item, backup + (index ? `.extra-${index}` : '')))
      }
      try {
        await install(verified.file, staging, feed, root)
        const now = installedVersion()
        if (now !== feed.version) throw new Error('installed version did not change')
      } catch (error) {
        // Roll every install target back to the pre-update state.
        try {
          roots.forEach((item, index) => restoreInstall(item, backup + (index ? `.extra-${index}` : '')))
        } catch (restoreError) {
          return saveResult({
            ok: false, action: 'apply', current: installedVersion(), latest: feed.version, applied: false,
            reason: 'restore', detail: detail + '\nrestore: ' + String(restoreError?.message || restoreError), attempts,
          })
        }
        return saveResult({
          ok: false, action: 'apply', current: installedVersion(), latest: feed.version, applied: false,
          reason: 'install', detail: detail + '\n' + String(error?.message || error), attempts,
        })
      }
      return saveResult({
        ok: true, action: 'apply', current: feed.version, previous: current, latest: feed.version,
        applied: true, newer: true, source: verified.host, backup, detail, attempts,
      })
    } finally {
      try {
        rmSync(staging, { recursive: true, force: true })
      } catch {
        /* staging is disposable */
      }
    }
  }

  return { check, apply, root, resultFile, installedVersion }
}

/** Unpack with Expand-Archive, verify package identity, then overwrite. */
async function defaultInstall(zipFile, staging, feed, target) {
  const dest = join(staging, 'unpacked')
  await run('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-Command', `Expand-Archive -LiteralPath '${zipFile}' -DestinationPath '${dest}' -Force`,
  ], { windowsHide: true, timeout: 180_000 })
  const root = join(dest, 'hosts', 'workbuddy')
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8').replace(/^\uFEFF/, ''))
  if (!PACKAGE_NAMES.includes(pkg.name) || pkg.version !== feed.version) {
    throw new Error('package identity/version mismatch')
  }
  const targetRoot = resolve(target || process.env.ARTCLAWBUDDY_INSTALL_ROOT || '')
  if (!targetRoot || !existsSync(targetRoot)) throw new Error('install root not configured')
  // extension/ and skills/agent-imagegen/ have different destinations; writing
  // the whole pack into one directory used to leave the running extension stale.
  installPack(root, resolveInstallLayout(targetRoot), feed.version)
}

/** UI-facing text. Failures must be visible, never a silent no-op. */
export function failureMessage(result) {
  if (!result || result.ok) return ''
  const map = {
    network: '连不上更新源',
    checksum: '校验不通过（sha256 / 文件大小）',
    install: '安装失败',
    restore: '回滚失败',
  }
  const reason = map[result.reason] || result.reason || '未知原因'
  const first = String(result.detail || '').split('\n').find((line) => /https?|curl|http-/.test(line)) || ''
  return `更新失败 · ${reason}${first ? '：' + first : ''}`
}
