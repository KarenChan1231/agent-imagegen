/** Run every hosts/workbuddy self-test. Mirrors the repo's TOTAL n/n output. */
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = resolve(fileURLToPath(new URL('.', import.meta.url)))
const host = resolve(here, '..')
const tests = readdirSync(join(host, 'tests')).filter((f) => f.endsWith('.test.mjs')).sort()
let total = 0
let passed = 0
let failed = 0
for (const file of tests) {
  const run = spawnSync(process.execPath, ['--test', join(host, 'tests', file)], {
    cwd: host, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  })
  const out = String(run.stdout || '') + String(run.stderr || '')
  const m = out.match(/# pass (\d+)[\s\S]*?# fail (\d+)/)
  if (m) {
    const p = Number(m[1])
    const f = Number(m[2])
    total += p + f
    passed += p
    failed += f
    console.log(`${f === 0 ? 'PASS' : 'FAIL'} ${file.padEnd(24)} ${p}/${p + f}`)
  } else {
    failed += 1
    console.log(`FAIL ${file.padEnd(24)} no test summary\n${out.slice(-1200)}`)
  }
}
console.log(`TOTAL ${passed}/${total}`)
if (failed > 0) process.exitCode = 1
