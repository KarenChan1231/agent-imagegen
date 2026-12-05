import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readJson, requireId, writeJson } from './storage.mjs'

export async function openFloating({ skillDirectory, dataDirectory, session, expand = false, preview = false, presentation = 'floating' }) {
  if (process.platform !== 'win32') throw new Error('悬浮按钮目前支持 Windows；可使用 open 命令打开兼容页面')
  requireId(session, 'session')
  if (!['popup', 'floating'].includes(presentation)) throw new Error('不支持的参数窗口形式')
  const executable = resolve(skillDirectory, 'assets/native/ArtClawFloating.exe')
  if (!existsSync(executable)) throw new Error('缺少悬浮按钮程序，请先运行 scripts/build-native.ps1')
  const requestId = randomUUID()
  const existing = readJson(join(dataDirectory, 'floating-runtime.json'), null)
  if (existing) {
    try { process.kill(existing.pid, 0) } catch { writeJson(join(dataDirectory, 'floating-runtime.json'), { ready: false }) }
  }
  writeJson(join(dataDirectory, 'floating-control.json'), { session, requestId, expand, preview, presentation })
  const child = spawn(executable, ['--data', dataDirectory], { windowsHide: true, detached: true, stdio: 'ignore' })
  let launchError
  child.on('error', error => { launchError = error })
  child.unref()
  for (let attempt = 0; attempt < 100; attempt++) {
    if (launchError) throw launchError
    await new Promise(resolveDelay => setTimeout(resolveDelay, 100))
    const runtime = readJson(join(dataDirectory, 'floating-runtime.json'), null)
    if (runtime?.requestId === requestId && runtime.ready) {
      return { session, pid: runtime.pid, presentation: presentation === 'popup' ? 'native-hotkey-popup' : 'native-floating-button', hotkey: runtime.hotkey ?? null, hotkeyRegistered: runtime.hotkeyRegistered ?? false, hotkeyError: runtime.hotkeyError || null, badgeVisible: runtime.badgeVisible, panelVisible: runtime.panelVisible, followsWindow: true, automaticChatDetection: false }
    }
  }
  throw new Error(`悬浮按钮未能启动，请检查 ${join(dataDirectory, 'floating.log')}`)
}

export async function stopFloating(dataDirectory) {
  const runtimeFile = join(dataDirectory, 'floating-runtime.json')
  const running = readJson(runtimeFile, null)
  if (!running) return { stopped: false }
  writeJson(join(dataDirectory, 'floating-control.json'), { action: 'stop', requestId: randomUUID() })
  for (let attempt = 0; attempt < 30; attempt++) {
    await new Promise(resolveDelay => setTimeout(resolveDelay, 100))
    if (!existsSync(runtimeFile)) return { stopped: true }
  }
  return { stopped: false, message: '未收到退出确认；可右键悬浮按钮选择退出' }
}
