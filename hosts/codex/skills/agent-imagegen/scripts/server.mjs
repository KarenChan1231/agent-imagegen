import { createServer } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { panelModels, unwrapCatalog } from './lib/catalog.mjs'
import { reserve, settle } from './lib/budgets.mjs'
import { readJson, requireId, writeJson } from './lib/storage.mjs'
import { GLOBAL_PROFILE, parameterValues, selectedProfile } from './lib/profiles.mjs'
import { prepareGeneration, readPlan, stageSubmission } from './lib/generation.mjs'
import { createMori } from './lib/mori.mjs'
import { prepareMori, stageMori, approveMoriPipeline, reserveMoriAnalysis } from './lib/mori-generation.mjs'

const skillDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const dataDirectory = resolve(process.env.ARTCLAW_CODEX_DATA || join(skillDirectory, 'data'))
process.env.ARTCLAW_CODEX_DATA = dataDirectory
const host = await import('./lib/host.mjs')
const originalModels = structuredClone(host.MODELS)
const catalogFile = join(dataDirectory, 'catalog.json')
const runtimeFile = join(dataDirectory, 'runtime.json')
const sessionFile = join(dataDirectory, 'sessions.json')
const budgetFile = join(dataDirectory, 'budgets.json')
const profileFile = join(dataDirectory, 'profile.json')
let catalog = readJson(catalogFile, readJson(join(skillDirectory, 'assets/catalog.json'), null))
if (catalog) host.replaceModels(panelModels(catalog, originalModels))
let mcpReady = Boolean(catalog?.verifiedAt && Date.now() - catalog.verifiedAt < 86400000)
const token = randomBytes(32).toString('hex')
const disposers = []
const mori = createMori()
let hostHandler
let origin
let server

const context = {
  webServer: { register(route) { hostHandler = route.handler; return () => {} } },
  connection: { requestRejection: () => undefined },
  systemPrompt: { section: () => () => {} },
  get: name => name === 'tools' ? { definitions: () => [...(mcpReady ? [{ name: 'mcp__ArtClaw__models_list' }] : []), ...(mori.status().direct ? [{name:'mcp__mori__mori_models'}] : [])] } : undefined,
  effect(callback) { const dispose = callback(); if (typeof dispose === 'function') disposers.push(dispose) },
  on() {},
}
host.apply(context, {})

function send(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  response.end(JSON.stringify(value))
}

async function bodyOf(request) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > 48 * 1024 * 1024) throw new Error('请求内容过大')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '') || '{}')
}

function registerSession(session, label) {
  if (!session || session === GLOBAL_PROFILE) return
  requireId(session, 'session')
  const sessions = readJson(sessionFile, {})
  sessions[session] = { label: typeof label === 'string' ? label.slice(0, 100) : sessions[session]?.label || `会话 ${session.slice(0, 8)}`, at: Date.now() }
  const recent = Object.entries(sessions).sort((left, right) => right[1].at - left[1].at).slice(0, 40)
  writeJson(sessionFile, Object.fromEntries(recent))
}

async function hostCall(method, payload) {
  const response = await fetch(`${origin}/artclaw-imagegen/api/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-artclaw-local': token },
    body: JSON.stringify(payload),
  })
  const envelope = await response.json()
  if (!envelope.ok) throw new Error(envelope.error?.message ?? `HTTP ${response.status}`)
  return envelope.value
}

function imageType(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return '.png'
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return '.jpg'
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return '.webp'
  if (/^GIF8[79]a$/.test(buffer.toString('ascii', 0, 6))) return '.gif'
  throw new Error('结果不是支持的图像文件')
}

function importImage(input) {
  const jobId = requireId(input.jobId, 'jobId')
  const index = input.index ?? 0
  if (!Number.isInteger(index) || index < 0 || index > 999) throw new Error('index 无效')
  const content = input.mcpResult?.content ?? input.content ?? []
  const block = content.find(item => item.type === 'image' && typeof item.data === 'string')
  let source = input.file
  if (!source) {
    const metadata = input.mcpResult?.structuredContent ?? input.metadata
    for (const key of ['filePath', 'localPath', 'file', 'path']) {
      if (typeof metadata?.[key] === 'string' && existsSync(metadata[key])) { source = metadata[key]; break }
    }
  }
  const buffer = block ? Buffer.from(block.data, 'base64') : source ? readFileSync(source) : null
  if (!buffer) throw new Error('需要真实本地文件或 generation_result 的 image 内容')
  if (buffer.length > 32 * 1024 * 1024) throw new Error('图像超过 32 MiB')
  const extension = imageType(buffer)
  const filename = `${createHash('sha256').update(jobId).digest('hex').slice(0, 20)}-${index}${extension}`
  const file = join(dataDirectory, 'gallery', filename)
  mkdirSync(dirname(file), { recursive: true })
  if (block) writeFileSync(file, buffer)
  else if (resolve(source) !== file) copyFileSync(source, file)
  return { jobId, index, file }
}

async function codexApi(method, input) {
  if (method === 'meta') return {
    version: '0.7.5', sessions: {}, settingsProfile: GLOBAL_PROFILE,
    catalogAt: catalog?.verifiedAt ?? catalog?.updatedAt ?? null,
    mcpReady, dataDirectory,
  }
  if (method === 'context') {
    const session = input.session ? requireId(input.session, 'session') : null
    if (typeof input.mcpReady === 'boolean') mcpReady = input.mcpReady
    const settingsProfile = GLOBAL_PROFILE
    const value = await hostCall('state', { session: settingsProfile })
    return {
      session, settingsProfile, settingsLabel: '全局共用参数',
      url: `${origin}/?session=${encodeURIComponent(settingsProfile)}`,
      state: value.state, models: value.models,
      instructions: host.promptText(value.state, {artclaw:mcpReady,mori:mori.status().direct}),
      galleryDirectory: join(dataDirectory, 'gallery'),
    }
  }
  if (method === 'profile') {
    const existing = readJson(profileFile, null)
    if (input.initialize && !existing) {
      const profile = GLOBAL_PROFILE
      if (!existing && input.initialize && input.seedFrom && input.seedFrom !== GLOBAL_PROFILE) {
        const source = await hostCall('state', { session: requireId(input.seedFrom, 'seedFrom') })
        await hostCall('set', { session: GLOBAL_PROFILE, patch: parameterValues(source.state) })
      }
      writeJson(profileFile, { profile, at: Date.now() })
    }
    const profile = selectedProfile(dataDirectory)
    return { ...await codexApi('context', { session: profile, settingsProfile: profile, label: input.label, mcpReady: input.mcpReady }), session: profile }
  }
  if (method === 'models') {
    const parsed = unwrapCatalog(input)
    const models = panelModels(parsed, originalModels)
    host.replaceModels(models)
    catalog = { models: parsed.models.filter(model => model.type === 'image'), verifiedAt: Date.now(), source: 'ArtClaw models_list' }
    writeJson(catalogFile, catalog)
    mcpReady = true
    return { count: models.length, verifiedAt: catalog.verifiedAt }
  }
  if (method === 'prepare') {
    const active = await hostCall('state', { session: GLOBAL_PROFILE })
    if (active.state.platform === 'mori') {
      const quote = input.quote || input.smartPreparation || await mori.dispatch('quote', {}, active.state)
      return prepareMori(dataDirectory, input, active.state, quote)
    }
    if (input.catalog) await codexApi('models', input.catalog)
    const settingsProfile = GLOBAL_PROFILE
    const { state, models } = await hostCall('state', { session: settingsProfile })
    return prepareGeneration(dataDirectory, input, { state, models, catalog, settingsProfile })
  }
  if (method === 'submit-request') {
    const plan = readPlan(dataDirectory, input)
    const { state } = await hostCall('state', { session: GLOBAL_PROFILE })
    if (plan.platform === 'mori') return stageMori(dataDirectory,input,state)
    if (state.platform === 'mori') throw new Error('平台已切换，请勿把 ArtClaw 请求提交到 Mori')
    return stageSubmission(dataDirectory, input, state)
  }
  if (method === 'reserve') {
    requireId(input.session, 'session')
    if (input.session === GLOBAL_PROFILE) throw new Error('预算任务需要真实聊天标识，不能使用参数方案标识')
    const profile = GLOBAL_PROFILE
    const { state } = await hostCall('state', { session: profile })
    if (state.policy === 'off') throw new Error('当前参数方案已关闭生图')
    if (input.operation === 'mori-analysis') return reserveMoriAnalysis(dataDirectory, input, state)
    return reserve(budgetFile, {...input,platform:state.platform||'artclaw'}, state.maxEstimatedCost)
  }
  if (method === 'settle') {
    if (input.jobId) requireId(input.jobId, 'jobId')
    const value = settle(budgetFile, input)
    const task = readJson(budgetFile,{tasks:{}}).tasks[input.taskId]
    if (input.status === 'completed' && input.jobId) host.recordCost(input.jobId, input.actualCost, Date.now(), task?.platform || 'artclaw')
    return value
  }
  if (method === 'approve-pipeline') return approveMoriPipeline(dataDirectory,input)
  if (method === 'mori') {
    const {state}=await hostCall('state',{session:GLOBAL_PROFILE})
    const value=await mori.dispatch(input.action,input,state)
    writeJson(join(dataDirectory,'provider-status.json'),{mori:mori.status(),at:Date.now()})
    if(input.action==='create-canvas') await hostCall('set',{session:GLOBAL_PROFILE,patch:{canvasId:value.id||value.canvasId}})
    if(input.action==='prepare-tool' && value.preparationId) await hostCall('set',{session:GLOBAL_PROFILE,patch:{toolPlan:{...value,title:input.title||input.toolId,toolId:input.toolId,canvasId:input.canvasId,at:Date.now()}}})
    return value
  }
  if (method === 'push' || method === 'result') {
    requireId(input.session, 'session')
    if (input.session === GLOBAL_PROFILE) throw new Error('生成任务需要真实聊天标识，不能使用参数方案标识')
    requireId(input.jobId, 'jobId')
    const ownership = readJson(join(dataDirectory, 'owners.json'), {})
    if (ownership[input.jobId] && ownership[input.jobId] !== input.session) throw new Error('生成任务属于其他会话')
    const item = method === 'result' ? importImage(input) : {}
    ownership[input.jobId] = input.session
    writeJson(join(dataDirectory, 'owners.json'), ownership)
    const value = await hostCall('push', { ...input, content: undefined, mcpResult: undefined, ...item })
    return method === 'result' ? { ...value, file: item.file } : value
  }
  throw new Error('未知命令')
}

export async function startServer(port = 0) {
  server = createServer(async (request, response) => {
    try {
      const address = request.socket.remoteAddress
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) return send(response, 403, { ok: false })
      const hostHeader = request.headers.host
      if (origin && hostHeader !== new URL(origin).host) return send(response, 403, { ok: false })
      if (request.headers.origin && request.headers.origin !== origin) return send(response, 403, { ok: false, error: { message: '不接受其他站点的请求' } })
      const url = new URL(request.url, origin || 'http://127.0.0.1')
      if (url.pathname === '/' && request.method === 'GET') {
        if (request.headers['sec-fetch-site'] === 'cross-site') return send(response, 403, { ok: false })
        response.setHeader('set-cookie', `artclaw_codex=${token}; HttpOnly; SameSite=Strict; Path=/`)
        registerSession(url.searchParams.get('session'), null)
      } else {
        const cookie = (request.headers.cookie ?? '').split(';').some(part => part.trim() === `artclaw_codex=${token}`)
        if (!cookie && request.headers['x-artclaw-local'] !== token) return send(response, 403, { ok: false, error: { message: '请从控制台首页打开' } })
      }
      response.setHeader('x-content-type-options', 'nosniff')
      response.setHeader('referrer-policy', 'no-referrer')
      response.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'")
      if (url.pathname.startsWith('/api/codex/')) {
        if (request.method !== 'POST') return send(response, 405, { ok: false })
        const value = await codexApi(url.pathname.slice('/api/codex/'.length), await bodyOf(request))
        return send(response, 200, { ok: true, value })
      }
      if (url.pathname.startsWith('/artclaw-imagegen/api/')) return await hostHandler(request, response)
      const files = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/app.css': ['app.css', 'text/css; charset=utf-8'] }
      const asset = files[url.pathname]
      if (!asset || !['GET', 'HEAD'].includes(request.method)) return send(response, 404, { ok: false })
      const file = join(skillDirectory, 'assets', asset[0])
      response.writeHead(200, { 'content-type': asset[1], 'content-length': statSync(file).size, 'cache-control': 'no-store' })
      if (request.method === 'HEAD') return response.end()
      createReadStream(file).pipe(response)
    } catch (error) {
      if (!response.headersSent) send(response, 400, { ok: false, error: { message: error.message } })
      else response.end()
    }
  })
  await new Promise((resolveReady, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolveReady) })
  origin = `http://127.0.0.1:${server.address().port}`
  writeJson(runtimeFile, { origin, token, pid: process.pid, version: '0.7.5', startedAt: Date.now() })
  return { origin, token, close: () => new Promise(resolveClosed => { disposers.forEach(dispose => dispose()); server.close(resolveClosed) }) }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const running = await startServer(Number(process.env.ARTCLAW_CODEX_PORT) || 0)
  process.stdout.write(`${JSON.stringify({ origin: running.origin, pid: process.pid })}\n`)
  process.on('SIGTERM', async () => { await running.close(); process.exit(0) })
  process.on('SIGINT', async () => { await running.close(); process.exit(0) })
}
