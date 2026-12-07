# 给 agent：安装 WorkBuddy 版 agent-imagegen

> 这份文件在发行包 `hosts/workbuddy/` 下。用户说「装这个包」时，先读完再动手。
> 用户向的说明在 [README.md](README.md)，发版维护在 [GUIDE.md](GUIDE.md)。

## 0. 判定：别猜

用户指名 WorkBuddy，就装这一份，**不要做 DSH / Codex 环境探测**，也不要把仓库根目录那份装进来（它依赖 cordis 的 `webServer` / `connection` / `systemPrompt`，装进 WorkBuddy 只会失败）。同一台机器上装着别的宿主也不影响这个判断。

本包**不含 MCP 配置**：`artclaw` 与 `mori` 两条连接由用户自己的 `~/.workbuddy/mcp.json` 提供。**不要读取、修改、新增或删除它**，也不要生成 / 写入任何 token。

## 1. 前提

- WorkBuddy 桌面版已装；Node 由宿主自带，hook 会在运行时解析**当前**版本，不要把 `binaries/node/versions/<版本号>/node.exe` 写死进任何配置。
- 从同一版本发行页取 `agent-imagegen-workbuddy-<version>.zip` 与 `latest-workbuddy.json`，先核对 sha256 与字节数再解压。
- 包内顶层是 `hosts/workbuddy/`，含 `extension/`、`skills/`、`scripts/`、`tests/` 与文档。
- **先确认 MCP 已接好**（`~/.workbuddy/mcp.json` 里有 `artclaw` 与 `mori`）。插件包本身不含 MCP 配置；没接的话面板和刷新快照都拿不到数据。用户确认过就不要再问一遍。

## 2. 首选：一键安装脚本

解压后先跑 `hosts/workbuddy/install.ps1`，它一次做完下面第 3、4 节的三处拷贝、hook 合并与 workspace 配置，并在 `<workspace>/agent-imagegen/install-backup/<版本>-<时间>/` 留完整备份；失败会按逆序回滚。

```powershell
powershell -ExecutionPolicy Bypass -File .\hosts\workbuddy\install.ps1 -Workspace 'D:\real\workspace'
```

- `-Workspace` 必填（脚本会在缺失时用当前目录，但**明确传**才不会装错工作区）。该目录必须真实存在；面板参数、上传、快照、日志都落在它的 `agent-imagegen/` 下。
- 脚本自动找两代扩展目录（`versions/<v>/resources/...` 或旧布局），并把 `extension/` 装进**与 id 同名**的 `extensions/agent-imagegen/`。目录名与 `extension.json.id` 不一致会让宿主跳过注册——重启后侧栏就没有入口。
- 它只合并 `hooks.UserPromptSubmit`，保留其它 hook 和所有顶层键；`mcp.json` 只读不写。
- 支持 `-DryRun` 预演、`-WorkBuddyRoot` / `-HomeDir` 覆盖安装位置（给非标准布局或测试用）。
- 跑完**必须重启一次 WorkBuddy**，再做第 5 节的只读验收。脚本会警告仍存在的旧 `extensions/artclaw-imagegen/` 目录，确认新安装正常后由你手工清掉。

下面第 3、4 节是脚本失败时的手工兜底，正常安装不用逐条做。

## 3. 三处拷贝

| 包内 | 目标 |
|---|---|
| `extension/` | `<WorkBuddy 安装目录>/resources/app.asar.unpacked/resources/extensions/agent-imagegen/` |
| `skills/agent-imagegen/` | `~/.workbuddy/skills/agent-imagegen/`（**用户级**，不是项目级） |
| `skills/agent-imagegen/assets/hooks/UserPromptSubmit.settings.json` | 合并进 `~/.workbuddy/settings.json` |

Windows 扩展目录有两代布局，**按实际存在的一层找，不要写死版本号**：
- 版本化安装（当前）：`C:\Users\<user>\AppData\Local\Programs\WorkBuddy\versions\<版本>\resources\app.asar.unpacked\resources\extensions\agent-imagegen\`
- 旧布局（无 `versions` 层）：`C:\Users\<user>\AppData\Local\Programs\WorkBuddy\resources\app.asar.unpacked\resources\extensions\agent-imagegen\`

`extension.json` 的 `service.entry` 让宿主启动时自动拉起参数桥，`distribution.json` 的 `resident: true` 保证常驻，不需要额外启动脚本。

### hook 合并（最容易做错的一步）

只合并 `hooks.UserPromptSubmit` **这一个数组**；其它 hook、其它顶层键（含 `enabledPlugins`）原样保留。模板里的 `command` 是：

```
cmd /c "%USERPROFILE%\.workbuddy\skills\agent-imagegen\scripts\inject-prompt.cmd"
```

把 `%USERPROFILE%` 用 `os.homedir()` 展开成绝对路径，避免宿主 hook runner 不展开环境变量；并清掉旧的 ArtClaw hook（旧版写死 `.../node/versions/22.22.2-6/node.exe`，宿主升级 node 后会静默零注入）。参考片段：

```js
const fs = require('fs'), os = require('os'), path = require('path')
const home = os.homedir()
const p = path.join(home, '.workbuddy', 'settings.json')
const tpl = JSON.parse(fs.readFileSync('<解压目录>/hosts/workbuddy/skills/agent-imagegen/assets/hooks/UserPromptSubmit.settings.json', 'utf8'))
const s = JSON.parse(fs.readFileSync(p, 'utf8'))
const entry = tpl.hooks.UserPromptSubmit[0]
entry.hooks = entry.hooks.map((h) => ({ ...h, command: h.command.replace(/%USERPROFILE%/g, home) }))
delete entry.hooks[0]._note
s.hooks = s.hooks || {}
const kept = (s.hooks.UserPromptSubmit || []).filter((g) =>
  !/agent-imagegen|artclaw-imagegen/.test(JSON.stringify(g)))
s.hooks.UserPromptSubmit = [...kept, entry]
fs.writeFileSync(p, JSON.stringify(s, null, 2) + '\n', 'utf8')
```

`inject-prompt.cmd` 会读 `~/.workbuddy/binaries/node/versions/current` 找当前 node.exe，找不到再回退 PATH 的 `node`；它不写 stderr、永远返回 0，所以 hook 永远不会阻塞用户消息。

## 4. 工作区：两份配置必须一致

`extension/bridge-service.json` 与 `~/.workbuddy/skills/agent-imagegen/assets/extension/bridge-service.json` 的 `workspace` 都要指向**同一个真实存在的目录**：面板参数、上传、快照、日志都落在该目录下的 `agent-imagegen/`。包里默认是发版机的工作区，装到别的机器 / 工作区要**同时改这两份**，改完重启。

`nodeExe` 留空即可（扩展服务会自己扫描宿主自带的 node 版本目录）。

> **参数是全局一份，不是会话级。** 在任意对话里切平台 / 模式 / 模型 / 选风格，会影响之后所有对话、所有工作区的下一次生图。这不是待修项，见 [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md)。

## 5. 重启 + 验收

**装完必须重启一次 WorkBuddy**：bundled 扩展和 `UserPromptSubmit` hook 都只在启动时扫描。重启后做只读验收，不生图、不报价、不扣积分：

```bash
curl -s http://127.0.0.1:17823/ping
# capabilities 应含 styles / update
curl -s http://127.0.0.1:17823/update/status
# 返回 current（旧版移植桥没有这个端点，返回 not found = 装错包）
node -e "const s=require('C:/Users/<user>/.workbuddy/settings.json'.replace(/\\//g,'/'));console.log(Object.keys(s))"
```

再发一条普通消息，看 `<workspace>/agent-imagegen/inject-hook.log` 最后一行：`error:null` 即注入链路通；`injected:false / bytes:0` 表示策略是「关闭」，属正常，不是故障。面板能打开、入口是「Agent Imagegen」、置顶按钮可用即可。

面板「下载并更新」会把包内 `extension/` 覆盖到扩展目录、`skills/agent-imagegen/` 覆盖到用户级 Skill，并保留两份 `bridge-service.json` 里已有的 `workspace`；旧版本备份在扩展目录的 `.backup/<旧版本>/`。**更新后还要重启一次 WorkBuddy**，运行中的桥不会热加载新代码；面板会在更新成功和运行版本落后时明确提示重启。侧栏只保留一个面板实例：重复点开只会切到已有窗口，不会并存多个。

## 6. 装完说这一句（只一次）

安装并验收通过后，**在安装这次会话里向用户回复一次**；之后不再重复，也不要把它写进 hook / SKILL.md / 系统提示词（那是每轮都占 token 的重复噪音）。照抄下面这段，别加长、别加限制清单（限制在 `KNOWN-LIMITATIONS.md`）：

> 装好了。侧栏点「Agent Imagegen」打开面板，窗口可以置顶。三档策略：**关闭**完全不介入、**自动**由我判断、**手动**严格按面板。**凡是「我自己判断」的部分，都只在「自动」模式下、且只在 mori 平台发生**；artclaw 侧只有参数和渠道，没有智能工具和风格库。
>
> 1. **直接要图** —— 说「画一张…」就行，平台、模型、比例、分辨率取面板当前值。
> 2. **改参数** —— 点开面板切平台 / 模式 / 模型 / 预算；「刷新快照」拉取画布、智能工具、风格库。
> 3. **整套物料**（自动 + mori）—— ⚡ 智能工具：多视角、CMF、包装、九宫格分镜这类，先报价再出图。
> 4. **统一观感**（自动 + mori）—— 审美风格一次只选 1 个；面板没选时我可能按这一轮的观感挑一个，并告诉你挑了哪个。
> 5. **要改设置** —— 面板上方有「检查更新 / 下载并更新 / 重试」，下载目录也在面板里。

三条纪律：**只说一次、只写动作句、不写限制**。但**模式与平台的前提必须写**——说成「随时能自主调用」是错的，用户会在手动模式下等一个不会发生的动作。

最后提醒用户**重启一次 WorkBuddy 才生效**（如果验收时已经重启过就不用再说）。

## 你不该做的事

- 不动 `~/.workbuddy/mcp.json`，不碰用户凭据。
- 不覆盖 `~/.workbuddy/settings.json`，只合并一个键；改前先备份。
- 不把参数当会话级，也不要承诺「切对话互不影响」。
- 不用 `rm -rf` 式替换来升级；更新走面板自己的「检查更新」链路（tag 前缀校验 / 三源取最大 / sha256 + size 校验 / `.backup/<旧版本>/` / 失败可见 + 重试）。
- 不在安装过程里调用任何生图、报价、风格抽取工具。
