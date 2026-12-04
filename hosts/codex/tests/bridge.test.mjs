import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { writeJson } from '../skills/artclaw-imagegen/scripts/lib/storage.mjs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

test('并行打开复用一个后台和唯一全局参数，不再创建聊天方案', { timeout: 15000 }, async () => {
  const data = mkdtempSync(join(tmpdir(), 'artclaw-bridge-'))
  const run = session => new Promise((resolveDone, reject) => {
    const child = spawn(process.execPath, [resolve('skills/artclaw-imagegen/scripts/bridge.mjs'), 'open', '--session', session, '--mcp-ready'], {
      windowsHide: true, env: { ...process.env, ARTCLAW_CODEX_DATA: data },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', value => { stdout += value })
    child.stderr.on('data', value => { stderr += value })
    child.on('error', reject)
    child.on('close', code => code === 0 ? resolveDone(JSON.parse(stdout)) : reject(new Error(stderr)))
  })
  try {
    const results = await Promise.all([run('parallel-a'), run('parallel-b'), run('parallel-c')])
    assert.equal(new Set(results.map(result => new URL(result.url).origin)).size, 1)
    assert.deepEqual(results.map(result => result.session), ['artclaw-global', 'artclaw-global', 'artclaw-global'])
    assert.equal(existsSync(join(data, 'sessions.json')), false)
  } finally {
    try { process.kill(JSON.parse(readFileSync(join(data, 'runtime.json'), 'utf8')).pid) } catch {}
  }
})

test('重启后恢复全局参数和余额校准时间', { timeout: 15000 }, async () => {
  const data = mkdtempSync(join(tmpdir(), 'artclaw-restart-'))
  const run = (command, input = {}) => new Promise((resolveDone, reject) => {
    const child = spawn(process.execPath, [resolve('skills/artclaw-imagegen/scripts/bridge.mjs'), command, '--session', 'persistent-chat', '--payload-b64', Buffer.from(JSON.stringify(input)).toString('base64')], {
      windowsHide: true, env: { ...process.env, ARTCLAW_CODEX_DATA: data },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', value => { stdout += value })
    child.stderr.on('data', value => { stderr += value })
    child.on('error', reject)
    child.on('close', code => code === 0 ? resolveDone(JSON.parse(stdout)) : reject(new Error(stderr)))
  })
  const stop = () => { try { process.kill(JSON.parse(readFileSync(join(data, 'runtime.json'), 'utf8')).pid) } catch {} }
  try {
    await run('open')
    await run('set', { patch: { policy: 'manual', ratio: '9:16', resolution: '4k', count: 3 } })
    await run('balance', { credits: 500 })
    const before = (await run('state')).state
    assert.equal((await run('stop')).stopped, true)
    const after = (await run('state')).state
    assert.equal(after.policy, 'manual')
    assert.equal(after.ratio, '9:16')
    assert.equal(after.resolution, '4k')
    assert.equal(after.count, 3)
    assert.equal(after.creditsAt, before.creditsAt)
  } finally { stop() }
})

test('精简读参只读本地文件，不启动后台、不登记聊天，也不输出其他聊天设置', async () => {
  const data = mkdtempSync(join(tmpdir(), 'artclaw-compact-'))
  const state = { policy: 'manual', model: 'gemini-3.1-flash-image', mode: 'speed', ratio: '1:1', resolution: '1k', count: 1, maxEstimatedCost: 200, sessions: { 'other-thread': { privateMarker: 'must-stay-local' } } }
  writeJson(join(data, 'state.json'), state)
  const run = async () => (await promisify(execFile)(process.execPath, [resolve('skills/artclaw-imagegen/scripts/bridge.mjs'), 'context', '--compact', '--mcp-ready', '--session', 'compact-thread'], { windowsHide: true, env: { ...process.env, ARTCLAW_CODEX_DATA: data } })).stdout
  const first = await run()
  const value = JSON.parse(first)
  assert.equal(value.state.ratio, '1:1')
  assert.equal(value.settingsProfile, 'artclaw-global')
  assert.equal(value.session, 'compact-thread')
  assert.equal(value.model.id, state.model)
  assert.equal(value.state.sessions, undefined)
  assert.ok(!first.includes('must-stay-local'))
  assert.ok(first.length < 12000)
  assert.match(value.instructions,/面板改动不是生图指令/)
  assert.equal(existsSync(join(data, 'runtime.json')), false)
  assert.equal(existsSync(join(data, 'sessions.json')), false)
  writeJson(join(data, 'state.json'), { ...state, ratio: '9:16' })
  assert.equal(JSON.parse(await run()).state.ratio, '9:16')
})
