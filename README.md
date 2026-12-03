# artclaw-imagegen

DSH（DeepSeek Harness）客户端插件：一条悬浮的**生图控制条**，在 `artclaw` 与 `mori` 两个生图平台之间**按会话切换**，并把参数、报价、任务、返图、本地落盘全部接进对话。

- 平台切换是**会话级**的：这个会话用 mori，那个会话用 artclaw，互不干扰。
- 插件本身**不携带任何 token**。凭据只在你自己的 `~/.dsh/.credentials.yaml`，通过 Host 级 `cordis.patch.yml` 的 `${credential:…}` 引用。没有接 MCP、没有凭据的人装上也只是一个点不动的壳。

## 装

1. 解压/克隆到任意目录，例如 `D:/plugins/artclaw-imagegen`
2. 在目标 profile 的 `package.json` 依赖里加：

   ```json
   "@local/artclaw-imagegen": "file:D:/plugins/artclaw-imagegen"
   ```

3. 该 profile 的 `cordis.patch.yml` 加一行：

   ```yaml
   - insert: [{ id: artclaw-imagegen, name: '@local/artclaw-imagegen' }]
   ```

4. 重启 DSH。悬浮条出现在对话输入框上方。

## 前置：接 MCP

插件只负责界面与提示词，真正出图靠 MCP 连接。在你的 Host 级 `~/.dsh/cordis.patch.yml` 里各加一行 `@deepseek-ai/dsh-mcp-client`：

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

凭据写进 `~/.dsh/.credentials.yaml` 的 `refs:` 下（`ARTCLAW_AGENT_TOKEN`、`MORI_MCP_TOKEN`）。该文件支持热重载，换值不用重启。

> mori 的 token 必须以 `Bearer ` 前缀发出。平台最初给的示例**漏了前缀**，会得到 `invalid_token`，看着像 token 过期。

## 能做什么

| | artclaw | mori |
|---|---|---|
| 模型 / 比例 / 分辨率 | 网格 | 滑杆 + 网格（含质量档，随模型变化） |
| 渠道（低价慢速 / 官方快速） | 有 | 无（平台没有这个维度） |
| 定价 | 本地价目表实时显示 | **实时报价**（问平台，60 秒缓存） |
| 画布 | 不需要 | 需要（可新建 / 钉住已有） |
| 智能工具 | — | 22 个（表单 → 零积分准备 → 交给 Agent 执行） |
| 长任务 | — | 检测到多阶段任务先给方案 + 积分预估，三选：全自动 / 审核锚图 / 审核每轮 |
| 原图 | 本地文件 | 生成后自动落 4K（会话工作区优先，否则面板里的下载目录） |

三档策略：**关闭**（完全不介入）/ **自动**（参数与是否出图由 Agent 判断）/ **手动**（严格按面板参数）。

## 更新

插件读仓库根目录的 `latest.json`（版本 + zip 地址 + sha256），面板里出现「有新版本」时点一次「更新」：

1. 下载 zip 并**校验 sha256**，不匹配就丢弃；
2. 解压到临时目录，把旧文件备份到 `.backup/<旧版本>/`；
3. 只替换 `index.js` `client.js` `package.json` `cordis.patch.yml` `icon.svg` 与 `locale/` `docs/`，其余文件不动；
4. **重启 DSH 生效**（Host 半边换了进程才加载）。

出问题就把 `.backup/<版本>/` 里的文件拷回去。

## 许可

AGPL-3.0-or-later。你改了这个插件并让别人通过网络使用，就要把改动也开源。
