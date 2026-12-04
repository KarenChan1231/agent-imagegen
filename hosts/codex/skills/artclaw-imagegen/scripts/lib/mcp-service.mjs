import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { requireId } from './storage.mjs'
import { GLOBAL_PROFILE } from './profiles.mjs'

const scriptDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export function createBackend({ bridge = join(scriptDirectory, 'bridge.mjs'), dataDirectory = process.env.ARTCLAW_CODEX_DATA || join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'skills/artclaw-imagegen/data') } = {}) {
  return (method, payload = {}) => new Promise((resolveResult, reject) => {
    const child = execFile(process.execPath, [bridge, method, '--stdin'], {
      windowsHide: true, encoding: 'utf8', maxBuffer: 48 * 1024 * 1024, timeout: 30000,
      env: { ...process.env, ARTCLAW_CODEX_DATA: dataDirectory },
    }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr.trim() || error.message))
      try { resolveResult(JSON.parse(stdout)) } catch { reject(new Error('ArtClaw 后台返回了无效数据')) }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(payload))
  })
}

export function createService(backend = createBackend()) {
  return {
    async panel(input = {}) {
      return backend('context', { session: GLOBAL_PROFILE })
    },
    async popup(input = {}) {
      const session = GLOBAL_PROFILE
      return backend('popup', { session, label: input.label, expand: input.expand !== false })
    },
    async floating(input = {}) {
      const session = GLOBAL_PROFILE
      return backend('float', { session, label: input.label, expand: input.expand === true })
    },
    async context(session, settingsProfile) {
      return backend('context', { session: session ? requireId(session, 'session') : undefined })
    },
    async call(method, input) {
      const session = requireId(input.session, 'session')
      if (!['state', 'set', 'context'].includes(method)) throw new Error('不支持的界面操作')
      return backend(method, { session: method === 'context' ? session : GLOBAL_PROFILE, ...(method === 'set' ? { patch: input.patch } : {}) })
    },
  }
}
