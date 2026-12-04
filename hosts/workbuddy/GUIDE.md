# WorkBuddy 宿主版：发版与维护指南

给维护这个目录的 agent / 人看。用户向的说明在 [README.md](README.md)。

## 版本线

- 版本号写在 **`hosts/workbuddy/package.json`**（本目录自己的），同时 `installed-version.json` 要保持同版本。
- tag：**`workbuddy-v<version>`**（annotated）。
- feed：**仓库根 `latest-workbuddy.json`**（新文件；不碰根 `latest.json` / `latest-codex.json`）。
- zip：**`releases/workbuddy/artclaw-imagegen-workbuddy-<version>.zip`**。
- GitHub release：`<tag>` 上同时上传 **zip** 和 **一份 `latest-workbuddy.json`**，这样第一源（release 资产）能立刻取到 feed；不要只传 zip。

**绝对不要改**：根 `package.json`、根 `latest.json`、`scripts/release.mjs`、`scripts/selftest.mjs`、`hosts/codex/**`、根目录 DSH 的 `index.js` / `client.js`。

## 一条命令发版

```bash
cd hosts/workbuddy
node scripts/release-workbuddy.mjs            # 用 package.json 的 version
node scripts/release-workbuddy.mjs 0.1.1      # 顺带改版本号
```

脚本做四件事，纯函数、可复现（entry 按路径排序、时间戳固定、压缩级别固定）：

1. 从 `hosts/workbuddy/` 收集源码（排除 `assets/cache/`、`style-cache/`、`.backup/`、`.update-*`、`node_modules/`、`*.log`），并往包里注入一份空的 `assets/cache/panel-data.js` 骨架，让面板首次打开不报错。
2. 写出 `releases/workbuddy/artclaw-imagegen-workbuddy-<version>.zip`。
3. 算 `sha256` 与 `size`，把 `version / url / sources / sha256 / size / publishedAt / notes` 写进根 `latest-workbuddy.json`。**三条 sources 逐字钉在 `@workbuddy-v<version>`**：
   ```
   https://github.com/KarenChan1231/artclaw-imagegen/releases/download/workbuddy-v<v>/artclaw-imagegen-workbuddy-<v>.zip
   https://cdn.jsdelivr.net/gh/KarenChan1231/artclaw-imagegen@workbuddy-v<v>/releases/workbuddy/artclaw-imagegen-workbuddy-<v>.zip
   https://raw.githubusercontent.com/KarenChan1231/artclaw-imagegen/workbuddy-v<v>/releases/workbuddy/artclaw-imagegen-workbuddy-<v>.zip
   ```
   第一源是 release 资产，因为 jsDelivr `@v<新tag>` 在新 tag 发布后几十秒内会 404 或返回几十字节错误页。
4. 打印 sha256 / size / 三条源，供发布侧核对。

然后（推送仍由发布侧做）：

```bash
git add hosts/workbuddy latest-workbuddy.json releases/workbuddy/*.zip .gitignore
git commit -m "release workbuddy-v<version>"
git tag -a workbuddy-v<version> -m "workbuddy-v<version>"
git push && git push --tags
gh release create workbuddy-v<version> \
  releases/workbuddy/artclaw-imagegen-workbuddy-<version>.zip \
  latest-workbuddy.json --title "WorkBuddy v<version>" --notes-file <notes>
```

`.gitignore` 已放行 `releases/workbuddy/*.zip`（jsDelivr 只能镜像 git 里真实存在的文件）。

## 更新链路的实现位置

| 契约 | 代码 |
|---|---|
| `/releases/latest` + tag 前缀校验、foreign tag 标 `ignored` | `extension/lib/update.mjs` → `parseReleaseTag()` / `discover()` |
| `@workbuddy-v<tag>` 钉死、`@main` 报错 | `versionPinnedSources()` / `validateFeed()` |
| 三源全试、取 version 最大者、每源失败原因、命中源 | `discover()` / `apply()` 的 `attempts` |
| sha256 + size 后才覆盖、`.backup/<old-version>/`、失败回滚、原因可见 | `apply()` / `failureMessage()`；面板在 `extension/window.html`（同源 `panel.html`） |
| curl + 至少两次重试 | `curl()` |

发现版本时若 `/releases/latest` 返回的是别的宿主的 tag，`discover()` 会标 `ignored`，再扫一遍 `releases?per_page=100` 里本前缀的稳定版取最高，避免「Codex 刚发版 → WorkBuddy 用户看不到自己的更新」。

## 包内给 agent 的安装说明

`INSTALL-FOR-AGENT.md` 会随 `hosts/workbuddy/` 一起打进 zip（打包脚本按目录收集，不排除 `.md` / `.cmd`）。它对齐 DSH `AGENTS.md` 的「装完说这一句」与 Codex `README.md` 的「首次安装后的回复」：给出三处拷贝、hook 合并、工作区配置、重启、只读验收，以及**安装完成后只说一次**的插件介绍文案。

新版本必须同时维护它和 `README.md` 的「首次安装后的回复」一节，两段文案保持一致；`tests/install.test.mjs` 会断言它们都还在、且都写了「只在自动模式 + mori」这个前提。改动 `UserPromptSubmit.settings.json` 时，记得 hook 走的是 `inject-prompt.cmd` 自适应 launcher，**不要**退回写死 node 版本路径。

## 验收口径（新版本也要过这些）

1. `gh api repos/.../releases/latest` 的 `tag_name` 以 `workbuddy-v` 开头；给它一个 `codex-v*` 应被判 `ignored`。
2. feed 的 `version / sha256 / size` 与 zip 实际一致。
3. 三条 `sources` 全部含 `@workbuddy-v<version>`，无 `@main` / `@latest`；把 sources 改成 `@main` 时 `validateFeed()` 抛错。
4. 三源 zip 的 sha256 全部等于 feed（含**无代理**跑一次）。
5. 仓库卫生：`git ls-files hosts/workbuddy` 里没有 `assets/cache/`、`style-cache/`、`node_modules/`、个人绝对路径。
6. `node --test tests/*.test.mjs` 全绿。
7. 包内 `hosts/workbuddy/INSTALL-FOR-AGENT.md` 与 `scripts/inject-prompt.cmd` 都在；`UserPromptSubmit.settings.json` 不含 `binaries/node/versions/<版本号>` 硬编码。

## 已知宿主硬限制

见 [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md)。最要紧的一条：**参数是全局一份**，不是会话级。
