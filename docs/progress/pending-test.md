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

## 线上提示词导入脚本

- 新增 `cmd/import-prompts/main.go`，一次性把 88API 线上 12 个提示词 JSON 源导入内网 `prompts` 表，共 7465 条（图片 2135 条、视频 5330 条）。
- 数据库配置沿用项目 `.env` / 环境变量（与后端服务一致），可用 `-base` 参数或 `PROMPT_SOURCE_BASE` 覆盖线上站点地址。
- 封面图地址拼接成线上绝对 URL；线上为空的 `createdAt` / `updatedAt` 用当前时间补齐。
- 以来源 ID 作为 `category`，事务内先删后插、每批 200 条写入，重复运行不会产生重复数据。

验证方式：

1. 在内网服务器配置好 `.env` 后执行 `go run ./cmd/import-prompts`，确认输出 12 个源共 7465 条。
2. 打开「提示词中心」，确认「全部」能看到 7465 条，标题、正文、封面、标签显示正常。
3. 再运行一次脚本，确认条数仍为 7465，没有重复数据。

## 官方 Skill 批量导入（生产数据）

- 从 `anthropics/skills` 官方仓库导入 19 个 Skill 及 87 个 md/txt 附件到内网 `agent_skills` / `agent_skill_files` 表，总 Skill 数达到 36。
- 正文与附件按 20000 字上限处理：`skill-creator` 超限正文拆成正文 + 5 个附件；`.py`/`.js`/`.ttf` 等非文本附件丢弃。
- 导入前已备份数据库到服务器 `/root/skills-backup/`。

验证方式：

1. 打开画布助手的 Skill 列表，确认能看到新导入的官方 Skill（如 canvas-design、algorithmic-art、brand-guidelines）。
2. 打开 skill-creator，确认拆分后的正文和附件都能正常查看。

## 管理员查看运营生成记录

- 新增后台「生成记录」页（`admin/image-tasks`），把 `canvas_image_tasks` 里已有的用户、时间、prompt、模型、渠道、状态、结果图串起来展示。
- 新增 `GET /api/admin/image-tasks`，按关键词（prompt/运营/模型/渠道）和日期筛选，分页返回；只读，不提供删除或编辑。
- 图片优先用任务 `imageUrl`，否则按 `storageKey`（`server:` 前缀）走 `/api/files/{id}/content`，缩略图展示，点击放大，不把 base64 存进日志或列表。

验证方式：

1. 运营在画布生成一张图，管理员打开后台「生成记录」，确认能看到该条的时间、运营、prompt、模型、状态。
2. 确认「生成图」列能显示缩略图、点击可放大；失败任务显示失败状态。
3. 按 prompt 关键词和日期筛选，确认结果正确、分页正常。

### 生成记录页补充详情

- 「生成记录」页新增「详情」按钮，弹窗展示 prompt、失败原因、请求体、返回体。
- 请求/返回体复用 AI 日志的脱敏逻辑（大 base64 转成长度标记），不会把几 MB 图片数据吐到后台页面。
- 这样一条生成记录即可看全，不必再对照 AI 日志页。

验证方式：打开「生成记录」，点任意一条的「详情」，确认 prompt、失败原因、请求、返回都能显示且不卡顿。

### 记录中心合并 AI 日志

- 后台「生成记录」与「AI 日志」合并为一个「记录中心」页，用 Tab 切换「生成记录」和「AI 调用日志」。
- 移除独立的「AI 日志」菜单和页面，去掉日志页上的「清理超过 N 天」和「清理旧日志」入口；自动清理仍由系统设置里的 cron 控制。
- 本地直连日志开关继续保留在系统设置页，不在记录中心重复展示。

验证方式：进入后台「记录中心」，切换两个 Tab 确认数据正常、筛选分页可用；确认菜单里不再有单独的「AI 日志」，页面上没有清理天数输入框。

### 生成记录合并 AI 日志字段

- 取消「记录中心」Tab 形式，回到单页「生成记录」：一条记录直接展示生成图、时间、运营、Prompt、模型、渠道、接口、状态、耗时、扣点。
- 详情弹窗补上请求体、返回体、失败原因。这样一条生成记录自带 AI 日志里的关键信息，不用再切到 AI 日志页对照。
- 耗时由 startedAt/completedAt 计算。

验证方式：打开「生成记录」，确认列里能看到接口、耗时、扣点；点「详情」确认请求/返回显示正常。

## 前台隐藏版本号与音乐入口

- 用户侧页面（含画布编辑器）的状态区不再显示版本号和 GitHub 入口，后台页面仍保留。
- 侧边栏和移动端导航抽屉不再展示「音乐创作台」入口，`/music` 页面本身保留，直接访问仍可用。

验证方式：
1. 打开任意用户侧页面和画布编辑器，确认顶部/侧边栏看不到 `vX.Y.Z` 和 GitHub 图标。
2. 打开管理后台，确认版本号和 GitHub 入口仍在。
3. 桌面侧边栏和移动端导航抽屉都看不到「音乐创作台」；直接访问 `/music` 仍能打开页面。
