import { readJson, requireId, writeJson } from './storage.mjs'

function money(value, name) {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} 必须是非负数`)
  return Math.ceil(value * 1000) / 1000
}

export function reserve(file, input, currentLimit) {
  const session = requireId(input.session, 'session')
  const taskId = requireId(input.taskId, 'taskId')
  const requestId = requireId(input.requestId, 'requestId')
  const amount = money(input.maxCost, 'maxCost')
  const limit = Math.min(money(currentLimit, '预算'), money(input.limit ?? currentLimit, 'limit'))
  const ledger = readJson(file, { tasks: {} })
  const task = ledger.tasks[taskId] ?? { session, platform: input.platform || 'artclaw', limit, entries: {}, createdAt: Date.now() }
  if (task.session !== session) throw new Error('任务属于其他会话')
  if ((task.platform || 'artclaw') !== (input.platform || 'artclaw')) throw new Error('同一任务不能混用两个平台的积分')
  task.limit = Math.min(task.limit, limit)
  const existing = task.entries[requestId]
  if (existing) {
    if (existing.reserved !== amount) throw new Error('同一 requestId 不得改变预留金额')
    if (existing.status !== 'reserved') throw new Error('该请求已结束，请检查原任务，不能重新提交')
    return { taskId, requestId, reused: true, ...summary(task) }
  }
  const used = summary(task).committed
  if (used + amount > task.limit) throw new Error(`超出本轮预算：已占用 ${used}，本批最高 ${amount}，上限 ${task.limit}`)
  task.entries[requestId] = { reserved: amount, status: 'reserved', at: Date.now() }
  ledger.tasks[taskId] = task
  writeJson(file, ledger)
  return { taskId, requestId, ...summary(task) }
}

export function settle(file, input) {
  const ledger = readJson(file, { tasks: {} })
  const task = ledger.tasks[requireId(input.taskId, 'taskId')]
  if (!task || task.session !== requireId(input.session, 'session')) throw new Error('找不到本会话的任务')
  const entry = task.entries[requireId(input.requestId, 'requestId')]
  if (!entry) throw new Error('找不到预算预留')
  if (!['completed', 'failed', 'cancelled', 'unknown'].includes(input.status)) throw new Error('结算状态无效')
  if (input.status === 'unknown') return { taskId: input.taskId, held: true, ...summary(task) }
  const cost = input.status === 'completed' ? money(input.actualCost, 'actualCost') : 0
  if (cost > entry.reserved) throw new Error('实际费用高于已批准的预留，保留原记录待核实')
  if (entry.status !== 'reserved' && (entry.status !== input.status || entry.actualCost !== cost)) {
    throw new Error('该请求已经结算，不能改变结果')
  }
  Object.assign(entry, { status: input.status, actualCost: cost, settledAt: Date.now() })
  writeJson(file, ledger)
  return { taskId: input.taskId, ...summary(task) }
}

function summary(task) {
  const committed = Object.values(task.entries).reduce((total, entry) => total + (entry.status === 'reserved' ? entry.reserved : entry.actualCost ?? 0), 0)
  return { limit: task.limit, committed, remaining: Math.max(0, task.limit - committed) }
}
