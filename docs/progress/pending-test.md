---
title: 待测试
description: 当前版本已实现但仍需人工验证的变更项
---

# 待测试

## 画布历史版本（自动存档）

- 新增 `canvas_project_snapshots` 表，保存画布时若内容变化且距上次快照超过 5 分钟则记录一条，每个画布保留最近 30 条。
- 快照额外记录 `nodes` 节点数，历史列表直接展示，不用解包正文。
- 新增 `GET /api/v1/canvas/projects/:id/snapshots` 和 `POST /api/v1/canvas/projects/:id/snapshots/:snapshotId/restore`。
- 回滚前会强制为当前状态补一条快照（忽略 5 分钟间隔），所以回滚本身也可以再退回。
- 前端画布菜单新增「历史版本」入口，列出时间、相对时间、节点数、体积，可单条回滚；回滚后本地节点、连线、会话、背景一起替换，撤销栈重置。

验证方式：

1. 连续编辑同一画布 10 分钟以上，确认产生多条快照。
2. 打开菜单「历史版本」，确认列表时间/节点数正确，点「回滚」后画布回到该版本。
3. 回滚后再打开「历史版本」，确认列表顶部多了回滚前的状态，可以再退回去。

## 用户侧 Skill 便捷添加

- 用户级 Skill 支持附属文件，与系统级共用 `agent_skill_files`。
- 支持导入 `.zip` 压缩包：包内任意层级的 `SKILL.md` 作为正文，同目录下的 `.md/.markdown/.txt` 作为附属文件。
- 新增 `POST /api/v1/agent-skills/draft`：按自然语言描述让模型生成 Skill 草稿，前端「AI 生成」按钮生成后进入编辑弹窗确认再保存。
- 「AI 生成」会把当前画布上带提示词的节点压成记录（最多 30 条，每条 300 字）作为 `records` 一起提交，让模型按真实操作习惯归纳。
- 编辑已有 Skill 时不再清空已导入的附属文件（未传 `files` 字段即保留）。
- 新增 `GET /api/v1/agent-skills/:id/files` 和 `GET /api/v1/agent-skills/:id/file?path=`。

验证方式：导入一个带子目录的 Skill 压缩包，确认名称、正文和附属文件都正确；用「AI 生成」出一份草稿并保存；编辑一个有附属文件的 Skill，确认保存后文件还在。


## 端口固定

端口全部固定，不使用随机端口：

| 变量 | 固定值 | 说明 |
| --- | --- | --- |
| `HOST_PORT` | 2325 | 宿主机对外端口 |
| `PORT` | 3000 | 容器内 Next.js，本地开发直接跑 2325 |
| `API_PORT` | 8080 | 容器内 Go 后端，不对外 |

- `docker-entrypoint.sh` 不再写死 8080 / 3000，改为读取 `API_PORT` 和 `PORT`，并让 `API_BASE_URL` 默认跟随 `API_PORT`。
- `Dockerfile` 新增 `ENV API_PORT=8080`。
- `docker-compose.yml`、`docker-compose.local.yml` 端口映射改为 `"${HOST_PORT:-2325}:${PORT:-3000}"`。
- `web/package.json` 开发端口从 3000 改为 2325。
- `.env.example` 显式列出 `HOST_PORT` / `PORT` / `API_PORT`，并新增 `IMAGE_TAG`。
- `docker-compose.yml` 镜像 tag 改为 `${IMAGE_TAG:-latest}`，生产可固定版本。
- `README.md`、`docs/overview/docker.md`、`docs/overview/quick-start.md`、`docs/backend/local-development.md` 同步端口说明。

验证方式：

1. `.env` 保持默认，`docker compose up -d`，确认 `http://localhost:2325` 正常、`/api/health` 返回 ok。
2. 确认容器内 `ss -lntp` 只有 3000 和 8080，宿主机只多一个 2325。
3. `bun run dev` 确认前端跑在 2325，接口转发到 8080 正常。
4. 在已占用 3000 / 8080 / 5173 的机器上部署，确认不冲突。
