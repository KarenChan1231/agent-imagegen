const contextKey = 'openai/modelContext'
const policyLabels = { off: '关闭', auto: '自动', manual: '手动' }

export function attachedSession(hostContext) {
  const value = hostContext?.[contextKey]?.structuredContent
  return value?.app === 'artclaw-imagegen' && typeof value.session === 'string' && /^[\w.:-]{1,160}$/.test(value.session) ? value.session : null
}

export function modelContext(value) {
  const { session, state, instructions } = value
  const settingsProfile = 'artclaw-global'
  const title = ['artclaw 生图', policyLabels[state.policy], state.ratio === 'auto' ? '自动比例' : state.ratio, state.resolution === 'auto' ? '自动分辨率' : state.resolution.toUpperCase(), `×${state.count}`].join(' · ')
  return {
    content: [{
      type: 'text', text: `ArtClaw 使用全局生图参数，界面标识不是任务聊天 ID。\n报价前重新读取全局参数，预算任务使用真实聊天 ID。\n${instructions}`,
      _meta: { 'openai/title': title, 'openai/group': { title: 'ArtClaw' } },
    }],
    structuredContent: { app: 'artclaw-imagegen', version: 1, session, settingsProfile, state },
  }
}

export class ContextController {
  constructor(app, onStatus = () => {}) {
    this.app = app
    this.onStatus = onStatus
    this.session = null
    this.detached = false
    this.lastPublished = ''
    this.queue = Promise.resolve()
  }

  restore(hostContext) {
    const session = attachedSession(hostContext)
    if (session) this.session = session
    if (hostContext?.[contextKey] === null) this.detached = true
    return this.session
  }

  hostChanged(change) {
    if (!Object.hasOwn(change, contextKey)) return
    if (change[contextKey] === null) {
      this.detached = true
      this.lastPublished = ''
      this.onStatus('detached')
    } else if (attachedSession(change) === this.session) {
      this.detached = false
      this.onStatus('attached')
    }
  }

  async call(method, payload = {}) {
    if (!this.session || payload.session && payload.session !== this.session) throw new Error('会话不匹配，请重新打开本聊天的胶囊')
    const result = await this.app.callServerTool({ name: 'artclaw_ui', arguments: { ...payload, session: this.session, method } })
    if (result.isError) throw new Error(result.content?.find(block => block.type === 'text')?.text || '请求失败')
    const value = result.structuredContent
    if (!value) throw new Error('后台未返回会话数据')
    return value
  }

  publish(value, { force = false } = {}) {
    if (value.session !== this.session) return Promise.reject(new Error('不能关联其他会话的设置'))
    if (force) this.detached = false
    const context = modelContext(value)
    const signature = JSON.stringify(context)
    const update = async () => {
      if (this.detached || signature === this.lastPublished) return
      this.onStatus('syncing')
      await this.app.updateModelContext(context)
      if (this.detached) return
      this.lastPublished = signature
      this.onStatus('attached')
    }
    this.queue = this.queue.catch(() => {}).then(update)
    return this.queue
  }
}
