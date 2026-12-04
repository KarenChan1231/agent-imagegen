import { spawn } from 'node:child_process'
import { mkdirSync, openSync, readFileSync, closeSync, rmdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJson } from './lib/storage.mjs'
import { openFloating, stopFloating } from './lib/floating.mjs'
import { GLOBAL_PROFILE } from './lib/profiles.mjs'
import { readSnapshot } from './lib/snapshot.mjs'
import { createUpdater } from './lib/update.mjs'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const dataDirectory = resolve(process.env.ARTCLAW_CODEX_DATA || join(scriptDirectory, '../data'))
const runtimeFile = join(dataDirectory, 'runtime.json')
const args = process.argv.slice(2)
const command = args.shift() || 'open'
function option(name) { const position = args.indexOf(`--${name}`); return position < 0 ? undefined : args[position + 1] }

async function runningRuntime() {
  const saved = readJson(runtimeFile, null)
  if (saved?.origin && saved.token) {
    try {
      const response = await fetch(`${saved.origin}/api/codex/meta`, { method: 'POST', headers: { 'x-artclaw-local': saved.token }, body: '{}' , signal: AbortSignal.timeout(1500) })
      if (response.ok) {
        const envelope = await response.json()
        if (envelope.ok && resolve(envelope.value.dataDirectory) === dataDirectory) return saved
      }
    } catch {}
  }
  return null
}

async function runtime() {
  const existing = await runningRuntime()
  if (existing) return existing
  mkdirSync(dataDirectory, { recursive: true })
  const lock = join(dataDirectory, 'starting.lock')
  let acquired = false
  for (let attempt = 0; attempt < 100; attempt++) {
    try { mkdirSync(lock); acquired = true; break } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const started = await runningRuntime()
      if (started) return started
      try { if (Date.now() - statSync(lock).mtimeMs > 30000) rmdirSync(lock) } catch {}
      await new Promise(resolveDelay => setTimeout(resolveDelay, 100))
    }
  }
  if (!acquired) throw new Error('另一进程正在启动控制台，请稍后重试')
  try {
  const started = await runningRuntime()
  if (started) return started
  const output = openSync(join(dataDirectory, 'server.log'), 'a')
  const child = spawn(process.execPath, [join(scriptDirectory, 'server.mjs')], {
    detached: true, windowsHide: true, stdio: ['ignore', output, output],
    env: { ...process.env, ARTCLAW_CODEX_DATA: dataDirectory },
  })
  let launchError
  child.on('error', error => { launchError = error })
  child.unref()
  closeSync(output)
  for (let attempt = 0; attempt < 60; attempt++) {
    if (launchError) throw launchError
    await new Promise(resolveDelay => setTimeout(resolveDelay, 100))
    const next = readJson(runtimeFile, null)
    if (next?.pid !== child.pid) continue
    return next
  }
  throw new Error(`控制台未能启动，请检查 ${join(dataDirectory, 'server.log')}`)
  } finally {
    rmdirSync(lock)
  }
}

async function payload() {
  if (option('input')) return JSON.parse(readFileSync(resolve(option('input')), 'utf8').replace(/^\uFEFF/, ''))
  if (option('payload-b64')) return JSON.parse(Buffer.from(option('payload-b64'), 'base64').toString('utf8'))
  if (args.includes('--stdin')) {
    const chunks = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    return JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''))
  }
  return {}
}

try {
  if (command === 'help') {
    process.stdout.write('popup | float | float-stop | open | profile | context | models | mori | prepare | submit-request | approve-pipeline | reserve | settle | push | result | state | set | gallery | meta | stop | update/check | update/apply\n--session ID --label 名称 --expand --compact --mcp-ready --mori-ready --initialize --seed-from ID --input JSON文件 --payload-b64 BASE64 --stdin\n')
  } else if (command === 'update/check' || command === 'update/apply') {
    const updater = createUpdater()
    const result = command === 'update/check' ? await updater.check() : await updater.apply()
    process.stdout.write(JSON.stringify(result) + '\n')
    if (!result.ok) process.exitCode = 1
  } else if (command === 'float-stop') {
    process.stdout.write(`${JSON.stringify(await stopFloating(dataDirectory))}\n`)
  } else if (command === 'stop') {
    const saved = await runningRuntime()
    if (saved) process.kill(saved.pid)
    process.stdout.write(`${JSON.stringify({ stopped: Boolean(saved) })}\n`)
  } else if (command === 'context' && args.includes('--compact')) {
    const input = await payload()
    const session = option('session') || input.session || process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID || null
    const snapshot = await readSnapshot(dataDirectory,{session,artclawReady:args.includes('--mcp-ready'),moriReady:args.includes('--mori-ready'),policyHash:option('policy-hash')})
    process.stdout.write(JSON.stringify(snapshot)+'\n')
  } else {
    const input = await payload()
    const display = ['popup', 'float', 'open'].includes(command)
    const session = option('session') || input.session || (!display && command !== 'profile' ? process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID : null)
    if (session) input.session = session
    if (['state', 'set'].includes(command)) input.session = GLOBAL_PROFILE
    if (display && session) input.profile = session
    if (args.includes('--initialize')) input.initialize = true
    if (option('seed-from')) input.seedFrom = option('seed-from')
    if (option('label')) input.label = option('label')
    if (args.includes('--mcp-ready')) input.mcpReady = true
    if (args.includes('--mcp-missing')) input.mcpReady = false
    const saved = await runtime()
    const hostCommands = ['state', 'set', 'gallery', 'balance', 'clear']
    const method = display ? 'profile' : command
    const prefix = hostCommands.includes(method) ? '/artclaw-imagegen/api/' : '/api/codex/'
    const response = await fetch(`${saved.origin}${prefix}${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-artclaw-local': saved.token }, body: JSON.stringify(input),
    })
    const envelope = await response.json()
    if (!envelope.ok) throw new Error(envelope.error?.message || `HTTP ${response.status}`)
    const value = envelope.value
    if (command === 'float' || command === 'popup') {
      const floating = await openFloating({ skillDirectory: resolve(scriptDirectory, '..'), dataDirectory, session: value.session, expand: args.includes('--expand') || input.expand === true, preview: args.includes('--preview'), presentation: command === 'popup' ? 'popup' : 'floating' })
      process.stdout.write(`${JSON.stringify({ ...floating, state: value.state }, null, 2)}\n`)
    } else if (command === 'open') {
      process.stdout.write(`${JSON.stringify({ session: value.session, url: value.url, state: value.state }, null, 2)}\n`)
    } else process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
