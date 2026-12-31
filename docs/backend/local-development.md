---
title: 本地开发
description: 前后端分开启动时的本地开发方式
---

# 本地开发

如果你需要改代码，建议前后端分开启动

## 1. 准备环境变量

```bash
cp .env.example .env
```

默认配置下：

- 后端端口是 `8080`
- 前端端口是 `2325`
- SQLite 数据库是 `data/infinite-canvas.db`

## 2. 启动后端

在仓库根目录执行：

```bash
go run .
```

后端会读取根目录 `.env`，并监听：

```text
http://127.0.0.1:8080
```

后端默认只监听 `127.0.0.1`。只有当 Next.js 代理与 Go 后端在同一主机或同一网络命名空间、能访问 `127.0.0.1:8080` 时，才可保持默认；需要同局域网其他设备直接访问后端，或前后端分容器、分主机（即使浏览器只经 Next.js 代理访问）时，都要在 `.env` 设置 `HOST=0.0.0.0`（或可达网卡地址），并让 `API_BASE_URL` 指向可达的后端地址。

## 3. 启动前端

在 `web` 目录执行：

```bash
bun run dev
```

前端默认访问：

```text
http://localhost:2325
```

开发代理默认转发到 `http://127.0.0.1:8080`。如果你的后端端口不同，启动前设置 `API_BASE_URL`

`bun run dev` 默认使用 Turbopack。本机默认后端下，公开设置和提示词列表由 Next.js 直接转发，不等待应用路由编译。指定 `API_BASE_URL` 时仍走原应用代理。需要回退时使用 `bun run dev:webpack`，两者使用同一端口，不能同时启动。

需保留正在运行的 2325 服务时，另开 `bun run dev:compare`，访问 `http://127.0.0.1:2327`。它使用独立的编译目录，但共用后端。不同端口的浏览器登录、本地配置和未同步草稿不共享，不要在两个窗口同时编辑同一个项目。

## 可选：AI 导演台与 3D 建模

`/3d` 新场景仅供开发环境管理员建模和渲染。选文本渠道、输入需求，图片需单独勾选才发送。AI 推荐和建模是两次独立的模型请求，采用推荐词只更新输入框。模型返回几何、材质与相机数据，不执行模型脚本。Three.js 预览可点选部件，拖动后采用当前机位。默认先看模型，可切换自动渲染 PNG。

Next.js 经 `/api/3d/render` 校验并调用 `web/scripts/render-director.py`。除 PNG、Blender 工程外，运镜样片由 Cycles 逐帧渲染并编码为无声 H.264，6 秒、24 fps，按预设比例缩至长边 640 像素。镜头从当前机位围绕目标推进，不执行文字中的人物动作。任务需要保持页面打开，不排队。运行镜像未配置该 Blender 环境，生产模式不允许此类场景请求。

纯场景 JSON 仅含当前三维数据（1 MiB）。完整备份 JSON（64 MiB）包含本机草稿的所有版本、去重的商品图、提示词、选区和用途，可能包含其他商品的历史内容，不含渠道凭据、附图授权或渲染成品。恢复时请确认当前草稿下载成功；异常草稿可先下载原始数据，再保留副本并恢复可读版本。完整备份仅用于本人换机与恢复，不要作为单个商品的分享文件。

旧静图草稿使用 Remotion Player 预览，FFmpeg 导出需要 `libx264`、`zoompan` 和 `drawtext`。可用 `FFMPEG_PATH` 指定程序，`DIRECTOR_FONT` 指定支持中文的字体；默认 Windows 使用微软雅黑，Linux 使用 Noto Sans CJK。商用前核对 [Remotion 许可](https://www.remotion.dev/license)。

只有运行 Next.js 的开发机需要安装 Blender 的 Python 模块。浏览器端无需安装。Windows 在仓库根目录执行：

```powershell
uv venv --python 3.13 data/blender-5
uv pip install --python data/blender-5/Scripts/python.exe bpy==5.3.1
```

在 `web` 目录启动前端，登录后进入 `/3d/modeling`，添加物体并导出。开发模式默认从上述环境运行 `web/scripts/render-scene.py`。自定义环境需将 `BLENDER_PYTHON` 指向装有 `bpy` 的 Python 解释器，不是 Blender 可执行文件。该接口在 Next.js 所在机器执行，不会连接宝塔上的试渲容器。

## 常见场景

- 改画布、页面和交互：主要看 `web/`
- 改接口、业务逻辑和数据库：主要看仓库根目录下的 Go 代码
- 改文档站内容：主要看 `docs/content/docs/`
