# 已知缺陷 / 路线图

状态：`v0.10.0`（2026-12-03）。分四类：**我们这侧能修的**、**平台侧要等开放的**、**明确不做的**、**优先级**。

---

## 一、功能缺口

### 1. agent 端创建智能工具 —— 平台侧没有接口

mori 的 MCP 一共 38 个工具，**没有** `create_tool` / `save_tool` / `publish_tool`；`server/` + `shared/` 里也不存在这些名字。权限模型里 `mori:library` 的语义是「**读取**当前账号的风格和工具定义」，只读、且只读已发布的；`mori:tools` 是「运行智能工具」。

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

### 3. 网页版审美风格 —— 半开

已开放：`list_library_styles` / `get_library_style` / `read_library_image` / `extract_style`（从画布节点或组提炼）/ `style_action`（save / cancel）。
**没有**：`create_style` / `update_style` / `delete_style` / `copy_public_style` / preview / restore。服务端 `server/aesthetic.mjs` 里有这些 REST 端点，MCP 层没接。

另外**面板没接风格选择**：`styleRunIds` / `libraryStyleIds` 目前只出现在提示词里（"锚图定下来后抽成风格再复用"），UI 上没有选择器，用户得靠对话让 agent 挑。

### 4. 「最近生成」有时漏图

现在的实现是**轮询画布**：面板每 9 秒调 `/sync`，Host 拿 `mori_read_canvas` 比对节点差集，新节点取预览、进画廊。漏在四处：

1. **画布来源不对**：`call('sync', { sessionId, canvasId: state.canvasId || '' })`。面板没钉住画布时 `canvasId` 是空，Host 回落到 `listCanvases().defaultCanvasId`——而 agent 可能把图写进**别的**画布（尤其是它自己 `mori_create_canvas` 建的那张）。
2. **首次见面只记种子**：第一次看到某画布只记已有节点、不报"新落"，避免把上百张旧图当新图。副作用是首次打开时正在生成的那张可能被算进种子。
3. **只在标签页可见时轮询**：切走再回来，中间那几张要等下一轮。
4. **强依赖 agent 显式返图**：agent 在对话里没贴图时，用户唯一的信息源就是面板；面板一漏就等于"什么也没发生"。

**修法（P0）**：Host 记住「最近一次交给 agent 的 canvasId」（`toolPlan` 里本来就有 `canvasId`，普通生成也该记），`/sync` 优先用它，其次才是面板钉住的，最后才回落默认；`/sync` 支持一次传多个画布 id。

---

## 二、我们这侧其它缺陷（自查）

5. **更新链路没跑过真实流量**。`latest.json` 读取、sha256 比对、zip 解压（拿真包验过 11 个条目）、备份、覆盖——每段都验过，但"下载 → 校验 → 覆盖"的组合只在下次发版时才会真跑一次。
6. **artclaw 价目表是硬编码**（`index.js` 的 `MODELS`）。平台调价就得发版。mori 侧是实时报价，没这个问题。
7. **长任务闸门是提示词约束**，Host 端没有强制手段。模型仍然可以跳过"先问再跑"。真正的硬约束要等平台给"批量提交"能力。
8. **会话参数只镜像了 `platform`**。模型/比例/画布/下载目录换会话回全局默认——刻意这样（模式属于"这一轮的态度"），但用户会感觉"记不住"。
9. **多实例/多 profile 同时跑时 `state.json` 是最后写入者胜**。已从"整对象覆盖"改成读-改-写，但没有文件锁。
10. **拖拽上传依赖宿主实现**：靠 window 捕获阶段拦 `dragenter/dragover`，因为 DSH 外壳在 document 冒泡阶段铺全屏遮罩。宿主换版本改了这套逻辑，拖拽就会失效。
11. **面板浮层用 `getBoundingClientRect` 固定定位**，宿主布局大改可能错位。
12. **智能工具的图片槽候选只列画布节点**；本次上传的图不进候选、也不建节点（设计如此），容易被误认为"上传丢了"。
13. **没有自动化测试**。只有 `.tmp/` 里的手工 harness 与一次性脚本。
14. **mori 预览上限 1024 px**。本地只存 4K 原图的**路径**，面板里看到的始终是缩小图。
15. **安装要手改两处配置**（profile 的 `package.json` + `cordis.patch.yml`）。没有 npm 分发就没有"一条命令装好"。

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

---

## 五、优先级

| 优先级 | 事项 |
|---|---|
| **P0** | #4 `/sync` 画布来源（记住最近一次交给 agent 的画布、支持多画布）；#13 加一个最小的自测脚本（语法 + 路由 + zip 解压），避免靠手测 |
| **P1** | #3 面板加风格选择器（纯前端 + `generate_image` 参数，不依赖平台开写接口）；#2 表单缺项（`rules` 一开就能补联动） |
| **P2** | #1 建工具（等平台）；#15 npm 分发（`plugin_manager install_bundle` 一条命令装，更新交给 DSH）；#7 硬闸门（等平台批量接口） |
