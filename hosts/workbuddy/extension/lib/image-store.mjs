/**
 * 会话产出图的宿主侧编排：实时 hook 事件 + 首次日志回填 + 按会话读取。
 *
 * 判定本身在 agent-images.mjs（照抄 DSH）；这里只负责 WorkBuddy 特有的
 * 落盘/读取/幂等，以及把两条数据源都喂给同一个 handleEvent。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { createAgentImageLog, parseZstdFrames } from './agent-images.mjs'
import { fromDshLog, fromWorkbuddySessionLog } from './host-events.mjs'

const BACKFILL_MAX_BYTES = 64 * 1024 * 1024
const SPOOL_MAX_BYTES = 8 * 1024 * 1024

export function workbuddyHome() {
  const explicit = String(process.env.ARTCLAW_HOME || '').trim()
  return explicit ? explicit : join(homedir(), '.workbuddy')
}

export function spoolFile(workspace) {
  return join(workspace, 'agent-imagegen', 'tool-events.jsonl')
}

export function agentImageFile(workspace) {
  return join(workspace, 'agent-imagegen', 'agent-images.json')
}

/** 幂等追加：hook 每条工具结果写一行，重复调用不会写坏文件。 */
export function appendHookEvents(workspace, records) {
  const file = spoolFile(workspace)
  mkdirSync(dirname(file), { recursive: true })
  let size = 0
  try { size = statSync(file).size } catch { /* first event */ }
  if (size > SPOOL_MAX_BYTES) writeFileSync(file, '', 'utf8')
  const lines = records.map((row) => JSON.stringify(row)).join('\n') + '\n'
  appendFileSync(file, lines, 'utf8')
}

export function createImageStore({ workspace, home = workbuddyHome() }) {
  const log = createAgentImageLog({ file: agentImageFile(workspace), home })

  /** 扫描本宿主会话日志（WorkBuddy JSONL）以及 DSH 兼容的 zstd。 */
  function sessionLog(sessionId) {
    if (typeof sessionId !== 'string' || !/^[A-Za-z0-9._:-]{1,160}$/.test(sessionId)) return null
    const projects = join(home, 'projects')
    let dirs = []
    try { dirs = readdirSync(projects) } catch { /* host has no logs yet */ }
    for (const dir of dirs) {
      const candidate = join(projects, dir, sessionId + '.jsonl')
      try {
        if (statSync(candidate).size <= BACKFILL_MAX_BYTES) return { kind: 'jsonl', file: candidate }
      } catch { /* not this project */ }
    }
    // DSH parity: allow an explicit workspace override used by the replay tests.
    const override = process.env.ARTCLAW_SESSION_LOG
    if (override && existsSync(override)) {
      try {
        if (statSync(override).size <= BACKFILL_MAX_BYTES) return { kind: override.endsWith('.zstd') ? 'zstd' : 'jsonl', file: override }
      } catch { /* unreadable */ }
    }
    return null
  }

  /** 首次问到某会话时回填一次；会话不存在返回 0 且不写 filled 标记。 */
  function ensure(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return Promise.resolve(0)
    if (log.isFilled(sessionId)) return Promise.resolve(log.read(sessionId).length)
    const found = sessionLog(sessionId)
    if (!found || !log.claimFill(sessionId, true)) return Promise.resolve(0)
    return new Promise((resolve) => {
      setImmediate(() => {
        let count = 0
        try {
          let events
          if (found.kind === 'zstd') {
            events = fromDshLog(parseZstdFrames(readFileSync(found.file)))
          } else {
            events = fromWorkbuddySessionLog(readFileSync(found.file, 'utf8').split('\n'))
          }
          count = log.replay(sessionId, events.map((e) => e.event ?? e))
        } catch {
          count = log.read(sessionId).length
        }
        resolve(count)
      })
    })
  }

  /** 读 hook 落盘的实时事件，按各自 sessionId 分桶后交给 handleEvent。 */
  function drain() {
    const file = spoolFile(workspace)
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch { return 0 }
    if (!text.trim()) return 0
    let n = 0
    for (const line of text.split('\n')) {
      if (!line) continue
      let row
      try { row = JSON.parse(line) } catch { continue }
      const sid = String(row?.sessionId ?? '')
      if (!sid || !row?.event) continue
      log.ingest(sid, row.event)
      n += 1
    }
    try { writeFileSync(file, '', 'utf8') } catch { /* best effort */ }
    return n
  }

  return {
    log,
    ensure,
    drain,
    read: (sessionId) => log.read(sessionId),
    clear: (sessionId) => log.clear(sessionId),
    sessionLog,
  }
}
