import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {dirname,isAbsolute,extname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {moriSettings} from './providers.mjs'

export function readMoriConfiguration() {
  if(process.env.ARTCLAW_MORI_OFFLINE==='1')return null
  try {
    const rows=JSON.parse(execFileSync('codex',['mcp','list','--json'],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:5000,maxBuffer:1024*1024}))
    const row=rows.find(row=>/mori/i.test(row.name)||/morinet\.chat/.test(row.transport?.url||''))
    if(!row||row.enabled===false)return null
    const transport=row.transport||{}
    if(transport.type!=='streamable_http'||!transport.url)return null
    if(transport.http_headers_helper) return {unsupportedAuth:true}
    const headers={...transport.http_headers}
    for(const [key,name] of Object.entries(transport.env_http_headers||{}))if(process.env[name])headers[key]=process.env[name]
    if(transport.bearer_token_env_var&&process.env[transport.bearer_token_env_var])headers.Authorization=`Bearer ${process.env[transport.bearer_token_env_var].replace(/^Bearer\s+/i,'')}`
    return {url:transport.url,headers}
  }catch{return null}
}

export function rpcBody(text) {
  const clean=text.trim()
  if(clean.startsWith('{'))return JSON.parse(clean)
  const lines=clean.split(/\r?\n/).filter(line=>line.startsWith('data:'))
  if(!lines.length)throw new Error('Mori 没有返回有效 MCP 数据')
  return JSON.parse(lines[lines.length-1].slice(5).trim())
}

export function valueOf(result) {
  if(result?.isError)throw new Error(result.content?.find(item=>item.type==='text')?.text||'Mori 工具返回错误')
  if(result?.structuredContent)return result.structuredContent
  for(const item of result?.content||[])if(item.type==='text'){try{return JSON.parse(item.text)}catch{}}
  return result
}

export function moriQuotedPoints(receipt) {
  const points = receipt?.quote?.totalPoints ?? receipt?.totalPoints
  return Number.isFinite(points) && points >= 0 ? points : null
}

export function conditionMatches(condition,values) {
  if(!condition)return true
  if(Array.isArray(condition.all))return condition.all.every(item=>conditionMatches(item,values))
  if(Array.isArray(condition.any))return condition.any.some(item=>conditionMatches(item,values))
  if(!condition.fieldId)return true
  const actual=values[condition.fieldId],expected=condition.value
  const empty=actual==null||typeof actual==='string'&&!actual.trim()||Array.isArray(actual)&&actual.length===0
  switch(condition.operator||condition.op){
    case 'equals':return JSON.stringify(actual)===JSON.stringify(expected)
    case 'notEquals':return JSON.stringify(actual)!==JSON.stringify(expected)
    case 'includes':return (Array.isArray(actual)||typeof actual==='string')&&actual.includes(expected)
    case 'notEmpty':return !empty
    case 'empty':return empty
    case 'gt':return typeof actual==='number'&&actual>expected
    case 'gte':return typeof actual==='number'&&actual>=expected
    case 'lt':return typeof actual==='number'&&actual<expected
    case 'lte':return typeof actual==='number'&&actual<=expected
    default:return false
  }
}

export function formFields(tool,values={}) {
  const merged={...tool.defaults,...values}
  for(const field of tool.inputs||[])if(merged[field.id]===undefined)merged[field.id]=field.defaultValue??field.default??''
  return (tool.inputs||[]).map(field=>({ ...field, visible:conditionMatches(field.visibleWhen,merged), disabled:Boolean(field.disabledWhen&&conditionMatches(field.disabledWhen,merged)), required:Boolean(field.required||field.requiredWhen&&conditionMatches(field.requiredWhen,merged)), value:merged[field.id] }))
}

export function validateForm(tool,values) {
  const merged={...tool.defaults,...values}
  for(const field of formFields(tool,merged))if(merged[field.id]===undefined)merged[field.id]=field.value
  for(const field of formFields(tool,merged)) {
    if(!field.visible||field.disabled)continue
    const value=merged[field.id]
    if(field.required&&(value==null||typeof value==='string'&&!value.trim()||Array.isArray(value)&&!value.length))throw new Error(`请填写：${field.label||field.name||field.id}`)
    if(['number','range'].includes(field.type)&&value!==''&&value!=null){
      if(!Number.isFinite(value))throw new Error(`请输入数字：${field.label||field.id}`)
      if(Number.isFinite(field.min)&&value<field.min||Number.isFinite(field.max)&&value>field.max)throw new Error(`数值超出范围：${field.label||field.id}`)
    }
    if(['image','multiselect'].includes(field.type)&&value!==''&&value!=null&&!Array.isArray(value))throw new Error(`请选择列表值：${field.label||field.id}`)
    if(field.type==='image'&&Array.isArray(value)&&field.maxImages&&value.length>field.maxImages)throw new Error(`参考图超出 ${field.label||field.id} 的数量上限`)
    if(field.type==='multiselect'&&Array.isArray(value)){
      if(Number.isFinite(field.minSelected)&&value.length<field.minSelected||Number.isFinite(field.maxSelected)&&value.length>field.maxSelected)throw new Error(`选择数量超出范围：${field.label||field.id}`)
    }
  }
  return merged
}

export function createMori({configuration=readMoriConfiguration,fetcher=fetch,now=Date.now}={}) {
  let config,configuredAt=0,verified=false
  const cache=new Map()
  function connection(fresh=false){if(fresh||!configuredAt||now()-configuredAt>30000){config=configuration();configuredAt=now()}return config}
  function status(fresh=false){const value=connection(fresh);return {configured:Boolean(value),direct:Boolean(value&&!value.unsupportedAuth),verified,reason:!value?'Codex 尚未配置 Mori MCP':value.unsupportedAuth?'Mori 使用凭据 helper，请通过已连接的聊天工具调用':'已读取现有 Mori MCP 配置；等待真实调用验证'}}
  async function call(name,args={}) {
    const value=connection()
    if(!value||value.unsupportedAuth)throw new Error(status().reason)
    if(!/^mori_[a-z_]+$/.test(name))throw new Error('Mori 工具名称无效')
    const response=await fetcher(value.url,{method:'POST',redirect:'error',headers:{...value.headers,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:randomUUID(),method:'tools/call',params:{name,arguments:args}}),signal:AbortSignal.timeout(30000)})
    if(!response.ok)throw new Error(`Mori MCP HTTP ${response.status}，请检查已有连接`)
    const envelope=rpcBody(await response.text())
    if(envelope.error)throw new Error(`Mori RPC ${envelope.error.code}: ${envelope.error.message}`)
    const result=envelope.result
    valueOf(result)
    verified=true
    return result
  }
  async function cached(key,ttl,action,fresh=false){const hit=cache.get(key);if(!fresh&&hit&&now()-hit.at<ttl)return hit.value;const value=await action();cache.set(key,{at:now(),value});return value}
  return {
    status,
    async dispatch(action,input={},state={}) {
      switch(action){
        case 'form':return {fields:formFields(input.tool||{},input.values||{})}
        case 'status':return status(input.fresh)
        case 'models':return valueOf(await call('mori_models'))
        case 'quote':{const settings=moriSettings({...state,...input.settings,ratio:input.settings?.aspect||input.settings?.ratio||state.ratio});return cached('quote:'+JSON.stringify(settings),60000,async()=>valueOf(await call('mori_quote_image',{settings})),input.fresh)}
        case 'canvases':return cached('canvases',15000,async()=>valueOf(await call('mori_list_canvases')),input.fresh)
        case 'styles':return cached('styles',300000,async()=>valueOf(await call('mori_list_library_styles')),input.fresh)
        case 'style-preview':return cached('style-preview:'+input.styleId,300000,async()=>{
          const value=valueOf(await call('mori_get_library_style',{styleId:input.styleId})),style=value.style||value
          const assetId=style.coverAssetId||style.referenceIds?.[0]
          if(!assetId)return {available:false}
          const result=await call('mori_read_library_image',{assetId,mode:'preview'}),block=result.content?.find(item=>item.type==='image'&&item.data)
          return block?{available:true,data:block.data,mimeType:block.mimeType}:{available:false}
        },input.fresh)
        case 'canvas':return valueOf(await call('mori_read_canvas',{canvasId:input.canvasId}))
        case 'create-canvas':{
          const name=String(input.name||'').trim().slice(0,80);if(!name)throw new Error('请输入新画布名称')
          const value=valueOf(await call('mori_create_canvas',{name,clientRequestId:input.clientRequestId||`codex-canvas-${randomUUID()}`}));cache.delete('canvases');return value
        }
        case 'tools':return cached('tools',300000,async()=>{const result=valueOf(await call('mori_list_smart_tools'));return Array.isArray(result)?{tools:result}:result},input.fresh)
        case 'tool':{const tool=valueOf(await call('mori_get_smart_tool',{toolId:input.toolId}));return {tool,fields:formFields(tool,input.values)}}
        case 'assets':return valueOf(await call('mori_list_assets',{canvasId:input.canvasId}))
        case 'asset-preview':return cached(JSON.stringify(['asset-preview',input.canvasId,input.assetId]),300000,async()=>{
          const result=await call('mori_read_image',{canvasId:input.canvasId,assetId:input.assetId,mode:'preview'})
          const image=result.content?.find(item=>item.type==='image'&&item.data)
          return image?{available:true,data:image.data,mimeType:image.mimeType}:{available:false}
        })
        case 'import':{
          const data=input.file?readFileSync(input.file):Buffer.from(input.data||'','base64')
          if(data.length>8*1024*1024)throw new Error('参考图不能超过 8 MiB')
          if(!['image/png','image/jpeg','image/webp'].includes(input.mimeType))throw new Error('仅支持 PNG、JPEG、WebP')
          return valueOf(await call('mori_import_image',{canvasId:input.canvasId,name:input.name||'参考图',dataUrl:`data:${input.mimeType};base64,${data.toString('base64')}`}))
        }
        case 'prepare-tool':{
          if(!input.canvasId)throw new Error('先新建或选定画布')
          const tool=valueOf(await call('mori_get_smart_tool',{toolId:input.toolId}))
          const values=validateForm(tool,input.values||{})
          const args={canvasId:input.canvasId,toolId:input.toolId,values,expectedVersion:Number(tool.version)||1}
          if(input.analysisRunIds?.length)args.analysisRunIds=input.analysisRunIds
          if(input.settings)args.settings=input.settings
          return valueOf(await call('mori_prepare_smart_tool',args))
        }
        case 'original':{
          if(!isAbsolute(input.outputFile||''))throw new Error('请提供任务目录内的绝对 outputFile，不写入插件历史目录')
          if(!['.png','.jpg','.jpeg','.webp'].includes(extname(input.outputFile).toLowerCase()))throw new Error('原图输出必须使用图片扩展名')
          if(existsSync(input.outputFile)&&!input.overwrite)throw new Error('目标图片已存在，请换一个文件名或明确允许覆盖')
          const result=await call('mori_read_image',{assetId:input.assetId,canvasId:input.canvasId,mode:'original'})
          const block=result.content?.find(item=>item.type==='image'&&item.data)
          let bytes,mimeType
          if(block){bytes=Buffer.from(block.data,'base64');mimeType=block.mimeType}
          else {
            const original=valueOf(result),config=connection(),url=original.download?.url
            if(!url)throw new Error('Mori 未返回原图字节或下载地址；不伪造本地文件')
            const target=new URL(url),endpoint=new URL(config.url)
            if(target.protocol!=='https:'||target.origin!==endpoint.origin||target.username||target.password)throw new Error('原图下载地址必须为同源 HTTPS；不向其他来源发送已有凭据')
            const media=await fetcher(target.href,{headers:{...config.headers},redirect:'error',signal:AbortSignal.timeout(30000)})
            if(!media.ok)throw new Error(`Mori 原图 HTTP ${media.status}；媒体鉴权可能与 MCP 不同，不绕过鉴权`)
            mimeType=original.mimeType||media.headers?.get('content-type')||''
            if(!/^image\/(png|jpeg|webp)(;|$)/i.test(mimeType))throw new Error('原图下载未返回支持的图片类型')
            bytes=Buffer.from(await media.arrayBuffer())
          }
          if(!bytes.length||bytes.length>64*1024*1024)throw new Error('原图字节为空或超过 64 MiB')
          mkdirSync(dirname(input.outputFile),{recursive:true});writeFileSync(input.outputFile,bytes,{flag:input.overwrite?'w':'wx'})
          return {file:input.outputFile,mimeType}
        }
        default:throw new Error('不支持的 Mori 面板操作；付费执行交给聊天 Agent，不在面板静默提交')
      }
    }
  }
}
