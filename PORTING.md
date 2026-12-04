# 移植到新宿主（给下一个 agent 看的）

这个仓库的核心不是"一个 DSH 插件"，而是一套**已经踩完坑的生图编排逻辑**：双平台、实时报价、画布与 revision、智能工具的 prepare/run、结果回传与本地落盘。宿主换掉，这套逻辑不该重写。

先说结论：**能移植的只有一层（平台协议 + 编排），另外两层（参数存储、UI 与提示词注入）必须按宿主重做。** 分不清这两类，移植就会变成复制粘贴。

## 一、先读什么（顺序别乱）

| 顺序 | 文件 | 为什么先读它 |
|---|---|---|
| 1 | `docs/DETAIL.zh.md` | 行为规格：面板有哪些参数、走哪几步、失败怎么显示。读完你就知道"该有什么"，不用猜 |
| 2 | `index.js` | Host 半边：MCP 直连（JSON-RPC over HTTP + Bearer）、`/quote`、`/tool/*`、`/sync`、提示词生成。**与宿主无关的部分几乎都在这里** |
| 3 | `client.js` | UI 半边：面板、抽屉、预览。这部分可移植性最低，只当参考读 |
| 4 | `hosts/codex/` | 移植样本 A：hook + skill + 自带 MCP 的宿主，参数只能全局 |
| 5 | `hosts/workbuddy/` | 移植样本 B：原生扩展 + 参数桥 + 用户级 hook 的宿主，参数同样只能全局；更新链路与风格单选的口径在这里写得最细 |

## 二、三层分类（移植时按这个切）

**第一层：平台协议 —— 照抄**
- mori / artclaw 都是 MCP over HTTP，`Authorization: Bearer <token>`，`Accept: application/json, text/event-stream`。
- `mori_call` 是裸 JSON-RPC；`tools/call` **不需要先 initialize**，但响应是 SSE 帧，要取最后一帧 `data:`。
- 报价 `mori_quote_image`、提交 `mori_generate_image` / `mori_run_smart_tool`、轮询 `mori_get_job` / `mori_tool_run_status`、取图 `mori_read_image`（`preview` ≤1024px / `original` 4K + 鉴权直链）。
- 这一层没有任何宿主概念，换宿主原样搬。

**第二层：参数与状态存储 —— 按宿主重做**
- DSH：cordis 服务齐全，`state.sessions[<会话 id>]` 能做到「这条对话用 mori、那条用 artclaw」。
- Codex：`bridge` 只有一份全局 profile（见 [KNOWN-LIMITATIONS.md 第五节](KNOWN-LIMITATIONS.md)），**参数只能全局**。
- 判断方法：先问"宿主能不能给我一个稳定、跨进程可用的会话标识"。给不到就别硬凑，全局一份 + 明确提示，比错位的分桶好。

**第三层：UI 与提示词注入 —— 按宿主重做**
- DSH：`conversation.composer.dock` 挂面板；`systemPrompt.section` 注入参数与流程（注意：同名 section 跨 scope **不会**互相覆盖）。
- Codex：悬浮胶囊（原生 exe）+ Skill 的 `SKILL.md` + hooks 在会话开始注入 `context --compact`。
- 这一层唯一需要保持一致的是**提示词口径**：参数怎么念、什么时候该用智能工具、长任务先报总价再开跑。口径不一致，用户会觉得"两个宿主的插件不是同一个东西"。

## 三、三条铁律

1. **不要自己实现生图。** 图由平台的 MCP 出，插件只做"参数 → 提交 → 轮询 → 回传"。自己接模型 API 会让报价、积分、画布对不上。
2. **参数只存一层。** 不要"面板存一份、提示词里再抄一份"。DSH 版的做法是：状态是唯一事实，提示词每轮从状态生成。
3. **结果必须回来。** 生成完要把预览图取回对话（DSH 落 `media/` 再走 `/img`；Codex 落 `data/` 再回链），原图能下就下。用户看不到图，等于没生成。

## 四、移植清单

- [ ] 宿主有没有进程内 HTTP 能力（挂路由或本地端口）？没有就退回"命令 + 文件"模式
- [ ] 凭据从哪来？DSH 是 `${credential:NAME}` 注入；Codex 读 `<DSH_HOME>/.credentials.yaml` 或环境变量
- [ ] 能不能注入系统提示词？能，就注入参数 + 流程 + 长任务闸门；不能，就把这套塞进 `SKILL.md`
- [ ] 能不能在会话里显示图？能显示字节还是只能显示路径？
- [ ] 会话标识稳定吗？不稳定 → 参数全局
- [ ] 状态存在哪？必须能和并发进程共存（`state.json` 用读-改-写，不要整对象覆盖）
- [ ] 更新通道：`api.github.com/.../releases/latest` 发现版本（**不要用 jsDelivr 的 `@latest`，它缓存滞后**），三源全试取最大，`@v<tag>` 钉死，校验 sha256，失败回滚保留 `.backup/<旧版本>/`

## 五、已知的宿主硬限制（不是缺陷，别当 TODO）

| 限制 | 宿主 | 后果 |
|---|---|---|
| 参数不能按会话隔离 | Codex | 切平台影响之后所有线程 |
| hooks 需要用户手动信任 | Codex | 装完不信任 = 提示词不注入 |

## 六、验收口径（新宿主也要能过这四项）

1. 版本发现：`api.github.com/.../releases/latest` 的 tag == 预期版本
2. feed：`version` / `sha256` / `size` 与 zip 实际一致
3. 三源 zip 的 sha 全部等于 feed
4. 仓库卫生：`git ls-files` 无 `data/`、`node_modules/`、`.env`、个人绝对路径

## 七、目录与版本约定

```
artclaw-imagegen/
├── index.js client.js …        ← DSH 版（主线）
├── hosts/
│   └── codex/                  ← Codex 版（独立打包、独立发版）
├── releases/                   ← DSH 版 zip（给 jsDelivr 镜像）
└── latest.json                 ← DSH 版 feed
```

- 根目录永远是 DSH 版；新宿主放 `hosts/<host>/`，**不共享代码**（硬抽公共层只会两头别扭）。
- tag 带宿主前缀：`dsh-v0.12.9`、`codex-v0.6.3`。
- 每个宿主自己的 zip 与 feed：`releases/codex/…zip`、`latest-codex.json`。
- 进 git 的只要源码与技能资产；构建产物（单文件 bundle、`node_modules`、`data/`）不进 git，走 release zip。
