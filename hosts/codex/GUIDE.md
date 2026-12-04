# ArtClaw / Mori for Codex

> 装的是 **Codex 版**。同一台机器上还装着 DSH 也没关系：这一版只写 `~/.codex`（或 `CODEX_HOME`），**不读也不改 `~/.dsh`**，两版互不干扰。不要执行仓库根目录的安装步骤——那份依赖 DSH 的 cordis 服务，与本版无关。

## 安装

在 Windows 上准备 Codex 桌面版、支持本地插件及钩子的 `codex` CLI、Node.js 22+、.NET Framework 4.8 和 `curl.exe`。从发行页下载 `artclaw-imagegen-codex-<version>.zip`，按同一发行版 `latest-codex.json` 核对 SHA-256 和字节数，再解压。包内已有运行文件。

在解压后的 `artclaw-imagegen` 目录运行：

```powershell
# 首次安装
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Float

# 从旧版升级
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Update -Float
```

安装报告会列出 `artclaw-imagegen@artclaw-local`、`artclaw-controls` 和两个钩子。`-Float` 启动 Windows 悬浮胶囊。安装器将本地 marketplace 保存在 `<CODEX_HOME>/artclaw-updates/`。`CODEX_HOME` 默认是用户目录的 `.codex`。

在 Codex「设置 → 钩子」（CLI 可用 `/hooks`）中由用户审阅并信任 `SessionStart` 和 `UserPromptSubmit`。前者启动胶囊，后者在每次提交消息前注入当前生图策略。版本变更后以宿主显示的信任状态为准。

## 更新

打开胶囊，在面板底部点击「检查更新」。有新版本时先看变更说明，再点「更新」。失败时打开「来源详情」查看各站点的结果，可重新检查或重试。安装成功后胶囊会重启，旧版文件保存在 `<CODEX_HOME>/artclaw-updates/.backup/<旧版本>/`。现有参数和账本随版本切换保留。

Agent 可运行 `node <bridge> update/check` 和 `node <bridge> update/apply`。`<bridge>` 是 `<CODEX_HOME>/skills/artclaw-imagegen/scripts/bridge.mjs`。两条命令返回 JSON。`check` 只读，`apply` 安装当前可核实的更高版本。`checksum` 表示镜像内容或字节数校验不一致，旧版仍保留。网络请求由 `curl.exe` 发出，遵循进程的 `HTTP_PROXY`、`HTTPS_PROXY` 和 `NO_PROXY`。

## Codex 的限制

- 生图参数全局共用。胶囊是 Windows 原生悬浮窗，无法感知 Codex 当前聊天。智能工具准备后，复制执行指令到要接收结果的聊天。
- 自动注入取决于用户对钩子的信任。也可运行 `node <bridge> context --compact` 读取同一套参数和规则。
- ArtClaw 或 Mori 的账号连接由 Codex MCP 配置提供。`artclaw-controls` 负责本地参数，生图由所选平台执行。

## 给统一发布侧

从本地 annotated tag `codex-v<version>` 取本版代码和随附整包。`latest-codex.json` 放在主仓库根目录，也可随 GitHub Release 一起上传。客户端先请求 `/releases/latest` 取得 GitHub 发行 tag，再通过 Release 附件、jsDelivr 和 raw 的该 tag 路径读取 feed。Feed 使用 `{ version, url, sources, sha256, size, publishedAt, notes }`，`sources` 包含三条以下地址，`url` 与第一条一致：

1. `https://github.com/<owner>/<repo>/releases/download/v<version>/artclaw-imagegen-codex-<version>.zip`
2. `https://cdn.jsdelivr.net/gh/<owner>/<repo>@v<version>/releases/artclaw-imagegen-codex-<version>.zip`
3. `https://raw.githubusercontent.com/<owner>/<repo>/v<version>/releases/artclaw-imagegen-codex-<version>.zip`

主仓库的 `releases/` 和 Release 附件须使用同一份 ZIP。若统一发行 tag 与 Codex 包版本不同，仍须让 feed 中按 Codex 版本生成的三个不可变下载地址可达。发布后检查线上 feed、字节数与 SHA-256，并确认新版本的两项钩子能被 Codex 识别。已经发行的版本固定其 ZIP 字节。

建议 DSH 文档补充一节跨宿主移植。说明如何从发布 tag 发现版本、多路核对 feed、处理镜像校验冲突及验证新 tag 已回源。另列出 DSH 的会话作用域和系统提示接口，便于区分可共享的生图策略与宿主特有的参数和钩子。统一发布文档可把 `codex-v<version>` 本地交接标签和线上的 `v<version>` 下载标签分开说明。

## 仓库内位置与维护约定

- 本目录（`hosts/codex/`）= Codex 版的仓库根；与发行包内路径的唯一差别是包内多一层 `artclaw-imagegen/`。
- 它**不是**主仓根：根目录的 `index.js` / `client.js` / `package.json` / `latest.json` 都属于 DSH 版，不要混版本号。
- 发版：tag `codex-v<version>`；zip 放 `releases/codex/`；feed 放仓库根 `latest-codex.json`；Release 附件同时上传 zip 与 feed。
- 代码由 Codex 会话本地开发（本地 git + `codex-v*` tag，**不配 remote**），发布侧用 `git archive codex-v<ver>` 合并进本目录，并在合并提交里记下原 commit。
- 移植其它宿主前先读仓库根 [PORTING.md](../../PORTING.md)。

## 已知问题（0.7.0）

`skills/artclaw-imagegen/scripts/lib/update.mjs` 把地址写死成"独立仓库 + `v<version>` tag"的形态：

```js
const releaseApi = 'https://api.github.com/repos/' + repo + '/releases/latest'
const sources = releaseUrls('v' + feed.version, file, 'releases/' + file)
```

并入主仓后这两处都会失效：主仓的 `/releases/latest` 是 DSH 版的 `v0.12.9`，且 Codex 的 tag 是 `codex-v0.7.0` 而不是 `v0.7.0`。表现是"检查更新"永远失败（来源详情里能看到 api 返回的是 DSH 的 tag）。

修法（0.7.1）：引入 `TAG_PREFIX = 'codex-v'`；从 `GET /repos/<owner>/<repo>/releases?per_page=100` 里筛该前缀、取版本最大者；feed 的 `sources` 校验也改用同一前缀。