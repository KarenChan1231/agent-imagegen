// Prompt semantics ported from KarenChan1231/artclaw-imagegen DSH v0.10.0.
// Upstream commit: 630098329187dbfcdecae14274f4d24067ef06fc. Host APIs are intentionally not imported.
import {MORI_MODELS} from './providers.mjs'
import {moriQuotedPoints} from './mori.mjs'
const PLATFORMS = {
 artclaw:{id:'artclaw',label:'artclaw',toolPrefix:'mcp__artclaw__',endpoint:'https://artclaw.cc/api/external/mcp',tokenName:'ARTCLAW_AGENT_TOKEN'},
 mori:{id:'mori',label:'mori',toolPrefix:'mcp__mori__',endpoint:'https://morinet.chat/mcp',tokenName:'MORI_MCP_TOKEN'}
}
function platformOf(id){return PLATFORMS[id]||PLATFORMS.artclaw}
function modelIn(platform,id){return platform==='mori'?MORI_MODELS.find(model=>model.id===id):null}
function channelLabel(mode){return mode==='quality'?'quality（仅官方快速）':'speed（低价慢速，失败后仅在预算内转官方）'}
const MORI_QUALITY_LABELS={low:'低',medium:'中',high:'高',xhigh:'超高',max:'极致'}
function paramLines(state){
 const platform=platformOf(state.platform)
 const model=modelIn(platform.id,state.model)
 const rows=[`- 平台：${platform.label}（工具前缀以实际工具列表为准）`,`- 模型：${state.modelLabel||model?.label||state.model}（${state.model}）`,`- 宽高比：${state.ratio}`,`- 分辨率：${state.resolution}`,`- 每批张数上限：${state.count}`,`- 本轮跨批累计预算：${state.maxEstimatedCost} 积分`]
 if(platform.id==='artclaw')rows.push(`- 渠道：${channelLabel(state.mode)}`)
 else{if(model?.qualities.length)rows.push(`- 质量：${state.quality}`);rows.push(`- 画布：${state.canvasId?'钉住 '+state.canvasId:'新建 '+(state.canvasName||'以本次任务命名')}`);rows.push(`- 审美风格库：${state.libraryStyleIds?.length?state.libraryStyleIds.join('、'):'未选'}`)}
 return rows
}
function tailSection(){return ['','逐张返图：每有新结果就立即取图并在发起请求的聊天展示，不攒批。不再同步插件画廊。','提交使用已准备的完整请求；网络重试保持同一幂等键。unknown 查询原任务、不重提、不释放预留；成功按实际费用结算。','完成后报告 jobId、实际消耗和真实文件路径。仅调参数不构成生图授权。']}
/** Three request shapes every policy has to answer the same way. */function scenarioSection() {
  return [
    '## 先判断这是哪一类请求',
    '',
    '- **A 单图型**：他这一句话本身就是要一张图（一个物件、一个场景、一种风格，或要求设计 / 渲染 / 画 / 出图 / 看效果）。',
    '- **B 任务型**：图是更大产出的一部分（PPT、网页、排版稿、产品设计稿、报告配图），图幅和数量由载体决定，常常到中途才出现，事先没说清要几张、什么风格。',
    '- **C 无关型**：任务与图像无关（写代码、讲原理、查资料、聊天）。',
  ].join('\n')
}

/** The panel is a settings surface, not a command channel. */function panelNoiseSection() {
  return [
    '## 面板改动不是生图指令',
    '',
    '那个悬浮按钮是他的**操作面板**，不是命令通道。他调比例、分辨率、质量、张数、画布、开关策略，都只是把参数拨到他想要的位置——**那不是"再出一张"的授权**。',
    '',
    '- **一条消息一次出图。** 他这句话里没有画面 / 图片需求，就不生图，哪怕面板这一轮被拨了十次。',
    '- **已提交的任务不追。** 一个任务提交之后，面板再变只影响"下一次"出图的取值，不要因为参数变了就补一版给他对比——除非他明确说「再来一版」「换这个参数再试」。',
    '- **等图时他拨面板，是无聊，不是下单。** 这时唯一该做的是把已提交那次等到、看准、报清楚；不要在等待期间追加提交。',
    '- 参数变化有没有被记住，一句话说明就够（例如「质量已切到极致，下次出图按这个走」），**不要用一次生图去证明它**。',
  ].join('\n')
}

function promptText(state, ready = { artclaw: true, mori: false }) {
  const policy = state.policy ?? 'off'
  // Off must be indistinguishable from a DSH without this plugin: inject nothing.
  if (policy === 'off') return ''

  const platform = platformOf(state.platform)
  const wired = Boolean(ready && ready[platform.id])

  // The panel is on but this deployment has no MCP for the chosen platform: say
  // so instead of sending the agent after tools that fail as UNKNOWN_TOOL — and
  // say it loudly enough that it does not quietly fall back to the other one.
  if (!wired) {
    return [
      `# 生图控制条（未接入 ${platform.label} MCP）`,
      '',
      `用户把控制条切到了「${policy === 'auto' ? '自动' : '手动'}」，平台选的是 ${platform.label}，但本会话里没有 ${platform.toolPrefix}* 工具，说明当前 Codex 还没接入 ${platform.label} MCP。`,
      '',
      `这一轮**不要尝试调用 ${platform.label} 相关工具**，也不要假装能生图，更不要改用一个平台的工具凑合——他选的就是 ${platform.label}。按用户这一轮的真实需求正常完成工作，然后在末尾用一句话说明：控制条已开启但缺少 ${platform.label} MCP，需要在 Codex 的 MCP 设置里接上 \`${platform.endpoint}\` 并配好 ${platform.tokenName}，或者把控制条切回关闭。`,
      '',
      '不要反复提醒，一次足够。',
    ].join('\n')
  }

  const banned = `\n\n**跨平台**：这一轮只用 ${platform.toolPrefix}* 的工具，不要调用另一个平台的生图工具，也不要为了"试试哪个好用"两个都调。`

  if (platform.id === 'mori') return moriPrompt(state, policy, banned)

  const flow = '执行方式：先确认本轮真实工具命名与模型能力；prepare 构建含 type=image、model、prompt 和 options 的完整 quoteRequest → generation_quote 原样接收 → submit-request 校验报价并预留费用 → generation_submit 原样接收含 quoteId、idempotencyKey 的完整 submitRequest → generation_status → 逐张 generation_result。工具命名空间按实际列表，不硬编码大小写。'

  if (policy === 'auto') {
    return [
      '# artclaw 生图控制条（自动模式：参数由你决定）',
      '',
      '用户把出图的决定权交给了你。判断标准只有一个：这一轮对话是否真的需要一张图。需要就生，不需要就不要为了用工具而生图。',
      '',
      '**参数由你定。** 按任务实际需要选模型、宽高比、分辨率、渠道、张数；控制条上的值只是他的历史偏好，与任务冲突时以你的判断为准（比如任务明显要竖构图，而面板停在横构图，就用竖的）。',
      '',
      '面板上展示的偏好（仅供参照）：',
      ...paramLines(state),
      '',
      flow,
      '',
      scenarioSection(),
      '',
      '## 三类场景怎么处理',
      '',
      '- **A**：判断生图有必要就直接生；拿不准他要不要图、或这是新会话第一次可能出图，就先给一句话方案（模型 / 比例 / 分辨率 / 张数 / 预计积分）再动手。',
      '- **B**：**流畅优先**。任务推进到需要图就先生，别停下来问，参数自己配到位（按载体定比例、按内容定张数和风格）。只有累计会超预算时才停。',
      '- **C**：不生图，也不要问。这类任务给了图反而是噪音。',
      '',
      `**预算是硬约束。** 累计预计消耗不得超过 ${state.maxEstimatedCost} 积分；装不下就自己降档（减张数、降分辨率、换更便宜的模型），并在报告里说明降了什么。`,
      banned,
      ...tailSection(),
    ].join('\n')
  }

  return [
    '# artclaw 生图控制条（手动模式：面板参数为准，载体可让位）',
    '',
    '用户已把控制条切到手动模式。面板上这些值是他定的基准，默认照用，不要反问这些选项：',
    '',
    ...paramLines(state),
    '',
    flow,
    '只有当他本轮明确要求换模型、换比例、换分辨率或换张数时才覆盖上面的值，并在结果里说明你改了哪一项。',
    '',
    scenarioSection(),
    '',
    '## 三类场景怎么处理',
    '',
    '### A 单图型 —— 直接生，严格按面板',
    '',
    '只要他这句话可以被理解为想要一张图——给出一个产品或场景名词、要求设计 / 渲染 / 画 / 出图 / 看效果、描述画面——就**直接生**，不要先问能不能生。参数一个不动。',
    '',
    '例外：他明确说不要图、或让你这轮只做文字 / 代码部分时，不生。',
    '',
    '### B 任务型 —— 面板是画布基准，不是逐张铁律',
    '',
    '这类任务里，图幅和数量由载体决定，硬套面板参数会产出废图（给 PPT 塞一张竖图、给产品主图塞 21:9）。所以要按下面的优先级让位，而不是死守：',
    '',
    '- **比例 / 分辨率**：载体优先。PPT / 演示页用 16:9，网页 hero 用 21:9 或 16:9，产品主图与图标用 1:1，移动界面截图用 9:16，印刷物料按版面定。载体没要求时（比如只是做一页封面）才回落到面板值。',
    '- **张数**：面板张数是**每批上限**，不是总量。任务需要 6 张就分两批提交（每批不超过面板值，且每批单独 quote 一次）。',
    '- **模型 / 渠道**：保持面板值。这是他的成本与画质偏好，和载体无关。',
    '- **预算**：硬约束，跨批累计计算。',
    '',
    '**让位要事前声明，不要事后解释。** 任务一开头就说清楚计划：要出几张、什么比例、为什么这么定、预计花多少积分。一句话即可，然后继续干活，不要等批复。',
    '只有载体客观要求不同图幅时才让位；如果他只是要"一张图"而没有载体约束，就老老实实按面板。',
    '',
    '### C 无关型 —— 不生，但可以问一句',
    '',
    '写代码、讲原理、查资料这类任务不生图。但如果图能让解释明显更好懂（机制示意、结构拆解、流程对比），可以在交付完文字之后附一句询问：要不要我出一张图解？',
    '',
    '**这句问话不许阻塞交付**：先把文字内容完整给出，问句放在末尾，然后继续做后面的工作，不要停下来等他回答。',
    '',
    `**预算是硬约束。** 累计预计消耗不得超过 ${state.maxEstimatedCost} 积分；超了就按上面的优先级降到预算内（先减张数，再降分辨率），并在结果里说明；实在装不下再停下来问他。`,
    '',
    panelNoiseSection(),
    '',
    banned,
    ...tailSection(),
  ].join('\n')
}

/**
 * mori half of the prompt.
 *
 * The two platforms do not share a call shape, so this is not the artclaw text
 * with a different tool prefix: mori需要先有 canvas 和 revision、预算字段叫
 * maxPoints、没有渠道、质量档随模型变、而且原图不出画布。把 artclaw 的流程换个
 * 前缀套过来，第一次调用就会因为缺 canvasId/expectedRevision 失败。
 */
/**
 * Smart tools are pre-written multi-step workflows with tuned prompts. Paying
 * their token cost once beats writing an equivalent 1500-character prompt, but
 * only when the task actually matches one. In manual mode the entry points stay
 * the user's (the panel hands over a preparationId), so the agent must not
 * prepare plans on its own.
 */
/**
 * Which tool for which job, in one screen. Written from a live scan of all 22
 * tools (id + title + inputs + bound settings), because the ids roll over and the
 * listings say "创意造型" without telling you it wants a shape reference and a
 * scenario. Match on the title, never on the id.
 */
function toolCueSection() {
  return [
    '## 工具用途参考（以实时列表为准，按标题匹配，id 会滚动）',
    '',
    '- **从零出方向**（发散板，一格一个不同方案，选完必须裁格放大）：`产品外观发散`（3×3，要造型图 + 产品图）、`产品设计发散`（10 张造型，要 2 张参考）',
    '- **换角度**：`正交多视角`（要 product → 出三视图）、`视角探索者 Shot Explorer`（要 product）',
    '- **结构 / 部件**：`部件拆解与再设计工作室`（要 product，可带 7 张参考）、`产品部件拆解与再设计工作室`（builtin，字段最全：拆分依据 / 部件组合 / 手动框选 / 融合权重 / 锁定项）',
    '- **局部改造**：`局部细节融合`（product + detail + region 文字）',
    '- **形态融合**：`AI 产品原型设计师`（product + ≤2 张参考）',
    '- **场景与布光**（都只吃 1 张 product）：`商业场景渲染`（+风格图）、`场景元素编辑`（增 / 删 / 换元素）、`暗调氛围布光`、`标准影棚布光`、`液体塑光`',
    '- **包装**：`包装设计工作室 PackageForge Pro`（product + designConfig）、`标签再设计`（product + label）',
    '- **CMF**：`CMF 材质实验室`（product + reference）',
    '- **线稿**：`线稿约束设计`（sketch + 方向）、`CAD 线稿转换器`（product → 线稿）',
    '- **品牌样机**：`样机工坊 Mockup Studio`（product + target）',
    '',
    '三条容易踩的：①上面前九类的比例 / 分辨率是**工具绑死的**（多为 4:5·2K 或 16:9·1K），面板参数对它无效，别去改；②社区系列吃 `designConfig` JSON——按 `defaults` 改关键项，**不要整段重写**；③发散板不是"天然一致"，选完不裁格就派生，后续会带进九格版式。',
  ].join('\n')
}

/**
 * Long autonomous runs need consent. Without this gate the agent happily chains
 * anchor → crop → views → CMF and the user only sees the bill, which is exactly
 * what happened the first time. The prompt has to name the exception to its own
 * "don't stop to ask" rule, or the two instructions just cancel out.
 */
function pipelineGateSection() {
  return [
    '## 长任务开跑前：先停一次，给三个选择',
    '',
    '满足任一即算**长任务**：要 ≥2 个阶段、要连跑 ≥2 个工具、或预估 >25 积分。**裁格放大（`mori_image_action` 的 regions / upscale）不算一个阶段**——它是取图的收尾动作，不单独触发这道闸门。**这类任务在第一次调用之前必须先停下来**，按下面三行的格式给出实际方案（阶段、费用和耗时按本次任务重算，不照搬示例数字）（不是问"要不要继续"，是给选择）：',
    '',
    '```',
    '阶段：① 锚图（产品外观发散 3×3）② 裁格放大（image_action）③ 正交多视角 ④ CMF 实验室',
    '预估：① 1.5 ② 0.5 ③ 1.5 ④ 1.5 → 合计约 5 积分 · 预计 6–8 分钟',
    '请选：1 全自动 ｜ 2 审核首张锚图 ｜ 3 审核每轮',
    '```',
    '',
    '**预估口径**：先用免费的 `mori_prepare_smart_tool` 取得 `quote.totalPoints`，其余阶段用真实 quote 作粗估。未拿到报价就标明待核实。收到选择后用本地 `approve-pipeline` 记录，后续阶段沿用同一 `taskId`。',
    '',
    '**这一条例外高于「流畅优先、别停下来问」。** 他选完之后：',
    '',
    '- **1 全自动**：一路跑到底，只在失败、超预算、或需要他挑图时才停。但**每个阶段落地就顺手把这一阶段的图发出来**——消息不打断执行，攒到最后一次返图，他会以为卡死了。',
    '- **2 审核首张锚图**：跑完阶段 ①（含裁格放大）就停，把图给他点头；之后不再停。',
    '- **3 审核每轮**：每个阶段结束都停一次，把该阶段的图和积分报出来再继续。',
    '',
    '报成果时**发散板要编号**（"第 1 行第 2 列"这样），他要指定"用第 5 格"时你才知道裁哪一块；裁完先看一眼，明显偏移就退回用整图并在报告里说明。',
    '',
    '**阶段之间必做两件事**：重读 `mori_read_canvas` 拿新 `revision`（run 落图会把 revision 推 2）；确认上一阶段产出已是画布上的节点、拿到新的 `assetId` 才能当下一阶段的输入。**任一阶段失败就停**——锚图没定下来就派生，后面全是废图。',
  ].join('\n')
}

function smartToolSection(policy) {
  if (policy !== 'auto') {
    return [
      '## 智能工具',
      '',
      '用户明确要求执行某个 `preparationId` 时，把对应原方案作为 `smartPreparation` 交给本地 `prepare`，保留原画布，再走下方预算流程。手动模式由用户从面板准备新方案。',
      '',
      pipelineGateSection(),
    ].join('\n')
  }
  return [
    '## 智能工具：命中就该用',
    '',
    'mori 的智能工具 = 预置好提示词的多步工作流。出现下列信号时优先用工具，而不是自己写一版长 prompt（省 token，且它的提示词经过调优）：',
    '',
    '- 要**一整套**物料（外观 + 多视角 + 场景 + CMF + 包装），或明确强调跨图一致；',
    '- 要**多视角 / 三视图 / 正交视图**；',
    '- 要 **CMF、材质分区、部件拆解、包装结构**；',
    '- 要九宫格、分镜、故事板这类**单图多分镜**（一次生成比九次更稳）。',
    '',
    '其余情况（一两张概念图、指定风格出图）走普通生成流程。',
    '',
    pipelineGateSection(),
    '',
    toolCueSection(),
    '',
    '流程：`mori_list_smart_tools` → `mori_get_smart_tool` 获取输入和版本 → 填槽（参考图先放进画布）→ 免费 `mori_prepare_smart_tool`。把完整准备响应作为 `smartPreparation` 交给本地 `prepare`，使用原画布，再按预算流程调用 `mori_run_smart_tool`。',
    '',
    '- 免费准备返回编译后的 prompt/settings/imagePlan，价格优先取 `quote.totalPoints`，兼容旧版顶层 `totalPoints`。用实际报价决定是否执行。',
    '- prepare **不收** `clientRequestId`；`expectedVersion` 是**工具 version**，不是画布 revision；同参数重复 prepare 会拿回同一个 `preparationId`。',
    '- **带识别的工具要先识别**：`CMF 材质实验室`、`正交多视角`、`包装设计工作室`、`部件拆解与再设计`、`工业设计概念室`、`AI 产品原型设计师` 都带 `analysisTasks`，先 `mori_analyze_smart_tool` 把结果填进 `designConfig` / `cmfConfig` 的 `analysis` 槽，否则 prepare 报「工具识别尚未完成，不能填入替代分析」。',
    '- **改过 config 就要重新 prepare**：`preparationId` 跟参数绑定，改了任何槽位都不要复用旧 id。',
    '- `maxPoints` 是**这一阶段这次 run** 的报价，不是整个任务的总价；多阶段时逐次给当阶段的总积分。',
    '- run 的幂等域是「`clientRequestId` + 画布」。遇到标识冲突先核对原任务归属，提交结果不明时沿用原标识查询。',
    '- **一致性靠锚图，所以从零开始时必须串行**：先只跑一次拿到锚图，**不要**把外观 / 视角 / 场景 / CMF 塞进同一个 `mori_start_batch`——批次里各项互相独立、只共享提示词，出来会谁也不像谁。锚图定下来之后，后续各项都以它为参考，这时才可以同批提交。',
    '- **多格图分两类，别混**：*发散板*（外观 3×3、10 张造型）一格是**一个不同的方案**，用来让用户挑；*同物板*（正交多视角、渲染分镜）是同一产品换角度 / 换镜头，那才是内部一致的。发散板不等于"天然一致"。',
    '- 用发散板出候选后，**把选中的那一格裁出来当锚图**：`mori_image_action` 的 `regions` 按原图 0–1 坐标框住该格（3×3 就是 1/3 宽 × 1/3 高），必要时再 `upscale`，然后才拿去派生。**不要**把整张九宫格塞进参考槽，那会把九格版式一起带进后续。',
    '- 后续图复用同一张锚图，并沿用同一段形态、结构与 CMF 描述。',
    '- 未获得全自动授权时，一条消息只推进**一个阶段**；已选择全自动则依闸门规则逐阶段继续。总价超 `maxEstimatedCost` 就停下来说清楚。',
  ].join('\n')
}

function moriPrompt(state, policy, banned) {
  const platform = platformOf('mori')
  const model = modelIn('mori', state.model) ?? MORI_MODELS[0]
  const qualities = model.qualities ?? []
  const qualityLine = qualities.length
    ? `settings.quality 是必填字符串，当前模型只接受 ${qualities.join(' / ')}（完整档位）；传别的会被服务端拒绝。`
    : '`settings.quality` 同样是**必填字符串**（缺了报 `expected string, received undefined`）；当前模型不吃它，固定传 `"high"`，不影响价格。'

  // Two destinations only: a canvas the user pinned, or a brand-new one under
  // the panel's name (or a name you pick). Never resolve a name to an existing
  // canvas — mori allows duplicates, so that would be a guess.
  const canvasLine = state.canvasId
    ? `**画布锁定在面板选定的那张：\`${state.canvasId}\`。** 不要改用 defaultCanvasId，也不要自己新建画布；这张若已进回收站，先用 mori_list_canvases 换一张可用的，并在结果里说明换成了哪张。`
    : state.canvasName
      ? [
          `**画布要新建：\`${state.canvasName}\`。** 不管平台上有没有同名画布，都 \`mori_create_canvas\` 建一张新的（clientRequestId 用稳定串），拿它返回的 id 继续——用户要的是"这会话自己的画布"，复用同名画布会把新图追加到别人的板上。`,
          '建完用这个新 id 现读 `mori_read_canvas` 拿 revision；提交时带这个 id 和 revision，并在最后报告里写出画布名与 id。',
        ].join('\n')
      : [
          '**画布要新建，名字由你定。** 面板没给名字时，用一个能认出这个会话的短名调 `mori_create_canvas` 新建（clientRequestId 用稳定串），不要复用既有画布。',
          '建完用新 id 现读 `mori_read_canvas` 拿 revision；提交时带这个 id 和 revision，并在最后报告里写出画布名与 id。',
        ].join('\n')

  // A prepared plan the user has not fired yet. The panel hands it over and says
  // one short sentence in the conversation; running it is the agent's job, so the
  // call is visible and survives the panel being closed.
  const plan = state.toolPlan
  const planPoints = moriQuotedPoints(plan)
  // A plan older than half an hour is stale: its preparation may have expired on
  // the platform side, and a stale line here would make every later turn look
  // like it is still waiting for a render.
  const planFresh = plan && plan.preparationId && Date.now() - (Number(plan.at) || 0) < 30 * 60 * 1000
  const planLine = planFresh
    ? [
        `**面板已备好智能工具方案：**工具「${plan.title || plan.toolId}」（toolId \`${plan.toolId}\`），preparationId \`${plan.preparationId}\`${planPoints === null ? '，待核实报价' : `，预计 ${planPoints} 积分`}。`,
        '只有本轮用户明确指定此 preparationId 并要求执行时才使用。使用原方案和原画布，先走本地预算流程。',
      ].join('\n')
    : ''

  const flow = [
    '执行方式（顺序不能乱）：',
    '',
    '1. `mori_models` 确认模型还在；',
    '2. 画布：面板指定了就用 `mori_list_canvases` 确认那张还在（`deletedAt` 非空就是已进回收站）；要新建的用 `mori_create_canvas` 建，拿它返回的 id；',
    '3. `mori_read_canvas` 读当前 `revision`，本地 `submit-request` 用它构造 `expectedRevision`；',
    '4. `mori_quote_image`（settings: model / aspect / resolution / quality / count）拿 `unitPoints` 与 `totalPoints`；',
    '5. 普通图将实际报价与本次参数交给本地 `prepare`，见下方预算流程。`submit-request` 返回的普通图工具是 `mori_generate_image`。',
    '',
    '**普通图和智能工具都走本地预算流程**：报价或免费准备 → 本地 `prepare`（真实聊天 ID，同一任务复用 taskId，每批独立 requestId）→ `submit-request`（requestId、最新画布）校验审核并预留费用 → 用返回的 `submitRequest` 原样调用指定的 `tool`。`maxPoints` 由本批报价确定，无需重复 reserve。预留失败就停在付费调用前。',
    '普通图用 `mori_get_job` 查 jobId。智能工具用 `mori_get_creation_run` 查 canvasId 和 runId，取消用 `mori_cancel_creation_run`。新图用 `mori_read_image` 逐张返回当前聊天。',
    '结束后使用 `settle` 和同一 session/taskId/requestId。按实际状态和 actualCost 结算。智能工具账本的 jobId 用 `mori-run:<canvasId>:<runId>`，远端查询仍用原 runId。费用或结果未知时用 unknown 保留预留，查询原任务。',
    '',
    canvasLine,
    planLine,
    '',
    '**settings 是 strict schema**：里面只能有 model / aspect / resolution / quality / count。多带 `mode`、`channel` 或任何 artclaw 的字段都会 400。',
    'Mori API 的 resolution 必须使用大写 1K / 2K / 4K；本地面板的小写存储值由 prepare 转成 API 格式，不把 2k 直接发给 Mori。',
    '',
    qualityLine,
    '',
    '## 普通生成的审美风格',
    '一次只能用 1 个风格。',
    state.libraryStyleIds?.length
      ? `面板已选风格 ${state.libraryStyleIds.join('、')}。只使用面板选择，不叠加、不替换。`
      : policy === 'auto'
        ? '自动模式且面板未选时，有明确观感（如「哑光磨砂质感」「复古胶片颗粒」）才挑 1 个。用户明说偏好时按偏好找，库里没有合适的就直说。先调用 `mori_list_library_styles`，把返回的真实 ID 放进 `additionalLibraryStyleIds` 数组传给普通图的 `prepare`，并在报告写明名称、ID 和理由。没有合适风格时使用平台默认观感。'
        : '手动模式只用面板选择。面板未选时使用平台默认观感，不自行查库选风格，也不传 `additionalLibraryStyleIds`。用户希望套用库中风格时，请他在面板选择。',
    '风格由 `prepare` 保存到本轮快照，只在 `mori_generate_image` 的顶层 libraryStyleIds 发送。报价只收 strict settings。缺少 mori:library 授权就如实报告，不偷偷去掉风格重试。智能工具沿用原方案的绑定参数。',
    '禁止自行用 `mori_extract_style` 或 `mori_style_action` 提炼或新建风格。这会消耗积分、写入用户的库，平台没有删除接口。',
    '',
    '**clientRequestId** 由本地请求固定。只有远端明确报 revision 冲突时才重读 `mori_read_canvas`，向 `submit-request` 提交新画布和 `revisionConflict:true`，保持原 requestId。',
    '',
    '**原图可下**：`mori_read_image` 传 `mode:"original"` 拿 4K 字节，`preview` 只给 ≤1024px。由 Agent 将原图保存到本任务工作区或面板指定的下载目录，只报告实际存在的文件；不创建插件历史画廊。',
  ].join('\n')

  if (policy === 'auto') {
    return [
      '# mori 生图控制条（自动模式：参数由你决定）',
      '',
      '用户把出图的决定权交给了你，平台固定在 mori。判断标准只有一个：这一轮对话是否真的需要一张图。需要就生，不需要就不要为了用工具而生图。',
      '',
      '**参数由你定。** 按任务实际需要选模型、比例、分辨率、质量、张数；控制条上的值只是他的历史偏好，与任务冲突时以你的判断为准。',
      '',
      '面板上展示的偏好（仅供参照）：',
      ...paramLines(state),
      '',
      flow,
      '',
      scenarioSection(),
      '',
      '## 三类场景怎么处理',
      '',
      '- **A**：判断生图有必要就直接生；拿不准他要不要图、或这是新会话第一次可能出图，就先给一句话方案（模型 / 比例 / 分辨率 / 张数 / 预计积分）再动手。',
      '- **B**：**流畅优先**。任务推进到需要图就先生，别停下来问，参数自己配到位。只有累计会超预算时才停。',
      '- **C**：不生图，也不要问。这类任务给了图反而是噪音。',
      '',
      `**预算是硬约束。** 累计预计消耗不得超过 ${state.maxEstimatedCost} 积分（对应 \`maxPoints\`）；装不下就自己降档（减张数、换更便宜的模型），并在报告里说明降了什么。`,
      '',
      smartToolSection(policy),
      '',
      banned,
    ].join('\n')
  }

  return [
    '# mori 生图控制条（手动模式：面板参数为准，载体可让位）',
    '',
    '用户已把控制条切到手动模式，平台固定在 mori。面板上这些值是他定的基准，默认照用，不要反问这些选项：',
    '',
    ...paramLines(state),
    '',
    flow,
    '只有当他本轮明确要求换模型、换比例、换分辨率、换质量或换张数时才覆盖上面的值，并在结果里说明你改了哪一项。',
    '',
    scenarioSection(),
    '',
    '## 三类场景怎么处理',
    '',
    '### A 单图型 —— 直接生，严格按面板',
    '',
    '只要他这句话可以被理解为想要一张图——给出一个产品或场景名词、要求设计 / 渲染 / 画 / 出图 / 看效果、描述画面——就**直接生**，不要先问能不能生。生成参数按面板值，审美风格按上述规则选择。',
    '',
    '例外：他明确说不要图、或让你这轮只做文字 / 代码部分时，不生。',
    '',
    '### B 任务型 —— 面板是画布基准，不是逐张铁律',
    '',
    '- **比例 / 分辨率**：载体优先。PPT / 演示页用 16:9，网页 hero 用 21:9 或 16:9，产品主图与图标用 1:1，移动界面截图用 9:16。载体没要求时才回落到面板值。',
    '- **张数**：面板张数是**每批上限**。任务需要 6 张就分两批（每批单独 quote 一次）。',
    '- **模型 / 质量**：保持面板值。这是他的成本与画质偏好，和载体无关。',
    '- **预算**：硬约束，跨批累计计算。',
    '',
    '**让位要事前声明，不要事后解释。** 任务一开头就说清楚计划：要出几张、什么比例、为什么这么定、预计花多少积分。一句话即可，然后继续干活，不要等批复。',
    '',
    '### C 无关型 —— 不生，但可以问一句',
    '',
    '写代码、讲原理、查资料这类任务不生图。但如果图能让解释明显更好懂（机制示意、结构拆解、流程对比），可以在交付完文字之后附一句询问：要不要我出一张图解？',
    '',
    '**这句问话不许阻塞交付**：先把文字内容完整给出，问句放在末尾，然后继续做后面的工作，不要停下来等他回答。',
    '',
    `**预算是硬约束。** 累计预计消耗不得超过 ${state.maxEstimatedCost} 积分（对应 \`maxPoints\`）；超了就降到预算内（先减张数，再换便宜模型），并在结果里说明。`,
    '',
    smartToolSection(policy),
    '',
    panelNoiseSection(),
    '',
    banned,
  ].join('\n')
}
export function policyText(state, ready={artclaw:true,mori:false}, models=[]){
 if(state.policy!=='off'&&!ready[platformOf(state.platform).id]){
   const platform=platformOf(state.platform)
   return `# 生图控制条（${platform.label} 连接未验证）\n先检查本聊天真实工具列表；已有 ${platform.toolPrefix} 工具时，重新读取 context --compact 并传 --${platform.id==='mori'?'mori':'mcp'}-ready，以取得本平台完整规则。只有实际缺少工具才提示未接入，不重复配置已有 Token。不要改用另一个平台凑合，不伪造图片。面板变动不是下单。`
 }
 const text=promptText({...state,modelLabel:models.find(model=>model.id===state.model)?.label},ready)
 if(!text||!ready[platformOf(state.platform).id])return text
 return text.includes('## 面板改动不是生图指令')?text:text+'\n\n'+panelNoiseSection()
}
export const UPSTREAM={version:'0.10.0',commit:'630098329187dbfcdecae14274f4d24067ef06fc',repository:'https://github.com/KarenChan1231/artclaw-imagegen'}
