import React from 'react'
import * as ReactDOM from 'react-dom'
import { createRoot } from 'react-dom/client'
import './app.css'

const element = React.createElement
let ControlBar
window.__ModuleLoader__ = {
  load(module) {
    module.factory(name => {
      if (name === 'react') return React
      if (name === 'react-dom') return ReactDOM
      throw new Error(`Unsupported module: ${name}`)
    }).apply({
      effect: callback => callback(), get: () => null,
      slots: {
        inject: (_name, callback) => callback(),
        register(metadata, component) { if (metadata.name === 'conversation.composer.dock') ControlBar = component },
      },
    })
  },
}

function App() {
  return element('main', { className: 'workspace' },
    element('header', { className: 'header' },
      element('div', { className: 'brand' },
        element('span', { className: 'brand-mark', 'aria-hidden': true }, 'a'),
        element('div', null, element('h1', null, 'Agent ImageGen'), element('p', null, 'Codex · 全局参数')),
      ),
    ),
    element('section', { className: 'strip-area', 'aria-label': '生图控制条' },
      element(ControlBar, { sessionId: 'artclaw-global', defaultOpen: true }),
      element('p', { className: 'instruction' }, '所有聊天共用参数，修改后自动保存。'),
    ),
  )
}

await import('./client.js')
createRoot(document.getElementById('root')).render(element(App))
