# 已知宿主硬限制（WorkBuddy 版）

类比主线 `KNOWN-LIMITATIONS.md` 第五节「宿主差异：Codex 端参数只能全局」。这里记录的是**宿主给不了的东西，不是待办**，别当成 bug 去修。

## 一、参数只能全局一份 —— 不是会话级

**结论：WorkBuddy 版的参数是「全局一份」，做不到会话隔离。**

链路是这样的：

- 用户级 `~/.workbuddy/settings.json` 的 `UserPromptSubmit` hook 对**所有对话、所有工作区**生效；
- 参数桥由扩展 `service` 在宿主启动时拉起，**只有一个** `artclaw-imagegen/panel-state.json`，路径由 `assets/extension/bridge-service.json` 固定；
- 面板把参数写进那一份文件，提示词每轮从那一份文件渲染。

WorkBuddy 的 hook 拿不到稳定、跨进程可用的会话标识，参数桥也没有按会话分桶的存储。硬凑一个键，会在重开对话 / 并行任务时错位，比「可见的全局一份」更难排查。

**后果（和 Codex 版同类，但影响面更大）**：

- 在 A 对话里把平台切到 mori，B 对话下一次生图也会走 mori；反过来一样。
- 并行跑两个生图任务时，后一次面板改动会覆盖前一次的参数；两个任务会读到同一份 `policy / model / canvasId / libraryStyleIds`。
- 审美风格是单选且全局的那一个：A 对话选的风格，B 对话的出图也会带上。
- 「关闭」策略同样是全局的：面板点关闭后，**所有**对话都不再收到控制条注入，直到重新切回自动 / 手动。
- 关掉浮窗**不等于**关闭策略：关窗只调 `wb.windows.close()`，不写 `panel-state.json`、不停桥、不停 hook。

**多任务并行时请一次只跑一个平台的活，或开跑前先把参数切好。**

## 二、提示词落在每轮用户消息，不是 system prompt section

DSH 用 `ctx.systemPrompt.section(...)` 常驻注入；WorkBuddy CLI 没有等价能力，所有 hook 输出都被包成 `<system-reminder data-role="hook">` 追加到**本轮用户消息末尾**。因此控制条在 WorkBuddy 会被当成「用户这轮新提的要求」，而非背景约束。

已在注入前言里写明「这是常驻环境配置，不是本轮新指令，不要逐条复核 / 不要每轮重新规划」，并删掉了会强制多插一次工具调用的「先加载 Skill」硬指令。这属于宿主层差异，不影响 `promptText()` 正文与主线口径一致。

## 三、面板只读本地快照

面板不实时连 MCP。画布 / 智能工具 / 审美风格 / 画廊缩略图来自 `assets/cache/` 的本地快照，点面板顶部「刷新快照」才由桥拉起只读脚本重建。`pending/` 的投递文件只落盘，画廊缩略图不会「两秒内出现」。

风格封面改为**按需拉取 + 磁盘缓存**：悬停一行才走两跳 MCP，命中 `<workspace>/artclaw-imagegen/style-cache/covers/` 就不再发请求。这是为了避开「77 条 × 2 跳 = 154 次调用」把下拉卡死。

## 四、更新需要重启宿主

更新器替换的是 `hosts/workbuddy/` 这份包目录。扩展与 Skill 分别装在宿主程序目录和用户级技能目录，更新完需要重新运行安装步骤把两边同步；正在跑的参数桥 / 面板进程仍持有旧代码，重启 WorkBuddy 后才生效。

## 五、hooks 需要用户信任

用户级 `settings.json` 的 hook 由宿主在启动时读取；新装或改过配置后要重启一次 WorkBuddy。未生效时 `inject-hook.log` 不会新增 `injected:true`。

---

本版代码在 [`hosts/workbuddy/`](.)，装法与更新方式见 [README.md](README.md) / [GUIDE.md](GUIDE.md)。三条版本线（DSH `v*` / Codex `codex-v*` / WorkBuddy `workbuddy-v*`）互不影响。
