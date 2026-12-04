# DSH 功能对齐记录 · Codex 0.7.0

基准：[KarenChan1231/artclaw-imagegen](https://github.com/KarenChan1231/artclaw-imagegen)，DSH v0.10.0，commit `630098329187dbfcdecae14274f4d24067ef06fc`。对照 index.js、client.js、README、DETAIL 和 KNOWN-LIMITATIONS；上游克隆只读，不安装 DSH 插件。

界面与审美风格已跟进 DSH v0.12.9，commit `59e04e73018aa31f82e21712d1b206db5772bec5`。原生面板按同一控件顺序、分组、尺寸和深色配色重排；Mori 黑紫主题、画布同行按钮、智能工具叠层、模式与模型之间的审美风格选择均已实现。不恢复用户明确移除的会话方案和生图历史。

## 功能映射

| DSH 功能 | Codex 实现 | 验证与差异 |
| --- | --- | --- |
| 输入框附近胶囊 | 原生 WPF 常驻悬浮胶囊，点击展开 | 实际 WPF 渲染测试；仍是本地辅助窗口，无 Codex composer slot |
| 关闭/自动/手动 | 共用模式；按当前平台生成动态策略 | 关闭注入为空；两种启用模式测试通过 |
| ArtClaw/Mori 切换 | 两平台保留各自参数，共用张数上限与预算设置 | 模型/比例/分辨率/质量/渠道隔离测试通过 |
| ArtClaw 模型和正式报价 | models_list 同步，完整 quoteRequest/submitRequest，兜底预算 | 既有真实报价协议保留；本轮不付费生成 |
| Mori 质量、模型、分辨率 | 对齐 10 个上游模型快照及 0/3/5 质量档，1K/2K/4K | 模型能力与原生 UI 测试；实时变化须由 mori_models 核实 |
| Mori 动态估价 | 原生 Mori quote，无本地换算价格，60 秒缓存 | 真实账号报价通过；分辨率发送大写 1K/2K/4K |
| Mori 审美风格 | 真实目录、搜索、单选、恢复默认、面板内悬停封面；顶层 libraryStyleIds | 77 项目录与封面实测；选择上限、快照与报价隔离回归通过；未付费生成 |
| Mori 画布 | 新建、列表、钉住、修改时间/默认标记；15 秒缓存 | 真实画布列表/revision 已读；不新建或修改画布 |
| 智能工具目录与表单 | 分类、搜索、收藏、详情、条件字段、预设、嵌套配置、画布素材筛选与预览、文件上传和拖入 | 按平台返回的字段显示控件；独有网页交互用通用表单回退 |
| prepare → Agent 执行 | 免费 prepare，复制带 preparationId 的指令到目标聊天 | 不自动发消息；不识别活跃聊天，付费 run 交给实际 MCP |
| 必需识别 | 显示识别入口、复制任务、回填实际 analysisRunIds | 需真实 Mori 工具；不伪造分析 |
| 提示词 section 注入 | 官方 UserPromptSubmit Hook；Skill/context 使用同一策略生成器 | 独立进程输出协议已测；宿主须审阅信任，实际自动注入未实测 |
| 启动胶囊 | SessionStart Hook 启动本地单例助手 | 单例启动已测；宿主自动触发待信任后验证 |
| 单图/载体任务/无关任务 | 保留三类判定、自动/手动语义、载体让位事前说明 | 策略内容及本地请求约束测试 |
| 调参不是下单 | 两平台、两种模式都注入；已提交请求不受后续调参影响 | 策略及不可变请求测试 |
| Mori 长链、锚图、一致性 | 三种审核方式、阶段闸门、原画布/方案、裁格后派生 | 本地闸门/预算/幂等已测，真实长链未跑 |
| 预算与结算 | taskId 跨批预留；unknown 保留，实际费用去重；分平台记账 | 测试含 Mori 小数；不拿 ArtClaw 余额换算 |
| 原图 | Mori original 图片块或同源鉴权 download.url 到任务目录，默认不覆盖 | 模拟字节、下载、跨域拒绝及 401；真实 4K 未实测 |

## 按用户要求保留的差异

- **只用全局参数**，不恢复 DSH 的会话独立设置、聊天登记、方案选择；Mori canvasId 也属于全局偏好。每次普通任务若选“新建画布”，Agent 为该任务创建新画布。
- **无生图历史 UI**，不轮询历史、不复制结果到插件画廊。旧数据仍保留；兼容历史内部接口未当作用户入口。
- 悬浮按钮与宿主面板分开；原生窗口按 DSH 深色截图和 CSS 对齐配色、布局、控件高度和细滚动条。浅色主题暂不自动跟随宿主。兼容网页/MCP App 仅基础参数，完整 Mori 表单与风格选择用原生面板。
- 素材选择可用名称和 assetId 操作，尚无 DSH 的悬停缩略图、拖拽上传或嵌套 JSON 专用编辑器；颜色/未知字段使用通用输入。optionConditions 的独立选项联动尚未实现，服务端 prepare 最终校验；已实现字段级显隐、禁用与条件必填。
- DSH 可直接把工具方案交给当前 agent；Codex 全局窗口不绑定聊天，使用复制执行指令交接，用户选择接收图片的聊天。
- DSH 的发布检查、自动更新和安装接口不移植为远端写操作。Codex 开发包独立打包；不下载 DSH release 覆盖 Codex，不推送 GitHub、不创建 PR/Release。

## 提示词注入内容

`scripts/lib/policy.mjs` 移植上游的场景判定、ArtClaw/Mori 自动与手动、渠道/质量偏好、画布规则、strict settings、智能工具用途、长任务审核及锚图流程。移除了会话绑定和插件画廊指令，并适配完整请求、预算账本及全局方案交接。

上游工具标题/预估示例是用途参考，当前目录、schema、真实 quote 优先；不把固定“22 个工具”或示例积分当成现状。未验证连接时先检查当前工具列表再读取完整规则，不要求重复配置已有 Token。只注入所选平台，不把整个 README 或两个平台规则同时塞给模型。policyHash 支持本轮后续读参去重。

Hook 不读取网络、不记录用户消息、不付费提交。每次消息开始时读取全局状态；消息处理中改参则每批 context 再读取；已提交任务不重开。Codex 插件 Hook 支持和用户信任规则见 [官方 Hooks 文档](https://learn.chatgpt.com/docs/hooks)、[插件打包文档](https://developers.openai.com/plugins/build/plugins)。宿主对新 Hook 的信任是后续启用步骤，本轮没有绕过或改写信任状态。

## 未验证范围

2026-12-03 Mori 已接入，真实查询通过：10 个图像模型、22 个智能工具、工具定义、10 个可访问画布及现有画布 revision、普通图报价。实测修正了 API 要求大写分辨率的问题。付费生成、智能工具 prepare/run、作业状态/扣费和原图下载仍仅本地模拟验证，不能宣称完整生成链路已跑通。凭据 helper/OAuth 只通过宿主真实工具支持，原生窗口直连未覆盖。

官方 Hook 的独立进程和 JSON 协议已测试；实际 Codex 桌面信任、触发和提示词到达模型仍待宿主验证。不能宣称已实现 DSH 同等的输入框 UI 或透明后台注入。

0.5.1 修复宿主发现链路：当前 Codex 对通用 Agent Plugins 格式会跳过插件钩子，即使该清单含 hooks；同样内容用 Codex 兼容清单就能发现。因此 Codex 安装目录及发行 ZIP 只使用 `.codex-plugin/plugin.json`，源码根 plugin.json 保留参考，不安装。安装后必须通过真实 `plugin/read` 和 `hooks/list` 发现 SessionStart、UserPromptSubmit，未信任状态也应列出；没有条目不能归因为等待用户信任。另修正通用 MCP cwd 不允许外部绝对路径的问题。

不虚构 Mori 尚未公开的工具创建/发布、网页 Tool Builder 规则/绑定/组等接口。按用户要求在本机安装 0.5.0，未进行 GitHub 推送、PR 或 Release 操作。
