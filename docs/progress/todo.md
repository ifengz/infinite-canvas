---
title: TODO
description: 当前项目后续值得处理的事项
---

# TODO

本文档用来记录当前项目后续比较值得处理的事项。


- 线上 88API 图片提示词源（5 个，2135 条）的封面仍是 `img-pro.88api.net` 外链，且源站已不可达、封面为 hash 命名无备用源，暂无法本地化；若后续线上源站恢复，可批量下载转存。视频源已本地化 4681 张封面。
- 内网尚未配置视频生成渠道（`/api/settings` 中无 video capability 的 channel），5330 条视频提示词目前无法真正生成视频，需在后台 API 设置中添加带视频模型的渠道及密钥。
- `88api-image-prompts-gemini-3-zh` 分类下 49 条实际是网页/交互/Artifacts 生成提示词（HTML/Three.js/React/SVG 等），并非图片提示词。已在 `repository/db.go` 将该分类显示名改为「Gemini 3 网页/Artifacts 提示词」并重新部署（镜像 `09f8a09`）。category 代码保持不变，未迁移/删除数据。前端若需要更细的区分，可后续将它们迁到独立分类。
- 已把当初导入遗漏的 3 个视频源补回生产库：grok 238 条、hailuo 59 条、wanxiang 30 条，共 327 条（总库 8248 → 8575）。数据来自本地缓存 `prompt_analyze/sources_*.json`（gzip+base64 分块经终端写入 `/tmp/recover.json` 后导入）。**这 327 条的封面为空白**：`img-pro.88api.net` 已挂，`static.awesomevideoprompts.com` 按 createdAt 重建路径全部 404（88API 的 createdAt 是导入日期而非原始发布日期），暂无可用封面源，卡片显示无缩略图（非破图）。
- 已新增「空分类自动隐藏」：`repository.ListPromptCategories()` 改为只返回当前至少有 1 条提示词的分类（查 DB `DISTINCT category` 过滤，DB 异常/为空时回退返回全部）。因此 kling 这类 0 条分类在前台/后台下拉中自动消失。镜像 `59fc7f4` 已部署。
- 仍存在的外链封面：88API 图片源 2135 条（hash 命名、无备用源）+ 本次 327 条视频源，共约 2462 条无封面，等源站恢复或找到镜像再补。
- 已删除「很短很浅」的 prompt：按 `length(prompt) < 60` 删除，实际删 **814 条**（8575 → 7761）。删除前备份 `infinite-canvas.db.bak.lt60`（可用它回滚）。抽样显示 50–59 字里混有少量可用短句（如「新中式水墨山水海报…」），如后续觉得砍多了可从备份恢复后改用更严格阈值（如 <40）。删完无分类被清空（kling 本就 0 条，由空分类隐藏逻辑处理）。仅 DB 变更，无需重新部署。
