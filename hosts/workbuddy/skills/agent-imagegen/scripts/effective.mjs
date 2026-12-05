/**
 * Report the parameters that MUST be used for the next generation run.
 * The merge itself lives in params.mjs so the injected prompt text and this
 * report can never disagree.
 *
 * Usage (run from the workspace root):
 *   node <skill-dir>/scripts/effective.mjs [session-id]
 */
import { resolveEffective } from './params.mjs'

const session = process.argv[2] || ''
process.stdout.write(JSON.stringify(resolveEffective({ session }), null, 2) + '\n')
