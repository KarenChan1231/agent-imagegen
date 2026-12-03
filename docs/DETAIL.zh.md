# 生图控制条（artclaw / mori 双平台）

输入框下方多一个胶囊按钮，显示当前平台、档位与参数摘要（如 `artclaw 生图 手动 香蕉2+ · 9:16 · 4K · ×2`，切到 mori 后是 `mori 生图 手动 gemini-3.1-flash-image · 1:1 · 2K · 高 · ×1`）。鼠标移上去即展开参数面板，不需要再去点那个小箭头——以前它太容易误触。首页（还没发出第一条消息）时，胶囊挂在标题行右侧。

## 平台切换

面板标题下第一个控件就是平台切换器：`artclaw` / `mori`，两段并排，**整块面板随它重渲染**。

| | artclaw | mori |
| --- | --- | --- |
| 主色 | 蓝 | 紫 |
| 比例 | 含「自动」，16 档 | 不提供自动；按模型给 10 / 13 / 7 档 |
| 分辨率 | 分段 Auto / 1K / 2K / 4K | **滑杆** 1K / 2K / 4K |
| 质量 | 无 | **滑杆**，档位随模型（低/中/高 或 低/中/高/超高/极致） |
| 渠道 | 低价慢速 / 官方快速 | 无（mori 没有这个维度） |
| 张数 | 1–4 | 1–4（`1张 2张 3张 4张`） |
| 画布 | 无（图直接回到对话里） | **输入名称即新建，或下拉钉住已有画布**，条目显示 `名字 · 3 小时前改过`；名称留空即用会话名 |
| 摘要行 | 有 | 有，照抄 mori 官网底部那条 `1K · 1:1 · 高 · 1张` |

切换后**不用在对话里点名**用哪个工具：提示词层按当前平台注入对应的工具前缀、预算字段与调用流程，并硬性禁止这一轮调用另一平台的生图工具。

**按会话生效。** 平台和参数都跟在会话后面，这个会话切 mori，别的会话还是 artclaw。首页改的是全局默认值，新建会话从它继承。

切换后旧参数不会丢：模型、比例、分辨率、质量各平台各存一份，切回去还是原来的样子。某个平台的 MCP 没接上时，那一段会暗一档并带一个小圆点，鼠标悬停说明原因。

## 三档策略

| 档位 | 含义 |
| --- | --- |
| 关闭 | 完全不向模型注入任何提示，等同没装这个插件 |
| 自动 | 由模型判断这一轮要不要图、用什么参数；超预算才停 |
| 手动 | 严格按面板参数执行；像要图的内容直接生，不再反问 |

**按会话生效。** 每个会话记自己的档位与参数，互不干扰——这个会话不想生图就切「关闭」，别的会话照旧。首页改的是全局默认值，新建会话从它继承。最多保留 40 个会话的覆盖，按最近使用淘汰。

## 参数

artclaw 侧：

- **模型**：香蕉2+ / 香蕉2.1 / 香蕉pro+ / 香蕉2L / GPT2.6设计 / GPT2.5设计 / GPT2设计 / 即梦4.6 / 即梦4.5 / Grok2 文生 / Grok2 图生 / Z人像文生。悬停可看该模型的一句话特点。
- **宽高比**：16 档（Auto / 1:1 / 3:2 / 2:3 / 4:3 / 3:4 / 5:4 / 4:5 / 16:9 / 9:16 / 2:1 / 1:2 / 21:9 / 9:21 / 3:1 / 1:3），每格用真实比例画缩略框。
- **分辨率**：Auto / 1K / 2K / 4K，格子里的网格密度对应像素量。
- **渠道**：低价慢速（失败后仅在预算内转官方）或官方快速。

mori 侧：

- **模型**：Nano Banana 2 / 2.1 / Pro、GPT Image 2.6 快速·精修、GPT Image 2.0 / 2.5 / 2.5 快速·精修、Midjourney V8.2（每组 4 张、按组计价）。弹层里每项带图标、标题与副标题。
- **比例 / 分辨率**：由模型决定可选集合（如 Midjourney 只有 1K）。
- **质量**：只在该模型声明了档位时出现。香蕉系列没有档位，传了也会被忽略，所以干脆不显示。
- **画布**：生图结果会追加到某一张画布上，所以画布是一个**目的参数**而不是渲染参数——它排在平台切换器下面、所有渲染控件之前。**只有两种模式，不做名称解析**：①**新建**（下拉停在「新建画布」时，输入框里的名字直接用来 `mori_create_canvas` 新建一张，**即使平台上已有同名画布也照样新建**——mori 允许重名，复用同名画布等于把新图追加到别人的板上）；输入框默认填当前会话标题、随会话保存，留空或非法（超长/纯空白）都退回会话名，模型则在面板没给名字时自己起一个短名新建。②**钉住**（下拉选中已有画布）：输入框变灰只读、显示那张画布的名字，模型只用这个 id，不新建不改名；要改名字必须先切回「新建画布」。钉住**不会改动**你为「新建」输入的名字——切回「新建画布」时输入框还是你原来打的那个，不会变成刚点过的那张画布名。列表由 Host 直连平台取（`mori_list_canvases`，15 秒缓存；点刷新按钮强制穿透缓存），每条显示 `名字 · 最近改动时间`（1 分钟内「刚刚改过」、1 小时内「N 分钟前改过」、当天「N 小时前改过」、一周内「N 天前改过」，再早则显示 `MM-DD`），被平台视为默认的那张标 `· 默认`。不显示 revision 和节点数——它们答不出"这是不是我昨天画的那张"。revision 只在内部用：真正提交时模型会重新读一次当前 revision，撞了 409 会重读再交。钉住的画布万一进了回收站，那一行会转橘色提示换一张，提示词里也写明允许换但要说明换成了哪张。
- **张数**：1–4。
- **审美风格**（v0.12.0 起）：一行下拉，读的是账号自己的风格库（`mori_list_library_styles`，Host 直连、5 分钟缓存），**最多选 3 个**——平台 `libraryStyleIds` 就收 3 个。选中的 id 随着 `mori_generate_image` 一起提交，**由平台解析成实际风格**，插件不下载、不缓存、不复制风格的任何内容，所以没有"风格库授权"以外的写接口需求。这一行**排在模型上面**——先定观感，再定谁画。下拉里每一行带一句风格说明，**鼠标停上去会在面板外侧弹出它的封面小图**（≤260×220，`object-fit:contain` 不裁切）：目录接口只给 `referenceCount`，asset id 在 `mori_get_library_style` 里，所以 Host 按需解析一次、把封面字节缓存到 `$DSH_HOME/artclaw-imagegen/previews/style-<asset>.jpg`，同一张图第二次就秒开；没有封面的风格或取图失败就**什么都不显示**——破图标比没有图更像坏了。列表本身不画缩略图，一次开 77 张只会让下拉变卡。上面有搜索框（名字 + 说明都搜）、选满 3 个后未选项置灰并标「已满 3 个」、末尾一行「清空已选风格」。**`mori_quote_image` 不带风格**（它只收 settings，是 strict schema），风格只在生成那一步生效，所以报价不会因为选风格而变。风格只决定观感与质感，prompt 里该怎么描述形态、结构、CMF 还怎么写。

两平台共同：

- **张数**作为**每批上限**——任务需要更多张时分批提交，每批单独报价。
- **预算上限**：跨批累计的积分硬上限，默认 200。


当前模型不支持的选项会**斜纹置灰且点不动**，避免选了没用。

## 智能工具（mori）

面板里多一行入口：`⚡ 智能工具 · N`，点开是覆盖在参数视图上的浮层（关掉就回到原参数，状态不丢）。

- **只做三件事**：列出平台已发布的工具（按 产品设计 / 包装设计 / 电商设计 / 品牌设计 分组，可搜索）→ 按该工具**自己声明的槽位**渲染表单 → 准备方案、确认积分、提交、盯进度、收结果。工具本身在 mori 网页端制作，插件不建工具——MCP 没有这个接口。
- **表单不是猜的**：槽位来自 `get_smart_tool` 返回的 `inputs`，包括 `visibleWhen` / `requiredWhen` / `presets` / `maxImages`。条件求值按平台的运算符集（equals / notEquals / includes / notEmpty / empty / gt / gte / lt / lte 与 all / any）本地复刻，所以选「编辑方式=移除元素」时无关槽位会当场消失，跟网页一致。遇到不认识的控件类型不隐藏，退化成文本框——静默丢槽等于提交一份缺参数的工作流。
- **准备（prepare）是零积分预览**：把槽位拼成真实 prompt + settings，返回总积分与 `preparationId`，**不出图、不扣分**。面板会显示预计积分，可展开看将要提交的提示词——这一步就是"先看拼装结果，再决定认不认"。
- **提交（run）才花积分**：带上 `preparationId` 与预算上限（取面板的「预算上限（积分）」，默认 200），超限会被平台直接拒绝（`预计积分超过本次允许上限`），不会半途扣分。提交前插件现读一次画布 revision，避免撞锁。
- **点「渲染」是交给 Agent，不是静默提交**：面板把准备好的方案（`preparationId`、预计积分）写进本会话，再替你往对话里发一句「使用「某工具」智能工具生图」。真正执行的是对话里的 Agent——你能看到它开始跑、能关掉面板去干别的、跑完的图照样回传到画廊。工具里那串长提示词不会挤进上下文，只有这一句短话。
- **画布由面板自己建**：名字框旁边那个「＋」会直接调平台建一张同名画布并把会话钉上去，不再靠提示词让 Agent"记得新建"——之前那条路会建出名字不对甚至没建的板子。
- **结果落画布**：MCP 路径下 mori 会在提交时建节点、参考图自动连线，所以生成的图出现在你选定的那张画布上；面板只显示缩略图与链接，原图仍在画布（MCP 拿不到原图，见「前置条件」）。
- **图片槽**：候选来自当前画布的素材（`list_assets`），也可以直接点「上传图片」选本地文件——插件把文件转成 data URL 交给 `mori_import_image`，拿回的图片 id 立刻填进槽位。上传不建画布节点（只是一张参考图），所以画布上不会多出东西；反过来说，刷新面板后上传的图不会留在候选里，要长期留用就在网页端把它落到画布。单文件上限 8 MB。
- 未接 mori 或没选画布时，入口照常可点，但表单顶部提示先解决画布，提交按钮置灰。

## 积分

artclaw 侧面板实时显示「预计消耗 = 单张价 × 张数」，单价按所选模型 / 渠道 / 分辨率查价目表得出。超过预算上限时整条转红，并给一个「设为本轮上限」按钮。

mori 侧的价格由 Host 直接向平台索取：面板参数一变就发一次 `mori_quote_image`（同一组参数 60 秒内走缓存），把 `unitPoints × count` 显示成实时数字。不做本地价目表——它的价格随模型与分辨率变（同一个模型 1K 到 4K 能差五倍，质量档位又不进价），本地复刻必然算错。

## 逐张返图

批量生成时不等整批结束：任务进行中胶囊会显示 `n/count` 进度，每出一张图模型立刻取回并贴进对话，同时投递到本地画廊。面板底部「最近生成」列出本会话的历史批次与缩略图（按时间倒序，保留 8 条，面板内滚动查看），可单独清空。

## 最近生成为什么找得到图（画布来源）

「最近生成」靠面板每隔 9 秒问一次 Host：`/sync` 去读画布，把没见过的图片节点拉成缩略图。**读哪张画布**曾经是本插件最主要的漏图原因——面板只知道自己钉住的那张，而 agent 往往画在自己新建的板上，于是图出来了、画廊却是空的。现在按下面的顺序选，最多读 3 张：

1. **交给 agent 的那张**（`agentCanvasId`，会话级）。Host 在**组装提示词的那一刻**记下它，因为那是唯一在出图之前就能知道「agent 会写哪张」的时机；智能工具交接（`/tool/handoff`）时也会记一次。
2. 智能工具方案里的画布（`toolPlan.canvasId`）。
3. 面板钉住的那张（`canvasId`）。
4. 面板这次一并传上来的其它画布（`canvasIds`，一次可传多张）。
5. 都没有才回到账号默认画布（`defaultCanvasId`）——那是平台上的字面量 `default` 板，不是"当前打开的画布"。

另外两条补丁，专门补首次见面与后台标签页：

- **按名字认领**：面板只填了名字（`canvasName`）时，agent 会照提示词新建一张同名画布，它拿到的 id 永远回不到面板。Host 于是用名字去列表里找回**最新的同名在线画布**，认领后写进 `agentCanvasId`。
- **年轻画布首见也报**：正常情况下画布第一次被读到只当作"种子"（否则一张一年的老板上百张图会一次性全被当成刚生成）。但如果这张板是**一小时内建的**，它上面的图就是这一轮的产出，首见照样报出来。
- **回到标签页立刻拉**：标签页不可见时不轮询（省电省积分），但重新可见时立刻补一次，不用再等一个周期。

## 前置条件

两个平台各接各的，缺哪个哪个不可用，另一个照常工作：

- artclaw：`https://artclaw.cc/api/external/mcp` + 凭据 `ARTCLAW_AGENT_TOKEN`
- mori：`https://morinet.chat/mcp` + 凭据 `MORI_MCP_TOKEN`（**值必须带 `Bearer ` 前缀**；平台文档给的 JSON 里那个裸 token 直接发会被网关判成 `invalid_token`）

未接入时面板会在对应平台下显示橙色提示，模型也不会假装能生图。

## 更新

插件读仓库根目录的 `latest.json`，面板出现「有新版本」时点一次「更新」：校验 sha256 → 解压到临时目录 → 旧文件备份到 `.backup/<旧版本>/` → 只替换 `index.js` `client.js` `package.json` `cordis.patch.yml` `icon.svg` 与 `locale/` `docs/` → **重启 DSH 生效**。出问题就把 `.backup/<版本>/` 里的文件拷回去。

**三个源，`@latest` 在前**：检查更新先读 jsDelivr 的 `@latest`（tag 别名，即时），再 `@main`，最后 GitHub raw。**分支引用会被缓存**——jsDelivr 对 `@main` 的缓存约 12 小时，而 purge 又被节流到每小时一次，所以发布后的半天里 `@main` 返回的还是上一版 feed；`?t=` 之类的时间戳参数也绕不过去。这就是第一个源必须是 `@latest` 的原因。GitHub raw 在国内约 50 ms 内直接失败（连 HTTP 状态都没有），境外用户反而快，所以留在最后。**三个都失败时面板会说出来**——「检查更新失败 · network」外加一个「重试」按钮，鼠标悬停在文字上能看到每个源各自的失败原因（两个 jsDelivr 源会带上 `@latest` / `@main` 以区分）。以前这条失败是一字不吐的，于是"没有更新按钮"和"确实没有新版本"在界面上长得一模一样。

检查与安装都带 `fresh`，不吃 6 小时缓存：否则重启前后两次检查会拿同一份旧 feed 给出不同结论。

`latest.json` 带一个 `sources` 数组，**顺序是实测出来的，不是按偏好排的**：同一版双向实测下来，直连时只有 GitHub Release 资产稳（`200` / 141,143 B / 3.4 s / sha 对），走代理时它反而失败（`000`），而 jsDelivr 与 raw 反过来——没有任何一条"永远可用"，所以客户端按序全试、每条都核 sha256，全部失败才报错，并把每条的真实结果串进面板 tooltip。旧的 `url` 字段保留且等于第一条（老客户端只认它）。

**jsDelivr 会缓存 `.zip`**，但首次请求未缓存的包会 301 回源（`raw.githubusercontent.com`），回源成功后直出 200，**生效有数十秒延迟**——刚拉通就立刻复测看到的 301 不代表"永不缓存"。所以发版脚本把 301 记作"正在回源"，30 秒后自动重试一次，不把它当失败。

**包是可复现的**：`release.mjs` 自己写 zip（不调 `Compress-Archive`），entry 按路径排序、时间戳固定、压缩级别固定，同一棵树连打两次 sha 完全相同。自测里有 `pack: two builds of the same tree produce the same zip` 守着——不可复现的包会让 feed 里的 sha 与线上资产对不上，用户更新必定校验失败。**建 release 时必须把 zip 作为资产上传**，否则第一条永久 404。

安装包本身托管在仓库的 `releases/` 目录，第一个源的地址钉在**版本 tag** 上（`@v<版本>`）：GitHub raw 与 release assets 在国内不可达，而 jsDelivr 只能镜像 git 里真实存在的文件；而钉 tag 不只是"更规范"——`@main` 的快照是发布前的树，刚发布的包在里面根本不存在，点更新会拿到 404，tag 路径不可变、也没有缓存滞后。发版脚本会对 `@latest` 的 feed 顺带 purge 一次，失败只警告、不中断（真正决定发版成败的是 tag 与 commit）；zip 不需要 purge。

## 自测

```bash
node scripts/selftest.mjs            # 45 项，全绿才算过
node scripts/selftest.mjs --verbose  # 逐项打印每条结论（不加就只报失败与告警）
node scripts/selftest.mjs --strict   # 把"打好的包落后于工作树"也当失败
```

**告警不受 `--verbose` 控制**：文档漂移那条（见下）即使不带 `--verbose` 也会把 `behind the tree: …` 印出来，没有漂移时则一个字都不打。发布前最需要它说话的时刻，人恰恰不会记得加 `--verbose`。

**裸 clone 没有 `../dist`**（`distDir` 是仓库的兄弟目录）：五条打包检查 `skip`，汇总为 `39/39 checks passed (5 pack checks skipped — no ../dist)`。`--strict` 下只报**一次**失败（`no artclaw-imagegen-x.y.z.zip in … — build one with node scripts/release.mjs <version>`），其余四条仍 `skip` —— strict 的含义是"这是一次发布"，缺包就是错，但五行同样的话只会把它淹掉。汇总行把两种计数分开写死（`39/40 checks passed (1 failed, 4 pack checks skipped — no ../dist)`），免得有人把 `33/34` 读成"少跑了一条"。

不需要浏览器、不需要 DSH、不联网：脚本先把 `DSH_HOME` 指到一个临时目录（里面没有 `.credentials.yaml`），于是所有平台调用都在本地返回 `no-credential`，断言只针对**响应形状**，不针对平台答案。覆盖：

- `node --check index.js` / `client.js`——模板字符串里一个反引号、一个多余括号都在这里断。
- `package.json` 的 name / exports / `dsh.bundle` + `dsh.client`，以及 `latest.json` 与 `package.json` 版本一致、`latest.json` 的 `url` **必须指向 jsDelivr 且文件名与版本一致**（手改 feed 时最容易漏），以及每个 `locale/*.json` 都必须声明 `meta.detail`、该路径真实存在、名字也得对（英文是 `docs/DETAIL.md`，其它语言是 `docs/DETAIL.<语言>.md`），还有 `DETAIL.md` 必须是英文正文、`DETAIL.zh.md` 必须是中文（按 CJK 占比判，允许英文页引用中文界面串）。宿主只加载声明里那个路径，所以"声明错地址"和"页面不存在"在它眼里是同一件事。
- 拿 `../dist/` 里最新的真 zip，用插件自己的 `unzipTo` 解开，检查 9 个必备条目（含两份详情文档与两个语言包），并核对"包里语言包声明的路径在包里真实存在"，并确认包里**没有** `releases/` 目录——那里面是历次发布的包，打进去等于每次发版体积翻倍；版本相同还逐字比对 `index.js` / `client.js`（`--strict` 时不一致即失败）。
- 包里那七份文档（`README.md` / `AGENTS.md` / `KNOWN-LIMITATIONS.md` / `docs/DETAIL.md` / `docs/DETAIL.zh.md` / `locale/en.json` / `locale/zh.json`）与工作树的差异**只报不判**：文档修复是单独 commit、单独 push 的，本来就早于下一次打包，所以这条即使在 `--strict` 下也只打印 `behind the tree: …`。它挡的是"以为在测最新文档，其实读的是旧包"。
- 纯函数：`canvasCandidates` 的优先级与上限、`youngCanvasIds`、`normalize`（`agentCanvasId` 清洗、`toolPlan.canvasId`、会话隔离）、`promptText`（关掉时必须一个字都不注入）、`cmpVersion`。
- 磁盘往返：写一份带会话覆盖的 state 再读回来，确认覆盖没有被 `readState` 吃掉（这条防的是曾经的 `readState` 把解析结果当 patch 传、每次读盘都清空所有会话覆盖的 bug）。
- 真路由（用 stub cordis ctx 直接调 handler）：`state` / `set` / `sync`（空、多画布、单画布）/ `gallery` / `push` / `clear` / `img` 越界 403 / 未知方法 404 / 非本地请求 403、以及 scoped section 注册与"组装提示词时记住画布"。

`index.js` 末尾导出了一个 `__test` 对象（`normalize` / `promptText` / `canvasCandidates` / `youngCanvasIds` / `unzipTo` / `readState` / `writeState` / `settingsOf` / `storeSession` / `cmpVersion` / `seenCanvasNodes` / `DEFAULTS`），**只给自测用**，Host 不读它。

## 实现

- **Host**（`index.js`）：`webServer` prefix 路由 `/artclaw-imagegen/api`（`state` / `set` / `quote` / `sync` / `canvases` / `canvas/create` / `styles` / `style/preview` / `gallery` / `push` / `clear` / `img` / `preview` / `assets` / `asset/import` / `tools` / `tool` / `tool/prepare` / `tool/handoff` / `tool/run` / `tool/status` / `tool/cancel` / `balance` / `save/*` / `update/check` / `update/apply`）；两个平台的目录集中在 `PLATFORMS`（模型、比例、分辨率、能力开关、预算字段名、工具前缀、端点、凭据变量名），`/state` 一次返回两套，切换不需要二次请求；`quote` / `canvases` / `styles` 用 `moriCall` 直连 `morinet.chat/mcp`，`style/preview` 走 `mori_get_library_style`（封面 id）→ `mori_read_library_image`（只剩 asset id、没有 canvas）拿字节（读 `.credentials.yaml` 的 `MORI_MCP_TOKEN`，SSE 帧按最后一帧 `data:` 解析），不经过 DSH 的 MCP 客户端；`systemPrompt.section` 注入控制条文本，按当前平台走 `artclawPrompt` 或 `moriPrompt`，并在 `agent/created` 里用该会话的 scoped ctx 注册同名 section，注册成功后全局 section 自动静音（同名不会互相覆盖，两段都进提示词就等于两个平台打架）；`$DSH_HOME/artclaw-imagegen/pending` 投递目录每 1.5 秒 drain 一次，把新图并入 `gallery.json`。
- **Client**（`client.js`）：注册 `conversation.composer.dock`（会话内）与 `shell.overlay`（首页 hero 行）；面板用 `createPortal` 挂到 `document.body`，按输入框位置上下自适应，避免撑出视口；平台主色靠 `--aci-acc` 一套变量在 `.is-mori` 上整体覆写，控件语法差异（网格 / 滑杆）由平台能力开关决定。
- 数据落在 `$DSH_HOME/artclaw-imagegen/`：`state.json`（含每会话的 `platform` / `policy` / `canvasId` / `agentCanvasId` / `toolPlan` / `libraryStyleIds` 覆盖）、`gallery.json`、`gallery/`、`media/`、`pending/`。会话覆盖会跨 Host 重启保留，`SESSION_LIMIT` 40 条、按最近使用淘汰。


## 主题

控制条跟随 DSH 的浅色 / 深色主题：读取主题服务的 `colorScheme`，深色时用 artclaw 的深蓝配色，浅色时整体换成白底深字的同构配色，并监听 `theme/change` 实时切换。主题服务不可用（例如第三方主题）时，退化为采样页面背景亮度判断。
