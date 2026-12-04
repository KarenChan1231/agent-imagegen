import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

// Uses only metadata RPCs. Never starts a turn, runs a hook or changes trust.
export async function verifyHost({marketplacePath,cwd=process.cwd(),installed=true}) {
  const child=spawn('codex',['app-server','--stdio'],{windowsHide:true,stdio:['pipe','pipe','pipe']})
  const pending=new Map();let sequence=0,diagnostics=''
  function fail(error){for(const handler of pending.values())handler.reject(error);pending.clear()}
  const timer=setTimeout(()=>{fail(Error('Codex hook discovery timed out'));child.kill()},20000)
  child.on('error',fail);child.on('exit',()=>fail(Error('Codex metadata server exited before verification')))
  child.stderr.on('data',chunk=>{diagnostics+=chunk.toString()})
  child.stdin.on('error',()=>{})
  const lines=createInterface({input:child.stdout})
  lines.on('line',line=>{
    let value;try{value=JSON.parse(line)}catch{return}
    const handler=pending.get(value.id);if(!handler)return;pending.delete(value.id)
    value.error?handler.reject(Error(value.error.message)):handler.resolve(value.result)
  })
  function request(method,params){return new Promise((resolveResult,reject)=>{const id=++sequence;pending.set(id,{resolve:resolveResult,reject});child.stdin.write(JSON.stringify({id,method,params})+'\n')})}
  try {
    await request('initialize',{clientInfo:{name:'artclaw_host_verification',version:'0.7.2'},capabilities:{experimentalApi:true}})
    child.stdin.write(JSON.stringify({method:'initialized',params:{}})+'\n')
    const {plugin}=await request('plugin/read',{pluginName:'artclaw-imagegen',marketplacePath:resolve(marketplacePath)})
    const required=['sessionStart','userPromptSubmit']
    for(const event of required)if(!plugin.hooks?.some(hook=>hook.eventName===event))throw Error(`Codex did not discover ArtClaw ${event}; check package manifest compatibility`)
    if(!plugin.mcpServers?.includes('artclaw-controls'))throw Error('Codex rejected the ArtClaw MCP server configuration')
    let hooks=plugin.hooks
    if(installed){
      const {data}=await request('hooks/list',{cwds:[resolve(cwd)]})
      hooks=(data||[]).flatMap(entry=>entry.hooks).filter(hook=>hook.pluginId===plugin.summary.id)
      for(const event of required)if(!hooks.some(hook=>hook.eventName===event&&hook.enabled))throw Error(`Installed ArtClaw ${event} is missing from Codex hooks/list`)
    }
    return {pluginId:plugin.summary.id,version:plugin.summary.localVersion||plugin.summary.version,mcpServers:plugin.mcpServers,hooks:hooks.map(hook=>({eventName:hook.eventName,enabled:hook.enabled,trustStatus:hook.trustStatus,source:hook.source,sourcePath:hook.sourcePath}))}
  } catch(error) {
    const cwdError=diagnostics.includes('Agent Plugins stdio `cwd`')?' (MCP cwd must stay within the portable plugin root)':''
    throw Error(error.message+cwdError)
  } finally {clearTimeout(timer);lines.close();child.stdin.destroy();child.stdout.destroy();child.stderr.destroy();child.kill();child.unref()}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const at=process.argv.indexOf('--marketplace'),marketplacePath=process.argv[at+1]
  if(at<0||!marketplacePath){console.error('Usage: node verify-host.mjs --marketplace <marketplace.json>');process.exitCode=1}
  else try{console.log(JSON.stringify(await verifyHost({marketplacePath})))}catch(error){console.error(error.message);process.exitCode=1}
}
