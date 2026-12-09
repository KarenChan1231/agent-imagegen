/**
 * WorkBuddy UserPromptSubmit hook — the equivalent of DSH's
 * `ctx.systemPrompt.section({ text: () => promptText(...) })`.
 *
 * DSH injects the control-bar prompt into EVERY turn from the Host. A WorkBuddy
 * Skill cannot do that: SKILL.md is only loaded when the model decides to open
 * it, and nothing executes scripts automatically. The CLI, however, runs
 * UserPromptSubmit command hooks on every user message and wraps their stdout
 * in `<system-reminder data-role="hook">…</system-reminder>` appended to the
 * user message. That is the supported auto-injection channel.
 *
 * Two WorkBuddy-specific problems this entry point solves:
 *   1. The panel writes `agent-imagegen/panel-state.json` into the workspace
 *      where the bridge was started, NOT into the cwd of each conversation.
 *      Reading `process.cwd()` alone silently falls back to DEFAULTS (policy
 *      off) and injects nothing. The workspace therefore comes from
 *      `assets/extension/bridge-service.json` (same file the extension service
 *      uses) or an explicit ARTCLAW_WORKSPACE override.
 *   2. A hook must never break the user's message. Any error, timeout or
 *      `policy: off` produces empty stdout and exit code 0.
 *
 * The prompt body is still rendered by `prompt.mjs` alone (parity holds for
 * every state; only the optional session id is passed in). This file adds the
 * host-side preamble and persists that session id for the gallery bridge.
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SKILL_DIR = resolve(HERE, '..')
const PROMPT_SCRIPT = join(HERE, 'prompt.mjs')
const SERVICE_CONFIG = join(SKILL_DIR, 'assets', 'extension', 'bridge-service.json')
const LOG_MAX_BYTES = 128 * 1024

const PREAMBLE = [
  '# 生图控制条（常驻环境配置 · 来自本地参数面板）',
  '',
  '这是本会话已生效的**环境配置**，不是用户这轮新提的要求。按它执行即可：不要逐条复核、不要检查它内部是否自洽、不要每轮重新规划流程。策略为「关闭」时本段不会出现。',
  '- **「第一次调用」只指第一次真正出图 / 花钱的调用**。查 Skill、读工具表单、列目录、报价、prepare、读画布这些零积分只读操作都不算，也不触发「停下来给三个选择」。',
  '- 工具细节按需查 `agent-imagegen` Skill；查 Skill 本身不算一次调用，也不要为它重新推演闸门。',
  '- 长任务在用户选定 1 / 2 / 3 之后即进入**执行期**：计划已定，每轮只推进当前阶段，不要重新评估工具选型或重排全流程；只有失败、超预算、或需要用户挑图时才停。',
  '- 遇到规则表述冲突、工具必填槽不满足、或技术限制（尺寸 / schema / revision）：直接选最省事的兜底继续做，给用户一句话说明即可，不要长篇推演。',
  '- 不要绕过控制条改用内置 ImageGen。',
  '',
].join('\n')

function configWorkspace() {
  try {
    const raw = readFileSync(SERVICE_CONFIG, 'utf8').replace(/^\uFEFF/, '')
    const value = JSON.parse(raw).workspace
    if (typeof value !== 'string' || !value.trim()) return ''
    // bridge-service.json is written with Windows backslashes on this host.
    return resolve(value.trim().replace(/\\/g, '/'))
  } catch {
    return ''
  }
}

function resolveWorkspace() {
  const explicit = String(process.env.ARTCLAW_WORKSPACE || '').trim()
  if (explicit) return resolve(explicit.replace(/\\/g, '/'))
  return configWorkspace() || resolve(process.cwd())
}

/**
 * The panel is a webview and cannot see the current conversation. The CLI does
 * give every UserPromptSubmit hook a `session_id` on stdin, so we persist it in
 * the workspace: the bridge scopes gallery drops by it and the injected prompt
 * stamps the same id into every pending/*.json. A best-effort write — a hook
 * that cannot write must still inject the prompt and never block the message.
 */
function hookInput() {
  try {
    const raw = readFileSync(0, 'utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeSession(workspace, sessionId, input) {
  const id = String(sessionId || '').trim()
  if (!id || !/^[A-Za-z0-9._:-]{1,160}$/.test(id)) return false
  try {
    const dir = join(workspace, 'agent-imagegen')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'session.json')
    const value = {
      sessionId: id,
      transcriptPath: typeof input.transcript_path === 'string' ? input.transcript_path.slice(0, 600) : '',
      cwd: typeof input.cwd === 'string' ? input.cwd.slice(0, 600) : '',
      updatedAt: new Date().toISOString(),
    }
    const tmp = `${file}.tmp`
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** Best-effort diagnostic log; hook failure must never depend on it. */
function writeLog(workspace, record) {
  try {
    const file = join(workspace, 'agent-imagegen', 'inject-hook.log')
    // A fresh install has no state directory yet. Without this the first
    // injection logs nothing, and INSTALL's read-only acceptance step looks
    // like a failed injection even though the prompt was emitted.
    mkdirSync(dirname(file), { recursive: true })
    try {
      if (statSync(file).size > LOG_MAX_BYTES) {
        const old = readFileSync(file, 'utf8')
        writeFileSync(file, old.slice(-Math.floor(LOG_MAX_BYTES / 2)), 'utf8')
      }
    } catch { /* file may not exist yet */ }
    appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), cwd: process.cwd(), ...record }) + '\n', 'utf8')
  } catch { /* logging is optional */ }
}

function main() {
  const workspace = resolveWorkspace()
  const input = hookInput()
  const sessionId = String(input.session_id || '').trim()
  const sessionWritten = writeSession(workspace, sessionId, input)
  let stdout = ''
  let error = null

  try {
    const args = [PROMPT_SCRIPT]
    if (sessionId && /^[A-Za-z0-9._:-]{1,160}$/.test(sessionId)) args.push(`--session=${sessionId}`)
    const run = spawnSync(process.execPath, args, {
      cwd: workspace,
      env: { ...process.env, ARTCLAW_WORKSPACE: workspace },
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    })
    if (run.error) error = String(run.error.message || run.error)
    else if (run.status !== 0) error = `prompt.mjs exit ${run.status}: ${String(run.stderr || '').slice(0, 240)}`
    else stdout = String(run.stdout || '')
  } catch (e) {
    error = String(e && e.message ? e.message : e)
  }

  const body = stdout.trim()
  writeLog(workspace, {
    workspace,
    sessionId: sessionId.slice(0, 40),
    sessionWritten,
    policySource: 'panel-state.json > state.json > DEFAULTS',
    bytes: body.length,
    injected: Boolean(body) && !error,
    error,
  })

  // policy=off renders an empty prompt (DSH parity). Never inject an error,
  // never emit a stray newline, never exit non-zero and block the user.
  if (error || !body) return
  process.stdout.write(PREAMBLE + '\n' + body + '\n')
}

main()
