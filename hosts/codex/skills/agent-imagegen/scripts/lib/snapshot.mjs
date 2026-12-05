import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {readJson} from './storage.mjs'
import {GLOBAL_PROFILE,parameterValues} from './profiles.mjs'
import {modelsFor} from './providers.mjs'
import {panelModels} from './catalog.mjs'
import {moriQuotedPoints} from './mori.mjs'

export async function readSnapshot(dataDirectory,options={}) {
  process.env.ARTCLAW_CODEX_DATA=dataDirectory
  const host=await import('./host.mjs')
  const fallback=new URL('../../assets/catalog.json',import.meta.url)
  const catalog=readJson(join(dataDirectory,'catalog.json'),readJson(fallback,null))
  if(catalog)host.replaceModels(panelModels(catalog,structuredClone(host.MODELS)))
  const state=host.settingsOf(host.readState(),GLOBAL_PROFILE)
  const readiness={artclaw:options.artclawReady||Boolean(catalog?.verifiedAt),mori:options.moriReady||Boolean(readJson(join(dataDirectory,'provider-status.json'),{}).mori?.direct)}
  const models=modelsFor(state.platform,host.MODELS)
  const instructions=host.promptText(state,readiness)
  const policyHash=createHash('sha256').update(instructions).digest('hex').slice(0,20)
  const toolPlan=state.toolPlan?{
    ...Object.fromEntries(['preparationId','toolId','title','canvasId','at'].map(key=>[key,state.toolPlan[key]])),
    totalPoints:moriQuotedPoints(state.toolPlan),
  }:null
  return {session:options.session||null,settingsProfile:GLOBAL_PROFILE,settingsLabel:'全局共用参数',state:{...parameterValues(state),toolPlan},model:models.find(item=>item.id===state.model),policyHash,...(options.policyHash===policyHash?{}:{instructions})}
}
