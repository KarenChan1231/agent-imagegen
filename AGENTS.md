# AGENTS.md

给自动安装 / 自动维护这个仓库的 agent 看的短文件。人去看 `README.md`。

## 这个仓库是什么

`artclaw-imagegen` —— **DSH（DeepSeek Harness）** 的客户端插件：悬浮生图控制条，在 `artclaw` 与 `mori` 两个平台间按会话切换。
仓库根目录是 **DSH 版**（主线，功能最全）。Codex 版在 `hosts/codex/`（独立打包独立发版，`codex-v<version>` / `latest-codex.json`），WorkBuddy 版在 `hosts/workbuddy/`（同样独立，`workbuddy-v<version>` / `latest-workbuddy.json`），两者都不与根目录共享代码或版本号。其它宿主还没有。

## 装之前的硬判定

**0. 用户指名了宿主，就以用户为准。** 用户说「给 Codex 装」「装 WorkBuddy 版」时，直接去那个目录的说明，**不要做任何 DSH 环境判断**——即使这台机器上就装着 DSH。用户要的是那个宿主，不是"这台机器能装什么"。

1. 用户没指名时，判断**你自己跑在哪个宿主里**，不是"这台机器上装了什么"：
   - 你能读到 `CODEX_HOME`（或 `~/.codex/config.toml`），插件/技能目录在 `.codex` 下 → Codex；
   - 你能读到 `~/.workbuddy`（或宿主自带扩展目录里的 `extension.json`） → WorkBuddy；
   - 你由 DSH 启动、能拿到它的 `webServer` / `systemPrompt` 服务 → DSH；
   - **多个都在（同一台机器装了多个宿主）→ 不要猜，问用户要装哪个。** 存在性检查在这种机器上必然误判。
2. 走 DSH → 继续往下读；走 Codex → 只看 `hosts/codex/GUIDE.md`（安装/更新/钩子信任/发版契约都在那里；发行包里是 `INSTALL-FOR-AGENT-<version>.md`）；走 WorkBuddy → 只看 `hosts/workbuddy/README.md`（扩展目录 + 用户级 `~/.workbuddy/skills/` + `UserPromptSubmit` hook 的合并写法）；其它宿主直接回「这个宿主还没做」。
3. 永远不要把根目录这份装进非 DSH 的宿主——它依赖 `webServer` / `connection` / `systemPrompt` 三个 cordis 服务，装进 Codex / WorkBuddy 只会失败。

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

## 装完说这一句

装好并重启后，**在第一次会话里说一次**，之后不要再提，也不要把它塞进系统提示词（那是每轮都占 token 的重复噪音）。照抄下面这段，别加长、别加限制清单（限制在 `KNOWN-LIMITATIONS.md`）：

> 装好了，它挂在输入框上方，一条控制条管五件事。**凡是"我自己判断"的部分，都只在「自动」模式下、且只在 mori 平台发生**——「手动」严格按面板，「关闭」完全不介入；artclaw 侧只有参数和渠道，没有智能工具和风格库。
>
> 1. **直接要图** —— 说"画一张…"就行，比例、分辨率、模型取面板当前值。
> 2. **改参数** —— 点胶囊展开，三个模式见上。
> 3. **整套物料**（自动 + mori）—— ⚡ 智能工具：多视角、CMF、包装、九宫格分镜这类，用平台调好的工作流跑，先报价再出图。
> 4. **统一观感**（自动 + mori）—— 审美风格一次选 1 个；没选时我可能按这一轮的观感挑一个，并告诉你挑了哪个。
> 5. **要改设置** —— 面板底部有"检查更新"和"下载目录"；完整说明在插件详情页。

三条纪律：只一次、只写动作句（"说画一张"比"支持文生图"有用）、不写限制。但**模式与平台的前提必须写**——说成"随时能自主调用"是错的，用户会在手动模式下等一个不会发生的动作。

## 边界

- 插件不含任何 token。凭据在用户自己的 `<DSH_HOME>/.credentials.yaml`，通过 Host 级 patch 的 `${credential:NAME}` 引用。**不要替用户生成或写入 token。**
- 不要碰 `state.json`（运行时状态，含会话 id 与本地下载目录）。
- 不要改动用户 `cordis.patch.yml` 里已有的其它 MCP 行，只追加自己的。
- 更新走插件自己的 `/api/update/apply`（校验 sha256 + 备份 + 原地替换），不要手写 `rm -rf` 式替换。
- `hosts/<host>/` 下每个宿主**独立打包独立发版**，各自有版本号、tag、feed、zip 目录：Codex 是 `codex-v<version>` / `latest-codex.json` / `releases/codex/`，WorkBuddy 是 `workbuddy-v<version>` / `latest-workbuddy.json` / `releases/workbuddy/`。**不要用根目录的 `scripts/release.mjs`**（那是 DSH 版的），也**不要**把它们的版本号写进根目录 `package.json` / `latest.json`。移植新宿主前读 `PORTING.md`。

## 断言要成链

只断言"某个文件存在"会漏掉"声明指错地方"这一类——`detail/` vs `docs/` 就是这么漏的。断言要成链：**声明 → 路径 → 实体 → 包内**（宿主声明里写了什么、那个路径在不在、语言对不对、打出来的包里还在不在）。

## 许可

AGPL-3.0-or-later。改动后若提供网络服务，需同时提供源码。
