# 已知缺陷 / 路线图

状态：`v0.12.8`（2026-12-03）。分四类：**我们这侧能修的**、**平台侧要等开放的**、**明确不做的**、**优先级**。

---

## 一、功能缺口

### 1. agent 端创建智能工具 —— 平台侧没有接口

mori 的 MCP 现在是 37 个工具（2026-12-04 `tools/list` 实测；它随平台增删变化，别把这个数字当常量），**没有** `create_tool` / `save_tool` / `publish_tool`；`server/` + `shared/` 里也不存在这些名字。权限模型里 `mori:library` 的语义是「**读取**当前账号的风格和工具定义」，只读、且只读已发布的；`mori:tools` 是「运行智能工具」。

网页端的 Tool Builder 是**对话式**的（一个大输入框 + 参考图，说得出来就生成工具），背后是 `POST /api/tools/draft|publish` 这类 REST，没有暴露给 MCP。

**我们能做的替代**：按「宽提示词模板」直接拼 prompt 走 `mori_generate_image`——这已经写在提示词里（智能工具的本质就是"槽位 + 预设提示词 + 参数绑定"）。产不出**可复用、可发布**的工具对象。

### 2. 智能工具与网页版功能对齐 —— 缺 5 项

`get_smart_tool` 只回 `inputs`（字段级条件有：`visibleWhen` / `disabledWhen` / `requiredWhen` / `presets` / `optionConditions`），以下**不暴露**：

| 缺项 | 后果 |
|---|---|
| `rules`（when → 对别的字段 set/clear/reset） | 本地算不出联动。用户在网页上改一个下拉，别的字段会自动变；在我们这里得自己再点 |
| `parameterBindings`（字段值 → model/aspect/resolution/quality/count） | 面板**无法**在 prepare 前显示真实出图参数，必须点完「准备」才在「本工具自带参数」里看到 |
| `groups` / `promptSections` | 分组与提示词分节只能按字段顺序猜，长表单会显得平铺 |
| 编译预览（网页的「配置检查通过 / 请完善以下输入」+ 生效参数 + `imagePlan` 分步 prompt） | 我们只有 `prepare`，它是服务端付费前最后一步；要么白花一次准备，要么忍着不看 |
| 创作记录 / 历史 run 列表 | 只能看当前这一次 run |
| 字段逐条说明文案 | 有字段 `description`，但网页那套逐字段解释（"提取轮廓、曲线、边角、纹理与设计风格"）是 UI 硬编码，社区工具里拿不到 |

### 3. 网页版审美风格 —— 读已接，写不做（agent 可自选，不可自建）

已开放：`list_library_styles` / `get_library_style` / `read_library_image` / `extract_style`（从画布节点或组提炼）/ `style_action`（save / cancel）。
**没有**：`create_style` / `update_style` / `delete_style` / `copy_public_style` / preview / restore。服务端 `server/aesthetic.mjs` 里有这些 REST 端点，MCP 层没接。

**面板的选择器 v0.12.0 已接**：`/styles` 读账号风格库（5 分钟缓存），面板一行下拉最多选 3 个 `libraryStyleIds`，跟着 `mori_generate_image` 提交，由平台解析——不需要平台再开任何写接口。

**agent 自己挑风格 —— v0.12.9 起明确允许**：面板没选时，提示词不再说"什么都别传"，而是允许它按任务挑，前提是四条：这一轮的图**能说出观感名字**；先 `mori_list_library_styles` 读库；只传库里**真实存在**的 id（≤3）；报告里交代用了哪个、为什么。用户这一轮明确说了偏好（"要暗调""要莫兰迪色"）就按他的说法去库里找最接近的，库里没有就直说没有。面板已选的**不会被擅自替换**，任务明显是另一种观感时可以补一个（总数仍 ≤3）并在报告里说明补了什么。

**写库（提炼/保存风格）—— 插件不做，提示词层同时禁止 agent 自己动手**：`extract_style` / `style_action save` 在 MCP 工具列表里是**存在的**（`tools/list` 实测 37 个工具，含这两个），所以不接的理由不是"平台没提供"，而是三件事叠起来：
- 一次提炼要跑异步分析、**花积分**，没有进度与失败回滚就会背着用户扣钱；
- 写进的是**用户的**风格库，而平台**没有** `delete_style`，一旦入库只能去 mori 网页手动删；
- 面板没有这条入口，agent 悄悄写库等于改了用户看不见的状态。

所以 `moriPrompt` 里写死：要跨图一致就靠同一张锚图 + 复述同一段形态/结构/CMF 描述；用户要求"把这个存成风格"时，如实告诉他现在只能在 mori 网页上做。

**`styleRunIds`（临时风格，不入库）—— 决定不做**：只在一次任务内有效，用户看不见、没法命名、重启即失，而风格库已经覆盖同一需求（还能复用）。除非平台哪天开放临时风格的命名或预览，否则不再评估；提示词里也已经不再教 agent 用临时风格保一致性。

**将来若真要开「提炼/保存」，实现要点留在这里**（别临时发明）：

1. 入口：面板风格行加「从当前画布提炼」，只在画布里确实有图时可用；点击前用一句话说清"会花一次分析积分"，要用户点确认。
2. 两步走：`POST /style/extract {canvasId, nodeIds?, groupId?}` → `mori_extract_style`（异步，返回 runId，必须带 `clientRequestId` 做幂等）；`GET /style/extract?runId=` 轮询到完成 → 拿到提炼结果 → 面板弹一次预览让用户确认 → `POST /style/save {runId}` → `mori_style_action {action:'save', runId}`。
3. 失败与回滚：轮询超时（默认 90s）或失败都置 `failed` 并保留 runId 供手动重试；用户取消走 `mori_style_action {action:'cancel'}`；**保存成功之前绝不写 `libraryStyleIds`**，成功之后清 `/styles` 缓存再拉一次列表。
4. 状态放会话级（`styleRun: {runId, phase, at}`）；Host 重启后只提示"上次提炼没做完"，**不自动重试**（会重复花积分）。
5. 平台**没有** `delete_style`，所以不能"提炼完自动入库"——一旦入库用户就删不掉，必须由用户明确点保存。

搜索是按**名字 + 一句说明**在本地过滤的：77 个风格里区分"复古未来主义"和"复古未来主义 2"仍要靠说明文字，缩略图只回答"长什么样"，不回答"和隔壁那条差在哪"。

**缩略图 v0.12.1 已接（悬停预览）**：列表接口每行只有 `referenceCount`，asset id 在 `mori_get_library_style` 里（`coverAssetId` / `referenceIds[]`），所以 `GET /style/preview?style=<id>` 由 Host 解析封面 → `mori_read_library_image` 取 ≤1024px 字节 → 缓存到 `$DSH_HOME/agent-imagegen/previews/style-<asset>.jpg`，之后同一张直接吐盘。面板只在这一行被 hover 时请求，所以打开 77 条的下拉不会变成 77 次取图。没有封面 / 取图失败 / 无凭据都静默到"没有缩略图"，不会让下拉报错。

### 4. 「最近生成」只认本会话产出 —— v0.17.0 换了口径，剩余风险见下

0.17.0 之前这一块是**轮询画布**：面板每 9 秒调 `/sync`，Host 拿 `mori_read_canvas` 比对节点差集，新节点取预览进画廊。那套已经被推翻——它回答的是"用户画布上多了什么"，而用户自己往画布扔的图恰恰说明他接下来在画布上干活，不该被 agent 面板冒充成 agent 的产出。**用户往画布扔图 = 他要在画布操作；他想让 agent 看，最省事的动作是直接发给 agent。** 这两件事不该混。

现在的口径只有一句：**这个会话里，agent 自己产出了哪些图。** 判定两条，缺一不可：

1. **产出型工具**（`generate_image` / `image_action` / `run_smart_tool` / `get_creation_run` / `start_batch` / `get_batch` / `get_job` / `generation_submit` / `generation_result`）的结果文本里有 `"assetIds":[...]`，这些 id 记进本会话的产出集合（单会话上限 200 条，会持久化——重启后 agent 读它重启前生成的资产仍然认得）。
2. **带像素的结果**只有两种情况算数：工具名本身是产出型，或者入参里的 `assetId` 命中上面那份集合。

所以 `mori_read_image` 读一张**本会话生成过的图**会进；读用户上传的、或在画布上翻出来的别人的素材，不进。它不在产出型名单里是有意的——"看"不等于"做"，它靠第二条规则进来。内置的 `read_image` 两头都不占，永远不会进来。

数据存 `$DSH_HOME/agent-imagegen/agent-images.json`，与 `state.json` 分开——清空「最近生成」不该动用户的面板参数。按 `attachmentId` 去重（同一张图被轮询两次只留一行、时间取新的），单会话最多 40 张、总量 240 张，最新在前，超额时老会话先让位。

缩略图直接指宿主的附件对象 `<DSH_HOME>/attachments/v1/objects/<前两位>/<sha256>`，不复制也不额外下载。`/img` 为此开了第二个白名单来源，边界只有一条：**叶子必须是裸 64 位 hex，且解析后的路径在 `objects/` 根内**——越界、根目录自身、非 hex 名、短摘要、带后缀的，一律拒。

**首次打开会话时从日志回填一次。** `session/event` 只报此刻之后的事，插件装好或宿主刚重启时，会话里已有的图不在表里，而用户第一眼要看的恰恰是那几张。回填读 `<DSH_HOME>/sessions/<工作区>/<会话 id>/session.v4.jsonl.zstd`——它是**逐帧追加**的 zstd，必须按 magic `28 b5 2f fd` 切分逐帧解压（整块解只得到第一帧）。只回填一次，标记在 `filled`；日志不存在时不写标记，因为新会话的日志还会长出来。

**剩余风险**（三条，都不影响主路径）：

- **回填上限 64 MB**：超长会话只补最近那一段，更早的图补不出来；但之后新生成的图照常进实时表。
- **归因依赖结果文本**：平台的 `assetIds` 只出现在结果文本里。若某个工具改成只回像素、既不给 `assetIds` 又不在产出型名单里，它的图会漏。名单是一行 Set（`lib/agent-images.js` 的 `IMAGE_TOOL_SUFFIXES`），加一项就好。
- **图槽只认带 assetId 的会话图**：智能工具的必填图槽要的是平台 `assetId`，所以 `/assets` 的 session 分支只把 `asset` 非空的行交给面板；产出型工具直接回像素、没点名资产的那些，在列表里看得到，但进不了槽。真要用它们，先 `mori_import_image` 落到画布上。

---

## 二、我们这侧其它缺陷（自查）

5. **更新链路的"下载 → 校验 → 覆盖"只在真发版时跑一次**。各段都验过（读 `latest.json`、sha256 比对、拿真包验过 zip 解压条目、备份、覆盖），但组合链路只有用户点「更新」那一刻才真跑。v0.12.2 起支持多源 feed 并把失败显示到面板上（`检查更新失败 · network` + 重试），不再静默。v0.12.3 修掉两个只有在**线上**才暴露的坑：jsDelivr 对分支引用 `@main` 缓存约 12 小时且 purge 每小时才生效一次，所以 feed 首要源曾改成 tag 别名 `@latest`（v0.12.8 起改用 GitHub 发布接口发现版本，`@latest` 只做兜底，见第 16 条）；下载地址钉到不可变的 `@v<版本>`，否则 `@main` 的快照（发布前的树）里根本没有新包，点更新会 404。**留下的教训：验"本地写好的 `latest.json`"不等于验"线上 CDN 现在返回什么"**——两者在 `@main` 下差 12 小时，所以这类检查必须在发布后用线上 URL 复验一次。
6. **artclaw 价目表是硬编码**（`index.js` 的 `MODELS`）。平台调价就得发版。mori 侧是实时报价，没这个问题。
7. **长任务闸门是提示词约束**，Host 端没有强制手段。模型仍然可以跳过"先问再跑"。真正的硬约束要等平台给"批量提交"能力。
8. **会话参数只镜像了 `platform`**。模型/比例/画布/下载目录换会话回全局默认——刻意这样（模式属于"这一轮的态度"），但用户会感觉"记不住"。
9. **多实例/多 profile 同时跑时 `state.json` 是最后写入者胜**。已从"整对象覆盖"改成读-改-写，但没有文件锁。
10. **拖拽上传依赖宿主实现**：靠 window 捕获阶段拦 `dragenter/dragover`，因为 DSH 外壳在 document 冒泡阶段铺全屏遮罩。宿主换版本改了这套逻辑，拖拽就会失效。
11. **面板浮层用 `getBoundingClientRect` 固定定位**，宿主布局大改可能错位。
12. **智能工具的图片槽候选只列画布节点**；本次上传的图不进候选、也不建节点（设计如此），容易被误认为"上传丢了"。
13. **自动化测试只有脚本级**（v0.11.0 起）：`scripts/selftest.mjs` 覆盖两个 js 的语法、`package.json` / `latest.json`、真 zip 解压、纯函数决策、`state.json` 往返、以及 stub cordis ctx 下的关键路由响应形状——29 项，零网络。**没有**浏览器端 E2E：面板的 DOM / 拖拽 / 主题切换仍然只有手测。
14. **mori 预览上限 1024 px**。本地只存 4K 原图的**路径**，面板里看到的始终是缩小图。
15. **安装要手改两处配置**（profile 的 `package.json` + `cordis.patch.yml`）。没有 npm 分发就没有"一条命令装好"。
16. **三条下载源各有各的死法，顺序是互补不是排序** —— 同一版（v0.12.6，141,143 B）双向实测：

    | 源 | 带代理 | 无代理 |
    | --- | --- | --- |
    | release asset | 000（3.1 s，失败） | 200 / 141,143 B / 3.4 s / sha ok |
    | jsDelivr | 200 / 141,143 B / 2.5 s / sha ok | 200 / 141,143 B / 1.6 s / sha ok |
    | raw | 200 / 141,143 B / 0.7 s / sha ok | 000（0.02 s，不可达） |

    没有任何一条是"永远可用"的：直连时资产最稳，走代理时 jsDelivr 与 raw 更稳。所以客户端按序全试一遍、每条都核 sha256，全部失败才报错并把每条的真实结果串进 tooltip。

    **jsDelivr 的机制（早期判断错了两次，这里写准）**：它**会**缓存 `.zip`。首次请求一个未缓存的包时回源（301 跳 `raw.githubusercontent.com`），回源成功后开始直出 200，但**缓存生效有数十秒延迟**——刚带代理拉通就立刻无代理复测，看到的是 301，不是"永不缓存"。因此 `warm()` 把 301 记作 `warming`（正在回源）并在 30 s 后重试一次，不把它当失败。

    **建 release 时必须把 zip 作为资产上传**，否则第一条永久 404。

    **`releases/` 只留最近 2 个包**，所以 `cdn.jsdelivr.net/…@v<旧版本>/` 对已删除的包会 404——钉旧版本地址不可用。feed 只指最新版，正常更新不受影响。

    **发现"哪一版是最新"也不能靠镜像**（v0.12.8 修）。v0.12.7 发布后，无代理实测 `@latest` 返回的是 **0.12.4**（滞后三个版本），而真实最新是 0.12.7 —— 旧逻辑只在 `newer === true` 时渲染，于是面板既不显示「有新版本」也不显示失败，看起来和"确实没有新版本"一模一样。现在两段式：`api.github.com/…/releases/latest` 取 `tag_name`（无代理 769 ms → v0.12.7）→ 取该 tag 的 `latest.json`（不可变路径，504 ms → 0.12.7 / sha 一致）→ 镜像全试一遍并**取版本号最大者**（`@latest` 177 ms → 0.12.4，`@main` 174 ms → 0.12.1，raw 28 ms 不可达）。`detail` 逐源记 `host: version (ms)`，所以一次失败也能看出"谁返回了哪个版本"，而不只是一个 `network`。GitHub API 对无 UA 的请求返回 403，匿名额度 60 次/小时/IP，超了会降级到镜像那条路。

17. **包装工作室的字段值只能探测得到，插件不再假装掌握全集**（v0.14.1）。`packaging-forge` 的 `category` / `material` / `structure` / `accessories` / `style` / `placement` 各家都有"平台认、网页文案也写、但我们原来那套枚举里一半是错的"情况：`material` 与 `structure` 的报错是「**当前类别的**材质/盒型选项无效」，说明平台有"类别 → 材质/盒型"的联动白名单，而 `get_smart_tool` 不暴露这套条件，插件看到的永远是全集。因此面板现在按工具的 `designKind` 分组给枚举（`ENUMS_BY_KIND`），只保留用 `prepare` 逐值探测过、平台真的收下的值；取不到分组的工具回落到通用表，再取不到就是纯文本输入——**给纯文本框比给一个必然被拒的下拉诚实**。只剩一个合法值的字段（`category` / `material` / `structure` / `placement`）显示成固定值 + 「该工具当前只支持这一项」，不再做成只有一个选项的假下拉。**代价**：平台改了枚举，面板不会自动跟上，要重新探测后发版；加值时别照截图抄。

---

## 三、平台侧（等 mori / artclaw 开放）

- 建/改/发布智能工具（`create_tool` / `publish_tool` + 写权限 scope）
- 建/改/删审美风格
- 暴露 `rules` / `parameterBindings` / `groups` / `promptSections`
- `/media/*` 认同一套 Bearer（现在 MCP token 与媒体鉴权是两套，直链 401）
- `list_canvases` 回 `lastCanvasId`（`grants` 表已有 `last_used` 列，加一列即可）
- run 的签名去重（现在只有 `clientRequestId` 幂等）
- run 的实时进度（现在 run 结束才落画布，中途只能看状态字）

---

## 四、明确不做

- 绕过平台额度 / 鉴权的任何做法。
- 插件内建授权校验：一条 `if` 就能绕，还要维护授权服务，收益为负。
- 把 `client.js` 混淆当"保护"：它必然以明文送到浏览器，混淆只提高阅读成本。
- 多宿主共用一份代码包：DSH 是 cordis 插件模型，Codex / WorkBuddy 的接口差异太大，共用会两头别扭。
- 自动把用户的历史图批量导入画廊（会瞬间刷屏）。
- **`styleRunIds`（临时风格）**：不接。它只活一次任务、用户看不见也命名不了，风格库已经覆盖同一需求；接它只多一条看不见状态的路。除非平台开放命名/预览，否则不再评估。

---

## 五、宿主差异：Codex / WorkBuddy 端参数只能全局

**不是缺陷，是宿主的硬限制，不复现为待办。**

DSH 版把参数按会话存在 `state.sessions[<会话 id>]`，所以「这条对话用 mori、那条用 artclaw」是成立的。另外两版都只有**一份全局参数**：

- **Codex**：`bridge` 里 `state` / `set` 固定写 `GLOBAL_PROFILE`（`skills/agent-imagegen/scripts/bridge.mjs:102`），虽然同处试过用 `CODEX_THREAD_ID` / `CODEX_SESSION_ID` 当会话键（`:94`），但参数这条路没走它。
- **WorkBuddy**：宿主给不出「稳定且跨进程可用」的会话标识，参数桥只有一份 `panel-state.json`，用户级 `UserPromptSubmit` hook 对**所有对话、所有工作区**生效。

后果：**切换平台会改变之后所有的线程/对话**。把平台切到 mori，正在并行跑的另一个线程或另一条对话，下一张图也会走 mori；反过来也一样。多任务并行时请一次只跑一个平台的活，或开跑前先切好。

为什么不修：要把参数分桶，需要有"稳定且跨进程可用"的会话标识 + 一份能被并发进程共享的存储；两个宿主的插件/扩展接口都给不到这两样，硬凑出来的键会在重开/并行时错位。宁可全局一份可见，也不要按会话分裂后对不上。

三版代码与各自的装法：DSH 在仓库根；Codex 在 [`hosts/codex/`](hosts/codex/)（见那里 `README.md` / `GUIDE.md`）；WorkBuddy 在 [`hosts/workbuddy/`](hosts/workbuddy/)（见那里 `README.md`）。三条版本线互不影响（`v*` / `codex-v*` / `workbuddy-v*`），feed 也是三份（`latest.json` / `latest-codex.json` / `latest-workbuddy.json`）。

---

## 六、优先级

| 优先级 | 事项 |
|---|---|
| **已修 v0.11.0** | #4 `/sync` 画布来源（记住交给 agent 的画布、多画布、按名字认领、年轻画布首见即报、回前台立即拉）；#13 `scripts/selftest.mjs`（29 项，`--strict` 供发版用）；顺带修 `readState()` 把解析结果当 patch 传导致每次读盘清空全部会话覆盖的 bug |
| **已修 v0.12.0** | #3 面板审美风格选择器（`/styles` + 最多 3 个 `libraryStyleIds` 跟着 `generate_image` 走，不依赖平台写接口）；selftest 加到 33 项（风格夹取、`/styles` 无凭据形状、提示词带不带 `libraryStyleIds`） |
| **已修 v0.13.0** | #3 提示词层放行"agent 自己挑风格"（能说出观感名字、先读库、只传真 id、报告交代；用户明说偏好就照他的找），同时写死**禁止自建风格**（`extract_style` / `style_action save` 不接、也不许 agent 自己调）；selftest 48 项（两个分支都要断言"可以挑 / 不许编 / 不许建"） |
| **已改 v0.13.3** | #3 风格从"最多 3 个"收紧到**一次 1 个**：三个 id 在协议上合法，但多个风格会互相打架，网页端本来也是单选，所以面板（`LIBRARY_STYLE_LIMIT=1`、选中后其余置灰）和提示词（"选了一个就不要替换也不要再补"）都按 1 个走；agent 仍可自选，但同样只选一个 |
| **已改 v0.14.0** | #2 表单必须**先读再写**：工具名不许来自模板，必须这一轮现查（模板给了就被抄进清单，等发现素材没有时闸门已经过了） |
| **已改 v0.14.1** | #2 平台开始拒收空的必填图槽；闸门判据从 `required && requiredWhen` 改成 **OR**；`enums` 按 `designKind` 分组，单选项印成文字而不是假的下拉 |
| **已改 v0.14.2** | #2 必填图槽在计划里写成「素材：」行，逐槽标 ✓/✗，不再靠记 |
| **已改 v0.15.0** | #3 风格判断按**图**、不按任务：同一轮里每张各自定风格 |
| **已改 v0.15.1** | #2/#3 智能工具与审美风格改成 **opt-in**：默认直接 `generate_image`，不为用工具而用 |
| **已改 v0.16.0** | 改名 `agent-imagegen`（原 `artclaw-imagegen`），三端各自独立打包独立发版，旧名走一次性迁移 |
| **已改 v0.16.1** | README 补「必须装 profile 依赖」那一步；`release.mjs` 拒绝用不同字节覆盖已发布件（要 `--force` 明说） |
| **已改 v0.17.0** | #4 「最近生成」换成**会话口径**（见第一节第 4 条）；`/img` 加「内容寻址对象」第二来源；图槽默认取本会话产出；selftest 58 → 65（归因、附件路径、`/img` 边界、回填各一组） |
| **P1** | #2 表单缺项（`rules` 一开就能补联动） |
| **不做** | #3 的 `styleRunIds`（临时风格，理由见第三节）；#3 的**提炼/保存风格**（MCP 有 `extract_style` / `style_action`，但花积分 + 写进用户库 + 库没有删除接口，面板不开入口，提示词层也禁止 agent 自己调） |
| **P2** | #1 建工具（等平台）；#15 npm 分发（`plugin_manager install_bundle` 一条命令装，更新交给 DSH）；#7 硬闸门（等平台批量接口） |
