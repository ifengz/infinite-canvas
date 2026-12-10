<p align="center">
  <img src="web/public/logo.svg" width="96" alt="infinite-canvas logo">
</p>

<h1 align="center">无限画布 (infinite-canvas)</h1>

<p align="center">
  <a href="VERSION"><img src="https://img.shields.io/badge/version-v0.8.6-2563eb?style=flat-square" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-f97316?style=flat-square" alt="License"></a>
  <a href="https://www.docker.com/"><img src="https://img.shields.io/badge/Docker-ready-2496ed?style=flat-square&logo=docker&logoColor=white" alt="Docker ready"></a>
  <a href="https://nextjs.org/"><img src="https://img.shields.io/badge/Next.js-16.2-000000?style=flat-square&logo=nextdotjs" alt="Next.js"></a>
  <a href="https://go.dev/"><img src="https://img.shields.io/badge/Go-1.25-00add8?style=flat-square&logo=go&logoColor=white" alt="Go"></a>
</p>

<p align="center">
  <strong>Windows 本地安装包现已同步更新</strong><br>
  <sub>无需从源码构建，下载即可本地运行</sub>
</p>

<p align="center">
  <a href="https://github.com/tigerowo/infinite-canvas/releases/latest">
    <img
      src="https://img.shields.io/github/v/release/tigerowo/infinite-canvas?style=for-the-badge&logo=windows11&logoColor=white&label=Windows%20EXE&color=2563eb"
      alt="下载 Windows EXE"
    >
  </a>
</p>

无限画布是一款面向图片、视频、音频和 3D 场景创作的开源工作台。它把画布编排、AI 生成、Agent 助手、Skill、提示词库和素材沉淀放在同一个界面里，适合反复探索视觉方案、批量出图并把创作过程沉淀为可复用的工作流。

## 重点增强

- **创作经验可沉淀为 Skill**：Agent 可以根据画布中的实际操作历史生成 Skill；用户 Skill 支持单文件、ZIP 包、附属文件，以及用自然语言让 AI 先生成草稿再确认保存。配合上下文用量显示、自动压缩和视频逐帧分析，复杂创作任务更容易连续推进。
- **成本与生成记录可对账**：后台可按渠道配置上游计费口径，记录图片、视频、音频任务的上游点数与人民币成本；新增视频生成记录页，支持筛选、查看详情和导出 CSV。模型价格支持每天 09:00 自动同步，同时保留手动修改的价格。
- **画布可回溯，误操作可恢复**：画布内容变化时自动生成历史版本，每 5 分钟最多存一份、每个画布保留最近 30 份；一键回滚前会先为当前状态补存快照，回滚错了也能再退回去。
- **生图链路更省事**：首页支持“画布 Agent / 直接生图”切换，提示词和参考图可直接送入生图工作台；画布图片可设置自动存入“我的素材”，生成后不再逐张手动归档。
- **模型选择更清楚**：模型下拉按渠道分组并记住最近使用的模型，悬停可查看模型名称、用途说明和能力标签；用途说明在后台统一维护，新渠道接入后也能直接带出。
- **渠道配置更灵活**：支持每个渠道自定义 Headers、自定传参转译和额外 API Key 池；生图请求可随机轮换额外 Key，并保留主 Key 给其他请求使用，便于多上游接入和限流分流。

完整功能说明见 [功能介绍](docs/overview/features.md)。

## 界面预览

<p align="center">
  <img src="https://raw.githubusercontent.com/tigerowo/cdn-tdeh/v0.5/img/infinite-canvas/3ddirectortl.webp" alt="3D 导演台时间轴" />
</p>
<p align="center">
  <img src="https://raw.githubusercontent.com/tigerowo/cdn-tdeh/v0.4/img/infinite-canvas/3ddirector.webp" alt="3D 导演台" />
</p>
<p align="center">
  <img src="https://gcore.jsdelivr.net/gh/tigerowo/cdn-tdeh@v0.4/img/infinite-canvas/agent.webp" alt="Agent" />
</p>
<p align="center">
  <img src="https://raw.githubusercontent.com/tigerowo/cdn-tdeh/v0.4/img/infinite-canvas/panorama.webp" alt="全景图生成" />
</p>

本项目基于 [basketikun(纯前端)](https://github.com/basketikun/infinite-canvas) 为底，合并 [HuFakai](https://github.com/HuFakai/infinite-canvas) 生图增强版，并针对图片、视频、音频生成逻辑与后端云同步做了持续完善，不再依赖纯前端。

> [!CAUTION]
> 项目目前处于开发阶段，不保证历史数据兼容。各种数据库结构和存储格式都可能直接调整，欢迎关注后续更新。
>
> 如果你需要稳定维护自己的分支，建议自行 fork 后独立开发。二次开发与 PR 请保留原作者信息和前端页面标识。

## 核心功能

### 无限画布

- 多画布项目、节点拖拽缩放、连线、小地图、框选、多选、对齐吸附与辅助线
- 撤销重做、复制粘贴、JSON 导入导出，以及画布历史版本自动存档与回滚
- 图片、文本、音频、视频、生成配置和全景图等多种节点
- 参考素材拖放排序、节点右键配置复制、浅色/深色主题和固定大小的操作面板

### AI 创作

- 支持 OpenAI 兼容的 Images API、Responses API、图生图、参考图编辑、流式接收和 Base64 图片返回
- 视频支持 OpenAI 风格接口、火山方舟 Seedance / Agent Plan、SD 2.5 样片与正片、MiniMax H3，并可按模型配置时长、清晰度和分辨率计费
- 音频支持 MiniMax TTS，可与视频、图片任务一起在后端持久化和恢复
- 图片、视频、音频任务支持停止、失败重试、重新生成和历史结果恢复；图片生成记录长期保留

### Agent 与 Skill

- 围绕选中节点及其上游节点分析、规划并生成图片或视频，支持 Skill 指导当前任务并将结果插回画布
- 支持创作 Agent 与 Codex 双模式；Codex 可通过本地服务与 Canvas MCP 操作画布，并支持视频抽帧分析
- 查看上下文用量、思考过程、运行环境压缩记录；视频引用可按时间戳返回画面观察结果
- Skill 支持系统级与用户级、ZIP 导入、AI 生成草稿、附属文件和画布操作历史生成

### 导演台与全景图

- 在独立 3D 场景中布置角色、群演、模型、全景环境和机位，支持时间轴、关键帧、速度曲线和镜头管理
- 可导出机位 MP4，并将截图自动发送为画布图片节点
- 全景图支持文字生成、参考图生成和本地 2:1 图片导入，可作为导演台环境背景
- 图片、视频和生成配置节点可独立设置相机、镜头、焦距和光圈，并将镜头参数写入生成提示词

### 生图工作台与创作工作流

- 侧边/底部工作台布局、多任务并发、历史结果合并展示、分类管理、失败详情和批量下载
- 局部重绘、重新生成、参考图缩略图、图片体积展示，以及“我的素材”复用
- 公开/个人工作流模板、变量表单、AI 创建工作流、单图/多图系列工作流，结果自动进入生图历史
- 提示词库、服务器素材库和“我的素材”可在生图、画布 AI 和工作流之间复用

### 管理与存储

- 后台管理渠道与模型，支持模型分类、用途说明、自定义 Headers、自定传参转译、模型价格同步和上游成本记录
- 图片/视频生成记录支持筛选、详情、导出和成本字段，便于运营查看与对账
- 支持 SQLite、MySQL、PostgreSQL，以及 S3 兼容对象存储、Cloudflare R2、WebDAV 和本地文件存储
- 未登录只能访问首页，画布等二级页面需登录；画布项目、“我的素材”和用户 Skill 可按账号同步

## 技术栈

- 前端：Next.js、React、TypeScript、Tailwind CSS、Ant Design、Zustand、TanStack Query
- 后端：Go、Gin、GORM
- 存储：SQLite、MySQL、PostgreSQL、本地 IndexedDB、S3 兼容对象存储、Cloudflare R2、WebDAV
- 部署：Docker

## 快速开始

```bash
git clone https://github.com/tigerowo/infinite-canvas.git
cd infinite-canvas
cp .env.example .env
# 修改默认账号密码等信息
docker compose up -d --build
```

本地非 Docker 开发运行：

```bash
cp .env.example .env
go run .

# 另开一个终端窗口
cd web
bun install
bun run dev
```

本地源码构建运行：

```bash
cp .env.example .env
docker compose -f docker-compose.local.yml up -d --build
```

运行后默认端口 2325，可访问 `http://localhost:2325`。

如需要拉取提示词，可前往 `http://localhost:2325/admin/prompts`。

## New API 自动配置

如果使用 New API，可在 `系统设置 -> 聊天方式 -> 添加聊天设置` 中填入：

```text
https://infinite-canvas-cpco.onrender.com?apiKey={key}&baseUrl={address}
```

跳转后会自动打开配置弹窗并填入 API Key 和 Base URL。
如果自己部署了，可以把 `https://infinite-canvas-cpco.onrender.com` 替换成你部署的地址。

## 效果展示

<table width="100%">
  <tr>
    <td width="50%"><img src="https://cdn3.ldstatic.com/original/4X/d/7/c/d7cecc7df20fcd935ce760757f8799cf4436c936.png" alt="image" border="0"></td>
    <td width="50%"><img src="https://cdn3.ldstatic.com/original/4X/6/0/7/607af375f9182a86f31655b8326337a536f70e34.png" alt="image" border="0"></td>
  </tr>
  <tr>
    <td width="50%"><img src="https://cdn3.ldstatic.com/original/4X/6/e/6/6e60f82eec3602151abccc60fc4b55d028ac8415.png" alt="image" border="0"></td>
    <td width="50%"><img src="https://cdn3.ldstatic.com/original/4X/8/b/a/8bae005a727727c8d83e0e01b05fea90155e56a5.jpeg" alt="image" border="0"></td>
  </tr>
  <tr>
    <td width="50%"><img src="https://cdn3.ldstatic.com/original/4X/e/b/e/ebe20a7cb4c4837495cdbd55b4327fa741ce2938.png" alt="image" border="0"></td>
    <td width="50%"><img src="https://cdn3.ldstatic.com/original/4X/0/f/b/0fbe4f543ac554a7950cf011ceb4586d27e6d681.png" alt="image" border="0"></td>
  </tr>
  <tr>
    <td width="50%"><img src="https://i.ibb.co/MxXZkWc7/1.png" alt="image" border="0"></td>
    <td width="50%"><img src="https://i.ibb.co/5g46rH3L/2.png" alt="image" border="0"></td>
  </tr>
  <tr>
    <td width="50%"><img src="https://i.ibb.co/NfHpv5q/3.png" alt="image" border="0"></td>
    <td width="50%"><img src="https://i.ibb.co/svXg7dPp/4.png" alt="image" border="0"></td>
  </tr>
  <tr>
    <td width="50%"><img src="https://cdn3.ldstatic.com/original/4X/8/6/7/867532c5c6dfff38cfa2b90ca0e0f76809b066d4.png" alt="5" border="0"></td>
    <td width="50%"><img src="https://i.ibb.co/BHjjXcV4/6.png" alt="image" border="0"></td>
  </tr>
</table>

## 文档

- [快速开始](docs/overview/quick-start.md)
- [功能介绍](docs/overview/features.md)
- [部署说明](docs/overview/docker.md)
- [数据存储](docs/overview/storage.md)
- [画布节点操作手册](docs/canvas/canvas-node-manual.md)
- [画布快捷键](docs/canvas/canvas-shortcuts.md)
- [待办事项](docs/progress/todo.md)
- [后端数据库说明](docs/backend/backend-database.md)
- [系统配置数据结构](docs/backend/system-settings.md)
- [接口响应约定](docs/backend/api-response.md)

## 开源协议

本项目使用 GNU Affero General Public License v3.0，见 [LICENSE](LICENSE)。
