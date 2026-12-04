# ArtClaw / Mori for Codex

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
