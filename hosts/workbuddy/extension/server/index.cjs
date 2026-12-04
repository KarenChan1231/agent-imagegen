'use strict'
/**
 * WorkBuddy extension service entry for artclaw-imagegen.
 *
 * The host forks this file (see extension.json `service` + distribution.json
 * `resident: true`) once WorkBuddy finishes starting up. It makes the local
 * parameter bridge available without the user ever running a command:
 *
 *   WorkBuddy starts -> resident service activate() -> ensure 127.0.0.1:17823
 *   -> panel patches / uploads / read-only snapshot refresh all work.
 *
 * Design rules:
 *  - If a bridge is already listening (e.g. the user double-clicked
 *    start-bridge.cmd, or an Agent started one), REUSE it. Never kill it.
 *  - Only a child started by this service is owned and cleaned up on dispose.
 *  - activate() never throws: a broken bridge must not make the host mark the
 *    extension service as failed and retry-forever.
 *  - No MCP calls, no generation, no quoting. This only starts a loopback
 *    HTTP server that the panel already knows how to talk to.
 */
const { spawn } = require('node:child_process')
const { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')

const EXT_DIR = path.resolve(__dirname, '..')
const CONFIG_FILE = path.join(EXT_DIR, 'bridge-service.json')
const BRIDGE_SCRIPT = path.join(EXT_DIR, 'bridge.mjs')
// The pack ships this under scripts/. Older layouts had it at the extension
// root; accept both so an upgrade never leaves the bridge permanently offline.
const REFRESH_SCRIPT = [
  path.join(EXT_DIR, 'refresh-snapshot.mjs'),
  path.join(EXT_DIR, 'scripts', 'refresh-snapshot.mjs'),
].find((p) => existsSync(p)) || path.join(EXT_DIR, 'refresh-snapshot.mjs')
const HOST = '127.0.0.1'
const PORT = Number(process.env.ARTCLAW_BRIDGE_PORT || 17823)
const FALLBACK_WORKSPACE = 'D:\\DSH Workspace\\artclaw MCP\\additional host\\workbuddy'

let child = null
let owned = false
let watchdog = null
let disposed = false
let lastEvent = 'idle'
let lastError = null

function readConfig() {
  try {
    return JSON.parse(readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, '')) || {}
  } catch {
    return {}
  }
}

function workspace() {
  const cfg = readConfig()
  return path.resolve(process.env.ARTCLAW_WORKSPACE || cfg.workspace || FALLBACK_WORKSPACE)
}

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`
  try {
    const file = path.join(workspace(), 'artclaw-imagegen', 'bridge-service.log')
    mkdirSync(path.dirname(file), { recursive: true })
    appendFileSync(file, line, 'utf8')
  } catch { /* logging must never break activation */ }
}

/** Prefer a real node.exe, because process.execPath is WorkBuddy.exe in a fork. */
function nodeExe() {
  const cfg = readConfig()
  if (cfg.nodeExe && existsSync(cfg.nodeExe)) return cfg.nodeExe
  const versions = path.join(os.homedir(), '.workbuddy', 'binaries', 'node', 'versions')
  const candidates = [path.join(versions, 'current', 'node.exe')]
  try {
    for (const name of readdirSync(versions).sort().reverse()) {
      candidates.push(path.join(versions, name, 'node.exe'))
    }
  } catch { /* no bundled node; fall back below */ }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return process.execPath
}

function probe() {
  return new Promise((resolve) => {
    let done = false
    const finish = (value) => { if (!done) { done = true; resolve(value) } }
    const req = http.get({ host: HOST, port: PORT, path: '/ping', timeout: 700 }, (res) => {
      let buf = ''
      res.on('data', (chunk) => {
        buf += chunk
        if (buf.length > 4096) req.destroy()
      })
      res.on('end', () => {
        try {
          const json = JSON.parse(buf)
          finish(!!(json && json.ok))
        } catch { finish(false) }
      })
    })
    req.on('error', () => finish(false))
    req.on('timeout', () => { req.destroy(); finish(false) })
  })
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitOnline(timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await probe()) return true
    await sleep(250)
  }
  return false
}

function startChild() {
  const ws = workspace()
  const exe = nodeExe()
  if (!existsSync(BRIDGE_SCRIPT)) throw new Error(`bridge.mjs not found: ${BRIDGE_SCRIPT}`)
  if (!existsSync(REFRESH_SCRIPT)) throw new Error(`refresh-snapshot.mjs not found: ${REFRESH_SCRIPT}`)
  if (!existsSync(ws)) throw new Error(`workspace not found: ${ws}`)
  const spawned = spawn(exe, [BRIDGE_SCRIPT], {
    cwd: ws,
    env: { ...process.env, ARTCLAW_WORKSPACE: ws, ARTCLAW_BRIDGE_PORT: String(PORT) },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  spawned.stdout?.on('data', (data) => log(`bridge stdout: ${String(data).trim().slice(0, 300)}`))
  spawned.stderr?.on('data', (data) => log(`bridge stderr: ${String(data).trim().slice(0, 300)}`))
  spawned.on('error', (error) => {
    lastError = String((error && error.message) || error)
    log(`bridge spawn error: ${lastError}`)
  })
  spawned.on('exit', (code, signal) => {
    log(`bridge exited code=${code} signal=${signal || ''}`)
    if (child === spawned) child = null
  })
  child = spawned
  owned = true
  lastEvent = 'starting'
  log(`bridge started pid=${spawned.pid} node=${exe} workspace=${ws}`)
  return spawned
}

function stopChild() {
  const current = child
  child = null
  if (!current || !owned) return
  owned = false
  try { current.kill() } catch { /* already gone */ }
  log(`bridge stopped pid=${current.pid}`)
}

function status() {
  return {
    ok: lastEvent === 'running' || lastEvent === 'reused',
    event: lastEvent,
    owned,
    pid: owned && child ? child.pid : null,
    port: PORT,
    workspace: workspace(),
    error: lastError,
  }
}

async function ensureBridge() {
  if (disposed) return status()
  if (await probe()) {
    lastEvent = owned && child ? 'running' : 'reused'
    lastError = null
    return status()
  }
  if (child && owned) stopChild() // our child died; replace it
  try {
    startChild()
    const online = await waitOnline(8000)
    lastEvent = online ? 'running' : 'failed'
    if (online) lastError = null
    else {
      lastError = `bridge did not come online on ${HOST}:${PORT} within 8s`
      log(lastError)
    }
  } catch (error) {
    lastError = String((error && error.message) || error)
    lastEvent = 'failed'
    log(`ensureBridge failed: ${lastError}`)
  }
  return status()
}

function startWatchdog() {
  if (watchdog) return
  watchdog = setInterval(async () => {
    if (disposed || !owned) return // never touch a user-started bridge
    try {
      if (await probe()) return
      log('watchdog: owned bridge offline, restarting')
      await ensureBridge()
    } catch (error) {
      log(`watchdog error: ${String((error && error.message) || error)}`)
    }
  }, 20000)
  watchdog.unref?.()
}

async function activate(_wb, _api) {
  log('extension service activate()')
  try {
    await ensureBridge()
  } catch (error) {
    lastError = String((error && error.message) || error)
    log(`activate error: ${lastError}`)
  }
  startWatchdog()
  log(`extension service ready: ${JSON.stringify(status())}`)
  return {
    dispose: async () => {
      disposed = true
      if (watchdog) { clearInterval(watchdog); watchdog = null }
      log('extension service dispose()')
      stopChild()
    },
  }
}

// The host normally calls dispose(); these cover hard shutdown / IPC loss.
function cleanupSync() {
  if (owned) stopChild()
}
process.on('disconnect', cleanupSync)
process.on('exit', cleanupSync)

module.exports = { activate, ensureBridge, status }
