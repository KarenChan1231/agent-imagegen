import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reserve, settle } from '../skills/artclaw-imagegen/scripts/lib/budgets.mjs'

function ledger() { return join(mkdtempSync(join(tmpdir(), 'artclaw-budget-')), 'budgets.json') }
const base = { session: 'chat-a', taskId: 'task-a', requestId: 'batch-a' }

test('累计预算包含未结算预留，幂等重试不重复占用', () => {
  const file = ledger()
  assert.equal(reserve(file, { ...base, maxCost: 70 }, 100).remaining, 30)
  assert.equal(reserve(file, { ...base, maxCost: 70 }, 100).remaining, 30)
  assert.throws(() => reserve(file, { ...base, requestId: 'batch-b', maxCost: 40 }, 100), /超出本轮预算/)
  assert.equal(settle(file, { ...base, status: 'completed', actualCost: 20 }).remaining, 80)
  assert.equal(reserve(file, { ...base, requestId: 'batch-b', maxCost: 80 }, 100).remaining, 0)
})

test('unknown 保留冻结，失败释放，不能重开已结算请求', () => {
  const file = ledger()
  reserve(file, { ...base, maxCost: 30 }, 50)
  assert.equal(settle(file, { ...base, status: 'unknown' }).remaining, 20)
  assert.throws(() => reserve(file, { ...base, requestId: 'batch-b', maxCost: 21 }, 50), /超出/)
  assert.equal(settle(file, { ...base, status: 'failed' }).remaining, 50)
  assert.throws(() => reserve(file, { ...base, maxCost: 30 }, 50), /已经|已结束/)
})

test('跨会话拒绝、实际费用不得超出授权、后续不能自动提高预算', () => {
  const file = ledger()
  reserve(file, { ...base, maxCost: 30 }, 50)
  assert.throws(() => reserve(file, { ...base, session: 'chat-b', maxCost: 30 }, 50), /其他会话/)
  assert.throws(() => settle(file, { ...base, status: 'completed', actualCost: 31 }), /高于/)
  assert.throws(() => reserve(file, { ...base, requestId: 'batch-b', maxCost: 21, limit: 200 }, 200), /超出/)
})
