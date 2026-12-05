import React, { useEffect, useState } from 'react'
import * as ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps'
import { ContextController } from './context-controller.mjs'
import './capsule.css'

const element = React.createElement
const app = new App({ name: 'Agent ImageGen', version: '0.7.5' }, {}, { autoResize: true })
const root = createRoot(document.getElementById('root'))
const controller = new ContextController(app)
let ControlBar
let toolValue
let ready = false
let mountedSession
let refreshing = Promise.resolve()

function showError(error) {
  window.dispatchEvent(new CustomEvent('artclaw-error', { detail: error.message || String(error) }))
}

function theme(context) {
  if (context?.theme) applyDocumentTheme(context.theme)
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables)
}

async function syncContext(force = false) {
  const value = await controller.call('context')
  await controller.publish(value, { force })
}


window.__ARTCLAW_BRIDGE__ = {
  async call(method, payload) {
    const value = await controller.call(method, payload)
    if (method === 'set') {
      refreshing = refreshing.catch(() => {}).then(() => syncContext())
      refreshing.catch(showError)
    }
    return value
  },
}

window.__ModuleLoader__ = {
  load(module) {
    module.factory(name => {
      if (name === 'react') return React
      if (name === 'react-dom') return ReactDOM
      throw new Error(`Unsupported module: ${name}`)
    }).apply({
      effect: callback => callback(), get: () => null,
      slots: { inject: (_slot, callback) => callback(), register(metadata, component) { if (metadata.name === 'conversation.composer.dock') ControlBar = component } },
    })
  },
}

function Capsule() {
  const [error, setError] = useState('')
  useEffect(() => {
    const onError = event => setError(event.detail)
    window.addEventListener('artclaw-error', onError)
    const timer = setInterval(() => syncContext().catch(showError), 6500)
    syncContext().catch(showError)
    return () => {
      clearInterval(timer)
      window.removeEventListener('artclaw-error', onError)
    }
  }, [])
  return element('main', { className: 'capsule-shell' },
    element(ControlBar, { key: controller.session, sessionId: controller.session, embedded: true }),
    error ? element('p', { className: 'capsule-error', role: 'alert' }, error) : null,
  )
}

async function initialize() {
  if (!ready || !toolValue) return
  controller.restore(app.getHostContext())
  if (!controller.session) controller.session = toolValue.session
  if (!controller.session || mountedSession === controller.session) return
  mountedSession = controller.session
  root.render(element(Capsule, { key: mountedSession }))
}

app.ontoolresult = result => {
  if (result.structuredContent?.session) {
    toolValue = result.structuredContent
    initialize().catch(showError)
  }
}
app.onhostcontextchanged = change => {
  theme(change)
  controller.hostChanged(change)
}
app.onteardown = async () => {
  root.unmount()
  return {}
}

async function connect() {
  await import('./client.js')
  await app.connect()
  ready = true
  theme(app.getHostContext())
  await initialize()
}
connect().catch(error => {
  root.render(element('p', { className: 'capsule-error', role: 'alert' }, `Agent ImageGen 未能连接宿主：${error.message}`))
})
