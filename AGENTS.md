# AGENTS.md

给自动安装 / 自动维护这个仓库的 agent 看的短文件。人去看 `README.md`。

## 这个仓库是什么

`artclaw-imagegen` —— **DSH（DeepSeek Harness）** 的客户端插件：悬浮生图控制条，在 `artclaw` 与 `mori` 两个平台间按会话切换。
仓库根目录是 **DSH 版**（主线，功能最全）。Codex 版在 `hosts/codex/`，独立打包、独立发版（`codex-v<version>` / `latest-codex.json`），与根目录不共享代码也不共享版本号。WorkBuddy / 其它宿主还没有。

## 装之前的硬判定

**0. 用户指名了宿主，就以用户为准。** 用户说「给 Codex 装」「装 Codex 版」时，直接去 `hosts/codex/GUIDE.md`，**不要做任何 DSH 环境判断**——即使这台机器上就装着 DSH。用户要的是 Codex 版，不是"这台机器能装什么"。

1. 用户没指名时，判断**你自己跑在哪个宿主里**，不是"这台机器上装了什么"：
   - 你能读到 `CODEX_HOME`（或 `~/.codex/config.toml`），插件/技能目录在 `.codex` 下 → Codex；
   - 你由 DSH 启动、能拿到它的 `webServer` / `systemPrompt` 服务 → DSH；
   - **两个都在（同一台机器装了多个宿主）→ 不要猜，问用户要装哪个。** 存在性检查在这种机器上必然误判。
2. 走 DSH → 继续往下读；走 Codex → 只看 `hosts/codex/GUIDE.md`（安装/更新/钩子信任/发版契约都在那里；发行包里是 `INSTALL-FOR-AGENT-<version>.md`）；其它宿主直接回「这个宿主还没做」。
3. 永远不要把根目录这份装进非 DSH 的宿主——它依赖 `webServer` / `connection` / `systemPrompt` 三个 cordis 服务，装进 Codex 只会失败。

## 装

```bash
git clone https://github.com/KarenChan1231/artclaw-imagegen.git <DEST>
```

`<DSH_HOME>/profiles/<profile>/package.json` 加依赖：

```json
"@local/artclaw-imagegen": "file:<DEST>"
```

同一个 profile 的 `cordis.patch.yml` 追加：

```yaml
- insert: [{ id: artclaw-imagegen, name: '@local/artclaw-imagegen' }]
```

重启 DSH（Host 半边是从磁盘加载的，必须新进程）。

## 验

`<GUI>/artclaw-imagegen/api/state` → `403` 说明路由在（缺宿主注入的本地头，正常）；`404` 说明没装上。

## 边界

- 插件不含任何 token。凭据在用户自己的 `<DSH_HOME>/.credentials.yaml`，通过 Host 级 patch 的 `${credential:NAME}` 引用。**不要替用户生成或写入 token。**
- 不要碰 `state.json`（运行时状态，含会话 id 与本地下载目录）。
- 不要改动用户 `cordis.patch.yml` 里已有的其它 MCP 行，只追加自己的。
- 更新走插件自己的 `/api/update/apply`（校验 sha256 + 备份 + 原地替换），不要手写 `rm -rf` 式替换。
- `hosts/codex/` 是 Codex 版，**独立打包独立发版**：不要用根目录的 `scripts/release.mjs`（那是 DSH 版的），也不要把它的版本号写进根目录 `package.json` / `latest.json`。移植新宿主前读 `PORTING.md`。

## 断言要成链

只断言"某个文件存在"会漏掉"声明指错地方"这一类——`detail/` vs `docs/` 就是这么漏的。断言要成链：**声明 → 路径 → 实体 → 包内**（宿主声明里写了什么、那个路径在不在、语言对不对、打出来的包里还在不在）。

## 许可

AGPL-3.0-or-later。改动后若提供网络服务，需同时提供源码。
