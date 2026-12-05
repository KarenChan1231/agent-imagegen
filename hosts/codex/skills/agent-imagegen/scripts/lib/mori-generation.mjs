import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {readJson,writeJson,requireId} from './storage.mjs'
import {moriSettings} from './providers.mjs'
import {moriQuotedPoints,valueOf} from './mori.mjs'
import {reserve} from './budgets.mjs'

const LIBRARY_STYLE_LIMIT = 1
const libraryStyleLimitMessage = '一次只能用 1 个风格'

function selectedLibraryStyles(panelStyleIds, policy, { libraryStyleOverride, additionalLibraryStyleIds: additionalStyleIds = [] }) {
  if (!Array.isArray(additionalStyleIds) || additionalStyleIds.some(id =>
    typeof id !== 'string' || !id.trim() || id.trim().length > 120)) {
    throw new Error('additionalLibraryStyleIds 必须使用 Mori 库返回的风格 ID 数组')
  }
  if (additionalStyleIds.length > LIBRARY_STYLE_LIMIT) throw new Error(libraryStyleLimitMessage)
  if (libraryStyleOverride !== undefined && additionalStyleIds.length) {
    throw new Error('请只用一个字段指定本次 Mori 风格')
  }
  const chosen = libraryStyleOverride === undefined ? additionalStyleIds[0] : libraryStyleOverride
  if (chosen === undefined) return panelStyleIds
  if (policy !== 'auto') throw new Error('手动模式请在面板选择风格')
  if (chosen === null) return []
  if (typeof chosen !== 'string' || !chosen.trim() || chosen.trim().length > 120) {
    throw new Error('libraryStyleOverride 必须为真实的单个 Mori 风格 ID 或 null')
  }
  return [chosen.trim()]
}

export function prepareMori(directory,input,state,quote) {
  requireId(input.session,'session')
  if(input.session==='artclaw-global'||input.session.startsWith('app-'))throw new Error('生成任务需要真实聊天标识')
  if(state.policy==='off')throw new Error('全局生图已关闭')
  const requestId=requireId(input.requestId||randomUUID(),'requestId'),taskId=requireId(input.taskId||randomUUID(),'taskId')
  if(!/^[\w-]{8,100}$/.test(requestId))throw new Error('Mori clientRequestId 必须为 8–100 位字母、数字、下划线或连字符')
  const path=join(directory,'plans',`${requestId}.json`)
  const previous=readJson(path,null)
  const settings=moriSettings({...state,...input.options,ratio:input.options?.aspect||input.options?.ratio||state.ratio,model:input.model||state.model})
  if(settings.count>state.count)throw new Error('张数超过面板每批上限')
  const explicit=input.explicitOverrides||[]
  if(input.requestKind==='unrelated')throw new Error('无关型任务不触发生图')
  if(state.policy==='manual'&&(settings.model!==state.model&&!explicit.includes('model')||settings.quality!==moriSettings(state).quality&&!explicit.includes('quality')))throw new Error('手动模式保留 Mori 面板模型与质量')
  if(state.policy==='manual'&&(input.requestKind||'single')==='single')for(const key of ['aspect','resolution','count']){
    const original=moriSettings(state)[key]
    const alias=key==='aspect'?'ratio':key
    const lower=input.adjustmentReason==='budget'&&key!=='aspect'&&settings.count<=state.count&&parseInt(settings.resolution)<=parseInt(state.resolution)
    if(settings[key]!==original&&!explicit.includes(alias)&&!lower)throw new Error('Mori 手动单图按面板参数；载体让位需 requestKind=task')
  }
  const prompt=typeof input.prompt==='string'?input.prompt.trim():''
  const preparation=input.smartPreparation?valueOf(input.smartPreparation):null
  if(!prompt&&!preparation?.preparationId)throw new Error('缺少 prompt 或真实智能工具 preparationId')
  const totalPoints=moriQuotedPoints(preparation??valueOf(quote))
  if(totalPoints===null)throw new Error('需要 Mori 的真实 totalPoints 报价，不能用 ArtClaw 价格换算')
  const limit=Math.min(input.limit??state.maxEstimatedCost,state.maxEstimatedCost)
  if(!Number.isFinite(limit)||limit<=0||totalPoints>limit)throw new Error('Mori 报价超过本轮已允许预算')
  const preparedCanvas=preparation?.canvasId||(preparation?.preparationId&&input.canvasId)||(state.toolPlan?.preparationId===preparation?.preparationId?state.toolPlan?.canvasId:null)
  const canvasId=input.canvasId||preparedCanvas||state.canvasId
  if(!canvasId)throw new Error('先新建本任务画布，或使用面板明确钉住的画布')
  if(state.canvasId&&canvasId!==state.canvasId&&!input.replacementReason&&canvasId!==preparedCanvas)throw new Error('画布与面板钉住的 ID 不一致')
  if (input.arguments?.libraryStyleIds !== undefined) throw new Error('请在普通图 prepare 顶层使用 libraryStyleOverride')
  const panelStyleIds = [...new Set((Array.isArray(state.libraryStyleIds) ? state.libraryStyleIds : [])
    .filter(id => typeof id === 'string' && id.trim()))].slice(0, LIBRARY_STYLE_LIMIT)
  const libraryStyleIds = preparation?.preparationId
    ? previous?.libraryStyleIds ?? []
    : selectedLibraryStyles(panelStyleIds, state.policy, input)
  const identity=JSON.stringify({settings,prompt,canvasId,preparationId:preparation?.preparationId,arguments:input.arguments||{},libraryStyleIds})
  if(previous){if(previous.session!==input.session||previous.identity!==identity||input.taskId&&previous.taskId!==input.taskId)throw new Error('同一 requestId 不得改变 Mori 请求');return previous}
  const plan={platform:'mori',session:input.session,settingsProfile:'artclaw-global',requestId,taskId,limit,totalPoints,settings,prompt,canvasId,identity,libraryStyleIds,preparationId:preparation?.preparationId||null,arguments:input.arguments||{},stageCount:input.stageCount||1,toolCount:input.toolCount||1,createdAt:Date.now()}
  writeJson(path,plan)
  return plan
}

export function approveMoriPipeline(directory,input) {
  requireId(input.session,'session');requireId(input.taskId,'taskId')
  if(!['full','anchor','each'].includes(input.mode))throw new Error('长任务请选择 full、anchor 或 each')
  const file=join(directory,'approvals',`${input.taskId}.json`)
  const prior=readJson(file,null)
  if(prior&&prior.session!==input.session)throw new Error('长任务属于其他聊天')
  const stage=Number.isInteger(input.stage)?input.stage:0
  const limit = input.limit ?? prior?.limit
  if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) throw new Error('用户批准的 Mori 预算上限必须为正数')
  const value={session:input.session,taskId:input.taskId,mode:input.mode,approvedStage:input.mode==='anchor'&&stage>=1?Number.MAX_SAFE_INTEGER:stage,limit,at:Date.now()}
  writeJson(file,value);return value
}

function requireMoriStageApproval(directory, { taskId, session, stage = 0 }) {
  if (!Number.isSafeInteger(stage) || stage < 0) throw new Error('Mori 阶段编号必须为非负整数')
  const approval = readJson(join(directory, 'approvals', `${requireId(taskId, 'taskId')}.json`), null)
  if (!approval || approval.session !== session || (approval.mode !== 'full' && stage > approval.approvedStage)) {
    throw new Error('长任务或付费识别需先取得用户审核，使用 approve-pipeline 记录明确选择')
  }
  return approval
}

export function reserveMoriAnalysis(directory, input, state) {
  if (state.platform !== 'mori') throw new Error('请先选择 Mori 平台')
  if (state.policy === 'off') throw new Error('全局生图已关闭')
  requireId(input.session, 'session')
  if (input.session === 'artclaw-global' || input.session.startsWith('app-')) throw new Error('识别任务需要真实聊天标识')
  const approval = requireMoriStageApproval(directory, input)
  if (!Number.isFinite(approval.limit)) throw new Error('付费识别需先记录用户明确批准的积分上限')
  return reserve(join(directory, 'budgets.json'), {
    ...input, platform: 'mori', limit: Math.min(input.limit ?? approval.limit, approval.limit),
  }, state.maxEstimatedCost)
}

export function stageMori(directory,input,state) {
  const file=join(directory,'plans',`${requireId(input.requestId,'requestId')}.json`)
  const plan=readJson(file,null)
  if(!plan||plan.session!==input.session||plan.platform!=='mori')throw new Error('找不到本聊天的 Mori 请求')
  if(state.policy==='off')throw new Error('全局生图已关闭')
  const long=plan.stageCount>=2||plan.toolCount>=2||plan.totalPoints>25
  const approval = long ? requireMoriStageApproval(directory, { ...plan, stage: input.stage }) : null
  const canvas=valueOf(input.canvas||{})
  const revision=canvas.revision
  if(!Number.isInteger(revision)||revision<0)throw new Error('提交前重新 mori_read_canvas，传入真实 revision')
  if(canvas.id&&canvas.id!==plan.canvasId)throw new Error('读取的是其他画布')
  if(state.platform && state.platform!=='mori')throw new Error('平台已切换，不能把 Mori 请求交给 ArtClaw')
  const request={...plan.arguments,canvasId:plan.canvasId,expectedRevision:revision,clientRequestId:plan.requestId,maxPoints:plan.totalPoints}
  if(plan.preparationId){
    request.preparationId=plan.preparationId
    if(!request.position){let right=100,top=100;for(const node of canvas.nodes||[]){const x=Number(node.position?.x)||0,y=Number(node.position?.y)||0;right=Math.max(right,x+(Number(node.style?.width)||500));top=Math.min(top,y)}request.position={x:Math.round(right+80),y:Math.round(Math.max(top,100))}}
  }
  else{request.settings=plan.settings;request.prompt=plan.prompt;if(plan.libraryStyleIds?.length)request.libraryStyleIds=plan.libraryStyleIds}
  if(!/^[\w-]{8,100}$/.test(request.clientRequestId))throw new Error('Mori clientRequestId 必须为 8–100 位字母、数字、下划线或连字符')
  const stable=plan.submitRequest&&!input.revisionConflict?plan.submitRequest:request
  if (!plan.preparationId && stable.libraryStyleIds?.length > LIBRARY_STYLE_LIMIT) {
    throw new Error(libraryStyleLimitMessage + '，请核对旧请求状态后重新准备尚未提交的请求')
  }
  const budget=reserve(join(directory,'budgets.json'),{session:plan.session,taskId:plan.taskId,requestId:plan.requestId,maxCost:plan.totalPoints,limit:Math.min(plan.limit,approval?.limit??plan.limit),platform:'mori'},state.maxEstimatedCost)
  writeJson(file,{...plan,submitRequest:stable})
  return {...plan,submitRequest:stable,tool:plan.preparationId?'mori_run_smart_tool':'mori_generate_image',budget,submitted:false}
}
