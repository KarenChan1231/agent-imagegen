import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { writeJson } from '../skills/artclaw-imagegen/scripts/lib/storage.mjs'

function run(executable, args, env) {
  return new Promise((resolveDone, reject) => {
    const child = spawn(executable, args, { windowsHide: true, env })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', reject)
    child.on('close', code => code === 0 ? resolveDone(stdout) : reject(new Error(stderr || `Exit ${code}`)))
  })
}

test('原生悬浮面板：模型、胶囊摘要、积分、自动锁定和参数保存', { skip: process.platform !== 'win32', timeout: 20000 }, async () => {
  const data = mkdtempSync(join(tmpdir(), 'artclaw-native-'))
  const env = { ...process.env, ARTCLAW_CODEX_DATA: data, ARTCLAW_MORI_OFFLINE:'1' }
  const bridge = resolve('skills/artclaw-imagegen/scripts/bridge.mjs')
  const executable = resolve('skills/artclaw-imagegen/assets/native/ArtClawFloating.exe')
  try {
    writeJson(join(data, 'state.json'), { policy: 'off', model: 'gemini-3.1-flash-image', mode: 'speed', ratio: 'auto', resolution: 'auto', count: 1, maxEstimatedCost: 200, sessions: { 'legacy-profile': { policy: 'manual', ratio: '1:1' } } })
    writeJson(join(data, 'profile.json'), { profile: 'legacy-profile' })
    writeJson(join(data, 'gallery.json'), { jobs: [{ jobId: 'legacy-picture', session: 'legacy-profile', status: 'completed', count: 1, items: [], startedAt: 1 }] })
    const oldGallery = readFileSync(join(data, 'gallery.json'), 'utf8')
    await run(process.execPath, [bridge, 'open', '--session', 'native-test', '--mcp-ready'], env)
    writeJson(join(data, 'floating-control.json'), { session: 'native-test', requestId: 'integration-test' })
    await run(executable, ['--data', data, '--self-test'], env)
    assert.equal(JSON.parse(readFileSync(join(data, 'floating-smoke.json'), 'utf8')).success, true)
    await run(executable, ['--data', data, '--ui-test'], env)
    const result = JSON.parse(readFileSync(join(data, 'floating-ui-test.json'), 'utf8'))
    assert.equal(result.success, true, result.error)
    assert.equal(result.automaticLock, true)
    assert.equal(result.persisted, true)
    assert.equal(result.estimatedCost, 40)
    assert.ok(result.minimumContrast >= 4.5)
    assert.equal(result.globalOnly, true)
    assert.equal(result.noProfileSelector, true)
    assert.equal(result.historyRemoved, true)
    assert.equal(result.preservedLegacyData, true)
    assert.equal(result.slimScrolls, true)
    assert.equal(readFileSync(join(data, 'gallery.json'), 'utf8'), oldGallery)
    console.log(`Native color preview: ${result.colorPreview}`)
    console.log(`Native panel preview: ${result.panelPreview}`)
    console.log(`Mori panel preview: ${join(data,'native-mori-panel.png')}`)
    await run(executable, ['--data', data, '--popup-test'], env)
    const popup = JSON.parse(readFileSync(join(data, 'popup-ui-test.json'), 'utf8'))
    assert.equal(popup.success, true, popup.error)
    assert.equal(popup.startsHidden, true)
    assert.equal(popup.opensWithoutBadge, true)
    assert.equal(popup.hotkeyMessageOpens, true)
    assert.equal(popup.hidesAfterClose, true)
    assert.equal(popup.unregisters, true)
    const state = JSON.parse(await run(process.execPath, [bridge, 'state', '--session', 'native-test'], env))
    assert.equal(state.state.policy, 'off')
    assert.equal(state.state.ratio, 'auto')
    const hidden = JSON.parse(await run(process.execPath, [bridge, 'popup', '--session', 'native-test'], env))
    assert.equal(hidden.presentation, 'native-hotkey-popup')
    assert.equal(hidden.badgeVisible, false)
    assert.equal(hidden.panelVisible, false)
    const same = JSON.parse(await run(process.execPath, [bridge, 'popup', '--session', 'native-test'], env))
    assert.equal(same.pid, hidden.pid)
    const rebound = JSON.parse(await run(process.execPath, [bridge, 'popup', '--session', 'native-test-b'], env))
    assert.equal(rebound.pid, hidden.pid)
    assert.equal(rebound.session, 'artclaw-global')
    assert.equal(rebound.automaticChatDetection, false)
    assert.equal(rebound.panelVisible, false)
    const floating = JSON.parse(await run(process.execPath, [bridge, 'float', '--session', 'native-test'], env))
    assert.equal(floating.pid, hidden.pid)
    assert.equal(floating.presentation, 'native-floating-button')
    assert.equal(floating.hotkeyRegistered, false)
    assert.equal(floating.hotkey, null)
    assert.equal(JSON.parse(await run(process.execPath, [bridge, 'float-stop'], env)).stopped, true)
  } finally {
    await run(process.execPath, [bridge, 'float-stop'], env)
    await run(process.execPath, [bridge, 'stop'], env)
  }
})
