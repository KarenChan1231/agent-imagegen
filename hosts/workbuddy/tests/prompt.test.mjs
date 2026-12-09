import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { promptText, DEFAULTS } from '../skills/agent-imagegen/scripts/prompt.mjs'

const ready = { artclaw: false, mori: true }
const state = (patch) => ({ ...DEFAULTS, platform: 'mori', ...patch })

test('历史里存了多个风格，提示词只带第一个 id', () => {
  const text = promptText(state({ policy: 'auto', libraryStyleIds: ['first-id', 'second-id', 'third-id'] }), ready)
  assert.match(text, /first-id/)
  assert.doesNotMatch(text, /second-id/)
  assert.doesNotMatch(text, /third-id/)
  assert.match(text, /每次最多 1 个/)
  assert.doesNotMatch(text, /最多 3 个/)
})

test('自动模式 + 面板已选：风格是默认值，可按需不带/更换，但绝不编造 id / 自建风格', () => {
  const text = promptText(state({ policy: 'auto', libraryStyleIds: ['picked-id'] }), ready)
  assert.match(text, /审美风格库已选 1 个/)
  assert.match(text, /libraryStyleIds: \["picked-id"\]/)
  assert.match(text, /面板这个是\*\*默认值\*\*，不是命令/)
  assert.match(text, /要求中性的图（形态比较、白底三视图、CMF 对照）这一次就不带这个字段/)
  assert.match(text, /绝不许先用它出一版、看到不对再回头纠正/)
  assert.match(text, /绝不编造 id/)
  assert.match(text, /绝不自己建风格/)
  assert.match(text, /mori_quote_image/)
  assert.match(text, /给它带风格/)
})

test('手动模式 + 面板已选：严格按面板，不许按图区分', () => {
  const text = promptText(state({ policy: 'manual', libraryStyleIds: ['picked-id'] }), ready)
  assert.match(text, /手动模式：这就是命令/)
  assert.match(text, /不替换、不加第二个、也不按图区分/)
  assert.match(text, /要按图分配风格就切到自动/)
})

test('手动模式 + 面板没选：不许自己加风格，也不许规定任何 id', () => {
  const text = promptText(state({ policy: 'manual', libraryStyleIds: [] }), ready)
  assert.match(text, /手动模式：不要自己加风格/)
  assert.match(text, /面板没选风格/)
  assert.match(text, /不要自己建风格/)
  assert.doesNotMatch(text, /libraryStyleIds: \[/)
  assert.doesNotMatch(text, /自动模式下这一轮可以自己挑/)
})

test('自动模式 + 面板没选：可以自己挑，但必须先读库、只传真 id、交代挑了哪个', () => {
  const text = promptText(state({ policy: 'auto', libraryStyleIds: [] }), ready)
  assert.match(text, /自动模式下这一轮可以自己挑/)
  assert.match(text, /mori_list_library_styles/)
  assert.match(text, /真实存在/)
  assert.match(text, /只传列表里/)
  assert.match(text, /逐张交代/)
  assert.match(text, /不带是常态/)
  assert.doesNotMatch(text, /手动模式：不要自己加风格/)
  assert.doesNotMatch(text, /libraryStyleIds: \[/)
})

test('两种模式都不许自建风格：不再出现「抽成风格」的诱导句', () => {
  for (const policy of ['auto', 'manual']) {
    const text = promptText(state({ policy, libraryStyleIds: [] }), ready)
    assert.doesNotMatch(text, /抽成风格/)
    assert.match(text, /绝不自己建风格|不要自己建风格/)
    assert.match(text, /mori_extract_style/)
    assert.match(text, /mori_style_action/)
  }
})

test('风格不在 settings 里、不影响报价，且封面字段事实写对', () => {
  const text = promptText(state({ policy: 'auto', libraryStyleIds: [] }), ready)
  assert.match(text, /在 settings 外面/)
  assert.match(text, /referenceCount/)
  assert.match(text, /没有封面图、没有 asset id/)
})

// --- v0.15.1 semantic sync: tool chain order, gate, opt-in ---

test('读表单段落出现在闸门之前，且清单工具名要求现查', () => {
  const text = promptText(state({ policy: 'auto' }), ready)
  const form = text.indexOf('## 出清单之前：先把候选工具的输入读完')
  const gate = text.indexOf('## 长任务开跑前：先停一次，给三个选择')
  assert.ok(form > -1 && gate > -1 && form < gate, '读表单段必须在闸门段之前')
  assert.match(text, /跳过这步，清单就是猜的/)
  assert.match(text, /工具名必须来自这一轮现查的表单/)
  assert.match(text, /模板故意不给：给了就被抄进清单/)
})

test('闸门四行模板带素材行，且无旧版写死工具名', () => {
  const text = promptText(state({ policy: 'auto' }), ready)
  assert.match(text, /阶段：（每阶段写：做什么 · 用哪个工具 · 它要求什么输入 · 我现在有没有）/)
  assert.match(text, /素材：（每个阶段工具的必填图槽，标 ✓\/✗/)
  assert.match(text, /预估：（每阶段写：大概几分 · 合计）· 预计多久/)
  assert.match(text, /请选：1 全自动 ｜ 2 审核首张锚图 ｜ 3 审核每轮/)
  assert.doesNotMatch(text, /阶段：① 锚图（产品外观发散 3×3）/)
})

test('闸门在第一个扣积分动作之前：analyze 也扣，且不许先 analyze 拿准价', () => {
  const text = promptText(state({ policy: 'auto' }), ready)
  assert.match(text, /`analyze` 与 `run` 都扣/)
  assert.match(text, /带 `analysisTasks` 的：读表单 → \*\*三选\*\* → `analyze` → `prepare` → `run`/)
  assert.match(text, /别为拿准价先 analyze，那是把付费挪到闸门前/)
  assert.doesNotMatch(text, /真正花钱的是 run。/)
  assert.match(text, /识别扣积分，排在闸门之后/)
})

test('素材核对理由改为省往返，prepare 会拦缺图槽而非静默', () => {
  const text = promptText(state({ policy: 'auto' }), ready)
  assert.match(text, /平台会在 `prepare` 时拦下缺的必填图槽并报「请添加 XX」/)
  assert.match(text, /先自查是为了省一轮往返/)
  assert.match(text, /补不上的阶段不要写进清单/)
  assert.match(text, /不是因为平台不拦/)
})

test('执行中可换工具：范围/预算/审核方式不变则直接换', () => {
  const text = promptText(state({ policy: 'auto' }), ready)
  assert.match(text, /执行中可以换工具/)
  assert.match(text, /只要交付范围、预算、审核方式没变/)
  assert.match(text, /加预算或改范围才回来问/)
  assert.match(text, /范围不能静默缩水/)
})

test('智能工具是 opt-in，索引表不是任务清单', () => {
  const text = promptText(state({ policy: 'auto' }), ready)
  assert.match(text, /智能工具：它更省事时才用，不是默认走这条路/)
  assert.match(text, /能就别动工具/)
  assert.match(text, /一次任务一个工具都不用，是正常结果，不是偷懒/)
  assert.match(text, /查表用的，不是任务清单/)
  assert.match(text, /别拿它当任务清单对着找活干/)
  assert.doesNotMatch(text, /智能工具：命中就该用/)
  assert.doesNotMatch(text, /出现下列信号时优先用工具/)
})

test('智能工具不吃 libraryStyleIds，风格只能靠参考图槽位', () => {
  const text = promptText(state({ policy: 'auto', libraryStyleIds: ['picked-id'] }), ready)
  assert.match(text, /智能工具不吃 `libraryStyleIds`/)
  assert.match(text, /风格只能靠工具自己的参考图槽位表达/)
})

test('风格按图算：中性图不带、逐张交代、工具 opt-in', () => {
  const text = promptText(state({ policy: 'auto', libraryStyleIds: [] }), ready)
  assert.match(text, /风格是按图算的，不是按任务算的；不带是常态/)
  assert.match(text, /要求中性/)
  assert.match(text, /这一次就不带/)
  assert.match(text, /判断只来自"这张图的用途"/)
  assert.match(text, /风格：默认「X」／未用（形态比较）／换成「Y」/)
  assert.match(text, /说不出名字的观感就不带/)
})

const artReady = { artclaw: true, mori: false }
const artState = (patch) => ({ ...DEFAULTS, platform: 'artclaw', ...patch })

test('画廊投递：默认保留 <会话id> 占位符以维持历史 parity', () => {
  const text = promptText(artState({ policy: 'auto' }), artReady)
  assert.match(text, /session=<会话id>/)
  assert.doesNotMatch(text, /session='sess-/)
})

test('画廊投递：传入 sessionId 时写真实会话值，且单引号包裹', () => {
  const text = promptText(artState({ policy: 'auto' }), artReady, 'sess-abc-123')
  assert.match(text, /session='sess-abc-123'/)
  assert.doesNotMatch(text, /session=<会话id>/)
  assert.match(text, /本会话 id 已由宿主写入投递片段/)
  assert.match(text, /面板会轮询本地参数桥/)
})

test('画廊投递：sessionId 里的单引号被转义，不会破坏 PowerShell 片段', () => {
  const text = promptText(artState({ policy: 'auto' }), artReady, "o'brien")
  assert.match(text, /session='o''brien'/)
})
