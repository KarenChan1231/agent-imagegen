# Codex 版（`hosts/codex/`）

DSH 版的同功能移植，跑在 **Codex** 上。插件 ID `artclaw-imagegen@artclaw-local`。

> **当前状态：代码待合并。** 这一版由 Codex 会话在本地开发（`D:\codex workspace\artclaw\artclaw-codex`，本地 git + `codex-v<version>` tag），发布侧审查后合并进本目录。0.6.3 之前是**独立包独立分发**的形态（`artclaw-imagegen-codex-<version>.zip`），现在改为同仓两版本线。在下一次合并前，本目录只有这份说明。

## 它是什么

一条**原名悬浮胶囊**（原生 exe）+ 一个 **Skill** + 一个名为 `artclaw-controls` 的 **MCP 桥** + **两条 hooks**。和 DSH 版共用同一套平台协议（mori / artclaw 都是 MCP over HTTP），但界面与参数存储完全不同。

| 组成部分 | 作用 |
|---|---|
| `assets/native/ArtClawFloating.exe` | 悬浮胶囊，显示当前平台/参数，点击进参数面板 |
| `skills/artclaw-imagegen/SKILL.md` | 告诉 Codex "什么时候该生图、参数怎么念、长任务先报总价" |
| `skills/artclaw-imagegen/scripts/bridge.mjs` | 参数读写、报价、提交、轮询、落盘（`state` / `set` / `quote` / `generate` / `job` 等子命令） |
| `skills/artclaw-imagegen/scripts/mcp-server.mjs` | `artclaw-controls` MCP，把平台工具包一层给 Codex |
| `hooks/` | 会话开始时注入 `context --compact`，让 Codex 一开始就知道当前参数 |

## 装

需要两件事先具备：

1. **Codex 已安装**，且 `$HOME/.codex` 存在。
2. **你自己有 artclaw 或 mori 的 MCP 连接**。没有连接，插件是空壳——它不会替你要 token，也不会自带额度。

然后：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/install.ps1          # 首次
powershell -ExecutionPolicy Bypass -File scripts/install.ps1 -Update  # 升级（保留 data/）
```

装完**两条 hooks 需要你在 Codex 里审阅并信任**（Codex 设置 → 钩子，或 `/hooks`）。不信任 = 提示词不注入，插件看起来"没反应"。

详细步骤见发行包里的 `INSTALL-FOR-AGENT-<version>.md`。

## 两条宿主硬限制（不是缺陷，不要当 TODO）

- **参数只能全局一份**：`bridge` 的 `state` / `set` 固定写 `GLOBAL_PROFILE`，切平台会改变**之后所有线程**。做不到"这条对话用 mori、那条用 artclaw"。多任务并行时一次只跑一个平台。
- **hooks 需用户手动信任**，无法随安装自动生效。

细节见 [../../KNOWN-LIMITATIONS.md](../../KNOWN-LIMITATIONS.md) 第五节。

## 发版

与 DSH 版**两条独立版本线**，不共享版本号：

- tag：`codex-v<version>`
- zip：`releases/codex/artclaw-imagegen-codex-<version>.zip`（进仓库，供 jsDelivr 镜像）
- feed：`latest-codex.json`（`version` / `url` / `sources[3]` / `sha256` / `size` / `publishedAt` / `notes`）

更新逻辑与 DSH 版同款，五条定论照抄（`dev` 详见 [../../PORTING.md](../../PORTING.md) 第四节）：

1. 发现版本走 `api.github.com/.../releases/latest` 的 `tag_name`，**不要用 jsDelivr 的 `@latest`**（tag 别名缓存实测滞后过三版）
2. zip 用 `@v<tag>` 钉死，`@main` 有 12 小时快照
3. 三个源全试、取 version 最大者，失败要带回逐源原因
4. 下载失败是常态，必须可重试
5. 校验 sha256 + size，失败回滚并保留 `.backup/<旧版本>/`

## 维护约定

- 本目录**由 Codex 会话开发**，发布侧审查后合并；不要在根目录的发布流程里混进 Codex 的版本号。
- 包卫生：不带 token、`data/`、`node_modules/`、个人绝对路径。
- 版本只增不改；**不许同名重打**（同名不同 sha 会让所有已装副本的永久校验失败）。
