---
title: Docker 部署
description: 使用 Docker Compose 部署无限画布
---

# Docker 部署

如果你希望在自己的机器或服务器上运行项目，可以直接使用 Docker Compose。

## 使用发布镜像

```bash
git clone git@github.com:tigerowo/infinite-canvas.git
cd infinite-canvas
cp .env.example .env
docker compose up -d
```

启动后访问：

```text
http://localhost:2325
```

默认管理员账号：

```text
用户名：admin
密码：.env 中的 ADMIN_PASSWORD
```

## 本地构建镜像

如果需要基于当前源码构建镜像：

```bash
cp .env.example .env
docker compose -f docker-compose.local.yml up -d --build
```

## 数据目录

`docker-compose.yml` 会把本地 `./data` 挂载到容器内 `/app/data`，用于保存 SQLite 数据库、提示词数据和上传素材。

Docker 部署时建议把 `.env` 中的 SQLite 路径设置为：

```text
DATABASE_DSN=/app/data/infinite-canvas.db
```

## 端口

项目端口全部固定，不使用随机端口：

| 变量 | 作用 | 固定值 | 是否对外 |
| --- | --- | --- | --- |
| `HOST_PORT` | 宿主机对外端口，浏览器访问用 | 2325 | 是 |
| `PORT` | 容器内 Next.js 端口 | 3000 | 否 |
| `API_PORT` | 容器内 Go 后端端口 | 8080 | 否，仅容器内 |
| `API_BASE_URL` | 前端转发到后端的地址 | `http://127.0.0.1:8080` | 否 |
| `HOST` | 容器内 Go 后端监听地址 | `127.0.0.1` | 否，仅同容器/同网络命名空间回环 |

本地开发（`bun run dev`）直接跑在 2325，和对外端口一致，所以浏览器地址在开发和生产都是 `2325`。

`docker-compose.yml` 的映射是 `"${HOST_PORT:-2325}:${PORT:-3000}"`，所以对外永远是 2325，容器内永远是 3000。

### 监听地址与局域网直连

Go 后端默认监听 `127.0.0.1`。Docker 镜像中 Next.js 与 Go 运行在同一个容器（同一网络命名空间）：Next.js 通过 `API_BASE_URL=http://127.0.0.1:8080` 访问后端，容器只对外暴露 3000，因此同容器部署不受影响，也不需要把 `HOST` 改成 `0.0.0.0`，不要把 8080 映射到宿主机。

如果不是 Docker 同容器部署（例如非 Docker 局域网直连、前后端分容器或分主机），升级后需要在 `.env` 或编排中显式设置 `HOST=0.0.0.0`（或实际可达的网卡地址），并让前端 `API_BASE_URL` 指向可达的后端地址；否则外部客户端或另一个容器直连后端会连接被拒绝。

只有 Next.js 代理与 Go 后端处于同一容器或同一网络命名空间、能够访问 `127.0.0.1:API_PORT` 时，才可保持默认 `127.0.0.1`。前后端分容器或分主机时，即使浏览器只访问 Next.js，Next.js 代理也必须能连到 Go 后端，仍需显式设置 `HOST=0.0.0.0`（或可达网卡地址）并配置可达的 `API_BASE_URL`。

启动后访问：

```text
http://<服务器IP>:2325
```

### 为什么不用 3000

3000 / 8080 / 5173 在常见服务器上很容易被其他服务占用（Next.js 应用、Vite 项目、API 网关等）。对外端口固定为 2325，容器内部的 3000 和 8080 处于独立网络命名空间，不会和宿主机上的同号端口冲突。

### 换机器部署

如果目标机器上 2325 也被占用，只改 `.env` 里的 `HOST_PORT`，不要改 `PORT`：

```text
HOST_PORT=2325
PORT=3000
```

### 迁移注意

如果机器上已经有旧版本容器占用 2325，先停掉旧容器再启动新容器，否则会报端口冲突：

```bash
docker compose down
docker compose up -d
```
