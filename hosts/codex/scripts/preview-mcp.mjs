// Development harness only. This simulates an MCP App host; it is not Codex UI.
import { createServer } from 'node:http'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const data = await mkdtemp(join(tmpdir(), 'artclaw-mcp-preview-'))
const transport = new StdioClientTransport({ command: process.execPath, args: [resolve('skills/artclaw-imagegen/scripts/mcp-server.mjs')], env: { ...process.env, ARTCLAW_CODEX_DATA: data }, stderr: 'pipe' })
const client = new Client({ name: 'artclaw-preview-host', version: '0.3.0' })
await client.connect(transport)
const instances = await Promise.all(['A', 'B'].map(label => client.callTool({ name: 'artclaw_panel', arguments: { label: `测试会话 ${label}` } })))
const resource = await client.readResource({ uri: 'ui://artclaw-imagegen/capsule.html' })
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>ArtClaw MCP App 开发验证</title><style>body{font:14px system-ui;background:#141821;color:#e8eefb;margin:24px}h1{font-size:18px}.grid{display:flex;gap:24px;align-items:flex-start}.chat{width:430px}iframe{border:1px solid #303a4d;border-radius:16px;width:100%;height:120px;background:#0e1320}button{background:#243655;color:inherit;border:1px solid #3b5080;border-radius:16px;padding:7px 12px;cursor:pointer}p{color:#a9b5ce}.chip{min-height:42px}</style><h1>ArtClaw MCP App · 模拟宿主验证</h1><p>此页面验证组件和协议，不代表 Codex 原生常驻按钮。</p><div class="grid">${instances.map((_instance, index) => `<section class="chat"><h2>会话 ${index ? 'B' : 'A'}</h2><div class="chip" id="chip-${index}">未关联上下文</div><iframe title="会话 ${index ? 'B' : 'A'} 胶囊" src="/capsule"></iframe><p><button id="remove-${index}">移除上下文 ${index ? 'B' : 'A'}</button></p></section>`).join('')}</div><script>
const instances=${JSON.stringify(instances)};
const contexts=[undefined,undefined];
const frames=[...document.querySelectorAll('iframe')];
let updates=0;
const notify=(index,method,params)=>frames[index].contentWindow.postMessage({jsonrpc:'2.0',method,params},location.origin);
window.addEventListener('message',async event=>{
  const index=frames.findIndex(frame=>frame.contentWindow===event.source);
  if(index<0||event.origin!==location.origin)return;
  const message=event.data;
  if(message.method==='ui/notifications/initialized'){notify(index,'ui/notifications/tool-result',instances[index]);return}
  if(message.method==='ui/notifications/size-changed'){frames[index].style.height=Math.min(720,message.params.height)+'px';return}
  if(message.id==null)return;
  let result={};
  try{
    if(message.method==='ui/initialize')result={protocolVersion:message.params.protocolVersion,hostInfo:{name:'ArtClaw development host',version:'0.3.0'},hostCapabilities:{updateModelContext:{text:{},structuredContent:{}}},hostContext:{theme:'dark',...(contexts[index]!==undefined?{'openai/modelContext':contexts[index]}:{})}};
    else if(message.method==='tools/call')result=await fetch('/tool',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...message.params,index})}).then(response=>response.json());
    else if(message.method==='ui/update-model-context'){
      contexts[index]={updateId:String(++updates),...message.params};
      const chip=document.getElementById('chip-'+index);chip.textContent='';const button=document.createElement('button');button.textContent=message.params.content[0]._meta['openai/title'];button.onclick=()=>frames[index].contentWindow.focus();chip.append(button);
      result={_meta:{'openai/modelContext':{updateId:String(updates)}}};
    }
    else throw new Error('Unsupported host method '+message.method);
    event.source.postMessage({jsonrpc:'2.0',id:message.id,result},location.origin);
  }catch(error){event.source.postMessage({jsonrpc:'2.0',id:message.id,error:{code:-32000,message:error.message}},location.origin)}
});
instances.forEach((_instance,index)=>document.getElementById('remove-'+index).onclick=()=>{contexts[index]=null;document.getElementById('chip-'+index).textContent='未关联上下文';notify(index,'ui/notifications/host-context-changed',{'openai/modelContext':null})});
</script></html>`
const server = createServer(async (request, response) => {
  try {
    if (request.url === '/capsule') { response.setHeader('content-type', 'text/html; charset=utf-8'); return response.end(resource.contents[0].text) }
    if (request.url === '/tool' && request.method === 'POST') {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const input = JSON.parse(Buffer.concat(chunks))
      if (!['artclaw_ui', 'artclaw_image'].includes(input.name) || input.arguments.session !== instances[input.index]?.structuredContent.session) throw new Error('Invalid preview session')
      const result = await client.callTool({ name: input.name, arguments: input.arguments })
      response.setHeader('content-type', 'application/json')
      return response.end(JSON.stringify(result))
    }
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(html)
  } catch (error) { response.writeHead(400); response.end(JSON.stringify({ isError: true, content: [{ type: 'text', text: error.message }] })) }
})
await new Promise(resolveReady => server.listen(0, '127.0.0.1', resolveReady))
console.log(JSON.stringify({ previewUrl: `http://127.0.0.1:${server.address().port}`, data }))
async function close() {
  await client.close()
  try { const runtime = JSON.parse(await readFile(join(data, 'runtime.json'), 'utf8')); process.kill(runtime.pid) } catch {}
  server.close()
  process.exit(0)
}
process.on('SIGTERM', close)
process.on('SIGINT', close)
