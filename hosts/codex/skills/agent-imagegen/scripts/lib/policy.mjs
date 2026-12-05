// Prompt semantics ported from KarenChan1231/agent-imagegen DSH v0.10.0.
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
function pipelineGateSection() {
  return [
    '## 长任务在第一次付费动作前确认审核方式',
    '',
    '满足任一条件即按长任务处理：至少 2 个阶段、至少 2 个工具，或预估超过 25 积分。裁格放大是取图收尾，费用仍计入预算。',
    '先查目录、读表单和核对素材，再列方案。素材已齐且无需付费识别的工具可先免费 prepare 拿报价。用户明确授权、核实识别费用和完成本地预留后，才调用付费 analyze。',
    '',
    '- **阶段**　<要交付什么 · 用哪个工具或路径>',
    '- **素材**　<每个必填图槽及现有素材 · 画布已有 / 导入 / 依赖哪个阶段产出>',
    '- **费用**　<已核实的识别和出图积分 · 待核实项 · 预计耗时>',
    '- **审核方式**　全自动 / 审核首张锚图 / 审核每轮',
    '',
    '缺少素材且无可行来源时，换可行路径或说明该交付项暂时做不了。费用待核实的阶段先写待核实，停在收费动作前。收到用户选择后用本地 approve-pipeline 记录，沿用同一个 taskId。',
    '',
    '- **全自动**　在已确认范围和预算内逐阶段返图，并继续执行。遇到失败、超预算或需要用户挑选时暂停相关阶段。',
    '- **审核首张锚图**　完成首张锚图（含必要的裁格）后等用户确认，获准后继续。',
    '- **审核每轮**　每阶段结束返图和报告积分，待用户确认再进入下一阶段。',
    '',
    '执行中可在约定的交付范围、预算上限和审核方式内改用适合的工具或普通生成，并说明原因。需要改变这些约定时重新确认。',
    '依赖前序图像的阶段，先用 mori_read_canvas 读最新 revision，确认前一步产出真实 assetId。如锚图失败，暂停依赖它的阶段。',
  ].join('\n')
}

function smartToolSection(policy) {
  const authorization = '付费识别和执行都要先核实费用并取得用户授权。调用 mori_analyze_smart_tool 前，用 approve-pipeline 记录本阶段审核与用户明确批准的总积分上限 limit，再用本地 reserve（operation=mori-analysis，填写同一 taskId、阶段 stage、独立 requestId 和识别费用上限 maxCost）预留。无法核实识别费用时先停。用这个 requestId 作为识别的 clientRequestId，使用 mori_get_tool_analysis 查询原识别任务。按实际费用调用 settle，金额未知时保留预留。'
  if (policy !== 'auto') {
    return [
      '## 智能工具',
      '手动模式由用户在面板准备方案。用户指定 preparationId 要求执行时，用原方案和原画布，走本地预算流程。用户仅要求完成表单的前置识别时，先核对实时表单和素材。',
      authorization,
      pipelineGateSection(),
    ].join('\n')
  }
  return [
    '## 按交付项选择智能工具',
    '',
    '先判断普通生成或编辑能否满足这项交付。只有专用工具有具体收益，例如锁定线稿、准确组织正交视图或按部件执行多步骤流程，才值得查候选。整套物料和跨图一致是规划信号，按各项用途分别选路径。全程普通生成也可以交付。',
    '按实际工具核对模型、画幅、分辨率与张数的限制，并衡量前置识别的积分和等待。已有图只需改局部时，明确编辑区域和保留内容，检查现有编辑能力。',
    '',
    '**先读表单，再给计划。** 调用 mori_list_smart_tools 挑出候选，再对拟纳入清单的工具逐个用 mori_get_smart_tool 现读 inputs、defaults、version 和 analysisTasks。核对 required 的图槽及真实素材来源，核对其他必填项和识别所需素材。用画布上真实的 assetId 填槽。平台 prepare 会校验必填图槽，提前检查可避免准备失败。',
    '',
    pipelineGateSection(),
    '',
    '素材齐备且无需付费识别时，免费 mori_prepare_smart_tool 可先拿报价，再走相应授权。需要识别时按下述付费流程完成识别，传真实 analysisRunIds，再 prepare。',
    authorization,
    '',
    '- 表单配置按 defaults 改所需字段。prepare 的 expectedVersion 是工具版本。改槽位或配置后重新 prepare。',
    '- 把完整准备响应作为 smartPreparation 交给本地 prepare，并用原画布。以 quote.totalPoints 为准，兼容旧版顶层 totalPoints，再走 submit-request 和 mori_run_smart_tool。maxPoints 是本次 run 的上限。已计入账本的识别费用需要和 run 报价核对，避免重复计算。',
    '- 跨图需保持同一设计时，先定锚图，再用锚图的 assetId 派生。锚图已确定且后续各项互不依赖时，可以在已授权的范围内同批提交。发散板给用户看时编号，裁出来当锚图的是选中的单格。裁偏时先修正裁区，再继续派生。',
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
    policy === 'auto'
      ? '自动模式按每张图的用途判断，优先遵循用户明确指定的风格范围。面板风格是默认值。形态结构比较、白底三视图、CMF 本色对照或色卡，普通图 prepare 传 libraryStyleOverride: null。需要特定观感时可沿用面板（省略该字段），或先用 mori_list_library_styles 查库，把更合适的真实 ID 作为 libraryStyleOverride。面板为空且观感不明确时，用平台默认观感。库里没有合适的就直说。'
      : '手动模式只用面板选择。面板未选时使用平台默认观感。希望每张图选择不同风格时，用户可以切到自动模式。',
    '一次请求里的图片共用同一风格，风格不同的图分开准备。本地 prepare 将最终选择保存为请求快照，只在 mori_generate_image 的顶层 libraryStyleIds 发送。报价只收 strict settings。交付时逐张交代风格名称及沿用、省略或替换的原因。缺少 mori:library 授权就如实报告，不偷偷去掉风格重试。',
    '智能工具只能用原方案编译的参数。风格需求可通过工具声明的参考图槽表达，按实际用到的参考图报告。',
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
      '- **B**：任务推进到需要图时，按交付项主动选参。长任务及付费识别适用下文的审核和预算规则。',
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
export const UPSTREAM={version:'0.10.0',commit:'630098329187dbfcdecae14274f4d24067ef06fc',repository:'https://github.com/KarenChan1231/agent-imagegen'}
