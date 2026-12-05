/**
 * Parity check: compare the WorkBuddy prompt renderer with the v0.12.x
 * read-only upstream module across representative states.
 *
 * SCOPE: this is a HISTORICAL 0.12.x byte-parity check. From DSH v0.15.1 on,
 * the smart-tool / style sections were semantically synced (tool-form-first
 * order, four-line gate, per-image styles, tool opt-in) but NOT copied
 * verbatim — the WorkBuddy panel is single-select and the gate template uses
 * placeholders. Do not point --upstream at 0.13+ and expect zero diffs;
 * those semantics are covered by tests/prompt.test.mjs instead.
 *
 * Only three host-specific rewrites are tolerated, all inside the gallery-drop
 * PowerShell snippet:
 *   1. `$d = ...`  -> the pending directory is rebased to this workspace
 *   2. `session=$env:DSH_SESSION_ID` -> `session=<会话id>` (no DSH env here)
 *   3. anything else must match verbatim, including every other `$` line.
 *
 * Usage:
 *   node check_parity.mjs
 *   node check_parity.mjs --upstream=<absolute path to another index.js>
 */
import { promptText as ported } from './prompt.mjs'
import { pathToFileURL } from 'node:url'

const DEFAULT_UPSTREAM = 'D:/DSH Workspace/artclaw MCP/additional host/workbuddy/port-source/index.js'
const arg = process.argv.slice(2).find((a) => a.startsWith('--upstream='))
const upstreamPath = arg ? arg.slice('--upstream='.length) : DEFAULT_UPSTREAM
const upstream = (await import(pathToFileURL(upstreamPath).href)).__test

function normalize(text) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (line.startsWith('$d = ')) return '$d = <HOST_PENDING_DIR>'
      return line
        .replaceAll('session=$env:DSH_SESSION_ID', 'session=<HOST_SESSION>')
        .replaceAll('session=<会话id>', 'session=<HOST_SESSION>')
    })
    .join('\n')
}

const base = upstream.DEFAULTS
const both = { artclaw: true, mori: true }
const artclawOnly = { artclaw: true, mori: false }
const moriOnly = { artclaw: false, mori: true }
const cases = [
  ['off', { ...base }, both],
  ['off-mori', { ...base, platform: 'mori' }, both],
  ['auto-artclaw', { ...base, policy: 'auto' }, artclawOnly],
  ['auto-artclaw-budget', { ...base, policy: 'auto', count: 4, maxEstimatedCost: 50, ratio: '9:16', resolution: '4k' }, artclawOnly],
  ['manual-artclaw', { ...base, policy: 'manual', count: 3, mode: 'quality' }, artclawOnly],
  ['manual-artclaw-noise', { ...base, policy: 'manual', canvasName: '概念板' }, artclawOnly],
  ['auto-mori', { ...base, policy: 'auto', platform: 'mori', quality: 'high' }, moriOnly],
  ['auto-mori-styles', { ...base, policy: 'auto', platform: 'mori', quality: 'high', libraryStyleIds: ['a', 'b', 'c'], canvasName: '概念板' }, moriOnly],
  ['manual-mori', { ...base, policy: 'manual', platform: 'mori', quality: 'high', libraryStyleIds: ['a', 'b', 'c'], canvasId: 'cv_1' }, moriOnly],
  ['manual-mori-plan', {
    ...base, policy: 'manual', platform: 'mori', quality: 'high',
    toolPlan: { toolId: 't1', title: '正交多视角', preparationId: 'p1', totalPoints: 5, at: Date.now() },
  }, moriOnly],
  ['not-wired-mori', { ...base, policy: 'manual', platform: 'mori', quality: 'high' }, artclawOnly],
  ['not-wired-artclaw', { ...base, policy: 'auto', platform: 'artclaw' }, moriOnly],
]

let failed = 0
for (const [name, state, ready] of cases) {
  const a = normalize(upstream.promptText(state, ready))
  const b = normalize(ported(state, ready))
  if (a === b) {
    console.log('PASS', name)
  } else {
    failed += 1
    console.log('FAIL', name)
    const al = a.split('\n'); const bl = b.split('\n')
    for (let i = 0; i < Math.max(al.length, bl.length); i += 1) {
      if (al[i] !== bl[i]) {
        console.log('  line', i + 1, '\n   upstream:', JSON.stringify(al[i]), '\n   ported:  ', JSON.stringify(bl[i]))
        break
      }
    }
  }
}
console.log(`TOTAL ${cases.length - failed}/${cases.length} (upstream: ${upstreamPath})`)
process.exit(failed ? 1 : 0)
