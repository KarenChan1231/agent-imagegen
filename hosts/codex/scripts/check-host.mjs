import { execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const child = spawn(process.argv[2] || 'codex', ['app-server', '--stdio'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
let nextId = 0
const pending = new Map()
const lines = createInterface({ input: child.stdout })
lines.on('line', line => {
  let message
  try { message = JSON.parse(line) } catch { return }
  const request = pending.get(message.id)
  if (!request) return
  pending.delete(message.id)
  clearTimeout(request.timeout)
  message.error ? request.reject(new Error(JSON.stringify(message.error))) : request.resolve(message.result)
})
child.stderr.on('data', () => {})
child.on('error', error => { for (const request of pending.values()) request.reject(error) })
function request(method, params, timeoutMs = 40000) {
  return new Promise((resolveResult, reject) => {
    const id = ++nextId
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)) }, timeoutMs)
    pending.set(id, { resolve: resolveResult, reject, timeout })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
}
try {
  await request('initialize', { clientInfo: { name: 'artclaw-plugin-check', version: '0.3.0' }, capabilities: { experimentalApi: true } })
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} })}\n`)
  const plugins = await request('plugin/installed', { cwds: [process.cwd()] })
  const serialized = JSON.stringify(plugins)
  console.log(JSON.stringify({ check: 'host-plugin-installed', artclawFound: serialized.includes('artclaw-imagegen@artclaw-local') }))
  const inventory = await request('mcpServerStatus/list', { serverName: 'artclaw-controls', detail: 'full' })
  console.log(JSON.stringify({ check: 'host-mcp-discovery', inventory }, null, 2))
} finally {
  for (const request of pending.values()) clearTimeout(request.timeout)
  if (process.platform === 'win32' && child.exitCode === null) {
    try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }) } catch { child.kill() }
  } else child.kill()
  child.stdin.destroy()
  child.stdout.destroy()
  child.stderr.destroy()
  lines.close()
}
