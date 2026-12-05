# Codex 维护指南

安装、升级、钩子信任与下载清单见 [Codex 接入说明](README.md)。

## 仓库内位置与维护约定

- 主仓的 `hosts/codex/` 对应 Codex 本地仓库根。主仓根目录的 `index.js`、`client.js`、`package.json` 和 `latest.json` 归 DSH 版。
- Codex 每版做一次本地提交，并打 annotated tag `codex-v<version>`。开发仓库保持本地 Git，remote 由发布侧管理。
- 发布侧用 `git archive codex-v<version>` 取代码，合并到主仓 `hosts/codex/` 并记录本地 commit。线上 tag 打在对应的合并提交上。
- 使用 `scripts/package.ps1` 产出的 ZIP。主仓将 ZIP 放在 `releases/codex/`，将 `latest-codex.json` 放在仓库根，并把这两份文件附到 `codex-v<version>` 的 GitHub Release。
- 移植其他宿主时先读主仓的 [PORTING.md](https://github.com/KarenChan1231/agent-imagegen/blob/main/PORTING.md)。

## 已知问题（0.7.0）

0.7.0 的更新器使用仓库通用的 `/releases/latest`，并按 `v<version>` 和 `releases/` 拼装下载地址。主仓同时发布 DSH 和 Codex，通用接口可能返回 DSH tag，且 Codex 实际使用 `codex-v<version>` 与 `releases/codex/`。这会导致清单读取失败，或报 `invalid version-pinned sources`。

0.7.1 从发行列表挑选最高的稳定 Codex 版本，并按同一个 `codex-v<version>` 校验三路清单和下载地址。0.7.0 的更新器无法获取这项修复，已装用户须用 0.7.1 整包手动升级一次。

## 0.7.5 更名迁移

主仓为 `KarenChan1231/agent-imagegen`。从 0.7.5 开始，Codex 插件与技能名为 `agent-imagegen`，ZIP 为 `agent-imagegen-codex-<version>.zip`。旧版 ZIP 沿用当时的文件名和字节。旧版升级用新整包执行 `-Update -Float`。更新历史、备份和本地控制 MCP 沿用原有位置与名称。
