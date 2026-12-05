// Mori model capabilities aligned with DSH v0.10.0, commit 630098329187dbfcdecae14274f4d24067ef06fc.
const MORI_QUALITY_LABELS = { low: '低', medium: '中', high: '高', xhigh: '超高', max: '极致' }
const MORI_QUALITY_IDS = ['low', 'medium', 'high', 'xhigh', 'max']
const MORI_QUALITY_3 = ['low', 'medium', 'high']
const MORI_QUALITY_5 = ['low', 'medium', 'high', 'xhigh', 'max']

const MORI_BANANA_ASPECTS = ['1:1', '3:2', '4:3', '5:4', '16:9', '21:9', '2:3', '3:4', '4:5', '9:16']
const MORI_GPT_ASPECTS = ['1:1', '2:1', '3:2', '4:3', '5:4', '16:9', '21:9', '1:2', '2:3', '3:4', '4:5', '9:16', '9:21']
const MORI_MJ_ASPECTS = ['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16']

export const MORI_MODELS = [
  {
    id: 'gemini-3.1-flash-image', label: 'Nano Banana 2', hint: '香蕉 · 快速创作', badge: 'B',
    ratios: MORI_BANANA_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: [],
  },
  {
    id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1', hint: '香蕉 · 渠道 2.1', badge: 'B',
    ratios: MORI_BANANA_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: [],
  },
  {
    id: 'gemini-3.0-pro-image', label: 'Nano Banana Pro', hint: '香蕉 · 精细创作', badge: 'B',
    ratios: MORI_BANANA_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: [],
  },
  {
    id: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 · 快速', hint: 'OpenAI · Flare · 快速出图', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_5,
  },
  {
    id: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 · 精修', hint: 'OpenAI · Sunburst · 精准编辑', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_5,
  },
  {
    id: 'gpt-image-2', label: 'GPT Image 2.0', hint: 'OpenAI · 图像创作', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_3,
  },
  {
    id: 'gpt-image-2.5', label: 'GPT Image 2.5', hint: 'OpenAI · 通用创作', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_3,
  },
  {
    id: 'gpt-image-2.5-flare', label: 'GPT Image 2.5 · 快速', hint: 'OpenAI · Flare · 快速出图', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_5,
  },
  {
    id: 'gpt-image-2.5-sunburst', label: 'GPT Image 2.5 · 精修', hint: 'OpenAI · Sunburst · 精准编辑', badge: 'G',
    ratios: MORI_GPT_ASPECTS, resolutions: ['1k', '2k', '4k'], qualities: MORI_QUALITY_5,
  },
  {
    id: 'midjourney/midjourney-v8.2', label: 'Midjourney V8.2', hint: '每组 4 张 · 按组计价', badge: 'M',
    ratios: MORI_MJ_ASPECTS, resolutions: ['1k'], qualities: [], batchUnit: '组',
  },
]

export const PLATFORM_IDS = ['artclaw', 'mori']
export const RENDER_KEYS = ['model','ratio','resolution','mode','quality','canvasId','canvasName']
export function modelsFor(platform, artclawModels) { return platform === 'mori' ? MORI_MODELS : artclawModels }
export function providerDefaults(platform) {
  return platform === 'mori' ? { model: MORI_MODELS[0].id, ratio:'1:1', resolution:'2k', quality:'high', canvasId:'', canvasName:'' } : { model:'gemini-3.1-flash-image', ratio:'auto', resolution:'auto', mode:'speed' }
}
export function switchProvider(base, patch) {
  const previous = PLATFORM_IDS.includes(base.platform) ? base.platform : 'artclaw'
  const platform = PLATFORM_IDS.includes(patch.platform) ? patch.platform : previous
  const remembered = { ...base.remembered }
  let next = { ...base, platform, remembered }
  if (platform !== previous) {
    remembered[previous] = Object.fromEntries(RENDER_KEYS.map(key=>[key,base[key]]))
    next = { ...next, ...providerDefaults(platform), ...remembered[platform] }
  }
  return next
}
export function moriSettings(state) {
  const model = MORI_MODELS.find(model=>model.id===state.model)
  if (!model) throw new Error('Mori 模型不受支持，请同步平台模型后重试')
  const resolution=String(state.resolution||'').toLowerCase()
  const settings = {model:state.model,aspect:state.ratio,resolution:resolution.toUpperCase(),quality:model.qualities.length ? state.quality : 'high',count:state.count}
  if (!model.ratios.includes(settings.aspect) || !model.resolutions.includes(resolution) || !Number.isInteger(settings.count) || settings.count<1 || settings.count>4 || model.qualities.length && !model.qualities.includes(settings.quality)) throw new Error('Mori 参数不在当前模型支持范围内')
  return settings
}
