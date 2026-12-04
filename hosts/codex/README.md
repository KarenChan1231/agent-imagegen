# ArtClaw / Mori 悬浮生图按钮 · Codex 适配版 0.7.0

> **要安装？** 直接看 [`GUIDE.md`](GUIDE.md)——安装、升级、钩子信任、发版契约都在那里。下文是这一版的改动说明与开发验证，不含安装步骤。

对照 DSH 插件 v0.10.0（commit `630098329187dbfcdecae14274f4d24067ef06fc`）移植参数、执行策略与提示词内容。保留原生常驻悬浮胶囊；所有聊天只用全局参数，没有聊天绑定、方案选择或生图历史。图片逐张返回发起请求的聊天，旧参数与历史文件保留。

界面对照 DSH **0.12.9**（commit `59e04e73018aa31f82e21712d1b206db5772bec5`）：标题、平台分段、画布名→选择/新建/刷新同行→状态、智能工具、模式、审美风格、模型、比例、分辨率/质量、张数、参数摘要、费用、预算、下载目录。Mori 使用同款黑紫配色与 560px 面板，移除“已验证”成功状态文案；智能工具覆盖在参数面板内。

风格库支持搜索、单选、恢复平台默认观感及面板内封面预览，选择保存在全局参数。普通生成使用顶层 libraryStyleIds，报价和智能工具的准备方案不混入风格字段。已只读实测 77 项风格目录和一张预览，没有生成图片。

Mori 智能工具支持按分类浏览、搜索、收藏和打开独立工具表单。可以选择画布素材、拖入或上传参考图，按工具定义编辑嵌套设计配置。准备方案后显示报价、工具参数和可展开的提示词，执行指令可复制到需要接收图片的聊天。

0.5.1 修复钩子未被 Codex 发现：当前客户端会跳过通用 Agent Plugins 清单里的钩子，因此本机安装和 Codex ZIP 使用 `.codex-plugin/plugin.json`，不附带会抢先被识别的根 plugin.json。源码保留通用清单作未来兼容参考；不要把它复制进当前 Codex 安装包。安装器还会通过真实 `plugin/read` 和 `hooks/list` 检查两个钩子及 MCP，而不只检查文件或 JSON。保留既有全局参数与数据，不更新 GitHub。

## 本轮改动

- ArtClaw / Mori 一键切换，分别记住模型、比例、分辨率、渠道/质量及 Mori 画布偏好；模式、每批上限、预算全局共用。
- Mori 增加画布新建/钉住、动态报价、质量档位、智能工具目录、条件表单、默认 JSON、预设及参考图入口；只准备方案，付费执行交给目标聊天。
- 移植单图/载体配图/无关任务、自动/手动、跨批预算、面板变动不是下单、锚图一致性及长任务三种审核方式。
- 使用 Codex 官方 UserPromptSubmit Hook 注入当前平台规则，关闭时为空；SessionStart Hook 启动单例悬浮按钮。这是受支持的消息前钩子，本地窗口仍不是输入框内置 UI。
- 完整保留 ArtClaw quoteRequest / submitRequest 的公共字段，避免漏传 prompt；Mori 使用自己的 strict settings、revision、maxPoints 与稳定 clientRequestId，不混用价格或余额。

## 使用与本地更新

0.7.0 起，悬浮面板底部可检查并安装插件更新。安装、钩子和统一发行契约见 [Codex 接入说明](GUIDE.md)。

需要 Windows、.NET Framework 4.8、Node.js 22+、支持插件 Hooks 的 Codex，以及所选平台的 MCP。运行包自带编译后的 WPF 程序和 MCP 服务，不需要 npm 安装依赖。

本地更新命令（本次已执行）：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Update -Float
```

安装器保留原数据，通过本地 marketplace 注册同一插件身份。新 Hook 必须由用户在 Codex 的钩子管理中审阅并信任才会运行；安装不等于已信任，不使用跳过信任的开关。CLI 可通过 `/hooks` 审阅；桌面若未呈现该入口，Hook 的真实激活状态须另行核实。未启用时 Skill 仍可通过 `context --compact` 读取相同策略。

点击胶囊展开、拖动移动，Escape/×/点击外部收起，右键退出。修改自动保存，新聊天无需登记或发打开口令。Codex/ChatGPT 在前台时显示，其他应用前台时隐藏。不设置 Windows 开机自启，不修改 Codex 安装文件。

Mori 未连接时明确显示连接状态，不加载虚构目录或价格。原生面板可读取 Codex 已有 HTTP MCP 的固定头、环境变量头或 bearer 环境变量，凭据只在内存使用；OAuth/凭据 helper 等连接方式通过聊天实际 MCP 工具执行，面板直连尚不支持。不会复制 ArtClaw Token 到新配置。

## 开发与验证

```powershell
npm install
npm run build
npm run build:native
npm test
powershell -ExecutionPolicy Bypass -File .\scripts\package.ps1
```

38 项本地测试覆盖实际 Codex 加载发行包、WPF 渲染与 DSH 控件顺序、平台切换、风格选择上限/参数快照与报价隔离、条件表单、钩子独立进程、Windows 两种 shell 的实际钩子命令、预算/幂等/跨平台费用隔离及 MCP/HTTP 链路。测试使用临时数据和模拟 Mori 响应，没有调用付费生成。

Mori 的真实连接、模型、画布、工具目录/定义和普通图报价已实测；付费生成、智能工具准备/执行和原图下载未执行。Hook 输出协议已验证，Codex 宿主信任后的实际注入尚未实测。兼容 MCP App/网页只含基础参数，Mori 完整表单使用原生面板。

CLI 示例（`<bridge>` 为技能 scripts/bridge.mjs）：

```text
node <bridge> float --expand
node <bridge> context --compact
node <bridge> mori --input <JSON文件>
node <bridge> prepare --input <JSON文件>
node <bridge> submit-request --input <JSON文件>
node <bridge> float-stop
```

请求协议：[ArtClaw](skills/artclaw-imagegen/references/generation.md)、[Mori](skills/artclaw-imagegen/references/mori.md)。后台只监听回环地址并鉴权；数据目录可用 ARTCLAW_CODEX_DATA 覆盖。参数与任务归属分开，任务仍用真实聊天标识。

## 来源

DSH 源码只用于对照，不安装也不修改。原始 `artclaw-imagegen-0.2.1.zip` 保持不变，SHA-256：`6DC20CF7DB44D43F3D2527129B16CAD54D8D3EE1C366BA94866461234ABEAF03`。

本地适配的来源与修改见 [NOTICE](NOTICE)，上游许可证见 [LICENSE](LICENSE)。DSH 更新包不适用于 Codex；此仓库的开发、打包与远程发布分开，本轮没有任何远程写入。
