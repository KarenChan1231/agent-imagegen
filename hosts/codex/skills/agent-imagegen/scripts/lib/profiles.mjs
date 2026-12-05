export const GLOBAL_PROFILE = 'artclaw-global'
export const PARAMETER_KEYS = ['platform', 'policy', 'model', 'ratio', 'resolution', 'mode', 'quality', 'count', 'maxEstimatedCost', 'canvasId', 'canvasName', 'saveDir', 'libraryStyleIds']

export function selectedProfile() {
  return GLOBAL_PROFILE
}

export function parameterValues(state) {
  return Object.fromEntries(PARAMETER_KEYS.map(key => [key, state[key]]))
}
