import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createMori,conditionMatches,formFields,validateForm} from '../skills/agent-imagegen/scripts/lib/mori.mjs'
import {prepareMori,stageMori,approveMoriPipeline,reserveMoriAnalysis} from '../skills/agent-imagegen/scripts/lib/mori-generation.mjs'

const state={platform:'mori',policy:'manual',model:'gemini-3.1-flash-image',ratio:'1:1',resolution:'2k',quality:'high',count:1,maxEstimatedCost:100,canvasId:'canvas-a'}
const input={session:'real-thread',prompt:'A product concept'}
const fresh=()=>mkdtempSync(join(tmpdir(),'artclaw-mori-'))
test('未接 Mori 不发网络请求、不假造模型或工具',async()=>{
  const mori=createMori({configuration:()=>null,fetcher:()=>assert.fail('must not call network')})
  assert.equal(mori.status().direct,false)
  await assert.rejects(mori.dispatch('quote',{},state),/尚未配置/)
  await assert.rejects(mori.dispatch('tools'),/尚未配置/)
})
test('Mori 使用已有连接、原生 strict settings、实时价格和 60 秒缓存',async()=>{
  const calls=[];let now=1000
  const mori=createMori({configuration:()=>({url:'https://example.invalid/mcp',headers:{Authorization:'Bearer fixture-token'}}),now:()=>now,fetcher:async(url,options)=>{
    const request=JSON.parse(options.body);calls.push(request)
    assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer fixture-token')
    assert.equal(request.params.arguments.settings.resolution,'2K')
    const result={structuredContent:{unitPoints:.1,totalPoints:.1}}
    return {ok:true,text:async()=>`event: message\ndata: ${JSON.stringify({jsonrpc:'2.0',id:request.id,result})}\n\n`}
  }})
  assert.equal((await mori.dispatch('quote',{},state)).totalPoints,.1)
  assert.equal((await mori.dispatch('quote',{},state)).totalPoints,.1)
  assert.equal(calls.length,1)
  assert.deepEqual(Object.keys(calls[0].params.arguments.settings),['model','aspect','resolution','quality','count'])
  assert.equal(calls[0].params.arguments.settings.quality,'high')
  now+=61000;await mori.dispatch('quote',{},state);assert.equal(calls.length,2)
  assert.equal(mori.status().verified,true)
})
test('工具表单条件、必填、默认 JSON 与未知控件保留',()=>{
  const tool={defaults:{kind:'add',designConfig:{keep:true}},inputs:[{id:'kind',type:'select',options:['add','remove']},{id:'target',type:'text',visibleWhen:{fieldId:'kind',operator:'equals',value:'remove'},requiredWhen:{fieldId:'kind',operator:'equals',value:'remove'}},{id:'designConfig',type:'json'},{id:'future',type:'unknown'}]}
  assert.equal(formFields(tool,{kind:'add'}).find(x=>x.id==='target').visible,false)
  assert.equal(formFields(tool,{kind:'remove'}).find(x=>x.id==='target').visible,true)
  assert.throws(()=>validateForm(tool,{kind:'remove'}),/target/)
  assert.deepEqual(validateForm(tool,{kind:'remove',target:'logo'}).designConfig,{keep:true})
  assert.ok(formFields(tool).find(x=>x.id==='future'))
  const defaults={inputs:[{id:'tags',type:'multiselect',defaultValue:['a']},{id:'amount',type:'range',min:0,max:10,defaultValue:5},{id:'after',visibleWhen:{fieldId:'amount',operator:'gte',value:5}}]}
  assert.equal(formFields(defaults).find(x=>x.id==='after').visible,true)
  assert.deepEqual(validateForm(defaults,{}).tags,['a'])
  assert.throws(()=>validateForm(defaults,{tags:'a'}),/列表值/)
  assert.throws(()=>validateForm(defaults,{amount:11}),/超出范围/)
  assert.equal(conditionMatches({all:[{fieldId:'n',operator:'gte',value:2},{any:[{fieldId:'x',operator:'empty'},{fieldId:'x',operator:'includes',value:'a'}]}]},{n:3,x:''}),true)
})
test('Mori 请求独立预算字段、画布 revision、幂等和跨平台隔离',()=>{
  const dir=fresh(),plan=prepareMori(dir,input,state,{totalPoints:.5})
  assert.throws(()=>stageMori(dir,{...input,requestId:plan.requestId,canvas:{revision:2,id:'wrong'}},state),/其他画布/)
  const staged=stageMori(dir,{...input,requestId:plan.requestId,canvas:{revision:2,id:'canvas-a'}},state)
  assert.equal(staged.submitRequest.maxPoints,.5)
  assert.equal(staged.submitRequest.expectedRevision,2)
  assert.equal(staged.submitRequest.canvasId,'canvas-a')
  assert.equal(staged.submitRequest.prompt,input.prompt)
  assert.equal(staged.submitRequest.settings.resolution,'2K')
  assert.equal(staged.submitRequest.mode,undefined)
  assert.equal(staged.submitRequest.maxEstimatedCost,undefined)
  assert.equal(staged.submitted,false)
  const retry=stageMori(dir,{...input,requestId:plan.requestId,canvas:{revision:8}},state)
  assert.equal(retry.submitRequest.expectedRevision,2)
  assert.equal(retry.budget.committed,.5)
  const refreshed=stageMori(dir,{...input,requestId:plan.requestId,canvas:{revision:8},revisionConflict:true},state)
  assert.equal(refreshed.submitRequest.expectedRevision,8)
  assert.throws(()=>stageMori(dir,{...input,requestId:plan.requestId,canvas:{revision:8}},{...state,platform:'artclaw'}),/平台已切换/)
  assert.equal(JSON.parse(readFileSync(join(dir,'budgets.json'))).tasks[plan.taskId].platform,'mori')
})

test('审美风格只传生成顶层，保持准备时快照，不污染报价和智能工具',async()=>{
  const dir=fresh(),styled={...state,libraryStyleIds:['style-a','style-b']}
  const plan=prepareMori(dir,input,styled,{totalPoints:1.5})
  const ready=stageMori(dir,{session:input.session,requestId:plan.requestId,canvas:{revision:1}}, {...styled,libraryStyleIds:['later-style']})
  assert.deepEqual(ready.submitRequest.libraryStyleIds,['style-a'])
  assert.equal(ready.submitRequest.settings.libraryStyleIds,undefined)
  const toolDir=fresh(),toolPlan=prepareMori(toolDir,{...input,additionalLibraryStyleIds:['style-extra'],smartPreparation:{preparationId:'prepared-styled',totalPoints:1}},styled,{})
  assert.equal(stageMori(toolDir,{session:input.session,requestId:toolPlan.requestId,canvas:{revision:1}},styled).submitRequest.libraryStyleIds,undefined)
  const calls=[]
  const mori=createMori({configuration:()=>({url:'https://example.invalid/mcp',headers:{}}),fetcher:async(url,options)=>{const req=JSON.parse(options.body);calls.push(req.params);return {ok:true,text:async()=>JSON.stringify({result:{structuredContent:req.params.name==='mori_list_library_styles'?{styles:[{id:'a',name:'风格 A'}]}:{totalPoints:1.5}}})}}})
  await mori.dispatch('styles');await mori.dispatch('styles');await mori.dispatch('quote',{},styled)
  assert.equal(calls.filter(call=>call.name==='mori_list_library_styles').length,1)
  assert.deepEqual(Object.keys(calls.find(call=>call.name==='mori_quote_image').arguments),['settings'])
})
test('自动模式每个请求可继承、省略或替换一个风格，手动以面板为准',()=>{
  const quote={totalPoints:1.5}
  const chosen=['matte'], automatic={...state,policy:'auto'}
  const dir=fresh(),plan=prepareMori(dir,{...input,additionalLibraryStyleIds:chosen},automatic,quote)
  const submit={session:input.session,requestId:plan.requestId,canvas:{revision:1}}
  assert.deepEqual(stageMori(dir,submit,automatic).submitRequest.libraryStyleIds,chosen)
  assert.throws(()=>prepareMori(dir,{...input,requestId:plan.requestId,additionalLibraryStyleIds:['other']},automatic,quote),/同一 requestId/)
  assert.throws(()=>prepareMori(dir,{...input,additionalLibraryStyleIds:['matte','film-grain']},automatic,quote),/一次只能用 1 个风格/)
  const panel={...automatic,libraryStyleIds:['panel']}
  for (const [override, expected] of [[undefined,['panel']], [null,undefined], ['other',['other']]]) {
    const attempt=prepareMori(dir,{...input,libraryStyleOverride:override},panel,quote)
    const later={...panel,libraryStyleIds:['later']}
    const first=stageMori(dir,{...submit,requestId:attempt.requestId},later).submitRequest
    assert.deepEqual(first.libraryStyleIds,expected)
    if(expected===undefined)assert.equal(Object.hasOwn(first,'libraryStyleIds'),false)
    const retry=stageMori(dir,{...submit,requestId:attempt.requestId,canvas:{revision:4},revisionConflict:true},later)
    assert.deepEqual(retry.submitRequest.libraryStyleIds,expected)
  }
  assert.deepEqual(prepareMori(dir,{...input,additionalLibraryStyleIds:chosen},panel,quote).libraryStyleIds,chosen)
  assert.deepEqual(prepareMori(dir,{...input,additionalLibraryStyleIds:[]},panel,quote).libraryStyleIds,['panel'])
  assert.throws(()=>prepareMori(dir,{...input,additionalLibraryStyleIds:chosen,libraryStyleOverride:'second'},panel,quote),/只用一个字段/)
  assert.throws(()=>prepareMori(dir,{...input,additionalLibraryStyleIds:chosen},state,quote),/手动模式请在面板选择风格/)
  assert.throws(()=>prepareMori(dir,{...input,libraryStyleOverride:null},{...state,libraryStyleIds:['panel']},quote),/手动模式/)
  assert.throws(()=>prepareMori(dir,{...input,libraryStyleOverride:'other'},{...state,libraryStyleIds:['panel']},quote),/手动模式/)
  assert.throws(()=>prepareMori(dir,{...input,libraryStyleOverride:['one','two']},panel,quote),/真实的单个 Mori 风格 ID/)
  assert.throws(()=>prepareMori(dir,{...input,additionalLibraryStyleIds:[' ']},automatic,quote),/ID 数组/)
  assert.throws(()=>prepareMori(dir,{...input,arguments:{libraryStyleIds:chosen}},automatic,quote),/libraryStyleOverride/)
  const manual=prepareMori(dir,input,state,quote)
  assert.equal(stageMori(dir,{...submit,requestId:manual.requestId},state).submitRequest.libraryStyleIds,undefined)
})
test('Mori 付费识别先核对阶段和已批准上限，再与生成共用预算',()=>{
  const dir=fresh(),taskId='mori-analysis-task',session=input.session
  const analysis={session,taskId,stage:0,requestId:'analysis-test-key',maxCost:2}
  assert.throws(()=>reserveMoriAnalysis(dir,analysis,state),/先取得用户审核/)
  approveMoriPipeline(dir,{session,taskId,mode:'each'})
  assert.throws(()=>reserveMoriAnalysis(dir,analysis,state),/明确批准的积分上限/)
  assert.equal(existsSync(join(dir,'budgets.json')),false)
  approveMoriPipeline(dir,{session,taskId,mode:'each',limit:3})
  assert.throws(()=>reserveMoriAnalysis(dir,{...analysis,stage:1},state),/先取得用户审核/)
  assert.throws(()=>reserveMoriAnalysis(dir,{...analysis,maxCost:4},state),/超出本轮预算/)
  assert.equal(reserveMoriAnalysis(dir,analysis,state).committed,2)
  assert.equal(reserveMoriAnalysis(dir,analysis,state).reused,true)
  const plan=prepareMori(dir,{...input,taskId,stageCount:2},state,{totalPoints:1.5})
  assert.throws(()=>stageMori(dir,{session,requestId:plan.requestId,canvas:{revision:2}},state),/超出本轮预算/)
})
test('旧版多风格计划不能绕过单选上限或预留预算',()=>{
  const dir=fresh(),plan=prepareMori(dir,input,state,{totalPoints:1.5})
  const file=join(dir,'plans',plan.requestId+'.json')
  const before=JSON.stringify({...plan,libraryStyleIds:['panel','extra']})
  writeFileSync(file,before)
  const submit={session:input.session,requestId:plan.requestId,canvas:{revision:1}}
  assert.throws(()=>stageMori(dir,submit,state),/一次只能用 1 个风格/)
  assert.equal(readFileSync(file,'utf8'),before)
  assert.equal(existsSync(join(dir,'budgets.json')),false)
})
test('长任务执行闸门与智能工具原 preparationId 不被重新准备',()=>{
  const dir=fresh(),plan=prepareMori(dir,{...input,stageCount:3,smartPreparation:{structuredContent:{preparationId:'prepared-original',quote:{totalPoints:30}}}},state,{})
  const submit={session:input.session,requestId:plan.requestId,canvas:{revision:4}}
  assert.throws(()=>stageMori(dir,submit,state),/长任务/)
  approveMoriPipeline(dir,{session:input.session,taskId:plan.taskId,mode:'anchor'})
  const first=stageMori(dir,submit,state)
  assert.equal(first.tool,'mori_run_smart_tool');assert.equal(first.submitRequest.preparationId,'prepared-original')
  assert.equal(first.submitRequest.maxPoints,30)
  assert.equal(first.submitRequest.settings,undefined)
  assert.equal(prepareMori(fresh(),{...input,canvasId:'canvas-original',smartPreparation:{preparationId:'prepared-original',totalPoints:1}},state,{}).canvasId,'canvas-original')
  assert.throws(()=>stageMori(dir,{...submit,stage:1},state),/长任务/)
  approveMoriPipeline(dir,{session:input.session,taskId:plan.taskId,mode:'anchor',stage:1})
  assert.ok(stageMori(dir,{...submit,stage:2},state).submitRequest)
  assert.throws(()=>prepareMori(fresh(),{...input,smartPreparation:{preparationId:'bad-quote',quote:{totalPoints:-1}}},state,{totalPoints:1}),/真实 totalPoints/)
})
test('原图通过 original 模式取得字节、写任务文件，且不覆盖既有文件',async()=>{
  const file=join(fresh(),'original.png'),bytes=Buffer.from('fixture-image-bytes')
  const mori=createMori({configuration:()=>({url:'https://example.invalid/mcp',headers:{}}),fetcher:async(url,request)=>{
    assert.equal(JSON.parse(request.body).params.arguments.mode,'original')
    return {ok:true,text:async()=>JSON.stringify({result:{content:[{type:'image',mimeType:'image/png',data:bytes.toString('base64')}]}})}
  }})
  assert.equal((await mori.dispatch('original',{assetId:'image-a',canvasId:'canvas-a',outputFile:file})).file,file)
  assert.deepEqual(readFileSync(file),bytes)
  await assert.rejects(mori.dispatch('original',{outputFile:file}),/已存在/)
  await assert.rejects(mori.dispatch('original',{outputFile:join(fresh(),'not-image.exe')}),/图片扩展名/)
})

test('上游原图 download.url 同源鉴权下载，拒绝跨域凭据和 401，不伪造文件',async()=>{
  const dir=fresh(),bytes=Buffer.from('original-url-fixture');let mediaCalls=0,mode='ok'
  const mori=createMori({configuration:()=>({url:'https://example.invalid/mcp',headers:{Authorization:'Bearer fixture-token'}}),fetcher:async(url,options)=>{
    if(options.body)return {ok:true,text:async()=>JSON.stringify({result:{structuredContent:{download:{url:mode==='foreign'?'https://other.invalid/media/a':'https://example.invalid/media/a'},mimeType:'image/png'}}})}
    mediaCalls++;assert.equal(options.headers.Authorization,'Bearer fixture-token');assert.equal(options.redirect,'error')
    return {ok:mode!=='denied',status:401,arrayBuffer:async()=>bytes}
  }})
  const file=join(dir,'download.png')
  await mori.dispatch('original',{canvasId:'a',assetId:'b',outputFile:file})
  assert.deepEqual(readFileSync(file),bytes)
  mode='foreign';await assert.rejects(mori.dispatch('original',{outputFile:join(dir,'foreign.png')}),/同源 HTTPS/);assert.equal(mediaCalls,1)
  mode='denied';await assert.rejects(mori.dispatch('original',{outputFile:join(dir,'denied.png')}),/HTTP 401/)
})
