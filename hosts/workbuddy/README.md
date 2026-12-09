# agent-imagegen · WorkBuddy 宿主版

这是 `agent-imagegen` 的 **WorkBuddy 版**，与仓库根目录的 DSH 版、`hosts/codex/` 的 Codex 版**互不相干**：不共享代码、不共享版本号、不共享 feed。

| | DSH 主线 | Codex 线 | WorkBuddy 线 |
|---|---|---|---|
| 目录 | 仓库根 | `hosts/codex/` | `hosts/workbuddy/` |
| tag | `v<version>` | `codex-v<version>` | **`workbuddy-v<version>`** |
| feed | `latest.json` | `latest-codex.json` | **`latest-workbuddy.json`** |
| zip | `releases/*.zip` | `releases/codex/*.zip` | **`releases/workbuddy/*.zip`** |

边界：本版**不复制** DSH 的 `index.js` / `client.js`，也不使用任何 cordis 服务名。只对齐产品行为（三档策略、参数口径、长任务闸门、审美风格单选、智能工具流程）与发版契约。

## 单一身份：agent-imagegen（v0.3.0 起）

项目随 DSH 主线更名为 **Agent Imagegen**（`agent-imagegen`）：包名、extension id、显示名、skill 目录、工作区状态目录、仓库 URL、feed 三源与 zip 资产名**全部使用同一个新名**。v0.3.0 之前为 0.1.x 原地升级保留的旧 npm 名、旧 feed/zip 前缀和双资产已在正式发布前移除——本宿主尚未正式发布，不背兼容包袱。

- **升级路径**：0.2.x → 0.3.x 走面板「下载并更新」即可（feed 与更新器校验的是同一组新 URL）。更早的 0.1.x 安装请用 `install.ps1` 重装一次；它会备份旧文件并重写 hook，不要手工改目录名。
- **目录名必须等于 id**：bundled 扩展装进 `extensions/agent-imagegen/`。宿主按目录名扫描，名字和 `extension.json.id` 不一致会直接跳过注册，表现是重启后侧栏没有入口。
- **状态与面板参数**：新代码优先读 `agent-imagegen/`，文件不存在时回退读旧的 `artclaw-imagegen/`，首次写入迁到新路径（保护开发机上的旧参数，新装机器不会触发）。
- **协议标识不动**：MCP 平台名 `artclaw` / `mori`、`mcp__ArtClaw__*`、`aci-` CSS 前缀、bridge token 与端口都不是插件身份，保持原样。

## 装法

> **给 agent**：发行包里的 [`INSTALL-FOR-AGENT.md`](INSTALL-FOR-AGENT.md) 才是完整安装说明。用户让你装这个包时先读它；下面这段只是给人看的概览。

首选一键安装（从解压后的 `hosts/workbuddy/` 目录执行）：

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Workspace 'D:\real\workspace'
```

脚本自动完成三处拷贝、hook 合并、两份 workspace 配置和备份；支持 `-DryRun` 预演。装完**重启一次 WorkBuddy** 再做验收。手工步骤与验收命令见 INSTALL-FOR-AGENT.md。

包内是 `hosts/workbuddy/` 这一棵目录：

- `extension/` → 装进 WorkBuddy 的 bundled 扩展目录（`app.asar.unpacked/resources/extensions/agent-imagegen/`）。`extension.json` 的 `service.entry` 让宿主启动时自动拉起参数桥；`distribution.json` 的 `resident: true` 保证常驻。
- `skills/agent-imagegen/` → 装进用户级 `~/.workbuddy/skills/agent-imagegen/`。
- `skills/agent-imagegen/assets/hooks/UserPromptSubmit.settings.json` → 合并进用户级 `~/.workbuddy/settings.json` 的 `hooks.UserPromptSubmit`（**不要覆盖其它 hook 或顶层键**）。
- `assets/extension/bridge-service.json` 的 `workspace` 指向参数桥所在工作区；面板把状态写到该工作区的 `agent-imagegen/panel-state.json`。

装完重启一次 WorkBuddy（宿主启动时才读扩展与 settings）。

hook 模板的 `command` 调 `scripts/inject-prompt.cmd`，它在运行时解析 WorkBuddy **当前**自带的 `node.exe`（读 `binaries/node/versions/current`，回退 PATH）。不要把 `binaries/node/versions/<版本号>/node.exe` 写死——宿主重启升级 node 后，写死版本的 hook 会静默零注入，且不报任何错。合并 `settings.json` 时只动 `hooks.UserPromptSubmit` 一个数组，其它顶层键原样保留。

## 首次安装后的回复

安装成功并验收后，**在安装这次会话里向用户回复一次**；之后不要再提，也不要把这段塞进 hook 或系统提示词（每轮重复是噪音）。照抄下面这段，别加长、别加限制清单（限制在 [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md)）：

> 装好了。侧栏点「Agent Imagegen」打开面板，窗口可以置顶。三档策略：**关闭**完全不介入、**自动**由我判断、**手动**严格按面板。**凡是「我自己判断」的部分，都只在「自动」模式下、且只在 mori 平台发生**；artclaw 侧只有参数和渠道，没有智能工具和风格库。
>
> 1. **直接要图** —— 说「画一张…」就行，平台、模型、比例、分辨率取面板当前值。
> 2. **改参数** —— 点开面板切平台 / 模式 / 模型 / 预算；「刷新快照」拉取画布、智能工具、风格库。
> 3. **整套物料**（自动 + mori）—— ⚡ 智能工具：多视角、CMF、包装、九宫格分镜这类，先报价再出图。
> 4. **统一观感**（自动 + mori）—— 审美风格一次只选 1 个；面板没选时我可能按这一轮的观感挑一个，并告诉你挑了哪个。
> 5. **要改设置** —— 面板上方有「检查更新 / 下载并更新 / 重试」，下载目录也在面板里。

三条纪律：**只说一次、只写动作句、不写限制**。但**模式与平台的前提必须写**——说成「随时能自主调用」是错的，用户会在手动模式下等一个不会发生的动作。最后提醒用户重启一次 WorkBuddy 才生效（验收时已重启过则不必再说）。

## 参数作用域：**全局一份，不是会话级**

WorkBuddy 给不出「稳定且跨进程可用的会话标识」，而参数桥只有一份 `panel-state.json`，用户级 hook 对**所有对话、所有工作区**生效。因此：

> **本版参数是全局一份。** 在任意对话里切平台 / 切模式 / 改模型 / 选风格，会影响之后**所有**对话的下一次生图；并行跑两个生图任务时，后一次面板改动会覆盖前一次的参数。

这不是缺陷、也不打算修。详细影响与理由见 [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md)（类比主线 `KNOWN-LIMITATIONS.md` 第五节「Codex 端参数只能全局」）。

## 审美风格（mori 专属）

平台事实（实测，不猜）：`mori_list_library_styles` 返回 77 条，字段只有 `id / name / description / version / status / scope / referenceCount`，**没有封面图、没有 asset id**。一张封面要两跳：`mori_get_library_style {styleId}` 拿 `coverAssetId`（退 `referenceIds[0]`）→ `mori_read_library_image {assetId}` 取 ≤1024px 字节。

因此本版**按需拉取 + 本地磁盘缓存**：面板悬停某一行才走 `GET /styles/cover?styleId=...`，桥先查 `<workspace>/agent-imagegen/style-cache/covers/`，未命中才发那两跳并落盘。绝不预热 77 条（那是 154 次调用，会卡死下拉）。

产品口径（对齐 DSH v0.13.3 / v0.13.4）：

1. **上限 1 个**。选中后其余行置灰、显示「已满 1 个」；再点已选的那行取消。历史状态里若存了多个（老版本或别的客户端），**读盘那一刻就收敛到第一个**，不会原样带进提示词或付费调用。
2. **面板已选** → agent 直接用那一个，不替换、不加第二个。`libraryStyleIds` 在 `settings` **外面**（塞进 settings 会 400）；`mori_quote_image` 只收 settings，**不要给它带风格**，所以选风格不影响报价。
3. **面板没选** → 只有「**自动**」模式下 agent 才可以自己挑：必须能说出观感名字、先 `mori_list_library_styles` 读库、只传库里真实存在的 id、在报告里交代挑了哪个。「**手动**」模式下**不许自己挑**，按平台默认观感出图，并在报告里说明「面板没选风格」，由用户决定。
4. 两种模式下两条绝对约束都在：**绝不编造 id、绝不自己建风格**。`mori_extract_style` 会花积分跑异步分析，`mori_style_action save` 会写进用户的库，而平台没有 `delete_style` —— 所以这两个工具不在白名单里，也不许 agent 自己调。要跨图一致就靠同一张锚图 + 复述同一段形态/结构/CMF 描述。

## 更新

面板在「刷新快照」下方有「检查更新 / 下载并更新 / 重试」。**面板启动即自查**：6 小时内有检查结果就直接显示「已检查（…）· 最新 vX」，没有就自动查一次；手动「检查更新」永远强制重查。失败会显示原因和重试按钮，不会再把上次成功的「已是最新」当成当前结论。四条硬契约与 DSH、Codex 两版共用一套：

1. **发现版本**：默认走 `api.github.com/.../releases/latest` 拿 `tag_name`，但**必须按 `workbuddy-v` 前缀校验**。`releases/latest` 按发布时间排序，Codex 或 DSH 发版后可能返回 `codex-v0.7.2` / `v0.13.4`；非本宿主的 tag 一律标 `ignored` 并跳过，绝不拿它拼 feed 路径。
2. **zip 地址用 `@workbuddy-v<tag>` 钉死**，不用 `@main`（jsDelivr 的 `@main` 是 12h 快照，新 tag 会 404）。feed 里的 `sources` 三条逐字写死到该版本；`validateFeed()` 见到 `@main` / `@latest` 直接报错。
3. **多源必须全试、取 version 最大者**，不许「第一个成功就用」。jsDelivr 的 `@latest` 实测滞后三版。每源失败原因都带回，成功时返回用了哪个源。
4. **校验 sha256 + size 后才覆盖**；覆盖前把旧版整个目录备份到 `.backup/<old-version>/`；校验、下载或安装失败都保持原版本可用，并把原因显示在 UI 上（「更新失败 · 原因」+ 重试按钮），**不静默**。

三个已踩过的坑，代码里都处理了：新 tag 刚发时 jsDelivr `@v<tag>` 会先 404 或返回几十字节错误页，所以**第一源是 GitHub release 资产**，jsDelivr 第二、raw 第三；`raw.githubusercontent.com` 墙内常不通（curl exit 6），从不作唯一源；Node 的 fetch 对这些域名时好时坏，所以下载走 `curl.exe` 且至少重试两次，失败原因必须可见。

## 自测

```bash
cd hosts/workbuddy
node --test tests/*.test.mjs
# 或
node scripts/selftest.mjs
```

覆盖：风格夹取到 1（含历史多个收敛）、手动模式不许自选、自动模式自选必须读库、`@main` 源被拒、tag 前缀校验、多源取最大版本、sha 不匹配不覆盖且回滚。

## 发版

见 [GUIDE.md](GUIDE.md)。**不要用**根目录的 `scripts/release.mjs`（那是 DSH 版的），也**不要**把本版版本号写进根目录 `package.json` / `latest.json`。

## 许可

AGPL-3.0-or-later。见 [NOTICE](NOTICE)。
