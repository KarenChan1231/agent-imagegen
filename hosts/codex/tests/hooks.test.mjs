import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtempSync,existsSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {readSnapshot} from '../skills/artclaw-imagegen/scripts/lib/snapshot.mjs'
import {writeJson} from '../skills/artclaw-imagegen/scripts/lib/storage.mjs'

function invoke(directory,input){return new Promise((done,reject)=>{
  const child=spawn(process.execPath,[resolve('hooks/prompt.mjs')],{windowsHide:true,env:{...process.env,ARTCLAW_CODEX_DATA:directory,ARTCLAW_HOOK_NO_LAUNCH:'1'}})
  let stdout='',stderr='';child.stdout.on('data',v=>stdout+=v);child.stderr.on('data',v=>stderr+=v);child.on('error',reject);child.on('close',code=>code===0?done(JSON.parse(stdout)):reject(Error(stderr)));child.stdin.end(JSON.stringify(input))
})}
test('真实钩子进程只读当前状态：关闭为空、面板变化更新下一轮、不记录提示词',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'artclaw-hook-'))
  const state={platform:'mori',policy:'off',model:'gpt-image-2.6-flare',ratio:'1:1',resolution:'2k',quality:'max',mode:'speed',count:1,maxEstimatedCost:50}
  writeJson(join(dir,'state.json'),state);writeJson(join(dir,'provider-status.json'),{mori:{direct:true}})
  const event={hook_event_name:'UserPromptSubmit',session_id:'hook-thread',prompt:'private-prompt-marker-must-not-be-echoed'}
  assert.deepEqual(await invoke(dir,event),{})
  writeJson(join(dir,'state.json'),{...state,policy:'auto'})
  const active=await invoke(dir,event)
  assert.match(active.hookSpecificOutput.additionalContext,/mori_generate_image/)
  assert.match(active.hookSpecificOutput.additionalContext,/审核每轮/)
  assert.ok(!JSON.stringify(active).includes(event.prompt))
  const snapshot=await readSnapshot(dir,{session:'hook-thread'})
  const unchanged=await readSnapshot(dir,{session:'hook-thread',policyHash:snapshot.policyHash})
  assert.equal(unchanged.instructions,undefined)
  const toolPlan={preparationId:'prepared-hook',toolId:'fixture-tool',canvasId:'fixture-canvas',quote:{totalPoints:.9},at:Date.now()}
  writeJson(join(dir,'state.json'),{...state,policy:'manual',ratio:'9:16',toolPlan})
  const changed=await readSnapshot(dir,{policyHash:snapshot.policyHash})
  assert.notEqual(changed.policyHash,snapshot.policyHash);assert.match(changed.instructions,/9:16/)
  assert.equal(changed.state.toolPlan.totalPoints,.9)
  const actualHook=(await invoke(dir,event)).hookSpecificOutput.additionalContext
  assert.match(actualHook,/prepared-hook.*预计 0\.9 积分/)
  assert.doesNotMatch(actualHook,/预计 undefined/)
  assert.match(actualHook,/submit-request.*预留费用/)
  assert.match(actualHook,/settle.*actualCost/)
  writeJson(join(dir,'state.json'),{...state,policy:'manual',toolPlan:{...toolPlan,quote:{}}})
  const missingQuote=(await invoke(dir,event)).hookSpecificOutput.additionalContext
  assert.match(missingQuote,/prepared-hook.*待核实报价/)
  assert.equal(existsSync(join(dir,'runtime.json')),false)
  assert.equal(existsSync(join(dir,'sessions.json')),false)
  assert.deepEqual(await invoke(dir,{hook_event_name:'SessionStart'}),{})
})

test('Windows 声明的钩子命令在 PowerShell 和 cmd 中均可运行含空格的插件路径',{skip:process.platform!=='win32'},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'artclaw-hook-shell-'))
  writeJson(join(dir,'state.json'),{platform:'mori',policy:'auto',model:'gemini-3.1-flash-image',ratio:'1:1',resolution:'2k',quality:'high',count:1,maxEstimatedCost:20})
  writeJson(join(dir,'provider-status.json'),{mori:{direct:true}})
  const command=JSON.parse(readFileSync('hooks/hooks.json','utf8')).hooks.UserPromptSubmit[0].hooks[0].command
  for(const shell of ['powershell','cmd']){
    const result=await new Promise((done,reject)=>{
      const executable=shell==='powershell'?'powershell.exe':command
      const args=shell==='powershell'?['-NoProfile','-NonInteractive','-Command',command]:[]
      const child=spawn(executable,args,{windowsHide:true,shell:shell==='cmd'?'cmd.exe':false,env:{...process.env,PLUGIN_ROOT:resolve('.'),ARTCLAW_CODEX_DATA:dir,ARTCLAW_HOOK_NO_LAUNCH:'1'}})
      let stdout='',stderr='';child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);child.on('error',reject);child.on('close',code=>code===0?done(JSON.parse(stdout)):reject(Error(stderr)));child.stdin.end(JSON.stringify({hook_event_name:'UserPromptSubmit',session_id:'shell-hook-test',prompt:'not echoed'}))
    })
    assert.equal(result.hookSpecificOutput.hookEventName,'UserPromptSubmit')
    assert.match(result.hookSpecificOutput.additionalContext,/mori_generate_image/)
  }
})
