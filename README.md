<p align="center">
  <img src="web/public/logo.svg" width="96" alt="infinite-canvas logo">
</p>

<h1 align="center">无限画布 (infinite-canvas)</h1>

<p align="center">
  <a href="https://github.com/tigerowo/infinite-canvas/releases/latest"><img src="https://img.shields.io/github/v/release/tigerowo/infinite-canvas?style=flat-square" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-f97316?style=flat-square" alt="License"></a>
  <a href="https://www.docker.com/"><img src="https://img.shields.io/badge/Docker-ready-2496ed?style=flat-square&logo=docker&logoColor=white" alt="Docker ready"></a>
  <a href="https://nextjs.org/"><img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs" alt="Next.js"></a>
  <a href="https://go.dev/"><img src="https://img.shields.io/badge/Go-1.25-00add8?style=flat-square&logo=go&logoColor=white" alt="Go"></a>
</p>

<p align="center">
  <a href="https://github.com/tigerowo/infinite-canvas/releases/latest">
    <img src="https://img.shields.io/github/v/release/tigerowo/infinite-canvas?style=for-the-badge&logo=windows11&logoColor=white&label=Windows%20EXE&color=2563eb" alt="下载 Windows EXE">
  </a>
</p>

无限画布是一款开源的多媒体创作工作台，把画布编排、AI 生成、Agent 助手、Skill、提示词库和素材沉淀放在同一个界面里。它面向图片、视频、音频和 3D 场景创作，适合反复探索视觉方案、批量出图，并把创作过程沉淀为可复用的工作流。

<p align="center">
  <img src="https://gcore.jsdelivr.net/gh/tigerowo/cdn-tdeh@v0.4/img/infinite-canvas/agent.webp" alt="画布与 Agent" width="600" />
</p>

本项目 fork 自 [tigerowo/infinite-canvas](https://github.com/tigerowo/infinite-canvas)。上游在 [basketikun](https://github.com/basketikun/infinite-canvas) 的纯前端画布底座（节点、连线、视口、框选等交互范式）之上，吸收 [HuFakai](https://github.com/HuFakai/infinite-canvas) 的增强，完成了后端云同步、Agent/Skill、生成日志等架构级改造，不再依赖纯前端。本仓库在其基础上持续优化画布渲染、AI 生成链路与后台成本对账，累计提交级改进见 [CHANGELOG](CHANGELOG.md)。

> [!CAUTION]
> 项目处于开发阶段，不保证历史数据兼容，数据库结构和存储格式可能直接调整。二次开发与 PR 请保留原作者信息和前端页面标识。

## 架构与设计方向

当前版本按「前端交互 + 后端能力」分层，设计重心是**大量节点下的画布交互流畅度**，以及**创作过程的可恢复与可复用**。

- **界面底座**：用户端导航为可收缩左侧边栏，提示词库与首页采用原比例瀑布流，模型与设置弹窗按用途精简；浅色/深色主题由统一主题变量驱动。
- **框架底座**：前端 Next.js 16（App Router）+ React 19 + TypeScript + Ant Design 6 + Tailwind 4 + Zustand 5；后端 Go + Gin + GORM。
- **画布渲染**：视口、拖拽位置、框选、悬停等逐帧状态集中在画布舞台 store，与页面渲染树解耦；平移走滚动位置、网格画在背景上，视野外节点不挂载，指针事件按帧合并，节点与连线按需重渲染。新增画布能力优先沿用这套状态分层，不要把高频变化的状态写回页面 state。
- **AI 链路**：本地直连与后台渠道双模式。直连由浏览器请求 OpenAI 兼容接口；后台渠道经 Go 服务代理，统一承担渠道轮换、成本记录与任务持久化。生成任务支持停止、失败重试与刷新恢复。
- **数据与存储**：后端用 SQLite / MySQL / PostgreSQL 保存用户、提示词、Skill 与任务记录；浏览器用 IndexedDB 缓存缩略图与媒体；配置对象存储后可转存云端资源。登录后画布项目、素材与配置按账号同步。
- **扩展方向**：Agent 与 Skill 复用同一套画布工具执行链路，Codex 通过本机服务与画布 MCP 操作画布，导演台承载 3D 场景与镜头编排。新能力优先接入现有节点与工具协议，避免平行实现。

## 核心功能

- **画布操作**：多画布项目、节点拖拽/缩放/连线/框选/多选、对齐吸附与辅助线、小地图、撤销重做、JSON 导入导出、历史版本自动存档与回滚；参考素材拖放排序、右键复制节点配置、系统剪贴板粘贴文本/图片/视频。
- **节点能力**：图片、文本、生成配置、全景图、导演台五类节点；图片裁剪、拆图层、超分、多角度变换、局部改图、参考素材 `@` 编号排序、摄像机参数与独立镜头配置。批量生成以叠卡分组展示并可设置主图；低缩放下未选中节点简化渲染。
- **AI 生成**：图片、视频、音频任务，OpenAI 兼容接口、火山方舟 Seedance 与 happywan；生图工作台、创作工作流与任务恢复；生成配置节点读取上游批量生成，进度平滑推进。
- **Agent 与 Skill**：创作 Agent / Codex 双模式，上下文用量显示与自动压缩、视频逐帧分析；画布工具支持裁剪/放大/切分/换视角/局部改图、节点布局与视口聚焦，以及按连线拓扑批量执行 `run_canvas_flow`；Skill 可从画布操作历史生成，支持 ZIP 导入。
- **导演台**：独立 3D 场景、角色与群演、机位与关键帧时间轴、速度曲线、机位 MP4 导出；全景图支持文生图、图生图与本地 2:1 图导入。
- **提示词与素材**：提示词库搜索/标签/来源筛选、封面与结果图查看、加入素材；“我的素材”与服务器素材库复用，画布图片可一键存入素材。
- **管理与存储**：渠道与模型管理（自定义 Headers、传参转译、多 Key 轮换、模型分类与用途说明）、后台成本对账与生成记录导出、系统 Skill、用户与权限配置；S3 兼容对象存储、R2、WebDAV 与本地文件存储。

完整功能说明见 [功能介绍](docs/overview/features.md)。

## 快速开始

推荐用 Docker 启动（默认端口 2325）：

```bash
git clone https://github.com/tigerowo/infinite-canvas.git
cd infinite-canvas
cp .env.example .env
docker compose up -d
```

访问 `http://localhost:2325`，默认管理员用户名为 `admin`，密码取 `.env` 中的 `ADMIN_PASSWORD`。

本地非 Docker 开发：

```bash
cp .env.example .env
go run .

# 另开一个终端窗口
cd web
bun install
bun run dev
```

基于当前源码构建镜像：`docker compose -f docker-compose.local.yml up -d --build`。更详细的步骤见 [快速开始](docs/overview/quick-start.md) 与 [本地开发](docs/backend/local-development.md)。

## 安全与限制

- 未登录只能访问首页，画布等二级页面需登录；登录后画布项目、素材与配置可同步到账号。
- 本地直连模式下，AI API Key 保存在浏览器本地，并由前端直接请求 OpenAI 兼容接口；请勿在不可信设备上使用该模式。
- Docker 部署的静态资源路径仍是待办项，生产环境部署需自行验证。
- 画布更适合桌面端使用，移动端触控体验尚未系统完善。

## 文档

- [快速开始](docs/overview/quick-start.md)
- [功能介绍](docs/overview/features.md)
- [Docker 部署](docs/overview/docker.md)
- [数据存储](docs/overview/storage.md)
- [画布节点操作手册](docs/canvas/canvas-node-manual.md)
- [画布快捷键](docs/canvas/canvas-shortcuts.md)
- [本地开发](docs/backend/local-development.md)
- [后端数据库说明](docs/backend/backend-database.md)
- [接口响应约定](docs/backend/api-response.md)
- [待测试](docs/progress/pending-test.md) · [TODO](docs/progress/todo.md)

## 开源协议

本项目使用 GNU Affero General Public License v3.0，见 [LICENSE](LICENSE)。
