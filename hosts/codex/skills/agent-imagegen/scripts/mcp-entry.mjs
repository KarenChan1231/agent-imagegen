import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { createBackend, createService } from './lib/mcp-service.mjs'

export const panelUri = 'ui://agent-imagegen/capsule.html'
const mimeType = 'text/html;profile=mcp-app'
const identifier = z.string().regex(/^[\w.:-]{1,160}$/)
const annotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
const resourceMeta = {
  ui: { csp: { connectDomains: [], resourceDomains: [] } },
  'openai/ui': { availableDisplayModes: ['inline', 'fullscreen'], preferredDisplayMode: 'inline' },
}

function result(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value }
}

function protectedCall(callback) {
  return async input => {
    try { return await callback(input) } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error.message }] }
    }
  }
}

export function createMcpServer({ service = createService(createBackend({ bridge: fileURLToPath(new URL('./bridge.mjs', import.meta.url)) })), html } = {}) {
  const server = new McpServer({ name: 'artclaw-controls', version: '0.7.5', title: 'ArtClaw / Mori 生图参数' })
  server.registerTool('artclaw_float', {
    title: 'Agent ImageGen 悬浮生图按钮',
    description: '显示全局生图参数的原生悬浮胶囊，点击直接调参；新聊天无需登记。仅在用户要求打开/恢复按钮时调用，expand=true 立即展开。不会提交生图任务。',
    inputSchema: { expand: z.boolean().optional() }, annotations,
  }, protectedCall(async input => result(await service.floating(input))))
  server.registerTool('artclaw_popup', {
    title: 'Agent ImageGen 快捷键参数窗',
    description: '仅在用户明确要求快捷键弹窗时使用；默认入口是 artclaw_float 可见悬浮按钮。此工具在 Windows 上打开全局参数弹窗，按 Ctrl+Alt+I 调参，expand=false 仅启动隐藏助手。不会提交生图任务。',
    inputSchema: { expand: z.boolean().optional() }, annotations,
  }, protectedCall(async input => result(await service.popup(input))))
  server.registerResource('Agent ImageGen 胶囊', panelUri, { mimeType, _meta: resourceMeta }, async () => ({
    contents: [{ uri: panelUri, mimeType, text: html ?? await readFile(new URL('../assets/capsule.html', import.meta.url), 'utf8'), _meta: resourceMeta }],
  }))
  server.registerTool('artclaw_panel', {
    title: 'Agent ImageGen 生图胶囊',
    description: '打开 ArtClaw 全局生图参数面板，不创建聊天专属设置或展示历史。不会调用付费生图。',
    inputSchema: {}, annotations,
    _meta: { ui: { resourceUri: panelUri }, 'ui/resourceUri': panelUri, 'openai/ui': { entrypoints: [{ type: 'thread' }] } },
  }, protectedCall(async input => result(await service.panel(input))))
  server.registerTool('artclaw_context', {
    title: '读取 ArtClaw 当前参数',
    description: '报价前读取 ArtClaw / Mori 全局参数与当前平台规则，无需打开按钮或绑定聊天。session 使用真实聊天标识归属任务，不能用 settingsProfile 代替。生成使用所选平台的真实 MCP。',
    inputSchema: { session: identifier.optional() }, annotations: { ...annotations, readOnlyHint: true },
  }, protectedCall(async input => result(await service.context(input.session, input.settingsProfile))))
  server.registerTool('artclaw_ui', {
    description: 'Agent ImageGen 胶囊的全局参数接口。',
    inputSchema: {
      method: z.enum(['state', 'set', 'context']), session: identifier,
      patch: z.object({
        platform: z.enum(['artclaw','mori']).optional(), quality:z.enum(['low','medium','high','xhigh','max']).optional(),
        canvasId:z.string().max(160).optional(),canvasName:z.string().max(160).optional(),saveDir:z.string().max(2000).optional(),
        libraryStyleIds:z.array(z.string().min(1).max(120)).max(1).optional(),
        policy: z.enum(['off', 'auto', 'manual']).optional(), model: z.string().max(160).optional(),
        ratio: z.string().max(20).optional(), resolution: z.string().max(20).optional(),
        mode: z.enum(['speed', 'quality']).optional(), count: z.number().int().min(1).max(4).optional(),
        maxEstimatedCost: z.number().positive().optional(),
      }).strict().optional(),
    }, annotations, _meta: { ui: { visibility: ['app'] } },
  }, protectedCall(async ({ method, ...input }) => result(await service.call(method, input))))
  return server
}

if (!process.env.ARTCLAW_MCP_IMPORT_ONLY) {
  const server = createMcpServer()
  await server.connect(new StdioServerTransport())
}
