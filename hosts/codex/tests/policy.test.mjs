import test from 'node:test'
import assert from 'node:assert/strict'
import {policyText,UPSTREAM} from '../skills/agent-imagegen/scripts/lib/policy.mjs'
import {normalize} from '../skills/agent-imagegen/scripts/lib/host.mjs'
import {moriSettings} from '../skills/agent-imagegen/scripts/lib/providers.mjs'
import {hookOutput} from '../hooks/prompt.mjs'

const base={platform:'artclaw',policy:'manual',model:'gemini-3.1-flash-image',ratio:'9:16',resolution:'4k',mode:'speed',quality:'high',count:2,maxEstimatedCost:77}
test('关闭不输出动态指令，所选平台未接入时不转用另一个平台',()=>{
  for(const platform of ['artclaw','mori'])assert.equal(policyText({...base,platform,policy:'off'}),'')
  const missing=policyText({...base,platform:'mori'},{artclaw:true,mori:false})
  assert.match(missing,/mori 连接未验证/)
  assert.match(missing,/不要改用/)
  assert.doesNotMatch(missing,/generation_submit/)
})
test('两平台的运行时指令包含相应协议，且面板改动从不构成下单',()=>{
  for(const policy of ['auto','manual']){
    const art=policyText({...base,policy},{artclaw:true,mori:true})
    assert.match(art,/完整 quoteRequest/)
    assert.match(art,/面板改动不是生图指令/)
    assert.match(art,/跨批|累计/)
    assert.doesNotMatch(art,/mori_generate_image/)
    const mori=policyText({...base,platform:'mori',policy,ratio:'1:1',canvasId:'pinned-id'},{artclaw:true,mori:true})
    assert.match(mori,/pinned-id/)
    assert.match(mori,/expectedRevision/)
    assert.match(mori,/settings\.quality/)
    assert.match(mori,/maxPoints/)
    assert.match(mori,/submit-request.*校验审核并预留费用/)
    assert.match(mori,/settle.*actualCost/)
    assert.match(mori,/mori-run:<canvasId>:<runId>/)
    assert.match(mori,/一次只能用 1 个风格/)
    if(policy==='auto'){
      assert.match(mori,/libraryStyleOverride: null/)
      assert.match(mori,/mori_list_library_styles.*真实 ID/)
      assert.match(mori,/mori_list_smart_tools.*mori_get_smart_tool[\s\S]*长任务在第一次付费动作前/)
      assert.doesNotMatch(mori,/产品外观发散|阶段：①|命中就该用|run 才付费/)
    }else{
      assert.match(mori,/手动模式只用面板选择.*面板未选时使用平台默认观感/)
      assert.doesNotMatch(mori,/mori_list_library_styles/)
    }
    assert.match(mori,/禁止自行用.*mori_extract_style.*mori_style_action/)
    assert.match(mori,/面板改动不是生图指令/)
    assert.doesNotMatch(mori,/generation_submit|投递文件/)
    if(policy==='auto'){assert.match(mori,/全自动/);assert.match(mori,/审核首张锚图/);assert.match(mori,/审核每轮/);assert.match(mori,/裁出来当锚图/)}
  }
  assert.equal(UPSTREAM.version,'0.10.0')
  const styled=policyText({...base,platform:'mori',libraryStyleIds:['style-example']},{artclaw:true,mori:true})
  assert.match(styled,/style-example/);assert.match(styled,/手动模式只用面板选择/);assert.match(styled,/顶层 libraryStyleIds/);assert.match(styled,/不偷偷去掉风格/)
})
test('全局平台切换保留各自原生参数，质量档按 Mori 模型约束',()=>{
  let state=normalize({platform:'mori'},base)
  assert.equal(state.ratio,'1:1')
  assert.equal(state.resolution,'2k')
  state=normalize({model:'gpt-image-2.6-flare',quality:'max',canvasId:'pinned-id'},state)
  assert.equal(moriSettings(state).quality,'max')
  assert.equal(moriSettings(state).resolution,'2K')
  assert.equal(moriSettings({...state,resolution:'2K'}).resolution,'2K')
  assert.deepEqual(Object.keys(moriSettings(state)),['model','aspect','resolution','quality','count'])
  const three=normalize({model:'gpt-image-2'},state)
  assert.equal(three.quality,'high')
  const mj=normalize({model:'midjourney/midjourney-v8.2',resolution:'4k'},state)
  assert.equal(mj.resolution,'1k')
  const back=normalize({platform:'artclaw'},state)
  assert.equal(back.ratio,'9:16');assert.equal(back.resolution,'4k');assert.equal(back.mode,'speed')
  const restored=normalize({platform:'mori'},back)
  assert.deepEqual(normalize({libraryStyleIds:[' a ','a','b','c','d']},restored).libraryStyleIds,['a'])
  assert.equal(restored.model,'gpt-image-2.6-flare');assert.equal(restored.quality,'max');assert.equal(restored.canvasId,'pinned-id')
})
test('官方 UserPromptSubmit 输出承载动态规则，关闭和其他事件不注入',()=>{
  const snapshot={state:base,policyHash:'current-policy',instructions:policyText(base,{artclaw:true,mori:false})}
  const result=hookOutput(snapshot)
  assert.equal(result.hookSpecificOutput.hookEventName,'UserPromptSubmit')
  assert.ok(result.hookSpecificOutput.additionalContext.endsWith(snapshot.instructions))
  assert.match(result.hookSpecificOutput.additionalContext,/ARTCLAW_POLICY_HASH=current-policy/)
  assert.deepEqual(hookOutput({...snapshot,state:{...base,policy:'off'}}),{})
  assert.deepEqual(hookOutput(snapshot,'SessionStart'),{})
  assert.throws(()=>hookOutput({...snapshot,instructions:'x'.repeat(25000)}),/固定上限/)
})
