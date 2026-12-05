# Agent ImageGen for Codex

## 安装

在 Windows 上准备 Codex 桌面版、支持本地插件及钩子的 `codex` CLI、Node.js 22+、.NET Framework 4.8 和 `curl.exe`。从发行页下载 `agent-imagegen-codex-<version>.zip`，按同一发行版 `latest-codex.json` 核对 SHA-256 和字节数，再解压。包内已有运行文件。

在解压后的 `agent-imagegen` 目录运行：

```powershell
# 首次安装
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Float

# 从旧版升级
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Update -Float
```

安装报告会列出 `agent-imagegen@artclaw-local`、`artclaw-controls` 和两个钩子。`-Float` 启动 Windows 悬浮胶囊。安装器将本地 marketplace 保存在 `<CODEX_HOME>/artclaw-updates/`。`CODEX_HOME` 默认是用户目录的 `.codex`。

在 Codex「设置 → 钩子」（CLI 可用 `/hooks`）中由用户审阅并信任 `SessionStart` 和 `UserPromptSubmit`。前者启动胶囊，后者在每次提交消息前注入当前生图策略。版本变更后以宿主显示的信任状态为准。

## 首次安装后的回复

安装成功并重启后，在第一次会话里向用户回复一次。把这段话作为安装完成消息，后续会话照常使用插件。

> 装好了。点击 Codex 窗口旁的 Agent ImageGen 悬浮胶囊就能调参。手动模式按面板，关闭模式暂停生图策略。主动选智能工具和库风格只在 Mori 自动模式下进行。
>
> 1. **直接要图**，说「画一张……」就行。手动模式使用面板当前的模型、比例和分辨率。
> 2. **改参数**，点胶囊展开，可切平台、模式、模型和预算。
> 3. **做整套物料**，把 Mori 切到自动，说清交付项。多视角、CMF、包装和分镜会按需用智能工具，先报价再出图。
> 4. **统一观感**，Mori 审美风格一次选一个。自动模式按每张普通图的用途决定是否用面板风格，并逐张告诉你用了哪个。
> 5. **找设置**，在面板底部检查更新或更改下载目录。

## 更新

打开胶囊，在面板底部点击「检查更新」。有新版本时先看变更说明，再点「更新」。失败时打开「来源详情」查看各站点的结果，可重新检查或重试。安装成功后胶囊会重启，面板顶部会提醒你在 Codex「设置 → 钩子」重新信任两项钩子。旧版文件保存在 `<CODEX_HOME>/artclaw-updates/.backup/<旧版本>/`。现有参数和账本随版本切换保留。

从 ArtClaw ImageGen（0.7.4 及更早版本）升级时，先完全退出 Codex，再用 0.7.5 的 Agent ImageGen 整包运行上面的升级命令。旧更新器固定校验旧仓库地址，需要手动迁移一次。安装器会沿用参数和账本，保留旧版备份，并重新登记新名称的插件。

Agent 可运行 `node <bridge> update/check` 和 `node <bridge> update/apply`。`<bridge>` 是 `<CODEX_HOME>/skills/agent-imagegen/scripts/bridge.mjs`。两条命令返回 JSON。`check` 只读，`apply` 安装当前可核实的更高版本。`checksum` 表示镜像内容或字节数校验不一致，旧版仍保留。网络请求由 `curl.exe` 发出，遵循进程的 `HTTP_PROXY`、`HTTPS_PROXY` 和 `NO_PROXY`。GitHub API 返回 403 或 429 时，若本机有已登录的 `gh`，会用它重试发行列表。

## Codex 的限制

- 生图参数全局共用。胶囊是 Windows 原生悬浮窗，无法感知 Codex 当前聊天。智能工具准备后，复制执行指令到要接收结果的聊天。
- 自动注入取决于用户对钩子的信任。也可运行 `node <bridge> context --compact` 读取同一套参数和规则。
- ArtClaw 或 Mori 的账号连接由 Codex MCP 配置提供。`artclaw-controls` 负责本地参数，生图由所选平台执行。

## 给统一发布侧

从本地 annotated tag `codex-v<version>` 取本版代码。将 `latest-codex.json` 放在 `KarenChan1231/agent-imagegen` 主仓库根目录，并随整包上传至对应的 GitHub Release。客户端请求 `/releases?per_page=100`，选取最高的稳定 `codex-v<version>`，再用这个 tag 从 Release 附件、jsDelivr 和 raw 核对清单。Feed 字段为 `{ version, url, sources, sha256, size, publishedAt, notes }`。其中 `version` 与发行 tag 的版本号一致，`url` 与下列第一条 `sources` 地址一致。

1. `https://github.com/<owner>/<repo>/releases/download/codex-v<version>/agent-imagegen-codex-<version>.zip`
2. `https://cdn.jsdelivr.net/gh/<owner>/<repo>@codex-v<version>/releases/codex/agent-imagegen-codex-<version>.zip`
3. `https://raw.githubusercontent.com/<owner>/<repo>/codex-v<version>/releases/codex/agent-imagegen-codex-<version>.zip`

主仓库 `releases/codex/` 与 Release 附件使用同一份 ZIP。发布后检查三个固定 tag 地址、字节数与 SHA-256，并确认新版本的两项钩子能被 Codex 识别。已经发行的版本固定其 ZIP 字节。代码合并流程见 [维护指南](GUIDE.md)。

建议 DSH 文档补充一节跨宿主移植，记录各宿主的 tag、清单和下载路径、镜像校验冲突及新 tag 回源检查。另列出 DSH 的会话作用域和系统提示接口，说明哪些生图策略可共享，以及哪些参数和钩子由宿主提供。
