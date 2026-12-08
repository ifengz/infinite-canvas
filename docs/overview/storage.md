---
title: 数据存储
description: 无限画布的数据分别存在哪里，以及如何开启服务器端自动存档
---

# 数据存储

## 数据分三类，存放位置不同

| 数据 | 默认存放 | 登录后 | 需要额外配置 |
| --- | --- | --- | --- |
| 画布项目（节点、连线、视口、会话） | 浏览器 IndexedDB | 自动同步到服务器 `canvas_projects` | 否 |
| 画布历史版本 | — | 服务器 `canvas_project_snapshots` | 否 |
| 生成记录（图片/视频/音频任务、生成日志） | — | 服务器任务表和日志表 | 否 |
| 提示词库 | — | 服务器 `prompts`，定时从 GitHub 同步 | 否 |
| 创作工作流 | 浏览器 | 服务器 `creative_workflows` | 否 |
| AI 调用日志 | — | 服务器 `ai_call_logs` | 否 |
| **生成的图片、视频、上传的素材** | 浏览器 IndexedDB | **默认仍只在浏览器** | **是，见下文** |
| Skill | 浏览器 | 服务器 `agent_skills` / `agent_skill_files` | 否 |

## 图片和视频为什么默认不进服务器

生成结果是二进制大文件，默认存在浏览器 IndexedDB，避免占用服务器磁盘。要让它们进公司服务器，需要两步：

1. 准备一个存储后端：S3 兼容对象存储（MinIO、Ceph、阿里 OSS、Cloudflare R2 都可以）或 WebDAV（NextCloud、群晖）。
2. 在管理后台打开对应开关。

目前**没有「服务器本地磁盘」这种存储类型**，只有 S3 和 WebDAV。内网最省事的做法是起一个 MinIO。

## 内网 MinIO 配置示例

```bash
docker run -d --name minio \
  -p 9000:9000 -p 9001:9001 \
  -e MINIO_ROOT_USER=canvas \
  -e MINIO_ROOT_PASSWORD=改成强密码 \
  -v /opt/minio/data:/data \
  minio/minio server /data --console-address ":9001"
```

浏览器打开 `http://<服务器IP>:9001` 建一个 bucket，例如 `canvas`，把访问权限设为可公开读取（或者配置好签名访问）。

然后在无限画布管理后台：

- 存储 → 添加提供商 → 类型选 `s3`
- Endpoint 填 `http://<服务器IP>:9000`
- Bucket 填 `canvas`
- AccessKey / SecretKey 填 MinIO 的账号密码
- 打开「全部素材云端同步」（`autoSyncAllAssets`）

打开之后，上传、导入和生成的图片/视频会自动转存到 MinIO，服务器上就有了完整存档。

## 内网部署的存储建议

- 数据库用默认 SQLite 即可，挂在 `./data` 卷上，重启不丢。
- 素材走 MinIO，不要和数据库放同一块小盘。
- `data` 目录和 MinIO 数据目录都要纳入服务器备份。
