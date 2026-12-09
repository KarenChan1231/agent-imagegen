#!/usr/bin/env node
/**
 * Self-test for agent-imagegen — no browser, no DSH, no network.
 *
 * Everything here runs on a machine that has never seen the platform: the
 * plugin's data directory is redirected to a throw-away folder with no
 * credentials in it, so every bridge call fails immediately with
 * `no-credential`. That is what makes the route assertions deterministic — the
 * response *shapes* are checked, not the platform's answers.
 *
 *   node scripts/selftest.mjs
 *   node scripts/selftest.mjs --verbose
 *
 * Exit code 0 = every check passed.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const verbose = process.argv.includes('--verbose')
// `--strict` turns "the pack is behind the tree" into a failure. Default lets a
// working tree that is mid-release pass, because only release.mjs can fix that.
const STRICT = process.argv.includes('--strict')

// Point the plugin at an empty home BEFORE importing it: no .credentials.yaml
// means no token, which means every mori/artclaw call returns `no-credential`
// instead of opening a socket.
const scratch = mkdtempSync(join(tmpdir(), 'aci-selftest-'))
process.env.DSH_HOME = scratch

const results = []
let failures = 0
let skips = 0
let skipReasonShown = false

// A checkout with no pack next to it is a legitimate state: `git clone` has no
// ../dist. So those checks skip instead of failing — but `--strict` means "this
// is a release", and a release without a pack is a mistake, so there they fail
// with one sentence that names the fix instead of four that repeat it.
const SKIP = Symbol('skip')

// `always` is for checks whose detail is a warning rather than a verdict: a
// silent `ok` there would be the same trap the check exists to catch, because
// `--strict` is run without `--verbose` at exactly the moment the warning
// matters. Such a check returns '' when there is nothing to warn about, so a
// clean run stays quiet.
async function check(name, fn, options = {}) {
  try {
    const detail = await fn()
    if (detail === SKIP) {
      skips += 1
      results.push({ name, ok: true, skipped: true })
      console.log(`skip ${name}${skipReasonShown ? '' : ` — ${NO_PACK}`}`)
      skipReasonShown = true
      return true
    }
    results.push({ name, ok: true })
    const speak = verbose || options.always === true
    console.log(`ok   ${name}${speak && detail ? ` — ${detail}` : ''}`)
    return true
  } catch (cause) {
    failures += 1
    results.push({ name, ok: false })
    const message = cause && cause.message ? cause.message : String(cause)
    console.log(`FAIL ${name}\n       ${message}`)
    return false
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

/** Keep a failed assertion readable: comparing two 120 KB files must not print both. */
function short(value, limit = 160) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (text === undefined) return String(value)
  return text.length > limit ? `${text.slice(0, limit)}… (${text.length} chars)` : text
}

function asText(value) {
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function assertEqual(actual, expected, what) {
  if (asText(actual) === asText(expected)) return
  throw new Error(`${what}: expected ${short(expected)}, got ${short(actual)}`)
}

function readJson(file) {
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  try {
    return JSON.parse(text)
  } catch (cause) {
    throw new Error(`${file}: ${cause.message}`)
  }
}

const pkg = readJson(join(root, 'package.json'))
const mod = await import('../index.js')
const __test = mod.__test ?? {}
const { canvasCandidates, youngCanvasIds, tailNewest, isAttachmentObject, normalize, promptText, cmpVersion, unzipTo, DEFAULTS } = mod.__test ?? {}
const { readState, writeState, settingsOf } = mod.__test ?? {}

// ---------------------------------------------------------------------------
// 1. syntax
//
// `node --check` is the only thing that catches a backtick inside a CSS comment
// (it truncates the template literal) or a stray bracket in a 3,400-line client
// half. Two green checks are the floor for every release.
// ---------------------------------------------------------------------------
for (const file of ['index.js', 'client.js']) {
  await check(`syntax: ${file}`, () => {
    // A confined sandbox can refuse piped stdio (EPERM), in which case the child
    // never starts and `stderr` is null — retry handing our own stdio to it so
    // the check still proves something on such a machine.
    let run = spawnSync(process.execPath, ['--check', join(root, file)], { encoding: 'utf8' })
    if (run.error) run = spawnSync(process.execPath, ['--check', join(root, file)], { stdio: 'inherit' })
    const why = (run.stderr || run.stdout || (run.error ? run.error.message : '')).trim()
    assert(run.status === 0, why || `node --check exited ${run.status}`)
    return `${statSync(join(root, file)).size} bytes`
  })
}

// ---------------------------------------------------------------------------
// 2. package.json / release metadata
//
// The update mechanism trusts these fields: a wrong `exports` path or a missing
// `dsh.client` block installs a plugin that never loads a panel.
// ---------------------------------------------------------------------------
await check('package.json: identity and exports', () => {
  assertEqual(pkg.name, '@local/agent-imagegen', 'name')
  assert(/^\d+\.\d+\.\d+/.test(pkg.version), `version is not semver: ${pkg.version}`)
  assertEqual(pkg.type, 'module', 'type')
  assertEqual(pkg.exports?.['.'], './index.js', 'exports["."]')
  assertEqual(pkg.exports?.['./client'], './client.js', 'exports["./client"]')
  return pkg.version
})

await check('package.json: dsh bundle and client', () => {
  assertEqual(pkg.dsh?.bundle?.patch, './cordis.patch.yml', 'dsh.bundle.patch')
  assertEqual(pkg.dsh?.client?.platform, 'web', 'dsh.client.platform')
  assert(existsSync(join(root, 'cordis.patch.yml')), 'cordis.patch.yml is missing')
  assert(existsSync(join(root, 'icon.svg')), 'icon.svg is missing')
  assert(existsSync(join(root, 'locale', 'zh.json')), 'locale/zh.json is missing')
  assert(existsSync(join(root, 'locale', 'en.json')), 'locale/en.json is missing')
  return 'patch, icon, locales'
})

await check('latest.json agrees with package.json', () => {
  const latest = readJson(join(root, 'latest.json'))
  const version = String(latest.version || '')
  assert(/^\d+\.\d+\.\d+/.test(version), `latest.json version is not semver: ${version}`)
  assert(/^https?:\/\//.test(String(latest.url || '')), 'latest.json url is not absolute')
  assert(/^[0-9a-f]{64}$/.test(String(latest.sha256 || '')), 'latest.json sha256 is not 64 hex chars')
  assert(
    version === pkg.version,
    `latest.json says ${version} but package.json says ${pkg.version} — run: node scripts/release.mjs ${pkg.version}`,
  )
  return `v${version}`
})

await check('feed: the first source is the release asset and names this version', () => {
  const latest = readJson(join(root, 'latest.json'))
  const version = String(latest.version || '')
  const slug = String(pkg.repository?.url || '')
    .replace(/^git\+/, '')
    .replace(/^https:\/\/github\.com\//, '')
    .replace(/\.git$/, '')
  // Without a proxy only the GitHub release asset answers: jsDelivr 301s .zip to raw
  // on every request and raw itself is unreachable. So the first source is the
  // release asset - which only exists if the zip is uploaded as a release asset.
  // Hand-editing latest.json is how this drifts, hence the check.
  //
  // Whichever host comes first, the URL is pinned to the *tag* (@v<version>), never
  // a branch: a branch ref is cached, and a snapshot taken before the release does
  // not contain this zip at all.
  const want = `https://github.com/${slug}/releases/download/v${version}/agent-imagegen-${version}.zip`
  const sources = Array.isArray(latest.sources) ? latest.sources.map((url) => String(url)) : []
  assert(
    sources.length >= 3,
    `latest.json lists ${sources.length} source(s) - one blocked CDN is not a mirror, so the feed carries the release asset, jsDelivr and raw`,
  )
  // Measured, not preferred: without a proxy the release asset answers 200 and both
  // other mirrors are dead. Someone "tidying" jsDelivr back to the front would make
  // every update start by failing, so the shape is pinned here.
  assert(
    /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/v/.test(sources[0] || ''),
    `first source is ${sources[0] || '(empty)'} - it must be the GitHub release asset (/releases/download/v.../), the only mirror that works without a proxy`,
  )
  assert(
    sources[0] === want,
    `first source is ${sources[0] || '(empty)'} - expected ${want} (run node scripts/release.mjs)`,
  )
  assert(
    String(latest.url || '') === want,
    // Older clients read only `url`, so the two must not drift apart.
    `latest.json url is ${String(latest.url || '') || '(empty)'} - keep it equal to the first source for older clients`,
  )
  const nameless = sources.filter((url) => !url.includes(version))
  assert(nameless.length === 0, `source(s) do not name ${version}: ${nameless.join(', ')}`)
  const hosts = sources.map((url) => {
    try {
      return new URL(url).host
    } catch {
      return `invalid:${url}`
    }
  })
  assert(new Set(hosts).size === hosts.length, `two sources share a host, so one of them is not a mirror: ${hosts.join(', ')}`)
  return `${sources.length} sources, release asset first`
})

// jsDelivr does not cache .zip files: it answers 301 to raw on every request, so
// "warm the CDN" was never true and the order above is what makes an update work.
await check('feed: jsDelivr is a fallback, never the first source', () => {
  const src = readFileSync(join(root, 'scripts', 'release.mjs'), 'utf8')
  const at = src.indexOf('const packSources = [')
  assert(at >= 0, 'release.mjs no longer declares packSources')
  const block = src.slice(at, src.indexOf(']', at))
  const order = block.match(/https:\/\/[^`'"]+/g) || []
  assert(order.length >= 2, `packSources lists ${order.length} literal mirror(s) - the jsDelivr one is built from jsdelivrTag`)
  assert(
    order[0].includes('/releases/download/'),
    `packSources puts ${order[0]} first - the release asset must come first, jsDelivr 301s .zip on every request`,
  )
  // The jsDelivr entry is written as `${jsdelivrTag}/releases/...`, so it carries no
  // literal host - checking for the constant is what actually catches a deletion.
  assert(
    block.includes('jsdelivrTag'),
    'packSources dropped the jsDelivr mirror entirely - keep it as a fallback',
)
  return 'release asset > jsDelivr > raw'
})

// The mirror list is a fallback chain - release asset first, then jsDelivr, then
// raw - so the reader keeps the given order and only drops duplicates. Sorting it
// by preference instead would silently undo the measurement the order encodes.
// Reproducible builds are not a nicety. release.mjs writes the sha256 of the pack it
// just built into latest.json, so a pack whose bytes drift between runs makes the feed
// describe one file while the release asset is another - and every update then fails its
// sha check with nothing in the UI to explain why.
await check('pack: two builds of the same tree produce the same zip', () => {
  const release = join(root, 'scripts', 'release.mjs')
  const outA = join(tmpdir(), `aci-pack-a-${process.pid}.zip`)
  const outB = join(tmpdir(), `aci-pack-b-${process.pid}.zip`)
  const build = (out) => {
    const result = spawnSync(process.execPath, [release, '--pack-only', out], { stdio: 'ignore' })
    if (result.error) throw new Error(`could not run release.mjs: ${result.error.message}`)
    if (result.status !== 0) throw new Error(`release.mjs --pack-only exited ${result.status}`)
    return readFileSync(out)
  }
  try {
    const first = build(outA)
    const second = build(outB)
    assert(first.length === second.length, `two builds differ in size: ${first.length} vs ${second.length} B`)
    const shaFirst = createHash('sha256').update(first).digest('hex')
    const shaSecond = createHash('sha256').update(second).digest('hex')
    assert(
      shaFirst === shaSecond,
      `two builds differ (${shaFirst.slice(0, 12)}… vs ${shaSecond.slice(0, 12)}…) - the zip carries a file timestamp or an unstable entry order`,
    )
    return `${shaFirst.slice(0, 12)}… twice, ${first.length} B`
  } finally {
    for (const file of [outA, outB]) {
      try {
        rmSync(file, { force: true })
      } catch {
        /* a leftover temp pack is not worth failing a check over */
      }
    }
  }
})

await check('feed: the mirror list is read in order and de-duplicated', () => {
  const read = __test.updateSources
  assert(typeof read === 'function', 'index.js no longer exports updateSources through __test')
  assertEqual(
    read({ sources: ['https://a/x.zip', 'https://b/x.zip', 'https://a/x.zip'], url: 'https://c/x.zip' }),
    ['https://a/x.zip', 'https://b/x.zip', 'https://c/x.zip'],
    'sources first, then url, duplicates dropped',
  )
  assertEqual(read({ url: 'https://c/x.zip' }), ['https://c/x.zip'], 'a feed with only url still works')
  assertEqual(read({}), [], 'neither url nor sources means no attempt at all')
  assertEqual(read({ sources: ['   ', 42], url: '  ' }), [], 'blank and non-string entries are dropped')
  return 'sources then url, deduped'
})


// Discovery has two stages and the order is the whole fix: api.github.com says
// which release exists (jsDelivr's @latest can lag a release by hours and told a
// user "up to date" while 0.12.7 was out), then that tag's own latest.json on the
// immutable @v<tag> path carries the sha256 and the zip mirrors.
await check('feed: discovery asks the release API first, then the immutable tag path', () => {
  const src = readFileSync(join(root, 'index.js'), 'utf8')
  const body = src.slice(src.indexOf('async function fetchFeed'), src.indexOf('function sha256'))
  assert(body !== '', 'index.js no longer declares fetchFeed')
  const apiAt = body.search(/timedJson\(\s*GITHUB_API/)
  const listAt = body.indexOf('for (const feedUrl of UPDATE_FEEDS)')
  assert(apiAt >= 0, 'fetchFeed no longer asks GITHUB_API — @latest alone reports a stale version as "up to date"')
  assert(listAt >= 0, 'fetchFeed no longer walks UPDATE_FEEDS as a fallback')
  assert(apiAt < listAt, 'the release API must be asked before the mirror list; a cached mirror is the slow answer')

  const tag = __test.tagFeedUrl
  assert(typeof tag === 'function', 'index.js no longer exports tagFeedUrl through __test')
  assertEqual(tag('v0.12.7'), 'https://cdn.jsdelivr.net/gh/KarenChan1231/agent-imagegen@v0.12.7/latest.json', 'the tag path is built from the API tag')
  assertEqual(tag(' v9.9.9 '), 'https://cdn.jsdelivr.net/gh/KarenChan1231/agent-imagegen@v9.9.9/latest.json', 'stray whitespace in tag_name is trimmed')
  assert(
    String(__test.GITHUB_API || '').endsWith('/releases/latest'),
    `GITHUB_API is ${__test.GITHUB_API} — it must be the releases/latest endpoint that carries tag_name`,
  )
  return 'api.github.com → @v<tag>, mirrors last'
})

// "First mirror that answers wins" was the second half of the same bug: a stale
// cache answering 200 outranked a fresher source behind it. The rule is now the
// highest version, and a tie keeps the earlier source so the reported source is
// stable. The route-level proof lives next to the other route checks, where the
// stub can fake every host at once.
await check('feed: the newest answer wins, not the first one', () => {
  const newest = __test.newestFeed
  assert(typeof newest === 'function', 'index.js no longer exports newestFeed through __test')
  assertEqual(
    newest([
      { feed: { version: '0.12.1' }, source: 'cdn@latest' },
      { feed: { version: '0.12.7' }, source: 'cdn@v0.12.7' },
    ]).source,
    'cdn@v0.12.7',
    'the later, newer answer must win',
  )
  assertEqual(
    newest([
      { feed: { version: '0.12.7' }, source: 'first' },
      { feed: { version: '0.12.7' }, source: 'second' },
    ]).source,
    'first',
    'a tie keeps the earlier source, so the reported source is stable',
  )
  assertEqual(newest([]), null, 'no answers means no winner')
  assertEqual(newest([{ feed: null }, { feed: { version: 7 } }]), null, 'junk entries are ignored, not trusted')
  return 'newest wins, ties keep the earlier source'
})

// `/releases/latest` is publish-ordered, so as soon as the Codex or WorkBuddy
// line ships, it answers with *their* tag and stage 2 has nothing to ask. The
// list endpoint is the way back; if it is missing, a new DSH release shows up as
// "no update" and nothing on screen says why.
await check('feed: another line’s release does not leave the DSH stage dark', () => {
  const src = readFileSync(join(root, 'index.js'), 'utf8')
  const body = src.slice(src.indexOf('async function fetchFeed'), src.indexOf('function sha256'))
  assert(body !== '', 'index.js no longer declares fetchFeed')
  const listAt = body.indexOf('GITHUB_API_LIST')
  const stage2At = body.indexOf('for (const url of tagFeedUrls(')
  assert(listAt >= 0, 'fetchFeed no longer consults GITHUB_API_LIST — a Codex/WorkBuddy release hides the DSH one')
  assert(stage2At >= 0, 'fetchFeed no longer asks the tag feed')
  assert(listAt < stage2At, 'the list lookup has to run before the tag stage, or the tag is already empty')
  assert(
    String(__test.GITHUB_API_LIST || '').endsWith('/releases?per_page=100'),
    `GITHUB_API_LIST is ${__test.GITHUB_API_LIST} — it must be the list endpoint that carries every tag`,
  )
  return 'latest → list → tag feed'
})

// The same trap as "first mirror wins": the list is publish-ordered, so the first
// usable row is the newest *release*, not the newest *DSH* version. Host tags are
// filtered by shape, so a new host line needs no code change here.
await check('feed: the list picker takes the highest DSH tag and ignores host tags', () => {
  const pick = __test.pickDshTag
  assert(typeof pick === 'function', 'index.js no longer exports pickDshTag through __test')
  assertEqual(
    pick([{ tag_name: 'codex-v0.7.3' }, { tag_name: 'v0.13.2' }, { tag_name: 'v0.13.4' }]),
    'v0.13.4',
    'the highest DSH tag must win, not the newest release',
  )
  assertEqual(pick([{ tag_name: 'workbuddy-v0.1.0' }, { tag_name: 'codex-v0.7.3' }]), '', 'no DSH tag means no tag')
  assertEqual(pick([{ tag_name: ' v0.9.10 ' }, { tag_name: 'v0.9.9' }]), 'v0.9.10', 'numeric compare, not string compare')
  assertEqual(pick([]), '', 'an empty page is not an error')
  assertEqual(pick(null), '', 'a malformed answer is not an error')
  return 'highest vX.Y.Z, host tags ignored'
})

// The fallback list is still the last line of defence, so it must keep more than
// one mirror — and @latest in front of @main, because a branch ref is cached for
// ~12 h and reports an older version than the tag alias.
await check('feed: the fallback mirror list keeps @latest before a branch', () => {
  const src = readFileSync(join(root, 'index.js'), 'utf8')
  const start = src.indexOf('const UPDATE_FEEDS = [')
  assert(start >= 0, 'index.js no longer declares UPDATE_FEEDS')
  const end = src.indexOf(']', start)
  const block = src.slice(start, end)
  const first = (block.match(/https:\/\/[^`'"]+/) || [''])[0]
  assert(first !== '', 'UPDATE_FEEDS is empty')
  assert(
    first.includes('@latest/'),
    `first fallback is ${first} — it must be the @latest tag, not a branch (a branch is cached for ~12 h and reports a stale version)`,
  )
  const mirrors = block.match(/https:\/\/[^`'"]+/g) || []
  assert(mirrors.length >= 2, `only ${mirrors.length} mirror(s): a dead or stale CDN must have a fallback`)
  return `${mirrors.length} fallback mirrors, @latest first`
})

// The plugin detail page does not look for docs/DETAIL.md on its own: the host
// reads meta.detail out of locale/<lang>.json and loads exactly that path, saying
// "the declared detail document is invalid" when it is missing. This shipped once
// pointing at detail/DETAIL.en.md — a directory that never existed — and no check
// noticed, because everything we asserted was "the file is there", never "the host
// would find it". So: every locale must declare a path, and that path must exist.
await check('locale: every locale declares a detail document that exists', () => {
  const localeDir = join(root, 'locale')
  const names = readdirSync(localeDir).filter((name) => name.endsWith('.json')).sort()
  assert(names.length > 0, 'locale/ holds no .json files')
  const seen = []
  for (const name of names) {
    const lang = name.replace(/\.json$/, '')
    const meta = readJson(join(localeDir, name)).meta || {}
    const detail = String(meta.detail || '')
    assert(detail !== '', `locale/${name} declares no meta.detail — the host would show no detail page`)
    assert(
      existsSync(join(root, detail)),
      `locale/${name} points at ${detail}, which does not exist — the host reports "invalid detail document"`,
    )
    // The host's convention: English is the bare default, every other language
    // carries its tag, so a language file can never silently serve English.
    const want = lang === 'en' ? 'docs/DETAIL.md' : `docs/DETAIL.${lang}.md`
    assert(
      detail === want,
      `locale/${name} declares ${detail} — expected ${want} (DETAIL.md is the English default, other languages are DETAIL.<lang>.md)`,
    )
    seen.push(`${lang}→${detail}`)
  }
  return seen.join(', ')
})

// The two detail documents must not be the same document: DETAIL.md once held the
// Chinese body under the English filename. Ratio, not a hard zero — the English
// page is allowed to quote Chinese UI strings.
await check('docs: DETAIL.md is the English default, DETAIL.zh.md the Chinese one', () => {
  const cjk = (text) => (text.match(/[\u3400-\u9FFF\u3000-\u303F\uFF00-\uFFEF]/g) || []).length
  const share = (text) => cjk(text) / Math.max(1, text.length)
  const en = readFileSync(join(root, 'docs', 'DETAIL.md'), 'utf8')
  const zh = readFileSync(join(root, 'docs', 'DETAIL.zh.md'), 'utf8')
  assert(
    share(en) < 0.05,
    `docs/DETAIL.md is ${(share(en) * 100).toFixed(1)}% CJK — it is the English default, the Chinese body belongs in DETAIL.zh.md`,
  )
  assert(
    share(zh) > 0.2,
    `docs/DETAIL.zh.md is only ${(share(zh) * 100).toFixed(1)}% CJK — the Chinese body is not there`,
  )
  return `default ${(share(en) * 100).toFixed(1)}% CJK, zh ${(share(zh) * 100).toFixed(1)}%`
})

// ---------------------------------------------------------------------------
// 3. the real zip
//
// The updater ships a zip and the client half is fetched out of it, so the
// archive itself is the artifact under test. Built from ../dist, unpacked with
// the plugin's own reader — the same code /update/apply runs.
// ---------------------------------------------------------------------------
const distDir = resolve(root, '..', 'dist')
// Two copies exist and they are not the same thing: ../dist is the local archive,
// releases/ is the one git carries and jsDelivr serves. Either can be clobbered on
// its own (a concurrent build truncates the dist copy first, then writes), so the
// checks below look at whatever is there and say so when the two disagree.
const PACK_NAME = /^agent-imagegen-(\d+)\.(\d+)\.(\d+)\.zip$/
function packsIn(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .map((name) => ({ name, at: join(dir, name), match: PACK_NAME.exec(name) }))
    .filter((row) => row.match)
    .map((row) => ({ ...row, v: row.match.slice(1).map(Number), size: statSync(row.at).size }))
}
const distPacks = packsIn(distDir)
const committedPacks = packsIn(join(root, 'releases'))
const allPacks = [...distPacks, ...committedPacks]
const newest = allPacks.length
  ? allPacks.reduce((best, row) => (row.v[0] - best.v[0] || row.v[1] - best.v[1] || row.v[2] - best.v[2]) > 0 ? row : best)
  : null
// Same version in both places: prefer the copy that has bytes, so one truncated
// file does not make five unrelated checks fail.
const zipPath = newest
  ? (() => {
      const sameVersion = allPacks.filter((row) => row.v.join('.') === newest.v.join('.'))
      const usable = sameVersion.filter((row) => row.size > 0)
      return (usable[0] || sameVersion[0]).at
    })()
  : ''

const NO_PACK = 'no agent-imagegen-x.y.z.zip in ' + distDir + " or " + join(root, 'releases') + ' — build one with node scripts/release.mjs <version>'

// The two copies of one version must be the same file. A truncated dist (a build
// killed mid-write, or two builds racing on one machine) is invisible until
// somebody ships the wrong bytes.
await check('pack: the dist copy and the committed copy agree', () => {
  const byVersion = new Map()
  for (const row of allPacks) {
    const key = row.v.join('.')
    byVersion.set(key, [...(byVersion.get(key) || []), row])
  }
  const shipped = new Set(newest ? [newest.v.join('.')] : [])
  const shared = [...byVersion.entries()].filter(([version, rows]) => rows.length > 1 && shipped.has(version))
  if (shared.length === 0) return SKIP
  // Older packs predate the deterministic packer (they carry file mtimes), so only the
  // version in flight is comparable — comparing a v0.12.6 pair would always differ.
  const problems = []
  for (const [version, rows] of shared) {
    const sizes = new Set(rows.map((row) => row.size))
    if (sizes.size > 1) {
      const listed = rows.map((row) => row.name + ' ' + row.size + ' B').join(' vs ')
      problems.push('v' + version + ': ' + listed)
      continue
    }
    const first = readFileSync(rows[0].at)
    for (const row of rows.slice(1)) {
      if (!first.equals(readFileSync(row.at))) {
        problems.push('v' + version + ': ' + rows[0].name + ' and ' + row.name + ' have the same size but different bytes')
      }
    }
  }
  assert(problems.length === 0, 'the two copies of one pack disagree — ' + problems.join('; '))
  return shared.length + ' version(s) present in both places, identical'
})

// Called first by every pack check. Without a pack this is a skip; under
// `--strict` it is one failure carrying the reason and the fix, because a
// release is exactly when a missing pack must not pass quietly. Only the first
// pack check reports it: the run is already red, and four copies of the same
// sentence would just bury it.
let packStrictReported = false
function skipPack() {
  if (STRICT && !packStrictReported) {
    packStrictReported = true
    skipReasonShown = true
    assert(false, `${NO_PACK} (--strict means "this is a release")`)
  }
  return SKIP
}

await check('dist: a release zip exists', () => {
  if (zipPath === '') return skipPack()
  return `${zipPath.split(/[\\/]/).pop()} (${statSync(zipPath).size} bytes)`
})

let zipEntries = []
await check('zip: unpacks with the plugin reader', () => {
  if (zipPath === '') return skipPack()
  assert(typeof unzipTo === 'function', 'index.js no longer exports unzipTo through __test')
  const out = join(scratch, 'unzipped')
  zipEntries = unzipTo(readFileSync(zipPath), out)
  const need = [
    'index.js',
    'client.js',
    'package.json',
    'cordis.patch.yml',
    'icon.svg',
    'locale/zh.json',
    'locale/en.json',
    // DSH reads a single docs/DETAIL.md for the plugin detail page; without it
    // the page says the declared detail file is invalid.
    'docs/DETAIL.md',
    'docs/DETAIL.zh.md',
  ]
  for (const rel of need) assert(existsSync(join(out, rel)), `zip is missing ${rel}`)
  // …and the path each locale *declares* must exist inside the pack, which is the
  // half this project shipped wrong once: the files were there, the declaration
  // pointed somewhere else, and the detail page said "invalid".
  for (const name of readdirSync(join(out, 'locale'))) {
    if (!name.endsWith('.json')) continue
    const detail = String((readJson(join(out, 'locale', name)).meta || {}).detail || '')
    assert(detail !== '', `packed locale/${name} declares no meta.detail`)
    assert(
      existsSync(join(out, detail)),
      `packed locale/${name} declares ${detail}, which the pack does not contain`,
    )
  }
  return `${need.length} entries, inner version ${readJson(join(out, 'package.json')).version}`
})

// releases/ holds the published packs, one per version. Packing it into the pack
// would double the download every release and nest old versions inside new ones.
await check('zip: carries no published packs', () => {
  if (zipPath === '') return skipPack()
  const nested = zipEntries.filter((name) => name === 'releases' || name.startsWith('releases/'))
  assert(
    nested.length === 0,
    `zip carries releases/ (${nested.length} entries) — pack the files, never the pack folder`,
  )
  return `${zipEntries.length} entries, no releases/`
})

// The documents the pack carries. These are compared separately from the code
// because they drift on purpose: a doc fix is committed and pushed on its own,
// long before the next pack. So doc drift is reported but never fatal — not
// even under `--strict`, which exists to stop a *shipping* mistake.
await check('zip: the shipped documents are not older than the tree', () => {
  if (zipPath === '') return skipPack()
  const out = join(scratch, 'unzipped')
  const docs = ['README.md', 'AGENTS.md', 'KNOWN-LIMITATIONS.md', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'locale/en.json', 'locale/zh.json']
  const behind = []
  for (const file of docs) {
    let packed
    try {
      packed = readFileSync(join(out, file), 'utf8')
    } catch {
      behind.push(`${file} (absent)`)
      continue
    }
    if (packed !== readFileSync(join(root, file), 'utf8')) behind.push(file)
  }
  if (behind.length === 0) return verbose ? `${docs.length} documents agree` : ''
  return `behind the tree: ${behind.join(', ')} — ships with the next release`
}, { always: true })

await check('zip: matches the working tree', () => {
  if (zipPath === '') return skipPack()
  const out = join(scratch, 'unzipped')
  const inner = readJson(join(out, 'package.json'))
  // Mid-release the tree is ahead of the last pack (a version bump lands first,
  // the pack comes last), so drift is reported rather than fatal. `--strict` is
  // for the moment the pack already exists and must not drift.
  let drift = ''
  if (inner.version !== pkg.version) drift = `v${inner.version} vs tree v${pkg.version}`
  else {
    for (const file of ['index.js', 'client.js']) {
      const packed = readFileSync(join(out, file), 'utf8')
      const local = readFileSync(join(root, file), 'utf8')
      if (packed !== local) {
        drift = `${file} differs (${packed.length} vs ${local.length} chars)`
        break
      }
    }
  }
  if (drift === '') return `v${inner.version} is current`
  if (STRICT) throw new Error(`zip is stale: ${drift} — run node scripts/release.mjs`)
  return `stale: ${drift} — repack with release.mjs`
})

// ---------------------------------------------------------------------------
// 4. pure decisions
//
// The "漏图" bug lived in exactly these functions, and they are pure — so they
// are asserted directly instead of being inferred from a route's side effects.
// ---------------------------------------------------------------------------
await check('canvasCandidates: agent board first, account default last', () => {
  assert(typeof canvasCandidates === 'function', 'canvasCandidates is not exported')
  const order = canvasCandidates(
    { agentCanvasId: 'agent-1', canvasId: 'pinned-1', toolPlan: { canvasId: 'plan-1' } },
    ['pinned-1', 'body-1'],
    'default-1',
  )
  assertEqual(order, ['agent-1', 'plan-1', 'pinned-1'], 'priority order')
  assertEqual(canvasCandidates({}, [], 'default-1'), ['default-1'], 'falls back to the account default')
  assertEqual(canvasCandidates({}, [], ''), [], 'no candidate at all')
  assertEqual(canvasCandidates({ agentCanvasId: 'a', canvasId: 'b' }, ['c', 'd', 'e'], 'f').length, 3, 'capped at 3')
  assertEqual(
    canvasCandidates({ agentCanvasId: 'x'.repeat(200), canvasId: '  ok  ' }, [null, 7, ''], ''),
    ['ok'],
    'over-long ids and non-strings dropped, whitespace trimmed',
  )
  return order.join(' > ')
})

await check('youngCanvasIds: only recently created boards', () => {
  assert(typeof youngCanvasIds === 'function', 'youngCanvasIds is not exported')
  const now = Date.parse('2026-01-02T12:00:00.000Z')
  const ids = youngCanvasIds({
    ok: true,
    canvases: [
      { id: 'new', created: '2026-01-02T11:50:00.000Z' },
      { id: 'old', created: '2025-06-01T00:00:00.000Z' },
      { id: 'unknown', created: '' },
      // The platform has answered with epoch milliseconds too, so both shapes
      // must land on the same answer.
      { id: 'epoch-new', created: now - 5 * 60_000 },
      { id: 'epoch-old', created: now - 400 * 24 * 60 * 60_000 },
      // A clock that runs backwards must not turn next year into "young".
      { id: 'future', created: now + 400 * 24 * 60 * 60_000 },
    ],
  }, now)
  assert(ids.has('new'), 'a board created ten minutes ago counts as young')
  assert(!ids.has('old'), 'a board from last year does not')
  assert(!ids.has('unknown'), 'a board with no createdAt does not')
  assert(ids.has('epoch-new'), 'an epoch-millisecond createdAt counts as young')
  assert(!ids.has('epoch-old'), 'an old epoch-millisecond createdAt does not')
  assert(!ids.has('future'), 'a board from the future is not young')
  assertEqual(youngCanvasIds({ ok: false, reason: 'no-credential' }, now).size, 0, 'a failed listing yields none')
  return '2 of 6 young'
})

// `mori_list_assets` answers in append order, so the *last* entry is the newest
// picture and the one a user editing something wants first. Ten keeps a long
// board scannable without hiding the run they just made.
await check('tailNewest: newest first, capped, platform order kept when short', () => {
  assert(typeof tailNewest === 'function', 'tailNewest is not exported')
  const rows = Array.from({ length: 12 }, (_, index) => ({ id: 'a' + (index + 1) }))
  const capped = tailNewest(rows, 10)
  assertEqual(capped.rows.length, 10, 'ten at most')
  assertEqual(capped.rows[0].id, 'a12', 'the last appended asset comes first')
  assertEqual(capped.rows[9].id, 'a3', 'and the list stops ten back')
  assertEqual(capped.truncated, true, 'a shortened list says so')
  const short = tailNewest(rows.slice(0, 3), 10)
  assertEqual(short.rows.map((row) => row.id).join(','), 'a1,a2,a3', 'under the cap nothing is reordered')
  assertEqual(short.truncated, false, 'and nothing is claimed to be cut')
  assertEqual(tailNewest(rows, 0).rows.length, 12, 'no limit means everything, in platform order')
  assertEqual(tailNewest(null, 10).rows.length, 0, 'a junk list is empty, not a throw')
  return '12 → newest 10, short lists untouched'
})

await check('normalize: agentCanvasId is sanitised, never invented', () => {
  assert(typeof normalize === 'function', 'normalize is not exported')
  const base = normalize({}, DEFAULTS)
  assertEqual(base.agentCanvasId, '', 'default is empty')
  assertEqual(normalize({ agentCanvasId: '  canvas-7  ' }, base).agentCanvasId, 'canvas-7', 'trimmed')
  assertEqual(normalize({ agentCanvasId: 'x'.repeat(200) }, base).agentCanvasId, '', 'over-long dropped')
  assertEqual(normalize({ agentCanvasId: 42 }, base).agentCanvasId, '', 'non-string dropped')
  assertEqual(
    normalize({ canvasId: 'pinned' }, normalize({ agentCanvasId: 'agent' }, base)).agentCanvasId,
    'agent',
    'pinning another board does not forget the agent board',
  )
  return 'ok'
})

await check('normalize: toolPlan keeps the canvas it will draw on', () => {
  const base = normalize({}, DEFAULTS)
  const plan = normalize({
    toolPlan: { toolId: 't1', title: 'T', preparationId: 'p1', canvasId: ' c9 ', totalPoints: 12, at: 5 },
  }, base)
  assertEqual(plan.toolPlan.canvasId, 'c9', 'plan canvasId')
  assertEqual(plan.toolPlan.preparationId, 'p1', 'plan preparationId')
  assertEqual(normalize({ toolPlan: { title: 'no ids' } }, base).toolPlan, null, 'an unusable plan is dropped')
  return plan.toolPlan.canvasId
})

await check('normalize: sessions stay isolated', () => {
  const one = normalize({}, DEFAULTS)
  const state = {
    ...one,
    sessions: {
      's-a': normalize({ platform: 'mori', canvasId: 'a-canvas' }, one),
      's-b': normalize({ platform: 'artclaw' }, one),
    },
  }
  assertEqual(state.sessions['s-a'].platform, 'mori', 'session a platform')
  assertEqual(state.sessions['s-b'].platform, 'artclaw', 'session b platform')
  assertEqual(state.sessions['s-b'].canvasId, '', 'session b has no canvas')
  assertEqual(state.platform, 'artclaw', 'global default untouched')
  return '2 sessions'
})

await check('state: a disk round-trip keeps every conversation override', () => {
  // The bug this guards: readState() passed the parsed file to normalize() as a
  // *patch*, and normalize only honours `sessions: null` — so one /set in any
  // conversation (or one /sync bookmark) wiped the switch, the board and the
  // tool plan of every other conversation.
  assert(typeof readState === 'function', 'readState is not exported through __test')
  const base = normalize({}, DEFAULTS)
  const first = settingsOf(
    { ...base, sessions: { 's-1': normalize({ platform: 'mori', policy: 'manual', canvasId: 'board-1' }, base) } },
    's-1',
  )
  assertEqual(first.canvasId, 'board-1', 'the session starts with its own board')
  const stored = { ...base, sessions: { 's-1': { ...first, at: Date.now() } } }
  writeState(stored)
  const back = readState()
  assertEqual(Object.keys(back.sessions ?? {}), ['s-1'], 'the session survived the read')
  assertEqual(settingsOf(back, 's-1').policy, 'manual', 'the switch survived the read')
  assertEqual(settingsOf(back, 's-1').canvasId, 'board-1', 'the board survived the read')
  rmSync(join(scratch, 'agent-imagegen', 'state.json'), { force: true })
  return '1 session'
})

await check('promptText: silent when off, names the pinned canvas when on', () => {
  assert(typeof promptText === 'function', 'promptText is not exported')
  assertEqual(promptText(normalize({ policy: 'off' }, DEFAULTS), { artclaw: true, mori: true }), '', 'policy off')
  const mori = normalize({ policy: 'manual', platform: 'mori', canvasId: 'canvas-42' }, DEFAULTS)
  const text = promptText(mori, { artclaw: true, mori: true })
  assert(text.includes('canvas-42'), 'the pinned canvas id must appear in the prompt')
  assert(text.length > 200, `prompt body looks empty (${text.length} chars)`)
  return `${text.length} chars`
})

await check('cmpVersion: orders dotted versions', () => {
  assert(cmpVersion('0.10.0', '0.9.0') === 1, '0.10.0 > 0.9.0')
  assert(cmpVersion('0.10.0', '0.10.0') === 0, 'equal')
  assert(cmpVersion('0.9.1', '0.10.0') === -1, '0.9.1 < 0.10.0')
  return 'ok'
})

// ---------------------------------------------------------------------------
// 5. routes on a stub cordis ctx
//
// The Host half is an HTTP handler and the panel is its only client. Driving the
// real handler catches what `node --check` cannot: a 500 from a bad state read,
// an envelope missing `ok`, a body that is not JSON.
// ---------------------------------------------------------------------------
const routes = []
const sections = []
const handlers = {}
const tools = [
  { name: 'mcp__artclaw__models_list' },
  { name: 'mcp__mori__mori_generate_image' },
]

function stubCtx(extra = {}) {
  return {
    effect: (fn) => {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    get: (name) => (name === 'tools' ? { definitions: () => tools } : null),
    webServer: { register: (route) => (routes.push(route), () => {}) },
    systemPrompt: { section: (section) => (sections.push(section), () => {}) },
    on: (event, fn) => ((handlers[event] ??= []).push(fn), () => {}),
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    ...extra,
  }
}

mod.apply(stubCtx(), {})

function fakeRes() {
  const out = { status: 0, body: '', headers: {} }
  return {
    out,
    setHeader(k, v) { out.headers[String(k).toLowerCase()] = v },
    getHeader(k) { return out.headers[String(k).toLowerCase()] },
    writeHead(status) { out.status = status; return this },
    write(chunk) { out.body += String(chunk); return true },
    end(chunk) {
      if (chunk !== undefined) out.body += String(chunk)
      out.done = true
      return this
    },
    on() { return this },
    once() { return this },
    destroy() {},
  }
}

async function callOn(route, method, payload = {}, options = {}) {
  const res = fakeRes()
  const body = Buffer.from(JSON.stringify(payload ?? {}), 'utf8')
  const req = Readable.from(body.length ? [body] : [])
  req.url = `/agent-imagegen/api/${method}${options.query ?? ''}`
  req.method = options.method ?? 'POST'
  req.headers = { 'content-type': 'application/json', host: '127.0.0.1', 'content-length': String(body.length) }
  if (options.local !== false) req.headers['x-artclaw-local'] = '1'
  req.socket = { remoteAddress: options.remote ?? '127.0.0.1', localAddress: '127.0.0.1' }
  await route.handler(req, res)
  let json = null
  try {
    json = JSON.parse(res.out.body || 'null')
  } catch {
    json = null
  }
  return { status: res.out.status, json, text: res.out.body }
}

function routeOf(index = 0) {
  const route = routes[index]
  if (!route || route.path !== '/agent-imagegen/api') throw new Error('the /agent-imagegen/api route was never registered')
  return route
}

const main = routeOf(0)
const call = (method, payload, options) => callOn(main, method, payload, options)

// The same rule, but through the real route with every host faked: a stale @latest
// answering 0.12.1 and a fresh tag path answering 0.12.7 side by side is exactly the
// state the user was in, and hitting a real CDN cannot reproduce it on demand.
await check('feed: a stale mirror cannot hide a newer release', async () => {
  const realFetch = globalThis.fetch
  const canned = {
    api: { tag_name: 'v0.12.7' },
    tag: { version: '0.12.7', url: 'https://example.test/0.12.7.zip' },
    latest: { version: '0.12.1', url: 'https://example.test/0.12.1.zip' },
    main: { version: '0.12.0', url: '' },
    raw: null,
  }
  globalThis.fetch = async (url) => {
    const text = String(url)
    const key = text.includes('api.github.com')
      ? 'api'
      : text.includes('@v0.12.7/')
        ? 'tag'
        : text.includes('@latest/')
          ? 'latest'
          : text.includes('@main/')
            ? 'main'
            : 'raw'
    const body = canned[key]
    if (!body) return { ok: false, status: 404, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => body }
  }
  try {
    const response = await call('update/check', { fresh: true })
    const value = response.json?.value ?? {}
    assertEqual(
      value.latest,
      '0.12.7',
      `the check reported ${value.latest} while the tag path said 0.12.7 — a stale mirror won`,
    )
    assertEqual(value.source, 'cdn.jsdelivr.net@v0.12.7', `source is ${value.source}`)
    assert(
      String(value.detail || '').includes('0.12.1'),
      `detail must name the stale answer it passed over, got: ${value.detail}`,
    )
    assert(String(value.detail || '').includes('api.github.com'), 'detail must name the release API stage too')
  } finally {
    globalThis.fetch = realFetch
  }
  return 'stale @latest skipped, source reported'
})

const session = 'selftest-session'
const stateCall = await call('state', { session })

await check('route: state', () => {
  assertEqual(stateCall.status, 200, 'status')
  assertEqual(stateCall.json?.ok, true, 'envelope ok')
  const value = stateCall.json?.value
  assert(value && typeof value === 'object', 'state has no value')
  assert(typeof value.platform === 'string', 'platform is missing')
  assert(Array.isArray(value.models) && value.models.length > 0, 'the model catalogue is empty')
  const ids = (value.platforms || []).map((entry) => entry.id)
  assert(ids.includes('artclaw') && ids.includes('mori'), `platforms: ${ids.join(',')}`)
  assertEqual(typeof value.mcpReady, 'boolean', 'mcpReady')
  assertEqual(typeof value.mcpReadyByPlatform, 'object', 'mcpReadyByPlatform')
  return `${value.platform}, ${value.models.length} models`
})

const setCall = await call('set', { session, patch: { platform: 'mori', canvasId: 'canvas-pinned' } })

await check('route: set switches platform per session', () => {
  assertEqual(setCall.status, 200, 'status')
  assertEqual(setCall.json?.value?.state?.platform, 'mori', 'session platform')
  assertEqual(setCall.json?.value?.state?.canvasId, 'canvas-pinned', 'pinned canvas')
  assert(setCall.json?.value?.state?.quality !== undefined, 'mori exposes a quality slot')
  return 'mori'
})

const syncEmpty = await call('sync', { session: 'selftest-empty' })
const syncGiven = await call('sync', { session, canvasIds: ['canvas-a', 'canvas-b'] })
const syncLegacy = await call('sync', { session, canvasId: 'canvas-legacy' })
const galleryCall = await call('gallery', { session })
const pushCall = await call('push', { jobId: 'selftest-job', session, status: 'failed', model: 'mori', count: 1 })
const clearCall = await call('clear', { session })
const imgCall = await call('img', {}, { method: 'GET', query: '?f=not-a-real-file.jpg' })
const missingCall = await call('definitely-not-a-route', {})

await check('route: sync without a canvas reports no-canvas', () => {
  assertEqual(syncEmpty.status, 200, 'status')
  assertEqual(syncEmpty.json?.value?.ok, false, 'value.ok')
  assertEqual(syncEmpty.json?.value?.reason, 'no-canvas', 'reason')
  return 'no-canvas'
})

await check('route: sync accepts several canvases and echoes them', () => {
  assertEqual(syncGiven.status, 200, 'status')
  const value = syncGiven.json?.value
  assert(value && typeof value === 'object', 'sync has no value')
  // The pinned board leads, then the ones the panel named: the panel's own
  // canvas is a candidate, never a replacement for it.
  assertEqual(value.canvasIds, ['canvas-pinned', 'canvas-a', 'canvas-b'], 'canvasIds')
  assertEqual(value.canvasId, 'canvas-pinned', 'the first one is the reported canvas')
  assertEqual(Array.isArray(value.fresh), true, 'fresh is an array')
  assertEqual(value.fresh.length, 0, 'no credential means no fresh images')
  assertEqual(typeof value.seeded, 'boolean', 'seeded is a boolean')
  return value.canvasIds.join(',')
})

await check('route: sync still honours a single canvasId', () => {
  assertEqual(syncLegacy.json?.value?.canvasIds, ['canvas-pinned', 'canvas-legacy'], 'legacy payload')
  return 'canvas-legacy'
})

await check('route: gallery', () => {
  assertEqual(galleryCall.status, 200, 'status')
  assertEqual(Array.isArray(galleryCall.json?.value?.jobs), true, 'jobs is an array')
  return `${galleryCall.json.value.jobs.length} jobs`
})

await check('route: push and clear answer ok', () => {
  assertEqual(pushCall.status, 200, 'push status')
  assertEqual(pushCall.json?.ok, true, 'push envelope')
  assertEqual(clearCall.status, 200, 'clear status')
  assertEqual(clearCall.json?.ok, true, 'clear envelope')
  return 'ok'
})

await check('route: img refuses a file outside the gallery', () => {
  assert(imgCall.status >= 400, `expected an error status, got ${imgCall.status}`)
  return String(imgCall.status)
})

await check('route: an unknown method is 404', () => {
  assertEqual(missingCall.status, 404, 'status')
  return '404'
})

await check('route: a guarded ctx rejects a non-local request', async () => {
  // Registered second, so it is a different route object with its own closure
  // over a ctx that owns the connection service.
  mod.apply(stubCtx({ connection: { requestRejection: () => ({ status: 403 }) } }), {})
  const guarded = routeOf(routes.length - 1)
  assert(guarded !== main, 'the guarded ctx registered no new route')
  const blocked = await callOn(guarded, 'state', {}, { local: false, remote: '10.1.2.3' })
  assertEqual(blocked.status, 403, 'a remote request must be refused')
  const allowed = await callOn(guarded, 'state', {}, { local: true })
  assertEqual(allowed.status, 200, 'a local request still answers')
  return '403 / 200'
})

// Assemble the prompt exactly the way the Host does for one conversation: the
// agent/created listener registers a scoped section and text() is what the
// model would actually read. Listener 0 belongs to the first apply(), which owns
// the live state; later applies (the guarded ctx) keep their own closures.
function sectionTextFor(sessionId) {
  const scoped = { text: null }
  handlers['agent/created'][0].call(
    { ctx: stubCtx({ systemPrompt: { section: (section) => ((scoped.text = section), () => {}) } }) },
    { agent: { id: sessionId, ctx: null } },
  )
  assert(scoped.text !== null, 'the scoped section was not registered')
  return scoped.text.text()
}

await check('prompt: a scoped section is registered per agent', () => {
  assert(sections.length > 0, 'no systemPrompt section was registered')
  assert(Array.isArray(handlers['agent/created']) && handlers['agent/created'].length > 0, 'agent/created listener')
  const text = sectionTextFor('selftest-agent')
  assertEqual(typeof text, 'string', 'text() must return a string')
  return 'registered'
})

await check('prompt: assembling it remembers the canvas handed to the agent', async () => {
  // A fresh conversation with a pinned canvas: assembling the prompt must both
  // say the id and remember it — that memory is what the gallery poll reads.
  const id = 'selftest-remember'
  await call('set', { session: id, patch: { platform: 'mori', policy: 'manual', canvasId: 'canvas-remembered' } })
  const text = sectionTextFor(id)
  assert(text.includes('canvas-remembered'), 'the prompt must name the pinned canvas')
  const disk = readJson(join(scratch, 'agent-imagegen', 'state.json'))
  assertEqual(disk.sessions[id]?.agentCanvasId, 'canvas-remembered', 'the host must remember it for the poll')
  return 'remembered'
})

await check('prompt: the remembered canvas is what sync reads first', async () => {
  const id = 'selftest-remember'
  const reply = await call('sync', { session: id })
  assertEqual(reply.status, 200, 'status')
  assertEqual(reply.json?.value?.canvasIds, ['canvas-remembered'], 'sync must follow the agent board')
  return 'canvas-remembered'
})

// ---------------------------------------------------------------------------
// aesthetic styles (libraryStyleIds)
// ---------------------------------------------------------------------------
await check('styles: the host keeps exactly one picked id', () => {
  const patch = { libraryStyleIds: ['a', ' a ', 'b', 'c', 'd', 42, '', null] }
  const once = __test.normalize(patch, { ...__test.DEFAULTS })
  assertEqual(once.libraryStyleIds, ['a'], 'trimmed, de-duplicated, capped at 1')
  // One look at a time: a list left over from an older version (or from a client
  // that still sends three) collapses on the next read instead of quietly
  // sending several looks the platform would then blend.
  const kept = __test.normalize({}, { ...__test.DEFAULTS, libraryStyleIds: ['x', 'y'] })
  assertEqual(kept.libraryStyleIds, ['x'], 'a stale multi-entry list collapses to the first')
  const dropped = __test.normalize({ libraryStyleIds: 'not-a-list' }, { ...__test.DEFAULTS, libraryStyleIds: ['x'] })
  assertEqual(dropped.libraryStyleIds, ['x'], 'a non-array patch is ignored, not fatal')
  return 'a'
})

await check('styles: the route answers with no-credential when the platform is unreachable', async () => {
  const reply = await call('styles', {})
  assertEqual(reply.status, 200, 'status')
  const value = reply.json?.value
  assert(value && value.ok === false, 'value.ok must be false without a token')
  assert(typeof value.reason === 'string' && value.reason !== '', 'a reason must come back')
  return value.reason
})

await check('styles: the thumbnail route asks for a style and is GET only', async () => {
  const bare = await call('style/preview', {}, { method: 'GET' })
  assertEqual(bare.status, 400, 'a request naming neither style nor asset is a bad request')
  const posted = await call('style/preview', {}, { method: 'POST', query: '?style=x' })
  assertEqual(posted.status, 405, 'POST to a byte route')
  return '400 + 405'
})

await check('styles: a thumbnail with no resolvable cover fails quietly', async () => {
  // No credential in the scratch home, so the style cannot be resolved. The
  // panel hides the image on any non-200, so this must be a clean status and a
  // reason, not a thrown error.
  const reply = await call('style/preview', {}, { method: 'GET', query: '?style=no-such-style' })
  assert(reply.status >= 400, `expected an error status, got ${reply.status}`)
  assert(reply.json && reply.json.ok === false, 'body must say ok:false')
  assert(typeof reply.json?.error?.message === 'string' && reply.json.error.message !== '', 'a reason must come back')
  return `${reply.status} ${reply.json.error.message}`
})

await check('prompt: the picked styles reach the generate call', async () => {
  const id = 'selftest-styles'
  await call('set', {
    session: id,
    patch: {
      platform: 'mori',
      policy: 'manual',
      canvasId: 'canvas-styled',
      libraryStyleIds: ['style-one'],
    },
  })
  const text = sectionTextFor(id)
  assert(text.includes('libraryStyleIds'), 'the prompt must name the argument')
  assert(text.includes('style-one'), 'the picked id must be listed')
  assert(text.includes('每次最多 1 个'), 'the prompt must say one style per call, not three')
  assert(text.includes('canvas-styled'), 'the canvas must still be named')
  assert(text.includes('这就是命令'), 'manual must obey the panel pick')
  assert(text.includes('不按图区分'), 'manual welds one style onto every frame, and says so')
  assert(text.includes('不要自己建风格'), 'even with a pick, building a style stays forbidden')

  // A style is a property of one image, not of the task. Two failure modes pull
  // in opposite directions: welding one style onto every frame (a neutral 3x3
  // board or a CMF sheet becomes useless) and letting each frame pick its own
  // with no reason. The rule now has to name the per-image judgement.
  assert(text.includes('风格是按图算的'), 'style is decided per image, not per task')
  assert(text.includes('这一次就不带'), 'a neutral sheet drops the field instead of swapping it')
  assert(text.includes('逐张交代'), 'the report has to say per image what was used')

  // Auto may overrule the pick — but only before it renders. A session whose
  // brief said "dark industrial" shipped its first board through a "warm home
  // interior" pick and only then dropped it; the rule now has to say so.
  await call('set', { session: id, patch: { policy: 'auto' } })
  const autoText = sectionTextFor(id)
  assert(autoText.includes('风格按每张图的用途定'), 'auto decides per image, before rendering')
  assert(autoText.includes('绝不许先用它出一版'), 'auto must never render wrong first and fix later')
  assert(!autoText.includes('这就是命令'), 'auto is not a command channel')
  return 'manual welds the pick, auto decides per image up front'
})

await check('prompt: an empty style field gates manual, and only auto may choose', async () => {
  const manualId = 'selftest-styles-empty-manual'
  await call('set', { session: manualId, patch: { platform: 'mori', policy: 'manual', libraryStyleIds: [] } })
  const manualText = sectionTextFor(manualId)
  assert(manualText.includes('手动模式：不要自己加风格'), 'manual must not pick a look for the user')
  assert(!manualText.includes('可以自己挑'), 'manual must not carry the auto-only permission')
  assert(!manualText.includes('libraryStyleIds: ['), 'manual must not prescribe any id')
  assert(manualText.includes('绝不编造'), 'inventing ids stays forbidden in every mode')
  assert(manualText.includes('不要自己建风格'), 'building a style of its own stays forbidden in every mode')

  const autoId = 'selftest-styles-empty-auto'
  await call('set', { session: autoId, patch: { platform: 'mori', policy: 'auto', libraryStyleIds: [] } })
  const autoText = sectionTextFor(autoId)
  assert(autoText.includes('mori_list_library_styles'), 'auto has to read the library before picking')
  assert(autoText.includes('可以自己挑'), 'auto may pick when the panel is empty')
  assert(!autoText.includes('libraryStyleIds: ['), 'with nothing picked, no id may be prescribed')
  assert(autoText.includes('绝不编造'), 'inventing ids stays forbidden')
  assert(autoText.includes('不要自己建风格'), 'building a style of its own stays forbidden')
  return 'manual gates, auto chooses'
})

// ---------------------------------------------------------------------------
// prompt shape: the order fix
// ---------------------------------------------------------------------------
// What these guard is not a missing sentence. The gate used to ship a filled-in
// example plan (anchor board 3x3, crop, orthographic views, CMF lab), agents
// copied it verbatim, so the tool list was fixed before anyone read an input
// schema — and the missing reference image only surfaced at run time. The
// assertions lock the shape of the instruction, not its prose.
await check("prompt: the gate names no tool, so its template cannot be copied", async () => {
  const id = 'selftest-shape-auto'
  await call('set', { session: id, patch: { platform: 'mori', policy: 'auto', canvasId: 'canvas-shape', libraryStyleIds: [] } })
  const text = sectionTextFor(id)
  const start = text.indexOf('长任务开跑前')
  const end = text.indexOf('## 22 个工具各自要什么')
  assert(start !== -1 && end > start, 'the gate section must be present')
  const gate = text.slice(start, end)
  const titles = ['产品外观发散', '产品设计发散', '正交多视角', 'CMF 材质实验室', '包装设计工作室']
  const copied = titles.filter((name) => gate.includes(name))
  assertEqual(copied, [], 'the gate must not hand out tool names to copy')
  assert(gate.includes('用哪个工具'), 'the phase line asks which tool without naming one')
  assert(gate.includes('我现在有没有'), 'and whether that input already exists')
  assert(!text.includes('product-appearance'), 'no tool id leaks in as a template')
  assert(!text.includes('① 锚图（'), 'the old filled-in example chain is gone')
  assert(gate.includes('范围不能静默缩水'), 'the promise moved from the tool list to the scope')
  return 'placeholder only, 0 tool titles in the gate'
})

await check("prompt: reading the candidate forms comes before the gate", async () => {
  const text = sectionTextFor('selftest-shape-auto')
  const readForms = text.indexOf('出清单之前')
  const formTool = text.indexOf('mori_get_smart_tool')
  const gate = text.indexOf('长任务开跑前')
  assert(readForms !== -1, 'the hard step must be present')
  assert(formTool !== -1 && formTool < gate, 'get_smart_tool is explained before the gate')
  assert(readForms < gate, 'reading the forms precedes the gate text')
  return `forms@${readForms} < gate@${gate}`
})

await check("prompt: prepare is gated by a per-slot material check", async () => {
  const text = sectionTextFor('selftest-shape-auto')
  assert(text.includes('prepare 之前逐槽核对素材'), 'the self-check has to be stated')
  assert(text.includes('请添加 XX'), 'and what the platform actually says when a required slot is empty')
  assert(!text.includes('静默收下'), 'the old claim that prepare accepts empty slots is gone')
  assert(text.includes('必填图槽'), 'with the required-slot branch spelled out')
  assert(text.includes('第一个扣积分的动作之前'), 'the gate lands before the first paid call, not before run')
  assert(text.includes('`analyze` → `prepare` → `run`'), 'the tool that needs analysis gates before analyze')
  assert(text.includes('识别费另计'), 'an unsourced analysis fee is called out, not priced by a secret analyze')
  assert(!text.includes('花钱的只有'), 'run is not described as the only paid call')
  assert(text.includes('执行中可以换工具'), 'a mid-run swap stays allowed inside the same scope')
  return 'material check + paid gate before analyze and run'
})
await check("prompt: required image slots are copied into the plan, not remembered", async () => {
  const text = sectionTextFor('selftest-shape-auto')
  assert(/^素材：/m.test(text), 'the plan template carries a material line of its own')
  assert(text.includes("required && type === 'image'"), 'and says where the line comes from: the inputs, not memory')
  assert(text.includes('补不上的阶段不要写进清单'), 'a stage whose slots cannot be filled is dropped, not promised')
  assert(text.includes('抄进去'), 'the form reading is copied into the plan rather than eyeballed')
  return 'material line sourced from inputs, unfillable stages dropped'
})
await check('prompt: smart tools and styles are opt-in, not the default path', async () => {
  const text = sectionTextFor('selftest-shape-auto')
  // Both sections used to read as "these exist, find a reason to use them":
  // "命中就该用" for tools and "只有能说出名字才挑" for styles, with nothing
  // saying that using neither is the normal outcome. The bias is the bug.
  assert(text.includes('能就别动工具'), 'plain generation is asked first, before any tool')
  assert(text.includes('默认直出'), 'and stated as the default answer')
  assert(text.includes('一个工具都不用，是正常结果'), 'using no tool at all is called normal, not lazy')
  assert(text.includes('别拿它当任务清单'), 'the cue table is a lookup, not a to-do list')
  assert(!text.includes('命中就该用'), 'the old "hit it and you must use it" heading is gone')
  assert(text.includes('不带是常态'), 'a style is dropped by default, not carried by default')
  assert(text.includes('多数任务整轮不带风格'), 'and that outcome is named explicitly')
  return 'tools and styles read as opt-in, with the no-op outcome called normal'
})
await check("prompt: the gate criteria are an OR, and the text says so", async () => {
  const text = sectionTextFor('selftest-shape-auto')
  assert(text.includes('命中任一条就停'), 'one criterion alone has to be enough')
  assert(text.includes('成立一条就是长任务'), 'and the reading is spelled out, not left to a comma')
  assert(text.includes('① 要 ≥2 个阶段'), 'the three criteria are still enumerated')
  assert(text.includes('③ 预估 >25 积分'), 'including the price one a cheap plan talks itself out of')
  return 'three criteria joined by or, not and'
})

await check('card: the enum table is grouped by designKind, not one flat map', async () => {
  const src = readFileSync(join(root, 'client.js'), 'utf8')
  assert(src.includes('const ENUMS_BY_KIND'), 'the grouped table exists')
  const packStart = src.indexOf("'packaging-forge': {")
  const indStart = src.indexOf("'industrial-concept': {")
  assert(packStart !== -1 && indStart > packStart, 'both studios are declared')
  const pack = src.slice(packStart, indStart)
  assert(pack.includes("['cyber_tech'"), 'packaging keeps the values that prepare accepted')
  assert(!pack.includes("'Cyberpunk'"), 'and no longer inherits the other studio set')
  assert(pack.includes("['paper_box', '纸盒']"), 'single-option fields are still declared')
  assert(src.includes('enumsFor(toolDetail && toolDetail.designKind'), 'the lookup is per tool kind')
  assert(src.includes('该工具当前只支持这一项'), 'a one-option field says so instead of faking a choice')
  return 'grouped per designKind, single options printed as text'
})


// ---------------------------------------------------------------------------
// 12. 「最近生成」 — attribution, and the boundary /img now serves
//
// lib/agent-images.js answers one question: which results are *the agent's own
// output*. Every rule below was wrong at least once while building 0.17.0 — a
// bare `read_image` leaked in as "generated", `"assetId"` was parsed as if it
// were the plural list, attachment objects got 403'd on display. One assertion
// per rule, each naming the mistake it prevents.
// ---------------------------------------------------------------------------
const agentImages = await import('../lib/agent-images.js')

await check('image tools: namespaced suffix, never by the bare read_image name', () => {
  assert(agentImages.isImageTool('mcp__mori__mori_get_job'), 'polling a job delivers the image')
  assert(agentImages.isImageTool('mcp__artclaw__generation_result'), 'fetching a result delivers it too')
  assert(agentImages.isImageTool('mcp__mori__mori_run_smart_tool'), 'a smart tool run is a producer')
  // `mori_read_image` deliberately is NOT in the table: reading is how you look
  // at an image, not how you make one. It earns its place through the assetId
  // in its arguments having been produced by this session — the second rule,
  // tested below — which is exactly what keeps a reference image out.
  assert(!agentImages.isImageTool('mcp__mori__mori_read_image'), 'reading is not producing')
  assert(!agentImages.isImageTool('read_image'), "the built-in read_image reads the user's file, not ours")
  assert(!agentImages.isImageTool('mcp__mori__mori_list_assets'), 'listing assets yields no pixels')
  assert(!agentImages.isImageTool('mcp__mori__mori_search_assets'), 'searching neither')
  assert(!agentImages.isImageTool(''), 'an empty name is not an image tool')
  return 'suffix matched, readers excluded'
})

await check('asset ids: the plural array only, deduped', () => {
  assertEqual(agentImages.extractAssetIds('{"assetIds":["a1","a2"]}').join(','), 'a1,a2', 'a plain list')
  assertEqual(agentImages.extractAssetIds('{"assetIds": ["x"]}').join(','), 'x', 'whitespace tolerated')
  assertEqual(
    agentImages.extractAssetIds('{"assetIds":["a"]} noise {"assetIds":["b","a"]}').join(','),
    'a,b',
    'several results accumulate, duplicates collapse',
  )
  assertEqual(agentImages.extractAssetIds('{"assetId":"solo"}').length, 0, 'a singular assetId is not the list')
  assertEqual(agentImages.extractAssetIds('').length, 0, 'empty text yields nothing')
  return 'plural key, deduped'
})

await check('attachment ids map into the store, junk maps nowhere', () => {
  const hex = 'abcdef'.repeat(10) + 'abcd'
  const path = agentImages.attachmentFile('/home/u', `sha256:${hex.toUpperCase()}`)
  assert(path !== '', 'a real sha256 maps to a path')
  assert(path.endsWith(join('attachments', 'v1', 'objects', 'ab', hex)), path)
  assertEqual(agentImages.attachmentFile('/home/u', 'not-a-digest'), '', 'garbage maps to nothing')
  assertEqual(agentImages.attachmentFile('/home/u', 'sha256:abc'), '', 'a short digest is refused')
  assertEqual(agentImages.attachmentFile('/home/u', ''), '', 'empty is refused')
  return 'lowercased, sharded by first byte'
})

await check('/img boundary: only bare 64-hex objects inside the store', () => {
  const store = join(scratch, 'attachments', 'v1', 'objects')
  const hex = 'deadbeef'.repeat(8)
  assert(isAttachmentObject(join(store, 'de', hex)), 'an object file is servable')
  assert(!isAttachmentObject(store), 'the store root itself is not a file')
  assert(!isAttachmentObject(join(store, 'de', 'CALLSHEET')), 'a name that is not a digest is refused')
  assert(!isAttachmentObject(join(store, 'de', hex.slice(0, 63))), 'a short digest is refused')
  assert(!isAttachmentObject(join(store, '..', 'secret', hex)), 'a traversal out of the store is refused')
  assert(!isAttachmentObject(join(scratch, 'agent-imagegen', 'state.json')), 'a plugin file is refused')
  assert(!isAttachmentObject(join(store, 'de') + sep + hex + '.png'), 'a suffixed digest is refused')
  return 'leaf must be a bare 64-hex name under objects/'
})

await check('recent images: dedupe, newest first, capped, survives restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aci-recent-'))
  const file = join(dir, 'agent-images.json')
  const book = agentImages.createAgentImageLog({ file, home: dir, perSession: 3, total: 9 })
  const row = (n, at) => ({ attachmentId: `sha256:${String(n).padEnd(64, '0')}`, at, file: join(dir, `${n}.png`) })

  assertEqual(book.record('', row(1, 1)), false, 'no session, no row')
  book.record('s1', row(1, 100))
  book.record('s1', row(2, 300))
  book.record('s1', row(3, 200))
  assertEqual(book.read('s1').map((r) => r.at).join(','), '300,200,100', 'newest first regardless of arrival order')

  // The same image seen twice (a job polled again) keeps one row, newer time.
  book.record('s1', row(2, 400))
  assertEqual(book.read('s1').length, 3, 'the same attachment is one row')
  assertEqual(book.read('s1')[0].at, 400, 'and the newer time wins')

  book.record('s1', row(5, 500))
  assertEqual(book.read('s1').length, 3, 'perSession caps the table')
  assertEqual(book.read('s1')[0].at, 500, 'the cap keeps the newest')

  const again = agentImages.createAgentImageLog({ file, home: dir })
  assertEqual(again.read('s1').length, 3, 'the table survives a panel restart')
  again.clear('s1')
  assertEqual(again.read('s1').length, 0, 'clear empties just that session')
  rmSync(dir, { recursive: true, force: true })
  return 'dedupe, ordering, cap, persistence, clear'
})

await check('backfill: a session with no log on disk replays zero, never throws', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aci-ensure-'))
  const book = agentImages.createAgentImageLog({ file: join(dir, 'agent-images.json'), home: dir })
  assertEqual(await book.ensure('session-not-there'), 0, 'nothing to replay')
  assertEqual(await book.ensure('session-not-there'), 0, 'and asking again is still zero')
  assertEqual(await book.ensure(''), 0, 'an empty session id is refused')
  rmSync(dir, { recursive: true, force: true })
  return 'no log means no replay'
})

await check('attribution: pixels count only when this session produced the asset', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aci-attrib-'))
  const hex = (c) => c.repeat(64)
  for (const c of ['a', 'b', 'c']) {
    const p = join(dir, 'attachments', 'v1', 'objects', c + c, hex(c))
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, 'x')
  }
  const book = agentImages.createAgentImageLog({ file: join(dir, 'agent-images.json'), home: dir })
  const handlers = []
  book.attach({ on(_event, fn) { handlers.push(fn); return () => {} } })
  const emit = (event) => handlers.forEach((fn) => fn({ header: { id: 'S' } }, event))
  const call = (callId, name, args) => emit({ type: 'tool/call', data: { callId, name, arguments: args } })
  const result = (toolCallId, content, time = 1000) =>
    emit({ type: 'tool/result', time, data: { message: { toolCallId, content } } })
  const pic = (leaf) => ({ type: 'image', attachment: { attachmentId: `sha256:${leaf}`, width: 8, height: 6 } })

  // ① a producer announces an asset, then a read hands back its pixels.
  call('c1', 'mcp__mori__mori_generate_image', '{}')
  result('c1', [{ type: 'text', text: '{"assetIds":["A1"]}' }])
  call('c2', 'mcp__mori__mori_read_image', '{"assetId":"A1"}')
  result('c2', [pic(hex('a'))])
  assertEqual(book.read('S').length, 1, 'the produced asset is claimed')
  assertEqual(book.read('S')[0].asset, 'A1', 'and it keeps the platform asset id a slot needs')

  // ② reading an asset this session never produced is somebody else's picture.
  call('c3', 'mcp__mori__mori_read_image', '{"assetId":"Z9"}')
  result('c3', [pic(hex('b'))])
  assertEqual(book.read('S').length, 1, 'a foreign assetId does not sneak in')

  // ③ a producer that hands pixels back directly needs no assetId at all.
  call('c4', 'mcp__artclaw__generation_result', '{}')
  result('c4', [pic(hex('c'))], 2000)
  assertEqual(book.read('S').length, 2, 'a producer counts on its own')
  assertEqual(book.read('S')[0].asset, '', 'no assetId was named, so none is invented')
  rmSync(dir, { recursive: true, force: true })
  return 'announced asset -> pixels claimed; unknown asset stays out'
})

// ---------------------------------------------------------------------------
// summary
// ---------------------------------------------------------------------------
rmSync(scratch, { recursive: true, force: true })
const skipped = results.filter((row) => row.skipped === true).length
// The tallies are spelled out rather than implied: "30/31 passed" next to a
// plain "30/30" reads like one check went missing, when the truth is "one of 31
// failed and three were skipped". Anyone grepping this line should not have to
// deduce which.
const bits = []
if (failures) bits.push(`${failures} failed`)
if (skipped) bits.push(`${skipped} pack checks skipped — no ../dist`)
console.log(
  `\n${results.length - failures - skipped}/${results.length - skipped} checks passed` +
    (bits.length ? ` (${bits.join(', ')})` : ''),
)
if (failures) {
  console.log('selftest FAILED')
  process.exit(1)
}
console.log('selftest passed')
process.exit(0)
