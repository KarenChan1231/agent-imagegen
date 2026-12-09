# Agent Imagegen

**这是 DSH（DeepSeek Harness）插件。** 一条悬浮的生图控制条，在 `artclaw` 与 `mori` 两个生图平台之间按会话切换，把参数、报价、任务、返图、本地落盘接进对话。

> **如果你要的是 Codex / WorkBuddy 版，或者你正跑在其中一个里，先停一下**：根目录这一份只服务 DSH，跟"这台机器上装了什么"无关——同一台机器多个宿主都装了，也只按用户指的那个走。Codex 版在 [`hosts/codex/`](hosts/codex/)，WorkBuddy 版在 [`hosts/workbuddy/`](hosts/workbuddy/)；同一个仓库、各发各的版本（`codex-v<version>` / `workbuddy-v<version>`），**安装照各自目录里的 `GUIDE.md` / `README.md` 做**，别照着下面「给 agent：从零装好这个插件」执行。其它宿主还没有。见文末「多宿主」。

---

## 给 agent：从零装好这个插件

你只需要三件事：**宿主判定 → 装目录 → 加两处配置**。不需要 npm、不需要 token（凭据是用户自己的，你不用管）。

### 0. 判定宿主（先做，做错等于白干）

```bash
test -d "$HOME/.dsh" && echo DSH              # Windows: test-path "$env:USERPROFILE\.dsh"
test -d "$HOME/.workbuddy" && echo WorkBuddy  # Windows: test-path "$env:USERPROFILE\.workbuddy"
```

宿主是 DSH 才继续。是 Codex / WorkBuddy / 其它，**不要装这一份**：Codex 版在 [`hosts/codex/`](hosts/codex/)（装法看那里的 `GUIDE.md`，发行包里是 `INSTALL-FOR-AGENT-<version>.md`），WorkBuddy 版在 [`hosts/workbuddy/`](hosts/workbuddy/)（装法看那里的 `README.md`，要装进宿主自带的扩展目录 + 用户级 `~/.workbuddy/skills/`）。其它宿主还没有。

### 1. 取代码

```bash
git clone https://github.com/KarenChan1231/agent-imagegen.git /path/to/agent-imagegen
```

（没有 git 就下 Release 里的 `agent-imagegen-<version>.zip` 解压，效果一样。）

### 2. 挂进 profile

在 `<DSH_HOME>/profiles/<profile>/package.json` 的 dependencies 里加一行（Windows 路径用正斜杠）：

```json
"@local/agent-imagegen": "file:/path/to/agent-imagegen"
```

在**同一个 profile** 的 `cordis.patch.yml` 末尾加：

```yaml
- insert: [{ id: agent-imagegen, name: '@local/agent-imagegen' }]
```

**这一步改完必须让 profile 装一次依赖。** 只往 `package.json` 里写一行，包并不会出现在 profile 里；DSH 解析 bundle 时只读不装，解析不到就报
`cannot resolve profile bundle "@local/agent-imagegen" ... 包不可用`——它不会自己补上。

```bash
cd <DSH_HOME>/profiles/<profile>
pnpm install
```

没有全局 pnpm 就用 DSH 自带的那份：

```bash
node <DSH_HOME>/dsh-runtimes/<runtime>/dependencies/pnpm/bin/pnpm.mjs install
```

插件页里点一次「安装 / 启用」等价。装完应看到 `<profile>/node_modules/@local/agent-imagegen` 指向你 clone/解压的那个目录（符号链接或 junction 都算；`link:` 与 `file:` 都行）。

### 3. 接 MCP（插件不含 token，用户自己填）

在 `<DSH_HOME>/cordis.patch.yml`（Host 级）里按需加 `artclaw-mcp` / `mori-mcp` 两行，YAML 原文见下面「前置：接 MCP」。

### 4. 验收

```bash
# 重启 DSH 后
curl -s http://127.0.0.1:<port>/agent-imagegen/api/state | head -c 200
```

返回 `403 forbidden` 也算成功——那说明路由在、只是没带宿主注入的本地头。返回 404 才是没装上。
面板上能看到悬浮条 = 装好了。

### 你不该做的事

- 不要往 `state.json`、`.credentials.yaml` 里写任何东西；那是用户的运行时状态。
- 不要替用户编造 token。mori 的 token 必须以 `Bearer ` 前缀发出（平台示例漏了前缀，会得到 `invalid_token`）。
- 不要改动 `~/.dsh/profiles/*/cordis.patch.yml` 里已有的其它 MCP 行。

---

## 前置：接 MCP

插件只负责界面与提示词，真正出图靠 MCP 连接。Host 级 `<DSH_HOME>/cordis.patch.yml`：

```yaml
- id: artclaw-mcp
  name: '@deepseek-ai/dsh-mcp-client'
  inject: [credentials]
  config:
    expandTemplates: true
    serverName: artclaw
    transport: streamable-http
    url: https://artclaw.cc/api/external/mcp
    headers:
      Authorization: 'Bearer ${credential:ARTCLAW_AGENT_TOKEN}'
    toolCallTimeoutMs: 120000
    failOnStartupError: false

- id: mori-mcp
  name: '@deepseek-ai/dsh-mcp-client'
  inject: [credentials]
  config:
    expandTemplates: true
    serverName: mori
    transport: streamable-http
    url: https://morinet.chat/mcp
    headers:
      Authorization: 'Bearer ${credential:MORI_MCP_TOKEN}'
    toolCallTimeoutMs: 120000
    failOnStartupError: false
```

凭据写进 `<DSH_HOME>/.credentials.yaml` 的 `refs:` 下：`ARTCLAW_AGENT_TOKEN`、`MORI_MCP_TOKEN`。该文件支持热重载，换值不用重启 DSH。

没有接 MCP、没有凭据的人装上也只是一个点不动的壳——插件里**不含任何 token**。

## 能做什么

| | artclaw | mori |
|---|---|---|
| 模型 / 比例 / 分辨率 | 网格 | 滑杆 + 网格（质量档随模型变化） |
| 渠道（低价慢速 / 官方快速） | 有 | 无（平台没有这个维度） |
| 定价 | 本地价目表 | **实时报价**（问平台，60 秒缓存） |
| 画布 | 不需要 | 需要（可新建 / 钉住已有） |
| 智能工具 | — | 22 个（表单 → 零积分准备 → 交给 Agent 执行）；**仅「自动」模式下 Agent 会自己发起**，手动模式只照面板 |
| 长任务 | — | 多阶段任务先给方案 + 积分预估，三选：全自动 / 审核锚图 / 审核每轮 |
| 原图 | 本地文件 | 生成后自动落 4K（会话工作区优先，否则面板里的下载目录） |
| 审美风格 | 面板下拉（在模型行上方） | mori 侧读账号风格库，**一次 1 个**（平台上多传也合法，但几个风格会互相打架，所以和网页端一样单选），随生成提交由平台解析；悬停任一行在面板旁弹出它的封面缩略图；面板没选时，**只有「自动」模式**下 agent 才会自己挑一个并在报告里说明，且不会自建风格 |

**「最近生成」**（面板底部）只装**这个会话里 agent 自己产出的图**：产出型工具（`generate_image` / `run_smart_tool` / `get_job` …）报出的 `assetIds`，加上读这些资产拿回来的像素。用户自己上传的图、画布上翻出来的别人的素材，都不进——用户往画布扔图，说明他要在画布上干活，那是画布的事，不是 agent 的产出。缩略图直接指向宿主的附件对象，不复制也不额外下载。首次打开某个会话时会从它自己的日志回填一次，所以重装、重启回来，列表不是空的。智能工具的图片槽默认从这里取（只取带平台 `assetId` 的），没有才回落到所选画布。

三档策略：**关闭**（完全不介入）/ **自动**（参数与是否出图由 Agent 判断）/ **手动**（严格按面板参数）。

## 更新

插件读仓库根目录的 `latest.json`，面板出现「有新版本」时点一次「更新」：

1. 下载 zip 并**校验 sha256**，不匹配就丢弃；
2. 解压到临时目录，旧文件备份到 `.backup/<旧版本>/`；
3. 只替换 `index.js` `client.js` `package.json` `cordis.patch.yml` `icon.svg` 与 `locale/` `docs/`；
4. **重启 DSH 生效**（Host 半边换了进程才加载）。

出问题就把 `.backup/<版本>/` 里的文件拷回去。

**发现版本要走两段，镜像只兜底**：先问 `api.github.com/.../releases/latest` 拿 `tag_name`（它最清楚发了哪一版；jsDelivr 的 `@latest` 实测曾滞后三个版本，把 0.12.4 当成最新，于是面板既不显示"有新版本"也不显示失败），再取那一版自己的 `@v<tag>/latest.json`（不可变路径，带 sha 与镜像列表）；最后才把 `@latest` / `@main` / raw 三个源全试一遍，**取版本号最大的那个**而不是第一个成功的——一个滞后的镜像返回 200 不该盖掉后面的新版本。`detail` 里逐源记 `host: version (ms)`，失败时面板会明说「检查更新失败 · network」并给「重试」，悬停能看到每个源各自的返回。检查和安装都带 `fresh`，不吃 6 小时缓存。

安装包托管在仓库的 `releases/` 目录，`latest.json` 的 `url` 钉在**版本 tag** 上：`.../gh/<owner>/<repo>@v<版本>/releases/agent-imagegen-<版本>.zip`。不能用分支引用——`@main` 的快照是发布前的树，新包在里面不存在，点更新会 404；tag 路径不可变，也没有缓存滞后。

发版清单（四步，缺一步用户都收不到）：

1. `node scripts/release.mjs <version>` —— 打 zip 到 `../dist/` 与 `releases/`、写 `latest.json`（`url` + `sources` 三条）、purge `@latest` 的 feed、**逐源实测可达性**并打印每条的 `状态码 / 字节 / 耗时`。判据是"至少一条通且 sha 对"。301 表示 CDN 正在回源（缓存数十秒后才直出），脚本会记 `warming` 并在 30 秒后自动重试一次。只想看"这台机器打出来的包是不是同一个"：`node scripts/release.mjs --pack-only out.zip` 连跑两次比 sha。
2. `git add -A && git commit -m "release v<version>"`。
3. `git tag -a v<version> -m "v<version>"` —— **脚本不会替你打 tag**。
4. `git push` **和** `git push origin v<version>` —— commit 推送不等于 tag 推送；tag 不推，`@latest` 不移动，用户会安静地看到上一版的 feed。
5. `gh release create v<version> releases/agent-imagegen-<version>.zip` —— **这一步不能省**：`sources` 第一条是 `/releases/download/` 资产，没有资产它就是永久 404，而无代理的用户只有这一条能下。

## 自测

动手改之前先跑一遍，改完再跑一遍——它不需要浏览器、不需要 DSH、不联网：

```bash
node scripts/selftest.mjs            # 57 项，全绿才算过
node scripts/selftest.mjs --strict   # dist/ 里的包落后于工作树也算失败（发版前用）
```

`--strict` 会自己把"包里那六份文档比工作树旧"这件事**印出来**（`behind the tree: …`），不依赖 `--verbose`：发布前最需要它说话的时刻，恰恰不会记得加 `--verbose`。文档漂移只报不判——文档修复是单独 commit/push 的，本来就早于下一次打包。加 `--verbose` 才会逐项打印每条的结论。

**裸 clone 没有 `../dist` 时不报红**：六条打包检查会 `skip`，汇总写成 `51/51 checks passed (6 pack checks skipped — no ../dist)`。而 `--strict` 的含义是"这是一次发布"，所以那种情况下它只报**一次**失败并直接给出解法（`node scripts/release.mjs <version>`）——不会拿六行同样的话淹掉它；汇总行会把两种计数分开写清：`51/52 checks passed (1 failed, 5 pack checks skipped — no ../dist)`。

覆盖：两个 js 的 `node --check`、`package.json` / `latest.json` 一致性、拿 `dist/` 里真 zip 用插件自己的 `unzipTo` 解开校验、纯函数决策（画布来源、`normalize`、`promptText`）、提示词形状（闸门里不许出现工具名、读表单在闸门之前、`prepare` 前有素材自检）、`state.json` 往返、以及 stub cordis ctx 下关键路由的响应形状。细节见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md#自测)。

## 多宿主

同一个功能要给多个宿主时，**不需要多个仓库**——一个仓库用目录区分即可：

```
agent-imagegen/
├── index.js client.js …   ← 根目录 = DSH 版（主线，功能最全）
└── hosts/
    ├── codex/             ← Codex 版（Skill + hook + MCP，独立打包独立发版）
    └── workbuddy/         ← WorkBuddy 版（原生扩展 + 参数桥 + Skill，独立打包独立发版）
```

**Codex 版就在本仓库的 [`hosts/codex/`](hosts/codex/)**：插件 ID `agent-imagegen@artclaw-local`，自带悬浮胶囊、Skill、`artclaw-controls` MCP 与两条钩子；它**独立打包、独立发版**（`codex-v<version>` tag、`releases/codex/` 下的 zip、`latest-codex.json` feed），与 DSH 版不共享代码也不共享版本号。装法见 [`hosts/codex/README.md`](hosts/codex/README.md)——**本文下面「装」的步骤对 Codex 不适用**。

**WorkBuddy 版在 [`hosts/workbuddy/`](hosts/workbuddy/)**：宿主原生扩展（`extension/`）+ 参数桥服务 + Skill，`workbuddy-v<version>` tag、`releases/workbuddy/` 下的 zip、根目录 `latest-workbuddy.json` feed。它把 DSH 的口径对齐了过来：三档策略、长任务闸门、智能工具流程、审美风格**单选 1 个**、更新链路四条契约，但它**不复制** `index.js` / `client.js`，也不使用任何 cordis 服务名。装法见 [`hosts/workbuddy/README.md`](hosts/workbuddy/README.md)。

要往新宿主移植时，先读 [PORTING.md](PORTING.md)：它讲清哪个能力是宿主的、哪个是我们自己加的，以及哪些差异属于硬限制。

约定：

- **根目录永远是 DSH 版**（主线），各宿主在 `hosts/<host>/` 各自打包，互不引用；
- Release tag 带明确的宿主归属：DSH 是 `v<version>`（`v0.13.4`），Codex 是 `codex-v<version>`，WorkBuddy 是 `workbuddy-v<version>`；feed 也各自分开（`latest.json` / `latest-codex.json` / `latest-workbuddy.json`），避免「我照 README 装的却装成别的宿主」；
- 宿主之间**不共享代码**（DSH 的 cordis 插件模型、Codex 的 hook+skill、WorkBuddy 的扩展+参数桥，三者差异太大，硬抽公共层只会两头别扭），只共享文档、发版脚本思路与提示词口径。

### 宿主能力差异（读这段再决定用哪个）

| 能力 | DSH 版 | Codex 版 | WorkBuddy 版 |
|---|---|---|---|
| 代码位置 | 仓库根目录 | [`hosts/codex/`](hosts/codex/) | [`hosts/workbuddy/`](hosts/workbuddy/) |
| 入口形态 | 输入框上方的悬浮控制条 | 悬浮胶囊 + 两条钩子 + `artclaw-controls` MCP | 宿主原生扩展面板 + 参数桥服务 |
| 参数按会话隔离 | 是：每条会话各自有平台、模型、比例、画布、风格 | **否：全局一份** | **否：全局一份** |
| 切换平台的影响面 | 只影响当前会话 | 影响之后所有线程 | 影响之后所有对话与工作区 |
| 独立发版 | `v<version>` / `latest.json` | `codex-v<version>` / `latest-codex.json` | `workbuddy-v<version>` / `latest-workbuddy.json` |

**Codex 与 WorkBuddy 都做不到按会话绑参数，这是宿主的硬限制，不是待修项。** Codex 的 `bridge` 把 `state` / `set` 一律写全局 profile；WorkBuddy 给不出稳定且跨进程可用的会话标识，参数桥只有一份 `panel-state.json`、用户级 hook 对所有对话生效。所以把平台切到 mori 之后，**之后的所有线程/对话都变成 mori**；多个任务并行时建议一次只跑一个平台的活，或开跑前先切好。细节见各自的 `KNOWN-LIMITATIONS.md`。

## 已知缺陷 / 路线图

见 [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md)：agent 端建工具、智能工具与网页端的缺项、审美风格、以及「最近生成」漏图的原因与修法，都写在那里。

## 许可

AGPL-3.0-or-later。改了这个插件并让别人通过网络使用，就要把改动也开源。
