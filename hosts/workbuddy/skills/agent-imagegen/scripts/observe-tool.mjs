/**
 * WorkBuddy PostToolUse hook — 把本轮工具调用/结果落到本地事件队列。
 *
 * DSH 用 ctx.on('session/event') 实时观察会话；WorkBuddy 的 CLI 没有这个
 * API，但 PostToolUse hook 在每次工具完成后拿到同一个四元组：
 *   session_id / call_id / tool_name / tool_input / tool_response
 * 这里只做形状规范化与落盘，判定留给 extension/lib/agent-images.mjs，
 * 保证实时事件与首次回填走完全相同的契约。
 *
 * 绝不输出 stdout、绝不写 stderr、绝非零退出：观察失败不能影响工具调用。
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appendHookEvents } from '../../../extension/lib/image-store.mjs'
import { fromHookInput } from '../../../extension/lib/host-events.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SKILL_DIR = resolve(HERE, '..')
const SERVICE_CONFIG = join(SKILL_DIR, 'assets', 'extension', 'bridge-service.json')

/** 与 inject-prompt.mjs 同源：workspace 来自 bridge-service.json，不是 cwd。 */
function configWorkspace() {
  try {
    const raw = readFileSync(SERVICE_CONFIG, 'utf8').replace(/^\uFEFF/, '')
    const value = JSON.parse(raw).workspace
    if (typeof value !== 'string' || !value.trim()) return ''
    return resolve(value.trim().replace(/\\/g, '/'))
  } catch {
    return ''
  }
}

function main() {
  const explicit = String(process.env.ARTCLAW_WORKSPACE || '').trim()
  const workspace = explicit
    ? resolve(explicit.replace(/\\/g, '/'))
    : (configWorkspace() || resolve(process.cwd()))
  let input
  try {
    const raw = readFileSync(0, 'utf8').replace(/^\uFEFF/, '')
    input = JSON.parse(raw)
  } catch {
    return
  }
  if (!input || typeof input !== 'object') return
  try {
    const records = fromHookInput(input)
    if (records && records.length) appendHookEvents(workspace, records)
  } catch {
    /* observation only: never block or break the tool call */
  }
}

await main()
