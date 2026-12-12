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

## 可选：3D 开发环境导出

只有运行 Next.js 的开发机需要安装 Blender 的 Python 模块。浏览器端无需安装。Windows 在仓库根目录执行：

```powershell
uv venv --python 3.13 data/blender-5
uv pip install --python data/blender-5/Scripts/python.exe bpy==5.3.1
```

在 `web` 目录启动前端，登录后进入 `/3d`，添加物体并导出。开发模式默认从上述环境运行 `web/scripts/render-scene.py`。自定义环境需将 `BLENDER_PYTHON` 指向装有 `bpy` 的 Python 解释器，不是 Blender 可执行文件。该接口在 Next.js 所在机器执行，不会连接宝塔上的试渲容器。

## 常见场景

- 改画布、页面和交互：主要看 `web/`
- 改接口、业务逻辑和数据库：主要看仓库根目录下的 Go 代码
- 改文档站内容：主要看 `docs/content/docs/`
