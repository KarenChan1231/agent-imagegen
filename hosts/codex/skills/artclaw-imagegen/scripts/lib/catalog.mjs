export function unwrapCatalog(value) {
  if (Array.isArray(value?.models)) return value
  if (Array.isArray(value?.structuredContent?.models)) return value.structuredContent
  for (const block of value?.content ?? []) {
    if (block.type !== 'text') continue
    try {
      const parsed = JSON.parse(block.text)
      if (Array.isArray(parsed.models)) return parsed
    } catch {}
  }
  throw new Error('需要 models_list 的完整结果或 {models: [...]}')
}

export function panelModels(catalog, originalModels) {
  const originals = new Map(originalModels.map(model => [model.id, model]))
  const converted = unwrapCatalog(catalog).models.filter(model => model.type === 'image').map(model => {
    const original = originals.get(model.id)
    const channels = (model.modes?.length ? model.modes : [model]).filter(channel => channel.available !== false)
    const prices = {}
    for (const channel of channels) {
      const pricing = channel.pricing ?? model.pricing ?? {}
      if (Number.isFinite(pricing.base)) {
        prices[channel.mode] = {
          auto: pricing.base,
          '1k': pricing.base,
          '2k': pricing.cost2k ?? pricing.base,
          '4k': pricing.cost4k ?? pricing.base,
        }
      }
    }
    const supported = model.supportedOptions ?? {}
    const intersect = (local, remote) => local?.length && remote?.length
      ? local.filter(value => remote.includes(value))
      : remote ?? local ?? []
    const optionsByMode = Object.fromEntries(channels.map(channel => {
      const options = channel.supportedOptions ?? supported
      return [channel.mode, {
        ratios: intersect(original?.ratios, options.ratios),
        resolutions: intersect(original?.resolutions, options.resolutions),
      }]
    }))
    return {
      id: model.id,
      label: model.name ?? original?.label ?? model.id,
      hint: model.reason ?? original?.hint ?? model.name ?? model.id,
      available: model.available !== false && channels.length > 0,
      modes: channels.map(channel => channel.mode),
      ratios: intersect(original?.ratios, supported.ratios),
      resolutions: intersect(original?.resolutions, supported.resolutions),
      countMax: Math.min(4, supported.countMax ?? 4),
      prices,
      optionsByMode,
    }
  })
  const order = new Map(originalModels.map((model, index) => [model.id, index]))
  return converted.sort((left, right) => (order.get(left.id) ?? 999) - (order.get(right.id) ?? 999))
}
