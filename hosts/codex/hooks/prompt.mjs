import {join,dirname,resolve} from 'node:path'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawn} from 'node:child_process'
import {readSnapshot} from '../skills/artclaw-imagegen/scripts/lib/snapshot.mjs'

export function hookOutput(snapshot,event='UserPromptSubmit') {
  if(event!=='UserPromptSubmit'||!snapshot.instructions||snapshot.state.policy==='off')return {}
  const context=`全局生图控制（只影响需要图像的任务，当前平台 ${snapshot.state.platform}）。ARTCLAW_POLICY_HASH=${snapshot.policyHash}\n后续读参可用 context --compact --policy-hash ${snapshot.policyHash}，参数未变时不重复读取规则。按 artclaw-imagegen 技能的完整请求与预算流程执行。\n\n${snapshot.instructions}`
  if(context.length>24000)throw new Error('策略内容超出钩子的固定上限')
  return {hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:context}}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try {
    let raw='',size=0
    for await(const chunk of process.stdin){size+=chunk.length;if(size>2*1024*1024)throw new Error('事件过大');raw+=chunk.toString('utf8')}
    const input=JSON.parse(raw||'{}')
    const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
    const data=process.env.ARTCLAW_CODEX_DATA||join(process.env.CODEX_HOME||join(homedir(),'.codex'),'skills/artclaw-imagegen/data')
    if(input.hook_event_name==='SessionStart'){
      if(process.platform==='win32'&&process.env.ARTCLAW_HOOK_NO_LAUNCH!=='1'){
        const child=spawn(process.execPath,[join(root,'skills/artclaw-imagegen/scripts/bridge.mjs'),'float'],{windowsHide:true,detached:true,stdio:'ignore',env:{...process.env,ARTCLAW_CODEX_DATA:data}})
        child.on('error',()=>{});child.unref()
      }
      process.stdout.write('{}\n')
    }else {
      const snapshot=await readSnapshot(data,{session:input.session_id})
      process.stdout.write(JSON.stringify(hookOutput(snapshot,input.hook_event_name))+'\n')
    }
  }catch{
    process.stdout.write(JSON.stringify({systemMessage:'生图控制钩子未能读取本地策略，请按技能读取当前参数；本钩子不会阻断消息或提交生图。'})+'\n')
  }
}
