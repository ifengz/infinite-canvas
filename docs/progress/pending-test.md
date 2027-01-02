---
title: 待测试
description: 当前版本已实现但仍需人工验证的变更项
---

# 待测试

## 不抬版本生产部署记录（commit `06b5fd2`）

- 发布前走 `requesting-code-review` 两轮独立评审：首轮发现摆姿势 300ms 延迟二次 `setNodes` 拆分撤销历史（一次 `Ctrl+Z` 撤不掉新节点）及 E2E 无效顶层点击各 1 处，已在 `06b5fd2` 删除修复；并行会话提交 `181e7fb`（Gemini 三图就绪与失败拆层恢复原图）一并复审通过。干净 HEAD 全量 `go test ./...`、`bun test canvas-overlay.test.ts`（16/16）与 GitHub CI（Go 测试 + web 构建）均通过。
- 未抬 `VERSION`、未打 tag：push `main` 至 `ifengz/infinite-canvas` 后单次 `workflow_dispatch` 触发 `Docker image`（run `53161792799`），按 `type=sha,prefix=` 产出并推送 `ghcr.io/ifengz/infinite-canvas:06b5fd2`。
- 生产 `192.168.1.4` 宝塔编排 `/opt/infinite-canvas-cloud`：原 `IMAGE_TAG=v1.1.26`，已备份 `.env` 为 `.env.bak-before-06b5fd2`，改为 `IMAGE_TAG=06b5fd2`，`docker compose config -q` 通过后 `pull app && up -d --no-deps app` 退出码 0。容器运行镜像 `ghcr.io/ifengz/infinite-canvas:06b5fd2`，容器内 `/app/VERSION` 仍为 `1.1.26`。
- 冒烟核对：生产内外 `/api/health` 200（`ok`）、首页 200、`/api/settings` 代理 200；启动瞬间仅有一条 Go 8080 尚未就绪导致的 Next 代理重试失败日志，随后恢复。本机浏览器固定 `admin` 会话 `/api/auth/me` 为 `admin`，直链打开原画布 `http://192.168.1.4:2325/canvas/ProdE2EUIHMGNP2` 作品节点与对话保留、无 `__next_error__`，前端 chunk 已含「单独查看此组」「排成一列」新代码。
- 本机 Windows 桥接（`192.168.1.2`）运行目录 `%LOCALAPPDATA%\infinite-canvas\gemini\gemini_desktop.ps1` 已核对与 HEAD 脚本内容一致，无需重启桥接进程。
- 待生产/浏览器人工复测：摆姿势生成节点后一次 `Ctrl+Z` 撤销（避免消耗真实出图未自动点生成）；新上传画布在干净重登后的云端直链恢复（本画布为历史 `local_indexeddb` 节点，个别旧测试图提示失效属既有数据）。

## Gemini 拆层后台页交互与状态修复

- 后台「Gemini 拆层」页：去掉与顶栏重复的 `Gemini Desktop` 标题；开关改为即点即存（保存中 loading、失败自动回滚并提示），不再需要二次点保存；地址单独有持续可见的「桥接地址」标签与「保存地址」，修改未保存时禁用「测试连接」；状态合并为单个标签（未启用 / 检测中 / 在线 / 离线）+ 一句状态或错误原因 + 检测时间；五项今日统计改为对齐的标签/数值。
- 「Gemini 拆层」页 UI 对齐其他后台页（用户管理 / 图片记录）：外层统一 `p-3 md:px-6`；开关、桥接地址、刷新按钮与五项统计收进无边框白色卡片（统计未加载时显示 `—` 占位，不再忽隐忽现）；任务列表改用 `ProTable`（白卡片 + 「拆层任务」标题与总数 Tag + 工具栏内置搜索/状态/日期筛选 + 密度/列设置/刷新图标）；表格 `tableLayout="fixed"` + 各列固定宽度 + 操作列右固定，状态改为彩色 Tag，操作按钮统一 link 风格。
- 后端 `DesktopDashboard` 不再每次请求同步探测桥接：状态改为后台异步探测 + 15 秒缓存，列表/轮询/保存后刷新即时返回；`DesktopAction("probe")` 同步探测并更新缓存；`save` 开启时立即触发一次后台探测。
- 前端轮询改为自适应：有执行中/排队任务或桥接检测中时每 2 秒一次，空闲时每 10 秒一次（原为固定 5 秒）。本机 8080 旧二进制（13:36 编译，同步探测桥接导致每轮最长 ~12s + 5s 间隔）已替换为当前代码编译的新进程。
- 拆层后台列表 SQL 毫秒级优化：`DesktopTasks` 列表只查表格用到的 11 个轻字段（不再查 `prompt`、`image_url` 等），新增 6 列覆盖索引 `idx_canvas_image_tasks_model_list (model, created_at, updated_at, started_at, completed_at, progress_note)`，避免读取排在 `image_urls`（平均 ~9MB base64）之后的轻字段时跨溢出页。实测 SQL 三条合计 <2ms（原约 1.2s），Gin 接口处理耗时 5~9ms，经 Next 代理端到端中位数约 21ms；返回字段、筛选、分页功能不变。
- 连接错误不再统一吞成「Windows 桥接离线或证书验证失败」：按底层错误区分「连接超时（检查内网连通性与 19447 端口防火墙）」「证书校验失败（附 TLS/x509 原因）」「其他连接失败（附原始错误）」，画布任务失败与后台状态/测试连接共用该分类。
- 评审修复（`dd20dd0` 及后续改动）：1）`streamDesktop` 在上传/流式读取阶段遇到用户取消（`parent.Err() != nil`）时返回 `context.Canceled`，不再被包装成桥接连接失败而把已取消任务覆盖成「失败」；2）手动「测试连接」写入状态缓存时校验探测开始时间，若已有更新的探测结果落库则跳过写入，避免慢手动探测覆盖新状态并误刷新检测时间；3）列表工具栏关键词 `Input.Search` 改为受控草稿，避免输入未回车时切换状态筛选导致框内文字与实际查询关键词不一致。新增 2 个单测（取消返回 `context.Canceled`、旧手动探测不覆盖新缓存），连同已有拆层单测全部通过。
- 待验证：部署到共享环境/生产后，后台页首屏和开关响应是否即时、离线状态是否显示具体原因（超时或证书）；放行 Windows 防火墙 19447 后若仍失败，用新错误文案确认是否为 `.4` 容器证书与桥接不匹配。

## 画布「摆姿势」接入 3D Poser（云端参考图路线）

- 画布底部工具栏新增「摆姿势」入口，弹窗内嵌 `theCosmicCrafter/ComfyUI-Poser3D` 上游静态前端（`web/public/poser3d_ui` + 6 个 CC0 人偶 `web/public/poser3d_assets/characters`，未带家具资源；由 `scripts/sync-poser3d.mjs` 按 `scripts/poser3d.lock.json` 固定 commit 同步）。
- 弹窗仅在点击时加载、关闭即销毁；`web/public/poser3d_host_adapter.js` 拦截 `/Poser3D` 请求并跳过 8 张 1024×1024 控制图重渲染（只保留普通渲染图），隐藏 ComfyUI 专属按钮（Generate / Send / Save input / Pop out / Photo pose / Export Sequence / Add scene object / Turntable / Load 3D model / Auto-sync / Quick start）。
- 底部输入人物、服装或场景描述后点「生成图片」或回车：复用现有云端参考图生图 `createCanvasImageTask`，在画布当前可视中心空位新建标题为「摆姿势」的图片节点并提交（不建连线，连续生成自动并排/错位不重叠）；参考图经 `uploadImage` 上传（全局服务端存储开启时走 `server:` 键支持跨设备，当前共享环境为 `local_indexeddb` 模式则与全站一致存本地 IndexedDB），云端项目 JSON 不存 base64；场景 JSON 按项目防抖 1 秒存 localforage，重开弹窗恢复上次姿势。
- 自动化幂等 E2E：`node web/tests/pose-studio.e2e.mjs`（共享开发环境 2325，自建并清理测试画布，mock 生图任务不扣费）已通过：iframe 加载人偶无报错、适配层断言通过、快速双击只提交 1 个任务/新增 1 个节点、关闭后 iframe 销毁、重开恢复姿势、二次生成各加 1 个节点、项目元数据无 base64、清理后项目列表无残留。
- 默认人偶改为上游自带 MakeHuman CC0 写实版灰模素体：适配脚本通过拦截 `XMLHttpRequest.prototype.open`（上游 Three r128 FileLoader 走 XHR 而非 fetch，两者共用同一套 49 骨骨骼）把 `body_female.glb`/`body_male.glb` 重定向到 `*_realistic.glb`，下拉框只保留 Female/Male realistic 与 Child，隐藏重复的 realistic 选项；上游文件零修改。已在 dev 2325 实测首次加载、切男模、恢复 `body_variant: female` 旧场景均请求 `*_realistic.glb`，0 报错，幂等 E2E 复跑通过（截图 `.ego-tmp/pose-studio-e2e/verify2-female-realistic.png`、`verify2-male-realistic.png`）。
- 默认中文极简摆姿界面：适配层给 `<html>` 加 `canvas-simple-ui`，纯 CSS 隐藏原版专业面板（DOM 保留、不 remove，避免上游绑定报错），注入中文左栏（19 个一键姿势走官方 `window.SkeletonRig.applyBuiltinPose`、6 个双手手势 `applyHandPreset`、镜像、重置、男女/儿童素体切换）与底部浮动条（正面/45°/侧面/背面视角 `Poser3DCameraViews.snapView`、人物转身滑杆同步 `#object-facing-slider`、撤销）；右上角「高级面板」按钮切换原版完整界面（切到高级模式时隐藏我们的面板防重叠）。样式使用上游 CSS 变量 `--panel-bg`/`--text-primary`/`--accent`，自动跟随画布深浅色。
- 默认开启 IK 并过滤为 4 个手腕/脚腕拖拽球（隐藏 31 个手指细链目标与黄色骨点，射线拾取自动跳过不可见球），修复 `setIKEnabled` 不触发按需渲染及自动同步 `renderForExport` 覆盖屏幕为无球帧的问题（同步完成后延迟 60ms `Poser3DRequestRender` 重画编辑器帧）。
- 验证：dev 2325 真实画布弹窗实测一键坐姿/挥手改变姿势、握拳改变手指四元数、转身/视角按钮生效、高级面板切换后原版面板正常显示且我们的面板收起、深浅色主题适配正常；实测鼠标拖手腕蓝球手部世界坐标移动 0.157m；官方 `node web/tests/pose-studio.e2e.mjs` 复跑通过。截图 `.ego-tmp/pose-studio-e2e/simple-v2-01-initial-ik.png`、`stable-balls-idle.png`、`simple-v2-03-pro-clean.png`。
- 全方位代码评审 11 项修复（已完成）：
  - 幂等/正确性：`flush` 超时（2s 有界）或收到 `flush_done ok:false` 改为 reject 并提示错误，绝不回退用旧 `latestRef` 图片付费生图；Enter 排除 `keyCode === 229` 防中文输入法选词误提交；「移动位置」模式不被 1s 定时器抢回骨骼模式；转身滑杆只发 `input` 事件不刷 toast、值变才写 DOM；XRH 用 `URL.pathname` 精确匹配抗绝对/相对 URL。
  - 恢复竞态：父组件处理 `poser3d:restore_complete` 与 `poser3d:user_interact`，恢复期间 iframe 上盖「正在恢复上次姿势…」遮罩（15s 安全兜底自动解除）挡住上游 600ms reconcile 覆盖用户操作；恢复超时提示「上次姿势恢复失败，已使用当前默认姿势」；用户已交互则丢弃迟到恢复；点 X 关闭先做一次 best-effort flush 再关，保住最后 1s 内的微调。
  - 落位与提示词：节点落位用 `data-canvas-world` 实测 DOM 矩形换算中心（规避 `stageStore.viewport` 与原生滚动瞬时偏差），弹窗关闭 300ms 后按中心向外 `[0,1,-1]` 顺序挑空位复核；提示词改为「保持姿态与朝向、去除操控球与辅助元素」，`objectCount >= 2` 时自动拼入人数与相对位置约束，不再强制锁死镜头占比或禁 3D 风格。
- 自动化与真实验收（已跑通）：`web/tests/pose-studio.e2e.mjs` 扩充断言（极简默认、4 个 IK 目标、坐姿预设生效、移动位置模式不被抢回、高级切换、遮罩消失、节点不重叠且在视口内、人数提示词、刷新重载图片加载与可见、IME 229 不提交、注入 `toDataURL` 失败与吞 `flush_done` 两种故障均拦截不提交任务）并加固登录等待 `/api/auth/login` 响应与 token；Mock 全绿且测试画布软删清理无残留。真实渠道 `gpt-image-1.5` 连出 2 张（挥手针织衫客厅、叉腰西装摄影棚）均 success，姿势跟随正常，两张节点紧挨在视口内完整可见、刷新重载后图片正常加载，云端 JSON 无 `data:image`。
- 保留验收项目：开发入口 `http://127.0.0.1:2325`，项目直链 `http://127.0.0.1:2325/canvas/PoseAccept_1798806125999`（固定 `admin` 测试账号登录，密码见本地 `.env`，不写入文档）；截图 `.ego-tmp/pose-studio-e2e/accept-canvas-p2-visible.png`、`accept-p1-pose.png`、`stable-balls-idle.png`。
- 注意：验收期间工作区另一路未提交的 `canvas-client-page.tsx` 改动在 `pinSidePanel` 声明（约 6348 行）之前的依赖数组（约 2945 行）引用它，导致画布页 TDZ 报错 `Cannot access 'pinSidePanel' before initialization`；本次 E2E 在测试浏览器内用响应路由过滤该依赖项绕过（未改对方磁盘代码），在对方修好该行之前，普通浏览器直接打开画布直链仍会报错。
- 待人工确认：拖拽手感主观体验、2~4 人多角色真实付费出图、视频首尾帧玩法出片效果；以及共享存储为 `local_indexeddb` 模式下参考图/成品图默认只在本地 IndexedDB（全站一致策略，开启 `server_sqlite_s3` 全局存储后参考图自动跨设备）。

## 画布库补齐与多标签同步修复

- 直链打开画布后再进入画布库/触发全量补齐时，内存中干净的旧项目不再覆盖远端新版本，远端已删除的项目不会复活；仍在编辑页打开的项目保留内存版本，后续保存走现有「画布已在其他页面更新或删除」冲突提示。
- 回归测试 `web/src/app/(user)/canvas/stores/use-canvas-store.test.js` 新增三条（远端更新采纳、远端删除移除、编辑器挂载期间保留并报冲突），13/13 通过。

## 图层面板精简与展开位置调整

- 普通拆层图层组恢复为只显示图层面板（完整图层列表 + 底部「全部展开」），不挂提示词输入对话框；仅像素编辑保存的成品图层组（`pixelEditComposite`）保留原有「上图层面板 + 下提示词输入框」。
- 图层面板删除 X/Y 偏移输入、「归位」和「合成导出 PNG」，只保留图层列表（显隐、上下移、单层提取）和底部「全部展开」。
- 左下角层数角标开关整个图层面板，并按图层组记忆收起状态（`metadata.layerPanelCollapsed`，随项目 JSON 保存）：点角标或 X 收起后，再单击节点、刷新页面、切到其他页面再切回都保持收起，只点左下角角标重新展开；展开后（`layerPanelCollapsed` 清为 `undefined`）单击节点会弹出面板。未收起过的图层组保持单击弹出面板。
- 本机共享 dev（`http://127.0.0.1:2325`，固定 admin 登录，自建临时双图层组画布测后 API 删除）E2E 脚本 `.ego-tmp/layer-collapse-memory-e2e.mjs` **10/10 通过**：默认单击弹出、X 收起并落库 `layerPanelCollapsed=true`、收起后点节点不弹、A/B 组独立记忆、刷新保持、切画布库再回来保持、角标展开清标记并落库、展开后恢复单击弹出与角标再收起、收起后 50ms 立即切走再回来靠本地草稿保持并最终落库，全程无 `pageerror`。截图 `.ego-tmp/layer-panel-e2e/memory-1-collapsed-click.png`、`memory-2-reopen.png`。
- 撤销隔离修复：`layerPanelCollapsed` 纯变化不再触发 `commitHistory`（不进撤销栈、不清空重做栈），`applyHistory` 回放时保留当前节点的收起标记。专项脚本 `.ego-tmp/layer-collapse-undo-e2e.mjs` **7/7 通过**：移动 B 后收起 A，按一次 Ctrl+Z 直接撤销 B 的移动且 A 收起标记与界面均保持收起，Ctrl+Shift+Z 重做恢复 B 移动也不影响 A 收起状态；上述 10/10 回归复跑同样全过。**尚未在生产 `192.168.1.4:2325` 部署实测。**
- 单层「提取为独立节点」改为生成在图层组**正右侧**（水平间距 120，垂直居中对齐）并连线；「全部展开」改为按图层面板从上到下的顺序在图层组**正右侧竖向排成一列**（列内间距 48，整列相对图层组垂直居中），每个新节点各连一条线回图层组，原图层组节点保留不删。
- E2E（共享开发环境 `http://127.0.0.1:2325`，admin 重新登录直链打开 `x1kzSOsmVWqiTElkQ8ep2`）：单击图层组只弹图层面板（3 行图层、提示词输入框计数 0、无 X/Y、无合成导出 PNG）；左下角角标点击关闭面板、再点重开恢复 3 行；X 关闭后再单击节点恢复完整面板；「全部展开」在组右侧竖向铺开并连线、原组保留（测后 Ctrl+Z 撤销，API 复核项目仍为 6 节点、5 连线）。页面无 `pageerror`（脚本末尾一次测试脚本自身的无 token fetch 报过 401，非应用报错）。像素编辑成品节点的双面板分支代码未动但未在浏览器单独点开验证。脱敏截图在 `.ego-tmp/layer-panel-e2e/v3-layer-only-panel.png`、`v3-expand-all.png`。

## 生图设置新增 Amazon / A+ / 高级 A+ / 旗舰店尺寸预设

- 共用 `ImageSettingsPanel`（画布顶栏「生图设置」弹层、生图工作台侧边栏、工作流编辑弹窗）在「画面比例」下新增「Amazon 尺寸」区块，右上角可切换「主图副图 / A+ / 高级 A+ / 旗舰店」四个分组（Tab 支持自动换行防窄容器溢出）。
- 点击预设直接写入精确 `宽x高`（如 `1464x600`、`3000x600`），不受「16 倍数对齐」开关影响；选中按钮按当前主题高亮，当前尺寸已属于某分组时打开面板默认停在对应 Tab。
- 尺寸已对照 Amazon 官方文档核对：普通 A+ 与侧边栏小图 300×175 取自 SP-API `a-plus-content-examples`（updatedAt 2026-09-09），高级 A+ 7 项取自 `a-plus-premium-modules`（updatedAt 2026-09-30）；Brand Story 品牌故事背景图属于独立 contentType，不混入高级 A+ 组。主图副图为常用方图/3:4/4:3 预设（官方不限固定宽高比）。
- 旗舰店（Brand Store）6 项取自 Amazon Ads 官方《Stores creative guidelines》（`advertising.amazon.com/resources/ad-specs/stores`）：顶部主图 Hero 3000×600（注意官方安全区：中央 70% 始终可见，左右各最多裁 15%，重要内容勿贴边）、导航品牌 Logo 400×400（区别于普通 A+ Logo 600×180）、全宽高清 3000×1500（图文叠加全宽官方最小值 / 全宽可购物图与全宽视频封面推荐尺寸；普通全宽图块为可变高度官方建议宽 3000px）、中图模块 1500×750（Medium 图块 / 图库全宽 / 全宽可购物图最小值）、大图模块 1500×1500（Large 图块 / 文旁图全宽与大图）、小图模块 750×750（Small 图块 / 文旁图中图与小图）。
- 出图尺寸规则（已按链路优化）：**Nano Banana 3 走 Gemini 原生协议**（非拆层）且 `size` 为 `宽x高`（含所有 Amazon 预设及手填像素）时，直接发 `generationConfig.imageConfig.imageSize = "宽x高"` 且不传 `aspectRatio`，上游直接输出精确像素文件。**chat 模式及其他 Gemini 比例接口**仍只发 `aspect_ratio` 与 `image_size`，本次补齐比例候选（全模型通用 `5:4`/`4:5`；`4:1`/`1:4`/`8:1`/`1:8` 仅对模型名匹配 `nano-banana-(2|3)|3.1-flash` 的加入候选，避免老模型如 `3-pro`/`2.5` 传 `4:1` 报 400），并修复「质量=自动」时自定义像素不推测 `image_size` 的问题（长边 ≥1800 传 `2K`、≥3500 传 `4K`）。典型映射：chat 模式下 `3000x600` 在 Nano Banana 2/3 落到 `4:1`（老模型无 4:1 才落 `21:9`）、`1464x600` 落 `21:9`；chat 模式最终文件像素仍是模型档位尺寸，若要精确像素文件需用 NB3 原生接口或 `images` 模式支持自定义尺寸的模型。
- 单元测试：`web/src/services/api/image-size-settings.test.ts` 新增 3 项断言（NB3 精确像素不带 `aspectRatio`、chat 极端比例模型白名单隔离与 2.5 免清晰度档、auto 清晰度长边阈值），与既有 `image-request-question.test.ts` 共 7 项 `bun test` 全部通过。
- 需人工确认：三处入口显示与选中回显正常，面板「Amazon 尺寸」悬停提示如实说明模式差异；实测 NB3 原生与 chat 模式出图请求体 `imageConfig`/`image_config` 与返回像素符合预期。

## Agent 面板输入框顶边拖拽调高

- 画布 Agent 面板（`CanvasAssistantComposer`，不含首页 `homeMode` 创作框）和生图工作台 Agent 面板（`image-assistant-panel.tsx`）底部输入卡片顶边新增拖拽热区（悬停显示 `ns-resize` 光标和短横条）。
- 按住往上拖输入区变高、消息列表相应变矮（两边消息区均为 `min-h-0 flex-1`），往下拖变矮；拖动范围限制在 60px～`min(480px, 55% 窗口高)`。设置后输入区固定为该高度、超出内部滚动。
- 高度在 `useEffect` 里从 `localStorage` 读取（按当前窗口上限收敛），并在真正拖动松手后分开持久化（`agent-input-height-canvas` / `agent-input-height-image`）；仅点击不拖动不写入，双击顶边热区清除记忆并恢复默认自适应高度（画布 min 80px / max 220px，生图 min 56px / max 220px）。

## 图层组层数角标改为左下角图层面板开关

- 图层组左上角的「图层图标 + 层数」纯展示标签移到图片左下角，改为可点击按钮；点击展开或收起下方图层面板（`CanvasLayerPanel`），面板打开时按钮用主题高亮色区分。
- 未选中节点点击角标会先单选该节点并打开面板；按钮已拦截 pointer/mouse/click/doubleClick 冒泡，不触发节点拖拽、框选或双击预览，与面板右上角 X 都是开关面板本身（不记忆收起状态）。

## 电商产品视频画布闭环

- **两个内置 Skill**：`service/skills/amazon-product-video.md`（`Amazon 主图视频`）与 `independent-site-product-video.md`（`独立站产品短片`）已纳入后端默认 Skill 包，并同步导入共享开发系统库；在 Skill 选择器「视频创作」分类可直接选用。两者都遵循「先定产品首帧（独立首帧图）→ 用户核对 → 首帧作参考图生视频」，强调 SKU 颜色、Logo、包装文字保真与单镜头重拍；明确 `generate_video` 无专用首尾帧参数，严格锁定首帧需手动绑定。
- **批量图生视频 / 批量重拍**：多选 2+ 张有内容的图片节点右键「批量图生视频」，或选中 2+ 个视频节点右键「批量重拍镜头」，打开一个对话框逐条编辑提示词并一次确认提交。图生视频每张首帧各建 1 个视频节点并各自连到对应首帧图（复用 Agent 工具创建连线，再按确认结果提交）；批量重拍为每个选中镜头各建一个新衍生视频，不覆盖原节点。测试用网络拦截确认恰好 2 笔 `/api/v1/videos` 请求、各自携带对应镜头提示词，未产生真实模型扣费。
- **单视频裁剪**：单个视频右键「裁剪片段」弹窗设置开始/结束秒数，浏览器用 Mediabunny `Conversion` 编码 H.264/AAC MP4，上传后生成新视频节点并连回原视频，原视频保留。
- **分镜时间线与本地 MP4 导出**：多选 2+ 个视频节点右键「视频分镜 · 连续播放」，按位置从左到右排列镜头，主播放器自动连播、镜头卡片可跳转，总时长读取真实视频 metadata；弹窗可直接选择画幅（16:9 / 1:1 / 9:16 / 原首段尺寸）、是否保留声音，用浏览器 WebCodecs + Mediabunny 编码导出 MP4。
- **已验证**：纯函数测试 `canvas-video-export.test.ts` 通过，`go test ./service` 通过；共享开发固定 admin 实测两个 Skill 在「视频创作」分类可见；批量图生视频创建 2 节点与 2 条正确来源连线；单视频裁剪生成 2 秒新节点并持久化（storageKey 非空、来源连线存在）；分镜导出 H.264 + AAC MP4（1280×720），评审修复后实测中间插入无音轨片段时视频 11.40s / 音轨 11.45s（仅差一个 AAC 帧，无累积漂移）。单次导出限制最多 30 镜头并逐个下载编码，导出/提交期间不可误关弹窗。测试画布均已删除。

### 未覆盖 / 限制

- 未跑两个 Skill 从模型规划到批量真实出片的完整 AI 回合（避免额外生成费用）；Agent 的 `generate_video` 仍无专用首尾帧参数。
- 拼接导出暂不烧录字幕、不做多轨混音与转场；外部 `generate_audio` 配音不会自动混入导出的 MP4。无音轨片段在保留声音导出时补等长静音；若浏览器不支持 AAC 编码会自动导出无声 MP4。

## 优化提示词确认自动参考上一张结果（最简复盘）

- 交互原则：弹窗布局、输入框、底部按钮均不新增选项卡/标签/chips/必答问题；有匹配上一张结果时仅在弹窗顶部多一条浅色小横条（上一张小缩略图 +「AI 已参考上一张结果优化（生成时不附带这张图）」+ 出稿后的锁定重点摘要）。
- 触发条件（`image-history.ts` 的 `findReviewLogImage`，在 `generate()` 点击时一次性快照进 `promptConfirm` 状态）：从生图工作台点「优化提示词/生成」打开确认弹窗时，当前有参考图，且本地 `logs` 中存在 `status === "成功"`、`images` 非空、`prompt` 规范化（去首尾空白、连续空白合一）相同且参考图完全一致（有 `storageKey` 比 `storageKey`，否则比 `dataUrl`，含顺序）的最近一次成功历史记录（按 `createdAt` 最新取，失败记录不取）。找不到（首次生成、换了参考图、改了 prompt、参考图顺序不同）时不传 `reviewImage`，走原有纯 prompt 优化。快照存 state，弹窗开着期间后台轮询更新 `logs` 不会中途换掉横条显示的那张图。复盘模式下额外指令覆盖默认「80 字内/概括为其他保持原样」，完整保留用户原文细节与参考图引用。
- AI 行为（`canvas-prompt-confirm.tsx` 新增可选 `reviewImage` 参数，不传时画布、视频页逻辑完全不变）：
  - 仅当 `promptModelSupportsVision` 为真时把上一张结果图（缩至长边 ≤1536、JPG 0.9）作为**仅供对比分析**的最后一图附在视觉模型消息末尾（`roleLabel` 明确标注「本次生成不附带，不要编图号或引用它」），指令要求只针对上一张容易随机跑偏的地方加约束并写入 `preserve`（2～4 条），不擅自改变用户创作方向、风格与明确要求，强制 `question`/`options` 为空直接出稿；上一张图独立于 `images` 状态加载，不影响原有 `canMaskEdit` 判定与参考图图号。
  - 优化模型不支持识图时，不发送该图给模型，横条文案如实显示「当前优化模型不支持识图，本次按文字优化」。
  - `onConfirm` 只回传 `prompt` 文字，`snapshot.references` 不变，上一张结果图不会混进生图参考图。

### 验收标准（#2）

- [ ] **同图同 prompt 触发**：先用某参考图 + prompt 成功生成 1 张，不改参考图和 prompt 再点生成 → 弹窗顶部出现上一张结果小横条，网络请求的视觉模型消息里比首次多出 1 张图（角色为「上一张结果图（仅供对比分析…）」），出稿后横条显示 `preserve` 锁定重点摘要；出稿 prompt 与上次原文不完全相同但保留创作意图，且不出现对「上一张结果图」的图号引用。
- [ ] **不混入生图参考图**：点「确认生成」后，检查发往 `/api/v1/canvas/image-tasks` 的请求中 `image` 文件数量与参考图完全一致，没有把上一张结果图作为额外参考图发出去。
- [ ] **不触发场景走原逻辑**：换一张参考图、或改一个字 prompt、或首次生成 → 弹窗无上一张小横条，请求消息图数与原来一致。
- [ ] **不走 `question` 锁死界面**：复盘出稿直接显示可编辑文本框与「确认生成」，不被选择题替换掉输入框。
- [ ] **模型不支持识图兜底**：把提示词优化模型切到纯文本模型后重试同图同 prompt → 不发上一张图给模型，横条提示不支持识图，不报错。
- [ ] **共用方不受影响**：画布节点 prompt 优化弹窗与视频页提示词优化弹窗不传 `reviewImage`，外观与行为与改动前一致。
- 共享开发 E2E 已验证（固定入口 `http://127.0.0.1:2325`、固定 admin、真实渠道 `gpt-image-1.5` / `walker-100`）：同参考图同 prompt 二次生成触发上一张小横条且缩略图正常（`naturalWidth=1448`）；优化模型（`codex-auto-review`）请求实收 3 张图（2 参考图 + 1 上一张仅供观察图）并含「上一张结果图（仅供对比分析…）」角色标记，HTTP 200 出稿后 `#optimized-prompt` 文本框可见、未被 `question` 顶掉，`preserve` 为具体视觉约束（如保持背景色调、不添加多余文字与物体）；点「确认生成」（同步连点 2 次）仅发出 1 次建任务 POST，`image` 文件数保持 2（未混入上一张图）且提交 prompt 等于复盘稿；改 prompt 后不再出现小横条；全程 0 未捕获页面异常。评审后已将上一张匹配改为点击时快照（`findReviewLogImage`），并补「不压到 80 字、不概括原文」指令，待复测确认原文较长时细节不删减。证据截图 `.ego-tmp/compress-review-e2e-1231/review-modal-visible.png`、`review-final-result.png`。

## 生图任务参考图最少干预压缩（防 Grsai 413）

- 线上核查结论：最近 2000 条图片任务中 34 次 HTTP 413 全部集中在 `minnie` + `Grsai` 渠道（`gpt-image-2.6`）的 multipart `/images/edits`，30 多次请求体一字不差为 32,082,160 字节（30.6 MiB），原因是同 9 张参考原图（含 11MB、10.2MB 原图）未压缩反复提交，超上游约 30MiB 网关限制被直接拒收（模型未收到）。
- 实现范围：`web/src/lib/image-upload-compress.ts` + `web/src/services/api/image.ts` 的 `createCanvasImageTaskRequest`，仅处理发往 `/api/v1/canvas/image-tasks` 的 FormData 中 `image` 字段的参考图；`mask`、`_canvas_*` 字段不处理；ucloud / chat / responses / gemini 等 JSON 内嵌图路径本次未纳入压缩（线上 34 次 413 均为 multipart，已覆盖该批案例）。
- 规则：按 FormData 中 `image` 字段文件总字节判断（阈值 20 MiB = 20,971,520 字节）。≤ 20 MiB 直接返回原 FormData 不处理；> 20 MiB 按文件从大到小处理，当前总量降到 ≤ 12 MiB 即停（后面的小图原样跳过）；单张不透明图转 JPG quality 0.95、带透明像素保 PNG；仅长边 > 2048px 才等比缩到 2048px（canvas high smoothing），≤ 2048px 不降像素。第二候选档为长边 ≤ 2560px + JPG quality 0.98。只处理本次发送副本，不改本地原图；按文件内容 SHA-256 缓存压缩结果（上限 16 条），重试不重复编码。

### 验收标准（含细节是否丢失强制检查）

- [ ] **20 MiB 内零改动**：提交参考图总大小 ≤ 20 MiB 的任务，抓后端收到的每个 `image` 文件，断言每个文件的 `size` 与 SHA-256 与原图 100% 一致，格式、分辨率、文件顺序不变；`mask` / `_canvas_*` 字段内容也完全不变。
- [ ] **最少干预回放（线上 9 图样本）**：用线上触发 Grsai 413 的 9 图参考集（含 11.0MB、10.2MB、5.1MB 及数张 <300KB 小图）回放：压后参考图总量 ≤ 12 MiB；且排在目标线之后未被处理的较小图片文件 `size` 与 SHA-256 完全不变（验证不是全量重编码）；文件顺序与 `prompt` 中 `@图片N` 对应关系不变。
- [ ] **Grsai 渠道真实复测**：同一组参考图在 Grsai 渠道真实提交，不再返回 HTTP 413，正常进入生图并成功出图。
- [ ] **压缩后细节丢失自动检查（每张被压图必过，不达标自动回退原图）**：
  - 运行时判定逻辑：对比压缩后尺寸下原图重采样图与压缩图，16×16 网格（256 格）平均 SSIM ≥ 0.97、单格最小 SSIM ≥ 0.95、所有边缘块的最低锐度比（拉普拉斯能量比）≥ 0.85；含透明像素时 alpha 平均差 ≤ 0.5 灰阶且 |Δalpha|>16 像素占比 ≤ 0.1%。
  - 自动化测试：`node --experimental-strip-types --test web/src/lib/image-upload-compress.test.ts` 4 项通过（含「全图平均 SSIM 达标但局部小块被抹糊」被局部指标拦截的用例）。
  - 浏览器端构造一张压后局部指标不达标的图片，验证前端确实回退原图（`size` 与 SHA-256 恢复为原图）。
- [ ] **人工 100% 原尺寸并排目检（必须留并排对比截图，禁止用缩略图验收）**：原图与压缩图均放大到 100% 并排，逐张核对 4 点并记录结论：① 最小号英文文案逐字母可辨、笔画边缘不发虚；② 产品细横杆/倒角无新增锯齿、无变粗或断线；③ 材质纹理（压花、织物）未被抹平；④ 色彩过渡无色块断层；透明图在棋盘格背景下边缘无黑边/白边。
- [ ] **缓存与原图保护**：同一组参考图连续重试 3 次，第 2、3 次直接命中缓存不重新编码；本地 `localforage` 原参考图 `dataUrl` / `storageKey` 未改变。
- [ ] **端到端生成抽验（与静态细节验收分开记录）**：用压后的参考图真实生成 2 次，核对画面文字内容、Logo、关键结构无错漏；汇报时明确区分「压缩静态细节损失」（由上述自动+人工目检判定）与「模型自身生成随机波动」，不得用「生成图看着不错」替代压缩图静态细节验收。
- 纯逻辑单测已跑通（`image-upload-compress.test.ts` + `image-history.test.ts` 共 11/11 通过，含无 `crypto.subtle` 的内网 HTTP 非安全上下文缓存 key 兜底——评审修复了局域网 IP 访问时 `crypto.subtle` 为 undefined 会导致压缩抛错的隐患）；tsc 本次涉及文件 0 类型错误。
- 共享开发 E2E 已验证（固定入口 `http://127.0.0.1:2325`、固定 admin、真实渠道 `gpt-image-1.5` / `walker-100`）：
  - ≤20MiB 小图组（1,040,805 与 1,040,714 字节）浏览器真实提交被路由截获后计算 SHA-256，与原文件 100% 一致，文件顺序不变；双击跳过优化只发 1 次建任务请求。
  - >20MiB 大图组（两张 3600×2400 PNG，原始合计 25.00 MiB）经前端压缩后服务端记录的 `image` 为 `big-a.jpg` 782,587 字节与 `big-b.jpg` 782,534 字节（合计 1.49 MiB，`image/jpeg`），真实上游 `/images/edits` 返回 200 并成功出图（图片 2,451,884 字节），未再出现 HTTP 413。
  - `clientTaskId` 幂等：对这两笔已压缩/已透传任务重放，格式正常时顺序重放（最高实测 20/20）与并发 5 路均返回同一任务 ID，改 prompt 同 ID 重放返回 `code:1` 拒绝，库中对应任务行数恒为 1；累计数十次重放后上游成功 `/images` 调用仍为 3 次（对应 3 次真实建单，含 1 次复盘基准图），未发生调用放大。（测试备注：重放体文件魔数须与 Content-Type 匹配，否则会命中前置图片格式预检，属正常拦截。）
  - 未执行/待人工：100% 原尺寸人工并排目检对比截图（需人工核对小字、边缘、材质）、回退原图触发实拍、JSON 内嵌图路径压缩。

## 生图工作台右侧创作助手

- 生图工作台（`/image`）右上角头像右侧为与画布一致的「Agent」胶囊入口（带分隔线、蓝呼吸边框）。采用带 3D 翻转动画的「左栏原地翻面」（纯 CSS `perspective: 1200px` + `rotateY(180deg)`、500ms 缓动、`backface-visibility: hidden` 双面卡片，`motion-reduce` 关闭动画，隐藏面加 `inert` 防键盘/点击穿透）：平时左栏是参数表单；点右上角 Agent 后左栏 3D 翻转成创作助手对话面板，再点右上角 Agent 或点面板右上「翻回参数表单」翻回参数表单。中间看图区宽度与右栏历史栏不受影响；顶部「历史」时钟按钮纯粹开关右侧历史栏（展开时浅底高亮，收起时再点展开；管理抽屉由历史栏内「历史」按钮打开）。看图区底部「让 AI 继续优化」点击翻到左栏助手并自动参考当前图。助手头部提供画布同款五个图标：历史会话时钟、新对话 +、助手设置滑杆、功能演示播放，外加「翻回参数表单」收起图标。工作台对话持久化到 localforage（`image_assistant_sessions`，最多 30 个会话；卡片大图 base64 不落盘、确认时再按 storageKey 恢复），刷新后自动恢复最近会话；点时钟切换「历史记录」视图可切换/删除会话（Popconfirm 确认）。设置弹窗含文本模型去配置（打开全局模型设置）、文本接口 Chat/Responses（存 localStorage，注入助手请求 `apiMode`）、思考推理开关（写 `textReasoningEnabled`）、默认附带当前图开关（localStorage 持久化并与底部「带当前图」胶囊双向同步，胶囊常驻显示）。功能演示弹窗为工作台专属四步说明（@图、/技能、选项卡对话、确认出图）+「填入示例到输入框」按钮，不播放画布宣传片。
- 显式上下文规则（不做自动历史感知）：助手不自动读取最近历史摘要、不主动搜索历史（原 `search_history` 工具已移除）。输入框直接复用工作台左栏同款 `CanvasPromptChipInput`，支持输入 `@` 搜索并插入图片芯片（候选含历史批次图片与我的素材图片，标签唯一稳定），`/ ` 选择技能（复用 `useAgentSkillStore` 的技能列表；新增可选 `skillFilter` 属性仅对系统技能按名称排除画布编排类技能，不影响其他调用），以及 Ctrl+V 直接粘贴图片成芯片。底部「带当前图」开关默认开启。
- 参考图优先级（前端写死，不由模型猜测）：有 `@` 图片 → 参考图只用 `@` 的；无 `@` 但「带当前图」开启 → 用当前看图区图片；都没有 → 纯文生图。被引用的图同时作为视觉输入传给助手模型（最多取前 4 张视觉输入；渠道拒图自动降级纯文字）。左栏参考图列表不自动进助手。
- `/` 技能注入与附属文件：发送时从 `useAgentSkillStore` 取激活技能 `content` 注入 system prompt，并附加规则“遵循提示词与流程规范，忽略画布节点/连线操作”。支持 `read_skill_file` 工具读取附属文件，严格按当前激活技能的 id 与 source（system/user）调对应接口，非激活技能拒绝读取。Skill 保持到移除标签、换技能或新对话。
- 生成/改图确认卡与幂等：确认卡显示「文生图」或「基于 N 张参考图改图」、参考图缩略图、张数/尺寸、模型与渠道名、预估价格；确认后才走 `buildRequestSnapshot` + `submitGenerationBatch`，取消不生成。`submitGenerationBatch` 增加同步 `onAccepted` 回传 500ms 去重结果；确认卡用 `confirmedCardsRef` 加锁防连点穿透，选项卡用 `submittedChoiceRef` 加锁防重复发送。系统规则要求基于参考图改图时写明保持主体、构图与未提及部分不变。
- 选项卡（`present_choices`）：与画布 `questions[]` 格式一致，UI 复刻画布 `AssistantChoiceCard` 样式（编号单选行、自定义输入、多题翻页、提交后锁定摘要）。本轮有选项卡时跳过同轮其他工具，AI 停轮等用户选择后自动续跑。
- 共享开发实测（`http://127.0.0.1:2325/image`，共享数据库，固定 admin 账号，独立无头 Chrome）：
  - 早期版本已通过：入口开合、建议卡填入左栏（120 任务不变）、确认卡取消（120 不变）、原确认卡连点 4 次只建 1 单（120→121，`client_image_task_Vv-I8NDItU4-ZQYXRIc1N` completed）、选项卡 3 次连点只发 1 条用户消息（121→121，AI 后续只给未确认生成卡）。
  - 显式上下文版本实测：`@` 插入历史图芯片（非当前看图区的灯塔图，而是另一张马克杯图）→ 改图确认卡显示参考图缩略图与芯片图完全一致（`thumbMatch=true`）且带模型渠道 `gpt-image-1.5 · walker-100`；连点 4 次确认只建 1 单（121→122，任务 `client_image_task_JLr2eHdItSZ75vm-nNA06` 最终 `completed`）；Ctrl+V 粘贴 16×16 测试图自动插入 `paste_` 芯片；`/` 选「图片提示词反推」后拦截请求确认技能正文进入 system prompt 且上下文无历史摘要，模型输出 1824 字中英文反推提示词且不建任务（任务数 122 不变）；`present_choices` 选项卡正常弹出并准确结合当前图给出两个方向，0 页面异常。证据在 `.ego-tmp/assistant-e2e-1231/`（`result.json`、`explicit-result.json`、`choice-result.json` 与截图）。
- 评审与幂等复测（ponytail-review 后修复）：修复了①归档历史图 `dataUrl` 落库为空导致刷新后 `@` 选不到（候选改用 `previewUrlFor` 缩略预览展示，发送时仅对选中的图用 `imageToDataUrl` 解析原图，解析失败中止并提示不退化文生图）；②确认卡默认尺寸未与左栏同步（建卡尺寸落定为实际提交值）；③工具回合中途异常可能留下未应答 `tool_calls` 导致后续会话 400（tool 响应收齐后与 assistant 一次性原子写入）；④技能异步加载期间点新对话串会话（纳入主 catch 并检查 aborted）。纯逻辑单测 `node --test web/src/app/(user)/image/assistant-context.test.ts` 2/2 通过；共享开发复测通过：刷新归档后 `@` 选中历史图并成功解析出 `data:image/png` 参考图缩略图；左栏切 `16:9` 且模型不传 size 时确认卡显示 `16:9`；确认卡连点 5 次只建 1 笔新任务（123→124，任务 `client_image_task_PhxAGAnxtGf6naL6_tyQB` 最终 `completed`）；选项卡连点 4 次只发 1 次且不建任务；拦截请求校验无残缺 `tool_calls`；0 页面异常（测试改动的左栏比例已恢复 `1:1`）。证据在 `.ego-tmp/assistant-e2e-1231/review-result.json` 与 `review-final.md`。
- 左栏翻面版实测（共享开发固定 admin，独立无头 Chrome）：①左栏输入文字后点右上角 Agent → 左栏原地变为助手，中间图片选片区宽度 960→960 不变、右栏历史保持展开，输入文字自动带入助手；②再点一次右上角 Agent → 翻回参数表单且文字保留；③助手输入框与原表单共用 `prompt` state，建议卡按钮改为「填入输入框」；④助手输入框旁有闪电「直接生成」图标按钮（aria-label=直接生成）与尺寸/画质/张数胶囊（`CanvasImageSettingsPopover` showCount 开启），直接生成走原 `generate()` 提示词优化确认弹窗（`CanvasPromptConfirm` 已移到左栏条件分支外挂载，翻面时也能弹出），实测弹窗出现 `#optimized-prompt`、取消后任务总数 125→125 不变；⑤左栏助手内 `present_choices` 选项卡正常弹出，0 页面异常。证据 `.ego-tmp/assistant-e2e-1231/flip-result.json` 及截图。
- 四个头部图标与 3D 翻转实测（共享开发固定 admin，独立无头 Chrome）：单测 `node --test` 3/3 通过；真实发送两轮对话后**刷新页面自动恢复会话内容**（`松果甲` 标记仍在）；点时钟切到「历史记录」列表含两个会话、点击「松果甲」切换回对应内容且不含另一会话、点删除并在 Popconfirm 确认后「枫叶乙」移除而「松果甲」保留；设置弹窗关闭「默认附带当前图」后底部胶囊同步变「不带当前图」（连续两次开关弹窗验证无遮挡）；演示弹窗展示四步说明且「填入示例到输入框」写入示例文案；3D 翻转实测中途 `matrix3d`、结束精确 180°、高度 800→800 不变、文本保留、0 页面异常，测试遗留会话已全部清理。过程中修复一个真实 3D 问题：正反面同处 `z=0` 平面时背面 antd Select 会截获点击，改为激活面 `translateZ(1px)` 前移 + 非激活面 `pointer-events-none`。证据 `.ego-tmp/assistant-e2e-1231/`（`icons-*.png`、`flip-*.png`）。
- 二轮评审修复与实测（左栏翻面 + 3D 翻转 + 四图标会话持久化）：修复①流式中切会话/新对话时旧请求迟到的 `finally` 清掉新会话请求句柄（改为仅当 `abortRef.current === controller` 时清理，重置会话时同步复位 running）；②刷新后旧选项卡丢参考图（初始 hydrate 漏恢复 `lastTurnRef`、无 `storageKey` 的内嵌 base64 被剥离后不可恢复；现恢复 `lastTurnRef`，只对有 `storageKey` 的图剥离长 base64，选项卡续跑与确认卡共用恢复函数恢复引用图，无法恢复时明确提示；续跑不再强制丢图）；③落盘滤掉空流式占位气泡。单测 `node --test` 4/4 通过（含 localStorage 往返与坏 JSON 兜底）；共享开发实测：会话 A 流式途中从历史列表切到会话 B 再发消息，B 的停止句柄和运行态保持正常、点击停止可中断、A 的内容不串入 B；带参考图的选项卡刷新后点选，拦截请求确认 `image_url` 已携带（`imageRequests=1`）；全程 0 页面异常，测试会话已清理。
- 空状态文案与快捷卡片改版（对齐画布空状态，含评审修正）：去掉旧位置残留文案「优化左栏提示词」，改为居中图标 + 标题 + 两行提示 +「看功能演示」链接 + 2×2 圆角快捷卡片（模块顶层常量数组，无每次渲染 concat 与重复标签）+ 虚线提示框。文案与卡片分支严格跟随「当前图可用且「带当前图」开启」：开启时显示「当前看图区的图我能看到」和「换底色/同风格扩图/选方向/写提示词」；看图区有图但关闭附带时显示「当前图未附带（可点底部开关开启），或 @ 选图」和「画一张/写提示词/选方向/主图提示」，不再误导用户模型能看到未附带的图。点击卡片只把示例填进输入框并聚焦（同步取 aside 节点避免 rAF 内 currentTarget 为 null），不自动发送。内部上下文 key 改为 `输入框当前草稿_仅供参考`。
- 本轮 E2E 与幂等结果：确认卡连点 5 次只建 1 笔真实任务（131→132，任务 `client_image_task_hO-qUXL6PD0jqqLCtL-Ru` 在 `gpt-image-1.5`/`walker-100` 上 `completed`，约 32 秒出图）；另一张确认卡点「取消」任务数 131→131 不变；空状态卡片填入不自动发请求；刷新后历史会话列表无重复条目；评审修正后分别切换「带当前图」开/关验证两分支文案与 4 个卡片标签正确无重复，React console/page 错误为 0。证据 `.ego-tmp/assistant-e2e-1231/final-e2e-result.json` 与 `empty-state-fixed.png`。
- 底部工作台输入卡片布局修复：切到底部布局且未打开 Agent 时，输入卡片恢复 `mx-auto` 水平居中与随内容自适应高度（`max-h-[55dvh]`），不再固定撑满 `60dvh` 留白、也不再左偏；点 Agent 翻面打开助手时才切到 `h-[60dvh]` 固定高度供对话面板使用，翻回后恢复紧凑。
- 尚未实测/未包含：不支持原生工具渠道走 JSON 降级的真实渠道回归、设置里 Responses 接口对官方渠道的实测、点「停止」单独中断专项、底部布局与窄屏专项（含上述卡片居中与翻面高度切换）、`read_skill_file` 带附属文件技能的真实读取链路、选择器工具偶发模型直接写文字而不调工具的自动纠偏。

## 视频创作台提示词优化后生成

- 视频创作台（`/video`）输入提示词（未选择创作工作流）后，底部「生成」、侧边「开始生成」和 Kling 视频创作台按钮显示「优化提示词」；点击或底部回车不再直接建视频任务，先校验登录与视频配置并弹出提示词优化确认框。点「确认生成」后才按确认稿和点击时的模型、参考素材、首尾帧、负向提示词与任务数量快照提交，取消不生成且保留输入框原文；确认后清空输入框。
- 优化沿用后台「提示词优化」模型与思考开关，参考标签随点击时快照固定；弹窗支持选项追问、补充要求再润色、恢复上一版、手动改稿和「跳过优化直接生成」。创作工作流、空提示词的自动流程、历史重试保持原直接提交流程。
- 需实测：纯文字与带参考图/视频/音频或首尾帧时确认稿进入任务且素材顺序不变；底部、侧边、窄屏与 Kling 面板按钮文案和弹窗显示正常；取消后不新增视频任务；确认后按点击时设置生成。
- 接入 APIMart 前的阶段性核对：输入提示词后底部与侧边按钮均显示「优化提示词」，真实优化请求 `codex-auto-review` 200 并产出运镜优化稿，取消保留原文；确认稿进入 `/api/v1/videos` 请求（保留 720p、6s、1280x720 设置）。当时共享库无可用视频模型，确认后请求因上游不支持视频返回 404，失败记录已清理；带素材顺序、窄屏及 Kling 面板仍待补测。
- 后台 APIMart 视频链路已用本机假上游联调：临时渠道保存后公开设置出现 `wan3.0-video`，`/api/v1/videos` 转发到上游 `POST /v1/videos/generations`（Bearer 鉴权，`duration=5`、`resolution=480P`、`size=16:9`），任务查询转发 `GET /v1/tasks/:id?language=zh` 并返回完成结果；联调后已恢复原渠道并删除测试任务。
- 联调同时修复：上游返回嵌套 `data` 对象/数组时，`normalizeVideoPayloadMap` 会把 `data` 写回自身形成循环引用，导致 `findFirstHTTPURL` 无限递归、整个后端栈溢出退出；现合并时跳过 `data` 键，并补 `TestNormalizeVideoPayloadMapDoesNotCreateCycles`，`go test ./handler` 全量通过。
- 共享开发后台已新增 APIMart 渠道（Key 仅存后台，不写入仓库/文档），公开设置暴露 `wan3.0-video`，视频页自动显示 `wan3.0-video / APIMart`。真实 5 秒 480P 任务 `task_01MB6BT5220E3FA0T2R19A00MV` completed，成片 854×480、H.264/AAC、5.04 秒、约 6 MB，画面为溪流中的红色纸船；API 与后台真实出片已验证。
- 视频页整页真实回归通过：`wan3.0-video / APIMart`、480p、6 秒，输入橙色纸飞机提示词后点「优化提示词」，真实优化出稿，点「确认生成」创建 `client_video_task_c-X-8qbOXzIwrvNBKpvq9`（completed），页面显示成功且视频加载完成（readyState=4，时长约 6.04 秒）；证据 `.ego-tmp/apimart-real-1231/ui-confirm.png`、`ui-result-loaded.png`。
- 视频创作台侧边栏排版优化：模型置顶；清晰度改为 `480p/720p/1080p` 分段按钮、画面比例改为四列紧凑网格、隐藏侧边栏的原始 `p` 输入和 Amazon 预设、时长与数量合并进「画面规格」；参考素材改成「首尾帧/图片/视频/音频」Tab，首尾帧压缩成两个添加插槽，各素材区统一为单个添加下拉和容量计数；提示词输入框与生成按钮固定在底部并显示规格摘要。底部旧布局未改；浅色/深色截图 `.ego-tmp/video-sidebar-optimized.png`、`video-sidebar-optimized-light.png`，验证了 Tab 切换、添加菜单、规格/数量/摘要联动。

## 生图工作台提示词优化后生成

- 生图工作台（`/image`）输入提示词（未选择创作工作流）后，主按钮显示「优化提示词」；点击或底部布局按快捷键不再直接出图，先校验登录与生图配置并弹出画布同款提示词优化确认框。点「确认生成」后才按确认稿与原参考图提交，取消不生成且保留输入框原文；确认后清空输入框。
- 优化使用后台「提示词优化」模型（留空跟随文本模型），模型支持视觉时把参考图一并传入并标注「图片N（参考图）」；弹窗支持选项追问、补充要求再润色、恢复上一版和手动改稿，与画布一致在慢响应或报错时提供「跳过优化直接生成」兜底。创作工作流、涂选局部修改、商品图/SKU 模板和历史重试保持原直接提交流程。
- 需实测：纯文字与多参考图（含 `@` 引用、调整参考图顺序）确认后生成任务最终提示词为确认稿且附图顺序一致；弹窗打开期间改设置不串用（沿用点击时快照）；提示词优化模型与视觉传图请求路由正确；侧边/底部两种布局及窄屏下按钮与弹窗显示正常。

## Gemini Desktop 拆图层

- Gemini 按内容决定 2 至 6 层。Windows 校验任务编号、原会话、回复、单张图片区块、图片加载状态及对应编辑和下载菜单。只有图片的回复需稳定 5 秒，文字清单须与实图一一对应。控件未齐时最多复查 15 秒，超时显示层号和实测数量。保存窗口追加的 JPEG、PNG 后缀按本任务、本层的唯一路径接收。
- 画布后端在发放发送许可前保存任务与原图的绑定。已发放许可的任务只核对原会话，从已校验的位置继续下载。画布和后台重试共用原任务号。已取消的任务不能恢复。旧任务缺少可信会话记录时，页面提示从原图新建拆层。
- [共享开发入口](http://localhost:2325/)使用固定 admin 登录。连续五张各点一次，前三张同时提交，依次返回 3、2、2、4、4 层。另在第一层保存后重启开发后端，从第二层续传至五层。重登后六个画布共 20 层均可显示。可复查[相机四层](http://localhost:2325/canvas/gnzvZI5JybloQCr7314r2)、[贴纸五层](http://localhost:2325/canvas/rM-LWeBwJ_iC2tlwdzqaU)和[后台任务](http://localhost:2325/admin/gemini-desktop)的排队、本次执行时间、含中断耗时与结果。
- 额外样本中 Gemini 曾退回提示词或只回复文字。核对[纯文字失败节点](http://localhost:2325/canvas/sZAR0q90K1ulzpVQ01nxU)的错误提示及重试记录。重试保留原任务号且只核对原会话。需要重新生成时从原图再次发起。生产后台实测到 Windows 连接超时，现有任务成功 0/1，跨机验收待完成。
- 选中图层面板的一层，按住「拖动移位」移动，或聚焦后用方向键微调。松手写入一次撤销历史。「复位」恢复该层位置。核对显隐、调整层级、撤销、重做和从另一浏览器缓存恢复。
- 画布用失败任务号恢复原图，重试前先核对上次任务，拆层节点展示实际进度和错误。共享开发画布 `8cAs1IVEtaAebX6kYcFGJ` 的任务 `client_image_task_FhvkCoJ81BZJez3cgpTcA:r1` 实测在 394 像素宽窗口先读到 2/3，随后下载三张 2688×1512 图层。已核对显隐、层级、重新登录和换用内网地址后的原图与三层恢复。生产端还需在 Linux 能连接 Windows 桥接后复测。

- v1.1.24 发布前独立评审修复（已复核通过）：桌面图层结果在 `syncCanvasImageTask` 只转存本机 IndexedDB（不上传云归档）并带 `storageKey` 落节点，项目 JSON 不再内嵌三层 base64；重新打开画布优先按本地 `storageKey` 恢复，本地缺失（跨设备）再从任务拉回转存。生图助手候选不再整体截断前 80 条，聚焦较早历史图或素材图时「带当前图」与 `@` 查找不会丢参考；历史会话恢复后确认卡参考图缩略图按 `storageKey` 异步恢复显示。批量重拍镜头强制新建视频节点，不受全局「覆盖原节点」设置影响。需实测：拆层完成后刷新/重登画布查看图层正常且保存请求体无大段 `data:image`；旧画布若已存过内嵌 base64 图层，打开后会自动转存并替换。

- 在管理后台「Gemini Desktop」单独配置内网 HTTPS 桥接地址和开关，查看连接状态、队列、进度、时间、错误、实际层数与每层图片。画布后端保管双向认证所需的客户端证书、私钥和服务端证书，使用云端渠道权限，保存原图和结果。Windows 登录后运行桥接，与代码评审共用桌面锁，依赖英文 Gemini 控件及中文文件对话框。
- 选中图片后点击「Gemini 拆图层」。最多同时接收四笔，串行执行，排队上限 70 分钟，桌面心跳中断 35 秒后报错，生成上限 12 分钟，桌面执行上限 22 分钟。停止后丢弃迟到结果，Gemini 自身可能继续生成。
- 待生产验收：Linux 实际调度、Windows 登录自启、不同客户端重登、连续五张首次成功、三任务并发、离线与恢复、取消、评审互斥和原有生图渠道回归。
- admin 在 x1kzSOsmVWqiTElkQ8ep2 从下排提交，重新登录后可见三层 2560×1600 图片。上排「拆图层」使用线上渠道，启用桌面时自动识别线上拆层模型。ve5fAam49ZcVdeK54o5t5 的上游分组拒绝 gemini-nano-banana-3，页面显示错误和重试按钮，线上出图待验证。
- 固定账号 admin 的项目 jq02-XibgWoiej9THt8Dr 中，任务 client_image_task_OQs-Cjq2EazhofreVtCnb:r7 回填三张 2560×1600 图片。已核对两张透明 PNG、逐层显隐、重新登录及刷新。项目 cpbVG5uQRsKlezb0WB2LF 验证排队停止和停止请求断线重试。另测短时断线、持续断线、重新关联原任务、桌面忙及生成超时。
- 暂停测试任务 client_image_task_2f9KP62q21ypH1ixWKAQU 的桥接子进程，35.8 秒后进程退出。数据库记录 failed，画布提示无响应并显示重试。待验证 Windows 锁屏、跨电脑加载和多账号并发。
- 修复本机 IndexedDB 缺失且节点 `content` 为历史 `blob:` 时，点「Gemini 拆图层」秒报 `Failed to fetch`：持久化不再写入带 `storageKey` 节点的会话级 `blob:` 地址；`imageToDataUrl` 回退不再把 `blob:` 塞回候选地址；本地缓存缺失时给出中文提示且不发空请求；`desktopOriginal` 在原图临时文件清理后回退把已完成任务各层按顺序 alpha 叠合还原完整原图（第 0 层背景已抠主体，不能单独当原图）；图层恢复成功清除残留 `errorDetails` 且不污染正常显示的原图节点。已在共享开发环境实测：全新空 IndexedDB 上下文打开原画布 `x1kzSOsmVWqiTElkQ8ep2` 恢复 3 层无报错；直接点失败节点「重试」原地重提成功（不再报参考图丢失），上传字节与带城堡三层合成原图一致，真实出 3 层（任务 `client_image_task_5SeUwXUG3e6cSJ30Yo8lg`），云端项目 JSON 由 4.13 MB 降至 4.6 KB、无 base64/blob 或脏报错残留；固定 admin 全新重登打开直链正常。待验证：生产重建镜像后同场景复测。

## 发布前回归

- 跨标签页切换账号时按用户和项目重新加载画布。用户缓存缺失后可在当前页登录，迟到请求继续受会话校验保护。测试覆盖登录、注册和跨页切换。
- 共享开发画布 `T84Yt8fvypk40MZ1eFVGu` 用 admin 实测问卷自填与单选双向切换、翻页保留。选「先建节点不出图」时仍有 4 个任务。编辑并确认后新增 1 个 gpt-image-1.5 任务，重新登录后可定位 1254 × 1254 的指南针和对话。编辑个人图标设计技能后，同页读取 `references/prompt-templates.md` 成功。

## 全站排版与窄屏布局

- 查看首页、素材、画布、各创作工作台和后台。重点检查标题与正文的字重、筛选框对齐、表格分隔和浅深色文字对比。窄屏从页头打开后台导航，在画布中展开和收起助手。
- 共享开发环境用 admin 检查 24 个路由和首页画廊锚点。1366 和 390 像素宽度下，主内容区横向溢出均为 0。画廊在 390、820、1366 像素下均未检测到卡片重叠。重新登录后，画布 `be56LkgrIgd73Jvg_ctGp` 的 3 张杯子图片和对话可见。画布 `9UPes2vpkOXK-tDhr-RyB` 仍显示图片已失效。

## 生图分阶段计时

- 在生图工作台用同一模型分别提交小图、大图和双张并发。按任务 ID 核对 `image_timing` 的请求、任务完成与异步归档记录，检查上游请求 ID、分段耗时、传输字节数和原图尺寸。
- 共享开发环境原 6 张内嵌图均通过原图校验。新增灯塔任务 `client_image_task_6RPlLoXyoQt1r3RHOwELU` 使用 `gpt-image-1.5`，输入 529 字节，上游请求体 175 字节，生成 1536×1024 图片，刷新后可见。后台显示「已存本地」。WebDAV 重新启用后的自动归档已通过隔离测试，共享环境待验证。

## 首页与画布侧栏的 Skill 选择器

- 首页「画布 Agent」和画布侧栏共用「常用」「视频创作」「我的」。按原名或别名跨分类搜索，结果标明分类。个人 Skill 的搜索结果可编辑、删除。与个人 Skill 同名时，通用项选中后带「（通用）」标记。
- 共享开发环境 admin 实测两处分别显示 7、7、4 项，搜索「场景复刻与换风格」可找到「提取场景技能」。首页可从搜索结果打开个人编辑窗口，选择第 6 项时提示上限并保留前 5 项。
- 画布 `9UPes2vpkOXK-tDhr-RyB` 用通用图标设计生成帆船，个人技能改成绿色船身，重登后用通用技能改成紫色。3 笔 gpt-image-1.5 任务完成，重新打开可见作品和对话。画布 `o3MXMA02AGywM5pyhtZPD` 已保存两镜头分镜。
- 首次图标请求提示缺少文本模型，两次改色均遇到图片存储未就绪，原对话重试后成功。3D 动画分镜首次提问显示原始选项文本，本次以文字回复确认。

## AI 设计师的 Skill 问卷与改图

- 用 3D 动画分镜从首页发起首条消息。首次公共配置加载期间等待配置返回。画布 `ADLIbjZyV06LEq5Oy5Lzq` 首次返回两题，旧版文本模型异常的触发条件仍待确认。
- 问卷优先使用 JSON，兼容分镜返回的 YAML。旧项目原文回放解析出 5 个选项，残缺题块仍拦截同轮写入。画布 `6njJXsB9wC8Ni_eOahzlf` 重试后可逐题选择横屏、6 秒，提交后生成项目简报节点。
- 仅本地存储时，AI 设计师隐藏需要服务端保存蒙版的工具。画布 `9UPes2vpkOXK-tDhr-RyB` 选中紫色船身后普通改图一次改为红色，新增 1 笔 gpt-image-1.5 编辑任务，直链重开可见。服务端蒙版实机流程待复测。
- 开发环境 admin 重新登录后，直链核对问卷翻页、简报、红色帆船和原对话。继续用通用图标设计将红色船身改为青绿色，任务从 4 笔增至 5 笔，全部完成。再次打开原项目，新增节点和对话可见。

## 工具栏T文本模型与 AI 设计师生图模型

- 在「系统设置 → 默认模型」检查紧凑行距、工具栏 T 文本的编辑入口说明、提示词优化时发送参考图的说明。
- 云端渠道下，「AI 设计师 · 生图模型」留空跟随画布，指定后仅供设计师生图、改图使用。清空并保存后重新打开画布，检查是否恢复跟随。
- 共享开发环境画布 `be56LkgrIgd73Jvg_ctGp` 已验证指定 `gpt-image-2` 生成红杯、清空后跟随 `gpt-image-1.5` 改成蓝杯和生成红杯俯视图。重新登录后三张图和对话均可查看。
- 回归时检查旧图换视角、局部改图和侧栏商品图是否使用当前设计师模型，并检查通过 JSON 填入文本或语音模型时的保存结果。

## 系统设置跨页面保存

- 渠道抽屉只提交渠道列表。后台在同一事务内校验本次修改的配置版本并保存。公开配置与私有配置各自校验，旧页面修改同一部分时提示刷新，渠道抽屉保留输入。
- 共享开发环境用 admin 在两个系统设置页复测。旧页读取 34 个开放模型，另一页移除 3 个，旧页修改渠道备注后，接口和页面仍显示 31 个。旧版本公开设置和渠道提交均被拒绝，渠道保存后本页未提交的公开草稿仍在。已恢复测试所用的开放列表、思考开关和渠道备注。

## 画布通用 Skill 预设

- 系统预设使用原包名称「电商场景技能」「提取场景技能」「图标设计技能」「H3视频提示词技能」。快捷插入用「通用」「我的」区分同名技能。新库使用项目预设，已初始化的库通过后台维护。
- AI 设计师选用 Skill 后，问卷分组、跳题和确认步骤由 Skill 决定。实测图标设计技能未指定配色时依次展示风格与背景用色两题，明确白底黑线时按技能规则只询问风格。
- 普通生图和改图先展示张数和可编辑的分项提示词，开启自动生成也需确认。将室内改为公园蓝色长椅后点击「保存并生图」，任务数从 2 增至 3。续聊改彩铅，确认前仍为 3 条。编辑「修改、保留、风格」三项后确认，任务数增至 4，重登可查看 1536 × 1024 成图和对话。
- 图标设计技能实测先问指南针用途，选择 App / UI 后依次展示风格、背景用色，等待回答期间任务数仍为 4。协议测试覆盖问卷与生图同时返回、残缺问卷拦截和方案保留。
- 共享开发环境用 admin 在画布 `T84Yt8fvypk40MZ1eFVGu` 验证。系统接口返回 11 项，新增的 4 份正文、8 份附件均与预设一致。图标设计返回 4 个线性风格选项，H3 输出 5 秒镜头提示词。
- 电商场景生成厨房背景，提取场景用原图改成浅灰微水泥台面和鼠尾草绿背景。开发服务中断后在原对话继续，两次 gpt-image-1.5 任务均完成。重登后原图、改图、来源连线及对话可见。

## 提示词优化思考勾选框与默认模型用途说明（后台默认模型）

### 本轮变更

- **后台新增「开启思考」勾选框**（`model/setting.go`、`web/src/app/(admin)/admin/settings/page.tsx`）：公开配置 `modelChannel` 新增 `promptThinkingEnabled`（默认 `false`），勾选框放在「默认模型 → 输入框『提示词优化』」的「提示词优化模型」下拉右侧（`item.field === "defaultPromptModel"` 时渲染），分组说明同步更新。
- 「文本节点默认模型」用于文本节点。「侧栏 AI 设计师」的聊天规划和生图分别配置。云端渠道可指定设计师生图模型，留空跟随画布。「优化时可看图模型」用于提示词优化弹窗。
- **前端按勾选决定是否关闭思考**（`web/src/stores/use-config-store.ts`、`web/src/app/(user)/canvas/components/canvas-prompt-confirm.tsx`、`web/src/services/api/admin.ts`）：远端渠道模式下把 `promptThinkingEnabled` 注入 `AiConfig`（本地模式恒为 `false`），提示词优化调用 `requestImageQuestion` 时传 `disableThinking: config.promptThinkingEnabled !== true`。

### E2E 实测结果（共享开发库 `data/infinite-canvas.db` + 固定账号 admin，已登录并直链打开原画布）

- 共享开发环境测试后，已把 `defaultPromptModel` 恢复为空，`promptThinkingEnabled` 恢复为 `false`。
- 后台勾选/持久化通过：在「提示词优化模型」右侧勾选/取消「开启思考」并点「保存设置」，服务端与重新刷新页面后的勾选状态一致（off→false、on→true），`/api/settings` 同步返回 `promptThinkingEnabled: true`；新文案分组均在浅色/深色正常展示。
- 原画布 `ProdE2EWK1229PromptCheck01` 真实提示词优化两次均成功（模型 `gpt-6-luna`，渠道 `walker-100`）：
  - 未勾选：前端请求体含 `thinking: {type:"disabled"}`，服务端 AI 日志同值，HTTP 200，耗时约 4.8s，弹窗出稿并给可点选项「相机 / 背景」。
  - 勾选后：前端请求体不含 `thinking` 字段，服务端 AI 日志 `thinking=None`，HTTP 200，耗时约 5.0s，弹窗出稿并给可点选项「图片背景 / 相机」。
- 边界说明：`gpt-6-luna` 上游响应不向前端吐 `reasoning_content` 文本，因此页面不显示思考过程文字；勾选开关的效果以请求体/日志是否带 `thinking: disabled` 与上游推理强度变化为准。画布控制台仅有 2 条该测试画布原有的失效图片资源报错（`ERR_FILE_NOT_FOUND`），与本次改动无关。
- 证据与脚本：`.ego-tmp/thinking-e2e/`（`e2e-summary.json`、`e2e-thinking.mjs`、`ai-logs.json`、`admin-labels-and-switch.png`、`admin-checkbox-checked.png`、`canvas-off.png`、`canvas-on.png`）。

## 局部编辑原生 mask 根修与伪局部拦截

### 本轮变更

- **局部编辑走原生 `mask` inpainting**（`web/src/services/api/image.ts`）：仅 `gpt-image` 系模型且为纯 OpenAI 兼容 multipart 透传渠道（`channelProtocolForConfig === "openai"`、无参数翻译、非 chat/responses 模式、走服务端代理）不再给原图盖 38% 蓝膜，而是给模型传干净原图 `image` + OpenAI 标准 alpha 蒙版 `mask`（选区透明、其余不透明白，尺寸与原图一致）以及不含「蓝色高亮」措辞的原生局部提示词；任务记录与画布节点 prompt 仍保留原蓝标前缀，前端各入口显示与重试判断不变。
- **无损与原比例仅限原生路径**：原生 mask 模式强制 `output_format=png`、`size` 省略（跟随原图）；蓝标路径保持原 `imageOutputFormat` 与 `size` 参数完全不变，避免不支持 `output_format` 字段的上游新增 400。服务端 `ImageEditMask.Composite` 像素贴回保留，蒙版外像素与原图严格一致。
- **后端原生 mask 自动回退兜底**（`handler/canvas_task.go`）：`_canvas_marked_fallback`（蓝标兜底图）、`_canvas_native_mask`、`_canvas_marked_prompt` 均剥离留存，不发给上游；原生 mask 请求遇上游 HTTP **400 或 422** 且错误信息指向 `mask` 参数不支持（含 FastAPI `extra_forbidden`）时，自动退点并换用蓝标图、蓝标提示词、去掉 `mask` 字段重试一次。非原生 mask 渠道/模型保持原蓝标 + 合成链路。
- **修复局部编辑留档 storageKey 丢失**：`createCanvasImageTask` 在 `references` 被替换为模型参考图前提前保存 `originalKey`/`maskKey`，修复此前 `_canvas_edit_original_key` 恒为空导致任务摘要缺少 `localEditOriginalUrl`/`localEditMaskUrl` 的问题。
- **封死伪蒙版降级整图重画漏洞**：`createCanvasImageTask` 遇到蓝标前缀或 `feature === "局部编辑"` 时统一锁定局部编辑流程并校正任务 `feature`，缺有效 `maskStorageKey` 直接报错，不再退化为普通整图重画（修复线上出现的带蓝标提示词却记为「图片生成」整图重跑的任务）。
- **单图伪局部意图确认拦截（仅人类手动入口）**（`web/src/lib/image-reference-prompt.ts` + `canvas-client-page.tsx`）：新增 `hasStrongLocalEditIntent` 识别「只/仅改某处、将X改为Y + 其他不要动、严禁整图重绘」等强局部保护意图（排除全图意图、否定句、疑问句与多图候选场景）；仅通过提示词面板手动点生成（`confirmPartialEdit: true`）且只有一个候选源图时弹确认框，主按钮「去涂选局部区域」自动打开该源图涂选弹窗并预填提示词，次按钮「仍要整图生成」继续原流程；**AI 助手 `generate_image`/`edit_image` 工具、`run_canvas_flow` 自动流水线、批量草稿确认、重试与局部编辑节点均不弹窗不阻塞**；助手工具 `edit_image_region` 描述已补充引导局部保护需求优先调用它。规则用 riley 线上数据回放可命中多数非蒙版整图重画（多图参考由候选数过滤不弹）。
- 测试：新增 `web/src/lib/image-reference-prompt.test.ts`（bun 2/2 通过）、`handler/canvas_task_multipart_test.go` 的 `TestNativeMaskMultipartPassthroughAndFallback` 与 `router/imagemedia/image_test.go` 子测试 `native mask 400 fallback`（真实 HTTP 任务入口 + 假上游集成测试：首次带原生 `mask` 返回 400 后，后端自动重试恰好 2 次，第 2 次不带 `mask`、`image` 精确替换为蓝标兜底图、`prompt` 换回蓝标提示词、`_canvas_*` 零泄漏，最终结果仍经 `Composite` 且选区外像素与原图逐像素一致）。`go test ./handler`、`go test ./router/imagemedia` 全包、`canvas-visual-prompt.test.ts`（34 个）均通过。

### 待验证

- Go 测试已执行通过：`go test ./handler` 全包通过（含新增 `TestNativeMaskMultipartPassthroughAndFallback` 与既有局部编辑用例）。
- 在共享开发环境用固定测试账号打开原画布项目，分别用支持原生 mask 的渠道与不支持 mask 的中转渠道各做一笔局部编辑：核对上游请求体 `image` 无蓝膜且带 `mask`、结果面板 LED 数字在选区外 100% 不变；模拟上游 400 拒绝 mask 时任务自动回退成功不失败。后台任务详情核对 `localEditOriginalUrl`/`localEditMaskUrl` 可打开。
- 在画布普通图片节点输入「将面板 107 改成 105，其他不要改动」点击生成，确认弹出引导框且点「去涂选局部区域」能带提示词打开涂选弹窗；多图合成或点「仍要整图生成」按原流程执行。

## 发布前评审修复

### 本轮变更

- **跨标签页登录同步**（`web/src/services/api/auth-expired.ts`、`web/src/stores/use-user-store.ts`）：另一标签页拿到新 token 时，同时读取用户缓存并调用 `setSession(saved, cached)`，避免只换 token 导致旧账号缓存配新身份；缺少用户缓存时清空会话并广播失效。`auth-expired.test.ts` 补跨账号同步与缺少用户缓存用例。
- **异步生图任务失败不换渠道**（`handler/apimart_image.go`）：新增 `asyncImageTaskFailed`，上游已受理但任务失败（如审核拒图）时标记 `localFailed`，不再因 502 被误判为渠道故障而切换备用渠道；余额/负载类故障仍可切换。补 `handler/apimart_image_test.go`。
- **JWT 密钥原子写入**（`config/config.go`）：`.jwt-secret` 先写临时文件再硬链接到目标，多实例并发时复用已有密钥；读取时校验 32 字节密钥格式，残缺文件会被替换。`config_test.go` 补残缺密钥恢复用例。
- **规划 JSON 容错**（`canvas-agent-skills.ts`）：`parseDesignerPlanJson` 遍历所有 `{` 起点提取完整 JSON，前置文字含花括号时也能解析；`canvas-visual-prompt.test.ts` 补用例。
- **Codex 外部 MCP 边界**（`canvas-assistant-panel.tsx`）：外部 MCP 调用没有面板会话引用，来源只取调用方显式传入的 `sourceNodeIds`，注释说明不套用会话白名单。
- 文档：`pending-test.md` 侧栏展开缺口已标注修复；`CHANGELOG.md` 补侧栏修复与本次评审修复归纳。

### 待验证

- 待共享开发环境/可构建环境复测：`go test ./config ./handler`、`bun test src/services/api/auth-expired.test.ts src/app/(user)/canvas/utils/canvas-visual-prompt.test.ts src/app/(user)/canvas/utils/canvas-agent-resilience.test.ts`；跨标签页换账号同步、异步任务失败不切换、侧栏展开与提示词优化弹窗等页面级验证。

## Skill 模式与 AI 设计师模式分离

### 本轮变更

- **规划容错**（`canvas-agent-skills.ts`）：`parseDesignerPlan` 过滤 `skills` 中不属于内置能力的项（用户 Skill 名不再导致整份计划无效）；规划提示词明确「用户已选择的 Skill 不在 skills 字段填写」。
- **Skill 协议适配**（`canvas-agent-tools.ts`、`canvas-agent-skills.ts`、`canvas-agent-runtime.ts`）：Skill 模式按 Skill 定义的 `agent-ask` 代码块原样解析成选项卡（支持 `hint`、选项 `label/description`、自由输入），不再依赖模型改写成 `present_choices` 或自行合并题目；新增当前项目工具名映射与 Skill ID 适配提示；Skill 模式隐藏 `present_choices`，开放画布/图片工具（排除视频/音频与删除类工具），规划为 `clarify`/`reviewSkill` 时转交 Skill 流程并保留 `sourceNodeIds` 作为本轮引用，不再用默认设计师流程覆盖 Skill 的提问/确认节奏；进入 Skill 先检查选中图/引用图、画布生图设置与用户已给信息，已有的原图、比例、用途、张数直接写进方案，不再发对应卡片。
- **用户 Skill 附属文件**（`canvas-assistant-panel.tsx`、`canvas-agent-runtime.ts`、`use-codex-agent.ts`、`repository/agent_skill.go`、`service/agent_skill.go`、`admin/skills/page.tsx`）：`read_skill_file` 支持读取当前激活的用户 Skill 文件；用户技能列表补齐 `hasFiles`；Skill 附属文件大小上限提高到 50000 字（后台编辑器同步）；zip 导入优先使用 frontmatter 的 `name`，修复 GBK 目录名导致的乱码显示。
- **选项卡 UI**（`canvas-assistant-panel.tsx`、`types.ts`）：渲染题干下的 `hint` 与选项描述，增加「输入自己的答案」；含选项卡的助手消息改为全宽，卡片占满面板宽度。
- 单测：更新 `canvas-visual-prompt.test.ts` 中未知 `skills` 的断言（改为过滤后保留合法项），并补 `parseAgentAskQuestions` 解析 hint/对象选项/多块用例；`canvas-visual-prompt.test.ts` 与 `canvas-agent-resilience.test.ts` 共 40 项通过。

### E2E 结果（共享开发环境，admin，`codex-auto-review`，API 模式，自动生成关闭；以下四项均在新增上下文跳过规则后复测）

- **电商场景技能**：无额外信息时首轮弹 3 题（产品位/用途/张数，带 hint/描述）→ 4 题（机位/焦距/产品位/地面）→ 4 题（色调/时段/风格/人物）→ 方案与完整提示词 + 确认卡 → 费用确认卡；选「先建节点不出图」后创建 1 个待确认图片节点（标题「印度风格电商客厅场景 · 现代简约 · 1:1」，带完整提示词），未提交生成。全程规划有效，未再出现「未返回有效计划」切换模型或 429。用户消息已带「1:1 主图，先出 1 张」时，跳过阶段 0 的用途/比例/张数卡，直接弹阶段 1 的 4 题（机位/焦距/产品位/地面）。
- **图标设计技能**：选中 Skill 后弹 1 题（用途，带 hint/描述），未直接出图。
- **提取场景技能**：上传并选中场景图后，输出阶段 1 拆解表、阶段 2 改造方案和「用哪个模型出图」选项卡；模型请求带参考图（imageParts=1）；用户 Skill 的 references 接口读取成功。
- **H3 视频提示词技能**：不弹卡，按「素材与模式 / 提示词正文代码块 / 建议」四段格式输出。
- **不选 Skill**：AI 设计师模式正常，工具列表含 `present_choices`，直接调用 `generate_image` 建待确认草稿，不弹 Skill 问卷。
- **后端重建**：`go build` 生成新后端并重启；用户技能列表 `hasFiles` 对电商/图标/提取为 true、H3 为 false；`提取场景技能` 已用完整压缩包重新导入（`references/prompt-templates.md` 21643 字），接口可完整读取。

### 待验证 / 缺口

- 本机 Codex 模式未完成验收：本地 `canvas-agent` 服务可启动，简单文本回合可通；带工具调用的 Skill 回合连接中断，连接页出现 React「Maximum update depth exceeded」。API 模式已完整验证；Codex 模式需在可稳定运行的本地 Codex 环境复测。

## 新对话不再自动选用画布旧图作为图片来源

### 本轮变更

- **规划来源白名单**（`canvas-agent-skills.ts`、`canvas-agent-runtime.ts`）：`planCanvasTurn` 新增 `allowedSourceIds`，规划前由侧栏按「本轮引用 + 同一会话历史引用/成品 + `agentState.referenceNodeIds/approvedNodeIds` + 未被移除的当前选中 + `canvasCornerImage` 唯一解析的画布方位」计算允许来源（`designerAllowedSourceIds` 纯函数）；规划结果里的 `sourceNodeIds` 若包含白名单外的画布节点，会带反馈重规划一次，仍不合法则转为 `clarify` 追问，不执行任何画布操作；第二次请求报错并切换备用模型时继续用备用模型重试。规划输入中的 `selectedNodeIds` 也同步过滤掉已移除/已取消的节点。
- **工具执行层来源校验**（`canvas-agent-tools.ts` 的 `designerToolSourceError`、`canvas-assistant-panel.tsx` 的 `executeAction`）：图片/视频/音频工具传入的 `sourceNodeIds`/`nodeId` 不在允许集合时返回 `source_not_referenced`，不创建节点或连线；覆盖 API 模式的 media 任务与 Codex 模式。本轮新建节点的 ID 会加入允许集合，同一轮后续裁剪/编辑仍可用；规划中 `@方位` 解析出的节点也会补入允许集合。
- **规划提示词**（`canvas-agent-skills.ts`）：明确 `sourceNodeIds` 只能取本轮 `references`、同一对话此前引用或最近 `outputs` 中明确承接的 ID、或画布方位占位；新对话没有上文，不承接旧对话和画布上未引用的旧图，独立生成必须填 `[]`。
- **新对话/切换会话清理引用状态**（`canvas-assistant-panel.tsx`）：点击「新对话」清空输入框文字、已附引用 `composerReferenceIds`、`removedReferenceIds`、`dismissedReferences` 和已选 Skill；在历史记录中切换会话或删除当前会话时只清引用/Skill/已移除状态，保留输入框里已输入的文字。
- 单测：`canvas-visual-prompt.test.ts` 补规划来源白名单、`designerAllowedSourceIds` 与 `designerToolSourceError` 用例；`canvas-agent-resilience.test.ts` 补误选旧图带反馈重规划、两次仍不合法转追问、以及来源被拒后第二次报错切备用模型继续规划用例。两文件 39 项全过。

### 线上回放与待验证项

- 线上 AI 日志只读回放（2026-12-27 17:45Z ~ 2026-12-29 11:03Z，`192.168.1.4:2325` 管理端 `/api/admin/ai-logs`）：共 48 条规划请求，36 条返回有效 JSON 计划。按新规则回放，6/36 的计划含本轮引用/选中/同会话承接之外的画布节点来源；其中 2 条为本次用户反馈案例（`luomingming`，新会话 `recent/references/selectedNodeIds` 均为空，规划仍从 `nodes` 选取旧图 `image-1798539144590-zdemw`，随后被 `implicitIds` 自动附进 references 并执行 `edit_image` 连到旧图），2 条为管理端“画布右上角/左下角那张图”角落测试（模型直接返回节点 ID 而非 `@右上/@左下`，用 `canvasCornerImage` 放行后不误拦），另 2 条分别为选中节点与计划来源不一致、以及 task=media 流程节点来源。扣除画布方位放行后，新规则会拦截 4/36（11.1%）有效规划，本次反馈案例在覆盖范围内。回放日志见 `.ego-tmp/agent-old-image-1229/`。
- 待共享开发环境复测：新对话直接发送「生成一张电商场景图，要求印度风格」不附引用时，不再连接画布旧图（应独立生成或追问）；选中节点/引用 chip 正常作为来源；「画布右上角那张图」角落指代仍可用；切换历史会话和新对话后输入框不再保留上一对话的引用小图。

## AI 设计师规划 JSON 容错与备用模型过滤

### 本轮变更

- `parseDesignerPlan`（`canvas-agent-skills.ts`）：剥离尾部 `</br>` 等 HTML 标签，并在整段解析失败时提取首个完整 JSON 对象后再执行原有字段校验，避免模型输出合法 JSON 但附带尾部标签时误判「未返回有效计划」并切换主模型。
- `isAudioModelName`（`use-config-store.ts`）：把 `realtime` 归入音频模型，使自动挑选的助手备用模型不再选中 `gpt-4o-realtime-preview` 这类不支持文本对话的模型。
- 单测：`canvas-visual-prompt.test.ts` 补尾部 `</br>`/夹杂文字容错与 realtime 备用排除用例；相关 2 个测试文件 34 项全过。

### E2E 与线上回放结果

- 共享开发环境 `http://127.0.0.1:2325`、`admin`、持久渠道 `walker-100`（`codex-auto-review`）：真实对话 12.15s 仅文字回复成功；故障注入复测「尾部 `</br>` 合法规划」请求序列 `codex-auto-review → codex-auto-review` 无切换提示；注入空 `content` + `reasoning_content` 后显示 `codex-auto-review 未返回有效计划，已切换至 gpt-5.2` 且备用模型接管成功；退出重登后项目直链 `http://127.0.0.1:2325/canvas/ProdE2EWK1229Loading01` 对话与节点仍在。证据 `.ego-tmp/agent-plan-e2e-1229/final-relogin.png`。
- 线上 AI 日志只读回放 3390 条：规划轮 44 条，当前规则 32 通过 / 12 失败；容错可挽回 1 条（`deepseek-v4.1-flash` 合法 JSON 尾部多 `</br>`，即用户反馈案例），其余 11 条为 HTTP 400/403/429 或字段非法，不由本次修复覆盖。
- 侧栏展开动画停在 `width: 0px` 的缺口已修复（`canvas-assistant-panel.tsx` 去掉 `motion.div` 的 `initial.width: 0`，展开宽度由 `animate` 立即生效，opacity 仍走 500ms 过渡；顶部 Agent 入口在面板展开时本就隐藏、由面板内收起按钮收起）。共享开发环境实测：展开后侧栏与发送按钮均在视口内，正常收起与 500ms 动画窗口内快速重开均通过。

## 提示词优化关闭深度思考、防假死出口与后台默认模型分组布局

### 本轮变更

- **提示词优化固定关闭深度思考**（`web/src/services/api/image.ts`）：`requestImageQuestion` 新增可选参数 `options?: { disableThinking?: boolean }`。开启时在 OpenAI 兼容 `/chat/completions` 请求体中带 `thinking: { type: "disabled" }`（Gemini 分支不受影响）；若上游返回 HTTP 400 且报文包含 `thinking`（不识别该参数），自动去掉该参数重试一次。其他调用方未传该选项，请求体保持不变。测试补充：新增 `web/src/services/api/image-request-question.test.ts` 覆盖开启时带参、400 参数错误自动去参重试成功、非 thinking 类 400 不重试、未传选项不带参不重试四类断言。
- **优化弹窗防假死反馈与跳过出口**（`canvas-prompt-confirm.tsx`）：
  - 请求带 `{ disableThinking: true }`，`onDelta` 收到首段正文后状态文案从「AI 正在理解画面与意图」切换为「已收到模型回复，正在生成优化稿」，全程显示「已等待 Xs」秒表；等待满 15 秒追加「模型响应较慢，可继续等待，或直接跳过优化用原文生成」提示。
  - loading 与失败区域均提供「跳过优化直接生成」按钮：中断当前请求并直接把原始提示词（及当前局部修改勾选状态）交给 `onConfirm` 生成，无需在慢渠道上反复重试。
  - 自动优化改为仅在 `open` 为 true 时触发，去掉原先 `open=false` 挂载后 650ms 的后台静默预取，避免预取请求抢占渠道并发或让打开的弹窗继承已开始很久的旧请求。
- **后台「默认模型」分组布局**（`admin/settings/page.tsx`）：原先平铺的 10 个下拉项改为四个带说明的分组——「生成类默认模型」（图片/视频/音频/拆图层）、「文本对话基础模型」（文本对话模型 + 标注为旧配置项的通用兜底）、「输入框『提示词优化』」（提示词优化模型 + 原「识图模型」改名为「优化时可看图模型（多选）」）、「侧栏『AI 设计师』Agent」（主模型 + 备用模型）；每项下方用 `extra` 直接写明控制位置和留空行为，不只藏在 tooltip 里。字段 name 与保存结构完全未变。

### 待人工/E2E 验证项

- 本机按 AGENTS 规则未执行前端构建与浏览器 E2E（工作区混有其他会话未提交改动），待部署或共享环境复测。
- 用 `deepseek-v4.1-flash`（Opencode）与 DeepSeek 官 key `deepseek-flash` 分别作为「提示词优化」模型实测：请求体含 `thinking: { type: "disabled" }` 且不再返回长篇 `reasoning_content`，弹窗在几秒内出优化稿；确认优化质量（改字、换色、追问选项、局部修改 maskEdit）无明显退化。
- 选一个不识别 `thinking` 参数的 OpenAI 兼容模型（或模拟返回 400 含 thinking 字样）验证自动去掉参数重试一次成功；选名称含 `gpt-` 等模型确认不误发非兼容请求导致直接报错。
- 弹窗 loading 时观察秒表走动、收到正文后文案切换；点击「跳过优化直接生成」确认当前请求被 abort、节点直接用原文发起生图/视频任务；失败后点「跳过优化直接生成」同样生效。
- 在图片节点输入框打字停顿 1 秒以上但未打开弹窗，确认后台不再静默产生「创作提示词编辑」的 AI 调用日志；打开弹窗后正常发起一次请求，追问/再润色/重试功能正常。
- 后台「系统设置 → 默认模型」新布局在浅色/深色主题下分组与说明清晰可读；重新保存后 `defaultModel`、`defaultTextModel`、`defaultPromptModel`、`visionModels`、`defaultAgentModel` 等字段值与改前一致，无错位或丢失。

## 登录态失效反馈与 JWT 密钥跨重启复用

### 跨标签页与刷新回归

- 登录和注册共用会话检查。加载状态只写入内存。用户缓存与登录记录中的用户 ID 一致时才用于首屏。双标签实测延迟旧登录响应，切换到 `admin` 后放行，两页均保留新账号。无效登录回调返回访客时提示失效并保留已有账号。
- 切换账号后，旧请求写回前同时核对内存和本地会话。共享开发环境用 Ego Lite 延迟 `admin` 的真实响应，第二个标签页登录 `e2e_sel_test` 后放行旧响应，两页的账号、缓存与服务端身份一致。单测另覆盖旧请求返回访客或网络失败。
- 使用无效测试会话刷新，单独收到 `/api/auth/me` 的访客响应，以及访客响应与业务 401 同时到达时，均只提示一次。重新登录后自动返回原画布，服务端有 31 个节点、5 个会话和 74 条消息，页面可见作品和历史。脱敏截图与数据在 `.ego-tmp/session-review-1230/`。

### 本轮变更

- **默认 JWT 密钥跨重启复用**（`config/config.go`）：未显式设置非默认 `JWT_SECRET` 时，首次启动生成的随机密钥会写入数据库同目录的 `.jwt-secret`（权限 `0600`，默认 SQLite 路径即 `data/.jwt-secret`，Docker 挂载数据卷时随卷持久化），后续启动优先读取复用，不再每次重启全员掉线；显式配置了非默认 `JWT_SECRET` 时仍以环境变量为准；密钥文件写入失败（如只读文件系统）退化为当前进程内有效，不阻塞启动。`.gitignore` 增加 `.jwt-secret`，`config/config_test.go` 补充复用与显式配置优先级用例。
- **统一 401 会话失效处理**（新增 `web/src/services/api/auth-expired.ts`，由 `client-root-init.tsx` 挂载）：对发往本站同源 `/api/` 接口（排除 `/api/auth/`）且携带当前 Bearer token 的 HTTP 401（覆盖全局 `fetch` 包装与 axios 默认实例拦截器）统一认定为登录态失效，同步 `clearSession()` 清理本地假登录态并广播提示事件。带旧 token 的迟到 401 不清新 token；另一标签页已写入新 token 时改为同步新 token；第三方渠道直连、WebDAV、对象存储等外部 401 不触发退出登录。
- **失效后页面反馈闭环**：清会话触发 `use-canvas-store` 的 `switchAccount` 取消全部保存定时器并释放旧会话，画布保存不再继续「云端保存失败，正在自动重试」；`(user)/layout.tsx` 全局守卫自动跳转 `/login?redirect=当前路径`，`ClientRootInit` 弹出「登录状态已失效，请重新登录」；重新登录后自动跳回原页面，本地 localforage 中未同步的画布草稿自动重新上云（冲突时另存为冲突草稿）。
- 测试补充：`web/src/services/api/auth-expired.test.ts` 覆盖当前 token 401 清会话去重、第三方/登录接口/迟到旧 token 401 不清会话、跨标签页新 token 同步、`fetch` 包装链路，已执行 `bun test src/services/api/auth-expired.test.ts`（4 pass）。未执行完整构建、浏览器 E2E 或 Go 测试（本机 PATH 无 go），相关验收仍待进行。

### 待人工/E2E 验证项

- 不显式设置 `JWT_SECRET` 启动后端，用固定账号登录后重启后端进程/容器，确认无需重新登录，画布保存与提示词优化均正常；确认 `data/.jwt-secret`（或数据库同目录 `.jwt-secret`）已生成且内容非空。
- 显式设置自定义 `JWT_SECRET` 启动后端，确认登录态使用该密钥签发；改回未设置状态时生成新的本地密钥文件。
- 模拟当前会话 token 被后端拒绝（如改密钥重启模拟旧会话失效、禁用测试账号或篡改 localStorage 中的 token 后触发任意后端请求），确认：不再长时间停留在「显示用户名但保存自动重试 / 提示词优化弹未登录错误重试」的状态，而是提示「登录状态已失效，请重新登录」并跳转登录页；重新登录后回到原画布，未同步修改恢复并保存成功。
- 配置错误的直连第三方模型 API Key 触发渠道侧 401，确认只提示渠道请求失败，不会被退出系统登录；在另一个标签页重新登录后再让旧标签页发出旧 token 请求，确认不会把新 token 清掉。

## 生图任务内自动切换备用渠道与 loading 提示

- 隔离集成测试 `TestImageArchive/async_image_rejection_stays_on_primary` 模拟 APIMart 接单后审核拒图。主渠道提交 1 次、轮询 1 次，备用渠道调用 0 次。原任务返回审核错误，切换提示为空。生产真实样本待核对。

### 本轮变更

- 服务端 `/canvas/image-tasks` 生图/改图任务（画布、工作台、侧栏草稿确认等统一任务链路）在原渠道失败且属于明确渠道故障时，不再直接落失败，而是在**同一个任务 ID** 内自动切换一个兼容备用渠道继续生成：**同一任务最多切换 1 次（共试 2 个渠道）**。
- **可自动切换的故障**：HTTP 429、408、5xx（如 502/503），以及 HTTP 400 或 HTTP 200 响应体中的 `excessive system load` / `insufficient credits`。用户输入类问题（413、`generate failed`、审核拒图、普通 4xx）不切换。
- **保守不切的错误**：已发出请求后的超时、传输中断/断流（`err != nil` / `transferErr`）不在任务内自动换渠道，避免上游已出图扣费后换渠道产生第二笔供应商成本；这类任务仍按原逻辑直接失败。直连代理 `/api/v1/images/*`、用户自建渠道、参数转换渠道沿用原边界，不走这套切换。
- **渠道健康度与计费**：每次尝试结束立即结算 `ImageChannelAttempt.Finish`（不再整任务只 defer 一次），失败尝试的平台算力点先按现有钩子退回，下一渠道按原逻辑重新计费（成功时用户净扣一次）；任务 `channelId/channelName`、成本字段、`billing` 同步更新为实际成功渠道。局部编辑仍走原有蒙版合成。
- **loading 明示原因**：新增任务字段 `progress_note`（`model`/`AutoMigrate`/`UpdateCanvasImageTask`/单查/批量查询/响应 `progressNote` 全链路）。切换期间文案为：`原渠道「A」繁忙或故障，已切换至「B」继续生成，耗时可能稍长`；完成或失败后清空。画布图片节点 loading、工作台 `/image` 主图 loading 和待生成卡片均展示该说明（画布节点颜色取自画布主题）。
- 传输失败识别：`canvasTaskRecorder` 记录 `transportFailed`（覆盖 `client.Do` 超时/连接失败返回 HTTP 502 包装体但 `transferErr` 为空的情况，以及响应体断流）与 `localFailed`（代理本地 `Fail` 的 HTTP 200 `code:1`，不当上游包装错误处理）；每次尝试开始前清空旧的退款闭包和 charged 标记。上游预估成本提取为 `service.EstimateImageUpstreamCost` 供创建与切换共用。
- 测试补充：`service` 新增 `TestShouldSwitchImageChannel`（429/503/408/负载/余额可切，413/generate failed/传输失败不可切，含 502 包装超时报文）；`router/imagemedia` 更新原 `image channel failover` 预期（i=1..3 的 413 仍失败在原渠道，i=4..6 的 503/400 负载/200 余额在同任务内切到备用渠道成功，i=7 由原渠道冷却直接路由备用渠道），新增 `in-task image failover loading note` 用慢备用渠道验证切换中同任务 ID、单查与批量接口均返回提示、备用渠道成本入账及完成后提示清空，并用 `Channel.Timeout=1` 秒 + 上游 2 秒响应验证真实超时留在原渠道失败、备用渠道 0 调用。按 `AGENTS.md` 本轮未执行构建或测试，本机无 Go 工具链，交由 CI/用户构建验证。

### 待生产/共享环境验证

- 部署后确认 `canvas_image_tasks` 自动新增 `progress_note` 列；主渠道在冷却时新任务仍走原有创建前路由（无感落到可用渠道），运行中主渠道返回 503/429/负载/余额时同一任务自动切到备用渠道完成，失败尝试与成功尝试的平台扣费净额为 1 次成功任务费用。
- 在备用渠道响应较慢期间观察画布节点与 `/image` 工作台 loading，能看到「原渠道…已切换至…继续生成，耗时可能稍长」，且不会弹「已切换」消息打扰；任务完成后文案消失，后台记录的最终渠道与上游成本属于备用渠道。
- 验证超时/断流任务不自动切、不出现重复上游生成；用户自建渠道与参数转换渠道不参与切换。

## 账户菜单统一收纳主题切换与算力点

### 本轮变更

- `web/src/components/layout/user-status-actions.tsx`：登录后所有页面（画布、工作台、首页、其他二级页面、管理后台）顶部/右上角只保留头像，主题切换与算力点余额统一收进头像下拉菜单；未登录时仍单独显示主题切换按钮。

### 待人工/E2E 验证项

- 登录后分别打开画布编辑器、3D 建模、素材库、创作工作流、首页和管理后台，右上角不再单独出现月亮/太阳图标和算力点数字，点击头像下拉可看到「算力点余额」和主题切换项，切换主题正常。
- 未登录访问首页仍显示主题切换图标，无头像下拉。

## 局部编辑原图与蒙版强制服务端留档与可审计

### 本轮变更

- `web/src/services/image-storage.ts`：`uploadImage` 的 `UploadImageOptions` 新增 `requireServer`；为 true 时若未拿到服务端上传结果，直接抛出「服务端图片存储未就绪，请检查登录状态或稍后重试」，不再静默回退到浏览器本地 IndexedDB。
- `web/src/app/(user)/canvas/utils/canvas-image-data.ts`：`storeMaskReference` 上传原图 PNG 与蒙版 PNG 均传 `requireServer: true`，保证局部编辑和助手 `edit_image_region` 产生的 `storageKey`、`maskStorageKey` 都是服务端 `server:` 键（跨设备/清缓存后重试仍能找回原图与选区）。
- `web/src/services/api/image.ts` + `handler/canvas_task.go`：提交局部编辑任务时额外携带 `_canvas_edit_original_key` / `_canvas_edit_mask_key`（JSON 分支为顶层 `editOriginalKey`/`editMaskKey`）。后端沿用 `_canvas_` 剥离逻辑，不发给上游模型渠道；`CreateCanvasImageTask` 校验选区后将原图与蒙版的可下载地址写入任务 `request_body` JSON 的 `localEditOriginalUrl`、`localEditMaskUrl`（`/api/files/<id>/content`；`server:webdav:` 直连键或非 `server:` 键忽略）。不新增表字段、不在后端重复上传大图。
- 已补 `handler/canvas_task_multipart_test.go` 单测覆盖：内部原图/蒙版及 storageKey 字段不进入上游请求体、任务摘要正确写入原图与蒙版 URL 且保留原摘要字段、非服务端文件键/`server:webdav:` 键/畸形键忽略并清除客户端预置的同名 URL 字段（本机未安装 Go 工具链，未执行 go test，由 CI 构建测试）。

### 待人工/E2E 验证项

- 画布「局部编辑」弹窗涂选提交成功后，后台图片任务详情的 `requestBody` JSON 中包含非空 `localEditOriginalUrl` 与 `localEditMaskUrl`，浏览器打开能分别看到当次干净原图与黑/透明蒙版，且上游渠道请求 FormData 不含 `_canvas_original`、`_canvas_mask`、`_canvas_edit_original_key`、`_canvas_edit_mask_key`。
- 助手 `edit_image_region` 局部编辑同样生成上述两个摘要 URL。
- 局部编辑提交后画布节点 `metadata.references` 与 `maskStorageKey` 为 `server:` 开头；换浏览器或刷新重登后重试该局部编辑能正常找回原图与选区。
- 模拟服务端存储未就绪时，局部编辑弹窗提示上传失败、不提交生成任务；助手返回工具失败信息而非静默落本地存储。

## AI 设计师待生成提示词侧栏确认卡片

### 本轮变更

- 关闭「自动生成图片/视频/音频」（`autoGenerateMedia=false`）时，AI 设计师创建待生成图片节点后，不再只在侧栏显示「定位节点」链接引导去图片下方编辑框确认，而是直接在对应助手回复下方的会话流里渲染「待生成图片」卡片（`canvas-assistant-panel.tsx` 的 `AssistantDraftImageCard`）。
- 卡片直接展示完整提示词（局部编辑草稿自动去掉内部蒙版前缀）、上游参考图缩略图（点击定位参考图）和状态；提供「编辑」（就地多行编辑，可取消）和「确认生图」（编辑态为「保存并生图」），保存同步写回节点 `metadata.prompt`，提交走页面现有 `handleGenerateNode` 链路，不再弹节点下方编辑框或二次 AI 提示词优化确认弹窗。
- 提交后卡片随节点状态变为「生成中…」；节点产出成图后卡片自动收起（沿用消息底部「定位结果」定位）；失败且无图时卡片显示错误信息并提供「重新生成」。
- 助手回复文案改为「提示词已准备好，可在下方卡片核对或编辑后点击「确认生图」。」；消息 `outputNodeIds` 不再仅限 `plan.task === "image"` 时写入，任何工具批次产出的图片节点都会挂到该条助手消息上（侧栏输入框上方的「图片待生成，定位节点」小链接保留作辅助定位）。
- 卡片确认按钮加了同步 `submittingRef` 锁 + React `submitting` 状态双保险，防止同帧连点重复调用 `handleGenerateNode` 创建多笔任务。

### 本地共享环境真实 E2E 与幂等实测（已通过）

- **环境**：固定入口 `http://127.0.0.1:2325`（Next dev 代理至本机 8080 共享后端，共用共享库 `data/infinite-canvas.db`）；固定账号 `admin` 通过 `/login` 表单真实登录；关闭「自动生成图片/视频/音频」（设置弹窗 `role=switch` 实测 `aria-checked="false"`）；持久渠道 `walker-100`，文本模型 `codex-auto-review`、图片模型 `gpt-image-1.5`（任务记录与渠道核对一致），`modelCosts` 为空、积分流水全程 0。
- **验收画布**：`AgentDraftCardE2E1228`（ID `8jSI8AwzDKImtSLNU7ADa`，保留未删）。证据与截图在 `.ego-tmp/draft-card-e2e/`（`04-scenario1-card-ready.png`、`07-settings-switch-verified.png`、`08-scenario2-card-with-ref.png`、`09-scenario2-generated.png`、`17-final-focused-node4.png`、`18-final-node3-region.png`、`final-summary.json` 等）。
- **场景 1（文生图草稿 + 连点幂等）**：助手回复下方直接出现带完整提示词的卡片（状态「待确认」，按钮「编辑 / 确认生图」），未弹任何提示词优化确认弹窗；确认前后端该画布图片任务 **0 笔**、图片任务 POST **0 次**。对「确认生图」同帧连点 3 次 + 鼠标再连点 2 次（共 5 次触发），只产生 **1 个**后端任务（ID 唯一），任务 `client_image_task_kILWXsO1UnY7xmpVRl-94` 约 25 秒 `completed`，节点 `success` 出图，卡片自动收起。
- **场景 2（改图草稿 + 参考图缩略图 + 编辑取消 + 保存并生图幂等）**：`edit_image` 草稿卡片正确显示上游参考图缩略图。编辑输入临时文字后点「取消」，卡片与后端节点 `prompt` 均未写入临时文字。再编辑成自定义提示词后同帧连点 4 次「保存并生图」，只发 **1 次**任务请求；后端任务 `prompt` 与节点 `metadata.prompt` **完全一致等于编辑后的文本**（不再带二次优化稿），原参考图节点未被覆盖，来源连线正确，成图后卡片收起。
- **场景 3（局部区域修改 `edit_image_region` 草稿）**：卡片展示文本已自动剥离内部蒙版说明前缀（界面无 `IMAGE_MASK_EDIT_PROMPT_PREFIX` 字样），并带参考图缩略图。点「确认生图」后仅 1 个任务 `feature="局部编辑"`、`/images/edits` 完成（`client_image_task_l3MQaAvkZQ3czXw9pDgzs`），成图选区中心柠檬黄、区域外粉色杯身保持不变，节点 `success`，卡片收起。
- **固定账号退出重登 + 直链 + 重登后继续生成**：
  - 经「账户菜单 → 退出登录」退出后重新走 `/login` 表单登录 `admin`，用直链 `http://127.0.0.1:2325/canvas/8jSI8AwzDKImtSLNU7ADa` 打开：当时 3 张成图节点全部 `success` 且 `<img>` 真实解码完成、3 条连线、1 个会话消息完整，后端任务仍 3 笔无新增。
  - 重登后在该画布继续对话生成第 4 张图（粉色马克杯加木杯垫），卡片「编辑」追加要求后点「保存并生图」，再刷新页面回读：最终 **4 个图片节点全部 `success` 且有图、3 条来源连线、14 条会话消息、后端恰好 4 个唯一任务且全部 `completed`**、积分流水 0，卡片均正常收起。
- **E2E 过程中顺带修复的问题**：最初把 `handleGenerateDraftNode` 插在了 `handleGenerateNode` 声明之前导致画布 TDZ 白屏，已移到 `handleGenerateNode` 之后并实测画布正常加载。
- **多张草稿同时待确认 + 倒序逐张确认**（验收画布 `AgentDraftMultiLightE2E`，ID `GhU9co5qmBtGsuft3rtsQ`，保留未删）：连续两轮分别让 AI 建苹果和绿色花瓶两个草稿，两张卡片同时处于「待确认」、后端任务 0 笔。先点第 2 张花瓶的「确认生图」：花瓶卡变为「生成中…」且按钮禁用，苹果卡保持「待确认」且按钮仍可点、不消失；花瓶出图收起后只剩苹果卡，后端仅 1 笔 `completed` 任务。随后在苹果卡上追加提示词点「保存并生图」，出图后回读：项目后端恰好 2 个唯一任务且全部 `completed`，两笔任务的 `nodeId` 与各自提示词一一对应（花瓶任务不含苹果叶子补充、苹果任务含追加的「深绿色小叶子」），两个节点全部 `success`，卡片全部收起。
- **浅色主题视觉走查**：在苹果卡待确认和编辑状态下经「账户菜单 → 切换到浅色主题」实测并截图（`edge/03-light-theme-card-normal.png`、`edge/04-light-theme-card-editing.png`）。卡片背景 `rgb(251,250,247)`、边框 `rgb(214,211,202)`、正文与按钮文字 `rgb(41,37,36)`（深灰字配暖白底对比清晰）；编辑态输入框白底 `rgb(255,255,255)` + 深字 + 聚焦描边，底部按钮为「取消 / 保存并生图」，视觉干净无串色。测完已通过菜单切回深色主题。证据目录 `.ego-tmp/draft-card-e2e/edge/`。

### 仍可补测的边角项

- 极端渠道报错下卡片展示错误并重试（当前已在正常链路实测幂等与状态流转，并在代码评审中修复了 `handleGenerateNode` 返回 `{ ok: false }` 时误退出编辑态的问题）。

## 后台识图模型配置

- 后台「系统设置 → 默认模型」新增「识图模型」多选（`visionModels`），保存后写入公开设置；仅保留启用渠道里存在的模型。
- 提示词优化判断模型能否看图时先查该列表，列表未命中的模型仍按原模型名规则判断；勾选 `deepseek-v4.1-flash` 后优化请求会附带图片。
- 需实测：后台勾选 `deepseek-v4.1-flash` 保存，画布图片节点点「优化提示词」请求体含 `image_url` 且返回带画面细节的优化稿；不勾选时仍按原纯文字回退；清空该配置后恢复原行为。

## AI 设计师侧边栏功能演示

### 本轮变更

- 新增 `web/src/app/(user)/canvas/components/canvas-agent-guide-film.js` 与 `canvas-agent-guide.tsx`：围绕生图、沟通与 Prompt 优化的 4 支 SVG 动画短片（快速上手 24 秒 / 沟通改图 21 秒 / 优化 Prompt 21 秒 / 方案与复用 20 秒），不含视频、音频和模型设置内容，也不含连续播放。
- 入口在 AI 设计师面板标题栏「功能演示」按钮和空状态「看功能演示」按钮；弹窗内可切换主题、暂停/重播、点分段跳转、点「去用一下」关闭弹窗。动画颜色跟随浅色/深色主题，遵守系统减少动效设置，示例播放不消耗额度。
- 另在 `output/agent-guide/` 输出 4 个内嵌图片、内嵌浅/深色主题变量、用 SMIL 自动循环播放的独立 SVG（`agent-guide-start/talk/prompt/plan.svg`），每支末尾停顿 2 秒后重播，可直接单独在 Chrome 打开查看；已用无头 Chrome 实时抓帧确认场景与光标会推进。
- 同步修复 `frame()` 只传 3 个参数时 `height="NaN"` 导致选中框不显示的问题。

### 待人工验证

- 打开两个入口都能弹出演示弹窗，4 支短片的画面、字幕和分段跳转正常，浅色/深色主题下文字清晰不遮挡。
- 点「去用一下」关闭弹窗并回到助手输入框；播放演示期间不发任何 AI 请求、不创建节点。

## 后台默认模型补齐画布模型用途

### 本轮变更

- 管理后台「系统设置 → 默认模型」新增 4 个可清空下拉项：**音频**（`defaultAudioModel`）、**提示词优化**（`defaultPromptModel`）、**助手主模型**（`defaultAgentModel`）、**助手备用模型**（`defaultAgentFallbackModel`），下拉按能力过滤并带 `模型 · 渠道名` 标签。
- AI设计师 不再写死 DeepSeek V4.1 优先 / `gpt-6.1-terra` 备用：主模型规划、工具执行、成图看图检查、上下文总结统一用「助手主模型」，留空则跟随用户/默认文本模型；主模型限流或报错时切到「助手备用模型」，留空自动挑其他可用文本模型。指定的助手主模型不可用时提示 `助手主模型 X 当前不可用，已使用 Y`。
- 图片/视频节点下方输入框的「优化提示词」和生图草稿改用「提示词优化」模型，留空跟随「文本」模型；生图/改图本身仍用「图片」模型。
- 音频节点与助手 TTS 配音在用户未自选音频模型时使用「音频」默认值；留空自动识别语音模型。
- 后端校验非空默认值是否在已启用普通渠道内、能力类型匹配（手动 `modelCapabilities` 分类优先于名称识别）且在 `availableModels` 内（非空时），不匹配则清空，留空不自动填入；启用渠道列表为空时保留原值防误清。后台 4 个新下拉与画布可选模型同源过滤。

### 已验证（本地共享库 + 真实持久渠道，测后 4 项默认值均已还原为原空值）

在固定入口 `http://127.0.0.1:2325` 用当前代码的 standalone 生产构建 + 8082 新编译后端（同共享库 `data/infinite-canvas.db`）以 `admin` 实测：

- UI 下拉与持久化：4 个新下拉均出现并带 `模型 · 渠道名` 标签；`音频` 下拉仅列出 `gpt-4o-audio-preview` 等音频模型；`提示词优化` 设为 `gpt-5.4` 保存刷新后保持选中；JSON ↔ 表单来回切换不丢字段。注：模型能力过滤沿用共享 `isTextModelName` 启发式，未在后台手动分类的 `gpt-4o-audio-preview` 也会出现在文本候选中（与后端 `textOptions` 口径一致，非本功能特有问题）。
- 后端校验：非法模型名 `nonexistent-xyz` 及把文本模型 `gpt-5.4` 填进 `defaultAudioModel` 均被后端清空为 `""`，合法 `defaultAgentModel: "gpt-5.4"` 保留；留空保持 `""` 不自动填入；合法 `defaultAudioModel: "gpt-4o-audio-preview"` 可保存。`go test ./service -run "Test.*Default|Test.*Settings"` 通过。
- 提示词优化真实路由（拦截 `fetch` 记录后延迟并取消弹窗，未消耗上游生成额度）：`defaultPromptModel=gpt-5.4` 时点「优化提示词」请求 `/api/v1/chat/completions` 的 `model` 为 `gpt-5.4`；清空 `defaultPromptModel` 后同操作请求模型回退为当前文本模型 `codex-auto-review`。
- 逻辑与单测：`bun test` 相关 2 个测试文件 36 项全过；`canvasDesignerModels`/`canvasPromptModelConfig` 的 8 条断言（留空跟随文本模型、指定主备模型、备用留空自动挑其他模型、不可用提示、提示词模型路由与回退）通过。
- AI设计师 真实对话与主备冷却（共享开发库 + 持久渠道 `walker-100`，测试画布 `sF7k3VYb9-yyhEDUmx-xm`，图片任务总数保持 66 未新增）：
  - `助手主模型` 留空时发纯文字对话：2 次 `/chat/completions` 请求模型均为当前文本模型 `codex-auto-review`（无 DeepSeek），真实回复「测试正常」。
  - 设「助手主模型 = `gpt-5.6`」「助手备用模型 = `gpt-6`」，在浏览器 `fetch` 层仅对主模型 `gpt-5.6` 注入 HTTP 429（不发上游），备用 `gpt-6` 不拦截走真实上游：请求序列为 `gpt-5.6` → `gpt-6`，气泡显示 `gpt-5.6 请求限流，已切换至 gpt-6`，真实回复「备用成功」。
  - 同一会话紧接着关闭 429 注入（此时主模型 `gpt-5.6` 实际健康可用）再发下一轮：3 次请求全部直接打向备用 `gpt-6`、`gpt-5.6` 0 次请求，气泡显示 `主模型暂时不可用，使用 gpt-6` 并真实回复「冷却生效」，确认 5 分钟冷却生效。
  - 渠道备注：`walker-100` 是 ChatGPT Codex 订阅渠道，直连实测 `gpt-5.4`/`gpt-5.3-codex-spark` 被上游拒（提示 Codex 账号不支持该模型），`gpt-5.2` 命中账号池限流，`gpt-5.6`/`gpt-6`/`gpt-6.1-terra` 均返回 200。

### 仍未收口（受限于已配置渠道缺少可用 TTS 端点）

- **音频默认值真实出音频**：已设「音频 = `gpt-4o-audio-preview`」用 `audioModel` 为空的账号在音频节点发真实任务。节点模型框显示 `音频模型：gpt-4o-audio-preview`，`POST /api/v1/canvas/audio-tasks` 请求体 `model` 为 `gpt-4o-audio-preview`（200），后端 AI 日志记录真实上游调用 `path=/audio/speech`、`model=gpt-4o-audio-preview` —— **说明默认值路由已生效到后端上游请求**；但上游返回 `404 page not found`（23ms），任务 `client_audio_task_-E5FMBhnJ4bwq9uLSOwSw` 状态为 `failed`。
  - 原因：当前启用渠道里唯一命中音频识别的模型 `gpt-4o-audio-preview` 是对话式音频模型，`walker-100` 上游没有 `/audio/speech` 端点（同样因名称含 `audio` 被 `isAudioModelName` 识别进音频下拉）。要拿到成音回执，需要在渠道里配一个上游支持 `/audio/speech` 的真实 TTS 模型（如 `tts-1`/`tts-1-hd` 等）并设为「音频」默认后再测一次。测试后 4 项默认模型均已还原为 `""`。

## v1.1.17 生产 E2E 幂等验收（生产 v1.1.17 容器）

- **环境与基线**：生产入口 `http://192.168.1.4:2325`，容器 `ghcr.io/ifengz/infinite-canvas:v1.1.17`；固定账号 `admin` 已有会话。验收前图片任务 2432、AI 日志 2583、算力流水 0；`modelCosts=[]`、账号算力点 0。验收后图片任务 2436（+4 笔：API 文生图重放、API 改图重放、侧栏 Agent 改图、流程停止首节点），算力流水仍 0。
- **保留验收画布**：`ProdE2EIdem1228`（提示词预优化，2 节点 1 连线）、`ProdE2EIdem1228B`（侧栏 Agent，4 节点 3 连线 4 条消息）、`ProdE2EIdem1228C`（连线方向，2 节点 1 连线）。证据在本机 `.ego-tmp/prod-idem-*.json` / `.png`。

### 幂等与重复提交

- **上传与预检重复拒绝**：空文件、伪装 PNG 各重复上传 2 次，均返回“上传内容为空”“图片内容无效或已损坏”。改图预检 9 类各重复 2 轮：空串、损坏 base64、截断 PNG、AVIF、`@图片3` 越界、仅空数组均按预期拒绝；有效 `image_urls` + `images:[]`、`/api/files/...` 相对地址、约 3MB base64 均通过预检后由无效渠道返回“指定模型渠道不可用”（77～405ms）。两轮结果一致，任务 2432、日志 2583、算力流水 0 不变。
- **真实任务同 ID 重放/并发**：
  - 文生图 `client_image_task_prod_idem_1228_gen_1798393277407`（`gpt-image-2.6-sunburst` / `Chatgpt订阅`）：首次 queued；同请求重放、2 个并发同请求均返回同一任务 ID；同 ID 改 prompt 返回 `code:1`“AI 接口请求失败”，不新建任务；任务总数 2432→2433，completed，AI 日志仅新增 1 条 `/images/generations`。
  - 真实改图 `client_image_task_prod_idem_1228_edit_1798393312502`（同一模型/渠道，970KB PNG 参考图 multipart `/images/edits`）：重放与 2 并发均同 ID，任务总数 2433→2434，completed，AI 日志仅新增 1 条 `/images/edits`。
- **后台列表**：`image-tasks` 页 1/2 无重复、无跨页重叠、total 稳定（162.7/273.5ms；pageSize=1 为 11.3～16ms）；`ai-logs` 页 1/2 无重复、total 稳定（约 1.5～1.8s），超大页码返回 0 条且 total 不变。**发现**：生产 `ai-logs?keyword=GENERATIONS` 首次耗时约 64.2s（返回 20/46 条），日志关键词检索仍慢，需后续排查。
- **提示词预优化**：项目 `ProdE2EIdem1228` 输入停顿 1.4s，`/chat/completions` 0 次；点击“优化提示词”恰好 1 次（`gemini-3-flash`，stream，2 张图，请求体标注“图片1（参考图）”“图片2（当前图”），57.8s 返回优化稿；Esc 取消后图片任务仍 2432，0 生成任务。
- **侧栏 Agent**：项目 `ProdE2EIdem1228B` 开启自动生成。第一轮“把选中图片背景换成浅蓝色…”触发 DeepSeek `deepseek-v4.1-flash` 429（月额度用尽）后切换 `gpt-6.1-terra`，Agent 用本地分层排版生成浅蓝背景节点（0 上游任务）；第二轮要求 AI 改水彩画风，面板提示“主模型暂时不可用，使用 gpt-6.1-terra”，页面请求直接从 `gpt-6.1-terra` 起步（冷却生效，未再请求 DeepSeek），提交 1 笔真实任务 `client_image_task_USBOzMbLFFoRtx3V48mCQ`（`gpt-image-2.6` / `Grsai`，completed），回看请求含原图+成图并返回“符合要求…”；任务总数 2434→2435（仅 +1），新增节点 `image-1798393644482-47fpf`「水彩风格相机」及来源连线。刷新后 4 节点、3 连线、4 条消息保留；连续点击 2 次“定位结果”任务仍 2435、节点仍 4 个，无重复任务/节点。
- **连线规则**：项目 `ProdE2EIdem1228` 反向拖线形成循环两次均被拦截（提示“无法连接，会形成循环”），重复同向拖线提示“这两个节点已连接”，连接数保持 1；项目 `ProdE2EIdem1228C` 从 B 左侧端口拖到 A 归一为 A→B，重复拖拽不新增连接（仍 1 条、同 ID）。
- **提示词追问与答案保留**：项目 `ProdE2EIdem1228` 输入“把颜色换成绿色”后点击优化，`gemini-3-flash` 返回追问“请问您想将哪部分换成绿色？”（选项：相机机身 / 镜头外圈），未生成任务；点击“相机机身”后本地将选项合入优化稿并进入“确认提示词”弹窗，不额外发起模型请求；Esc 取消后图片任务仍 2435，未提交生成。未再点“再润色”追加一轮请求。
- **流程停止与进度**：项目 `ProdE2EIdem1228D`（`flow-a → flow-b` 两个待生成图片节点，开启自动生成）要求 `run_canvas_flow` 按连线执行；提交首节点任务 `client_image_task_hTBjlEQf3ndY8WhfJ-WXv`（`gpt-image-2.6` / `Grsai`，queued）后约 0.66s 点击停止，面板显示“正在执行 1/2 · 流程A”→“已停止后续执行。已提交的任务可在节点查看。”；等待任务 completed（22.9s，任务总数 2435→2436）后 `flow-a` 为 success 且有内容，`flow-b` 仍为 idle、无内容，无第二笔任务提交。任务状态观察到 queued→processing 10%→completed 100%、节点 loading→success；单任务未观测到排队序号。首次用自然语言“把这条链按连线依次生成”时规划器把无内容图片节点当引用，回复“请重新选择要使用的素材，原引用已不可用。”，改为明确指定 `run_canvas_flow` 后执行成功。
- **非视觉模型纯文字回退**：临时将 admin 文本模型切到 `deepseek-v4.1-flash`（Opencode），项目 `ProdE2EIdem1228` 点击优化仅发起 1 次纯文字请求：`imageParts=0`、无 `image_url`，系统指令含“你未收到图片，只根据用户原文、保留要求和参考标签润色”，`deepseek-v4.1-flash` 返回 200 并进入“确认提示词”；任务总数 2436 不变。随后恢复 `textModel=gemini-3-flash`、`textChannelId=channel-f5991a3b0650032e` 并回读确认。

### 未覆盖/未观测项

- **算力点相关按用户要求不优化、不纳入生产验收**：直连改图断开退款、显式 0 积分触发预优化、8/9 张价格门槛等均未在生产补测；`AGENTS.md` 已写明“算力点相关不优化，生产不使用”。其中退款逻辑保留 Go 隔离 httptest 覆盖。
- AI 日志坏行与跨日索引缓存：未向生产日志注入坏行；仅 Go 单测覆盖，生产重复分页已验证稳定；`ai-logs?keyword=GENERATIONS` 生产 64.2s 慢查询已记录，工作区另有并行会话改进 `service/ai_log.go`，待下个版本上线复测。

## 画布性能、提示词与改图验收

### 本轮变更

- 图片节点只在云端助手的默认价格明确为 0 积分、上下文有 1～8 张图时预优化。默认价格按后端最终生效的无分辨率配置判断。生图模型或引用变化时废弃旧草稿。纯文字助手按原文和标签优化。覆盖生成及 KIE 拆层按实际附图规则标注底图。
- 侧栏规划、回看和提示词优化各自使用内部指令。排版、画布和媒体操作省去本轮附图读取。主模型故障切换后，同一会话内冷却 5 分钟，按渠道模式、渠道和模型区分。手动连线和助手共用端点校验。
- 直连改图传输中断时执行一次退款。改图预检区分缺省、空数组和有效兄弟字段，识别站内 `/api/files/` 地址，流式解码图片头。AI 日志索引最多保留最新 32 个文件并按追加字节增量更新（半行不入索引，读老文件不挤新缓存）；关键词检索不再逐行重复格式化 JSON/跑正则（本地 8.8MB/195 条实测 2.0s→80ms，对应生产 `keyword=GENERATIONS` 64.2s）。`image-tasks` 最新生产实测已回落到 11.3～16ms，SQL 未改。**剩余未收口**：发版上线后在生产复测 `ai-logs` 普通分页与关键词检索耗时（本地 `go test ./router -run TestAdminUsage` 含关键词检索断言已通过）。
- `ProConfigProvider` 从全局根布局移到后台 `<Layout.Content>` 内部，非后台页面不再静态加载 `@ant-design/pro-components`。**已验证**：生产构建下用户、算力点日志（当前库无数据为空表）、提示词、Skill、素材库 5 个后台页表格均正常渲染，有数据页分页器正常，深浅色切换表格背景 `rgb(37,37,37)` ↔ `rgb(255,255,255)` 正常（筛选项未逐项点测）。
- 3D 页的 `FilmPreview`（`@remotion/player` + `remotion`）由静态引入改为 `next/dynamic` 按需加载。**已验证**：`/3d` 路由本身在 `layout.tsx` 限定仅开发环境管理员可用，因此在 2327 `next dev` 管理员下用本地已有商品图构造 2 镜头草稿实测：无分镜时首屏 0 个 Remotion chunk；有分镜进入静图分镜视图时懒加载出 Remotion 与 `FilmPreview`，时间轴正确渲染 2 个镜头（初始「全片 · 5 秒」、字幕「镜头一」），点「镜头 2，2 至 5 秒」后切为「选段 2–5 秒」且字幕变为「镜头二」，点「播放选段」正常起播无报错（测试前本地原有异常草稿已由 `:damaged` 备份恢复，临时 2327 dev 已关闭）。

### 共享开发环境

固定入口为 `http://127.0.0.1:2325`，使用开发账号 `admin` 登录。历史图片的浏览器缓存按来源隔离。以下项目和证据保留在本机。

- 原画布 `/canvas/ZVaX6sZviz-pGJEKRSxCK`。重登后读到 30 个节点、4 个会话、72 条消息。上轮蓝底换浅绿的图片由 460×460 变为 1254×1254，尺寸保真仍待确认。
- 在原会话把浅绿色背景改成淡杏色，保留相机和圆环。渠道 `walker-100` 调用 `gpt-6.1-terra` 三次和 `gpt-image-1.5` 改图一次。任务 `client_image_task_rxoxNnrRfIWO_rYQR4WLk` 完成。刷新后读到 31 个节点、74 条消息，当前会话 42→44 条，节点 `image-1798391198739-3v50e` 加载成功。镜头小字清晰度待人工确认。证据见 `.ego-tmp/review-{before,after,receipt}.json` 和 `.ego-tmp/review-result.png`。
- 预优化画布 `/canvas/wbaccept1228preopt07560`。上轮在价格列表为空时，停顿 1.4 秒请求 0 次，手动优化触发 1 次 `codex-auto-review`，取消后无生成任务。500 节点项目连续输入 30 次，聊天请求 0 次。上轮证据见 `.ego-tmp/wb-accept-*`。
- 改图预检共测 6 组。仅空数组、空串、损坏的裸 JPEG 和协议相对地址均被拦截。有效站内或 HTTPS 引用附带空数组时进入渠道选择，指定的测试渠道不可用。前后图片任务均为 65、日志均为 240。后台任务列表耗时 249～356 ms，日志列表 262～464 ms。证据见 `.ego-tmp/review-precheck.json`。

### 500 节点平移对照

保留项目 `/canvas/wbaccept1228perf16024`，250 张图片加载成功、250 个文本节点，500 个节点全部挂载。Ego Lite 视口 1087×671，缩放 16%，DPR 1。基线用 `git archive` 导出 `origin/main` 的前端，在 2327 对照端口运行。当前前端使用 2325。每组 4 轮，每轮按住空格移动鼠标 72 次，滚动范围 140 px。表中为鼠标按下后至松开时采集的 rAF 帧间隔，合并各组的 4 轮样本，单位 ms。

| 前端场景 | 间隔数 | 中位 | P95 | P99 | 最大 | 超过 100 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| f444ba9 | 566 | 16.7 | 33.3 | 50.1 | 133.4 | 4 |
| 当前版 | 586 | 16.7 | 33.4 | 33.5 | 116.9 | 4 |
| 当前版打开提示词面板 | 548 | 16.7 | 33.4 | 49.9 | 133.5 | 3 |

两组当前版 P95 比基线高 0.1 ms，满足增幅 ≤1 ms 的目标。面板输入、停顿和平移期间聊天请求为 0。16% 时鼠标点击节点中心会误触连线手柄，基线源码已有该尺寸设置。本次用滚轮放大、点击节点再缩回 16%。原始间隔见 `.ego-tmp/review-{f444ba9,current,panel-current}.json`。

上轮暂存工作区改动后基线版本缺少可核验记录，且修复组出现一次 800.8 ms 的最长间隔。本轮采样从按下鼠标后开始，未覆盖按下前的开销，偶发停顿原因待查。

### 自动化验证

- `bun test --isolate './src'` 通过 30 个文件共 188 项。覆盖零价门槛、8/9 张边界、会话独立冷却、模型错误分类、附图顺序和连线端点。类型检查仍有 47 行诊断，含 `canvas-client-page.tsx` 既有错误。
- `go test ./handler ./service -count=1` 和 `go test ./router/imagemedia -run '^TestImageArchive$' -count=1` 通过，含响应体中断退款、日志坏行和缓存跨日替换。

**未在共享环境实测（仅自动化/隔离测试覆盖，不计为共享环境通过）**
- 显式 `0` 积分真实触发预优化、8 张允许 / 9 张不触发、非视觉模型真实纯文字回退：共享 `modelCosts=[]` 且默认 `codex-auto-review` 为视觉模型，未改管理员配置，浏览器侧只验证了“不触发”；规则由前端单测覆盖。
- 真实渠道故障切换与 5 分钟冷却矩阵（401/403/余额/404/429/503/拒图/空回复/断流）：共享渠道当前无 DeepSeek 可用模型，仅 mock fetch 单测覆盖。
- 直连改图在响应头前/响应体中断开各 10 次并核对真实供应商计费：仅 Go 隔离上游 httptest 覆盖（含部分 body 中断退回 2 点），未对真实供应商注入断开。
- 共享日志混入坏行与跨 30 天索引缓存：仅 Go 单测覆盖，未往共享库造坏行。
- 四模式 `roleLabel` 与生图 `referenceImages` 逐项核对、个人系统提示词“禁止输出 JSON”下的真实模型回执：由单测与共享环境改图间接覆盖，未逐一做四种模式真机对照。

## v1.1.8～v1.1.16 生产 E2E 补验（生产 v1.1.16 容器）

- **环境**：生产入口 `http://192.168.1.4:2325`，宝塔容器编排 `infinite-canvas-cloud` 实测运行 `ghcr.io/ifengz/infinite-canvas:v1.1.16`（12-27 02:35 启动）。生产验收按用户要求直接在独立测试画布进行，未改 `pending-test.md` 其他段落、未动用户原有画布 `E2E-1212-7OHor`。
- **模型约束**：生图/改图统一指定 `Chatgpt订阅`（渠道 ID `channel-078c477fb421367e`），指定对话与画布 Agent 使用 `Chatgpt订阅` 的 `gpt-6.1-terra`。
- **上线前核查结论**：近一周 v1.1.8～v1.1.16 镜像构建均成功（v1.1.8 首次失败后已重跑成功），但此前缺系统生产 E2E。v1.1.16 启动后、本轮补验前生产新增图片任务为 0（此前最后一笔停在 12-26 03:43 本地时间）。既有记录仅有滚轮回归的生产实测、本地前端接线上后端测试和 `E2E-1212-7OHor` 上的零散尝试。
- **测试账号与交付直链**：生产 `admin` 账号（使用浏览器已有有效会话，未退出重输密码，令牌有效期至 12-31；不记录密码与令牌）。
  - 主验收画布（7 节点、分层图层、Agent 建的两个文本节点与完整对话历史）：`http://192.168.1.4:2325/canvas/ProdE2EUIHMGNP2`
  - 重试找回正向画布：`http://192.168.1.4:2325/canvas/prod-e2e-ref`（另保留归属不匹配拒绝测试项目 `ProdE2ERetryYHF7C`）
  - 截图（本机 `.ego-tmp` 忽略目录）：`prod-e2e-v1116-13-all-nodes.png`、`prod-e2e-v1116-01-ui.png`、`prod-e2e-v1116-11-agent-terra-real.png`。
- **整体结论**：**用户体验整体验收未完全通过**。主链路实测大部分通过，但有 2 项功能缺陷与 1 项性能问题未修复（见下），且部分共享渠道/外部依赖场景未覆盖；测试用的临时后台配置与临时模型配置均已恢复原值并二次复核。

### 本轮生产实测通过项

- **文生图与普通参考图改图（`Chatgpt订阅`）**：`gpt-image-2.6-sunburst` 文生图（任务 `client_image_task_prod_e2e_8x78qfol`）15.5 秒完成；普通参考图 `/images/edits` 改图（`client_image_task_prod_e2e_ref_xhc5ww`）16.4 秒完成，红杯改深蓝杯身并保留白色 `E2E` 字样与构图；结果 base64 经 `/api/v1/files` 转存得到 `/api/files/...` 服务端地址。
- **局部编辑选区保护（v1.1.11 / v1.1.16）**：`gpt-image-2` 局部编辑（任务 `client_image_task_prod_e2e_mask_kzb776`，feature `局部编辑`，`/images/edits`）20.4 秒完成；512×512 原图仅涂选右侧局部，服务端按原尺寸输出 512×512，选区及羽化带外变化像素 0 个，选区核心变化 15651 / 15651 个像素，红区与标记未动；结果转存 `/api/files/1dd91414-0338-4465-ac07-2f2fccffccaf/content`。
- **重试与防重复任务（v1.1.16）**：同 `clientTaskId` 重放返回同一任务且 `updatedAt` 不变不重跑；2 个并发同 `clientTaskId` 请求（`client_image_task_prod_e2e_nbcpum9f`）返回同一任务 ID，18.5 秒完成；画布报错节点点「重试」在归属匹配时 1.2 秒找回原图且 0 新增任务，归属字段不匹配时正确拒绝（提示「原任务与当前图片不匹配」）。全部测试后全局图片任务总数为 2432 = 基线 2428 + 本轮指定 4 笔（另有 2 笔非任务表兼容代理探测见问题 3）。4 笔任务上游成本合计 ¥0.09；线上 `modelCosts` 为空，用户算力点扣费为 0。
- **提交前预检（v1.1.15 / v1.1.10，入口 `/api/v1/canvas/image-tasks`）**：AVIF 报「参考图 1 的格式不受支持，请换成 PNG 或 JPG 后重试」；`@图片3` 超数量报「提示词引用了 @图片3，实际有 1 张参考图，请重新选择」；带 PNG 魔数的截断文件报「参考图 1 图片头无效或已损坏，请重新上传」；0 字节参考图报「参考图 1 为空，请重新上传」。均在 10～18ms 返回，任务总数保持 2428 不变、0 上游调用。
- **上传与失效占位（v1.1.8）**：正常 PNG 上传成功返回 `storageKey: server:...` 与 `/api/files/...`；指向不存在文件的节点显示「图片已失效」占位；空文件与坏 PNG 均被拒绝、未入库（提示文案缺陷见问题 1）。
- **画布交互与本地工具（v1.1.13 / v1.1.14 / v1.1.16）**：多选右键菜单含「排成一行 / 网格排列 / 多图拼接（2000×2000）/ 图片对比」；排成一行后两图屏幕 y 对齐（127/127），Ctrl+Z 恢复原坐标、Ctrl+Shift+Z 重做成功；「图片对比」弹窗含 2 张图、「同步缩放 100%」和「复位」，Esc 正常关闭；本地「加底板」生成 3 图层（原图 / 底部柔影 / 底色）节点与 1 条连线，0 模型任务；非整数垂直滚轮 `deltaY=33.5`（`deltaX=0`）走缩放（放大倍率变化 0.9681），鼠标锚点漂移 0.17px；横向 `deltaX=80`（`deltaY=3`）只平移不改缩放，节点位移 -80px。
- **保存与刷新回读**：保存后整页刷新通过直链打开，节点世界坐标（排列后红蓝 y 均为 100）、分层节点 `layers` 与 `storageKey`、连线和会话均一致保留；「查看全部节点」后 7 个节点全部挂载可见。
- **指定对话模型 `gpt-6.1-terra`（`Chatgpt订阅`）**：直连 `/api/v1/chat/completions` 在临时开放期间 1.96 秒返回「对话正常」（`model: gpt-6.1-terra`）。画布 Agent 工具轮抓包确认 2 次 `/api/v1/chat/completions` 请求 `reqModel` 与响应 `respModel` 均为 `gpt-6.1-terra`、请求头渠道为 `channel-078c477fb421367e`（`Chatgpt订阅`），服务端落库新增文本节点 `Terra验收`（正文「来自Chatgpt订阅的对话工具」）、`actionLog` 记录 `create_node` 成功，助手回复与事实一致无虚假汇报，0 出图。注意：前一次仅改 localStorage 的助手测试被服务端用户配置覆盖，实际发给了账号云端配置的 `gemini-3-flash`（Grsai），该两轮也完成了纯问答不改节点和文本节点创建；验收指定渠道时必须同时核对 `user-config/model` 与网络请求体，不能只看 localStorage。

### 本轮发现的问题（待修复 / 待决策）

1. **上传校验具体错误文案被吞成「操作失败」**：空 PNG 与文本伪装 `.png` 上传返回 `{"code":1,"msg":"操作失败"}`，不符合原验收预期的「上传内容为空」「图片内容无效或已损坏」。根因：`service/storage.go` `validateUploadContent` 返回普通 `errors.New`，而 `handler/response.go` `FailError` 只对实现 `SafeMessage()` 的错误透传文案，其余统一返回「操作失败」。待修复后重测。
2. **`Chatgpt订阅` 的 `gpt-6.1-terra` 未加入后台开放模型列表**：渠道 `models` 里已配置，但公开 `AvailableModels`（原 42 个）不含它，`SelectModelChannelForModel` 对未开放模型直接返回「模型未开放」，线上用户选不到也用不了。若需日常开放，需在后台开放模型中启用（属线上配置变更，需用户确认后执行）。本轮仅经用户同意临时开放并在 `finally` 恢复原 42 个（复核 `gpt-6.1-terra` 不在其中，服务端 `user-config/model` 与本地存储均恢复原 `gemini-3-flash` / Grsai）。
3. **裸 `/api/v1/images/edits` 兼容代理入口绕过参考图预检且不随断开取消上游**：`ValidateImageReferences` 全局只在画布任务 multipart 解析调用；`proxyAIRequest` 未调用它，且非文本/非画布任务媒体请求使用 `context.Background()`。本轮早期误向该入口发 2 个 `gpt-image-2.6` 探测（AVIF 与坏 PNG），10 秒客户端超时、未产生任务表记录，但上游可能后台跑完（成本约几分钱）。后续测试与前端应统一走 `/api/v1/canvas/image-tasks`。
4. **后台记录列表接口在生产明显过慢**：`GET /api/admin/image-tasks?page=1&pageSize=1` 多次实测 10.2～10.7 秒，`/api/admin/ai-logs` 列表查询多次超过 12～15 秒未返回（为避免给生产库加压已停止重复查询）。影响后台图片记录与 AI 日志页打开体验，待排查分页 COUNT、大字段读取和索引。

### 本轮未覆盖项（仍为待验，不视为通过）

- v1.1.15 连续 3 次 HTTP 200 负载/余额类故障触发渠道熔断与换渠道：未在共享生产渠道人为制造故障，避免全局冷却误伤真实用户。
- Grsai `nano-banana-2` 的 `/images/edits` → `/images/generations` 端点回退真实付费改图：按本轮要求生图只用 `Chatgpt订阅`，未重跑。
- 采集插件 1.1.0 实机采集与来源校验全链路、个人 ComfyUI / RunningHub 工作流、KIE 超分（线上未充值）、视频真实续拍出片（上游对首尾帧参数的接受与实际成片）：未覆盖。
- 未做退出登录后用密码重新登录的链路（使用现有有效会话直链与整页刷新验证）。

## 生产补验后续修复与验收标准

v1.1.16 生产补验后，生产只变更 Terra 的开放配置。其余三项已在共享开发环境复测，生产代码待发布复验。

| 项目 | 通过条件 | 本轮结果 |
|---|---|---|
| 上传提示 | 空文件和坏 PNG 在画布及 `POST /api/v1/files` 分别提示「上传内容为空」「图片内容无效或已损坏」。两者新增存储记录和节点均为 0。有效 PNG 生成 1 个节点，退出再登录后原图可见。 | 单张、混合拖入和接口拒绝均符合。数据库存储记录 0 → 0。共享环境为 IndexedDB，重登后同一节点显示 420×300 原图。隔离 WebDAV 测试另验坏图 0 次写入、正常 PNG 返回对象 ID 和正确字节数。 |
| Terra 开放 | 生产公开列表和 `Chatgpt订阅` 渠道同时包含 `gpt-6.1-terra`。保存后回读与仅追加该模型的预期配置一致。指定渠道发起真实对话，回复模型和内容与要求一致。 | 开放模型 42 → 43。后台回读一致。真实请求 2307 ms，响应模型为 `gpt-6.1-terra`，内容为「已开放」。 |
| 改图预检 | `/api/v1/images/edits` 和 `/api/v1/canvas/image-tasks` 的改图请求，分别用 multipart 和 JSON 内嵌图片测试空图、截断 PNG 头、AVIF、1 张图引用 @图片3。16 次均返回对应错误，新增任务、上游请求、扣点均为 0。 | 16/16 符合，含上传共 18 个拒绝用例。共享库任务 43 → 43，AI 日志 103 → 103，扣点记录 0 → 0。隔离上游计数验证拒绝请求未到达。远程 URL 仅校验地址与引用编号。APIMart 省略图片转文生图的调用保留。 |
| 改图取消 | 直接改图断开后，测试上游在 2 秒内收到取消。画布任务接单后，提交请求结束仍能返回成图。 | Go 隔离上游取消测试通过，Next.js 转发单独测试 11.9 ms 关闭连接。画布接单后轮询至完成，局部编辑回读通过。真实供应商收到取消后的计费情况待核对。 |
| 后台记录 | 共享开发入口的图片记录和普通 AI 日志，每页 1、20 条各预热 1 次，再各请求首页 5 次，每次低于 2 秒。检查总数、时间倒序、第二页、关键词、详情及日志追加。 | 20/20 符合。图片记录 43 条，每页 1 条为 68～288 ms，20 条为 318～480 ms。AI 日志 103 条，每页 1 条为 59～97 ms，20 条为 424～521 ms。图片页 20 个 ID 与接口一致。另测 2001 条同时间记录分页和日志追加。普通日志与「使用统计」的 `type=usage` 分开验收。 |

开发复测用 [固定入口](http://localhost:2325/) 的 `admin` 账号，凭据取本机开发配置。在同一 Ego Lite 浏览器打开[保留画布](http://localhost:2325/canvas/d6STnRRJSzPf9YYJ5zmjp)，核对节点 `image-1798378318110-vx6tx`。证据在本机 `.ego-tmp/four-1227-` 前缀的 `rejections.json`、`perf.json`、`lists.json`、`reject-batch.png` 和 `relogin.png`。性能数据每组首个样本为预热。

评审复测另要求通用二进制类型的伪装 PNG 被拒绝，超大页码返回空数组并保留总数，直接改图在响应前断开时退回预扣点数。共享开发环境 19/19 次拒绝符合预期，任务 51 → 51、日志 147 → 147，两个列表请求第 9223372036854775807 页（每页 20 条）均返回 0 条及对应总数。预热后 20 次请求为 25～433 ms。隔离计费测试余额 98 → 96 → 98。复测证据见本机 `.ego-tmp/review-1227-` 前缀的 rejections.json、perf.json、reject.png、relogin.png。

## 画布连线、执行与素材交互

在 Ego Lite 登录独立开发库验收。画布保存、刷新和文件导入走开发环境。助手对话和工作流使用受控回执，超时用例将浏览器的 5 分钟计时缩短到 2.1 秒。

- 从 A 右侧拉到 B，或从 B 左侧拉到 A，均得到 A → B。重复连接和循环被拦截，刷新后 B 显示 A 的参考图。配置节点只能接收输入。
- 助手按连线依次生成时，B 收到 A 的 1 张参考图。停止后新增提交 0 次，已提交的任务可在节点查看。上游失败、被删除或超时均阻止下游提交。循环和关闭自动生成时提交 0 次。只提交模式单独显示提交数。
- 图像、视频、音频按回执显示排队序号。回执无序号时只显示排队。进度为 92% 时跨两次轮询保持一致，运行中不给出 100%。
- 在 50%、100%、200% 缩放下，拖动到相距 6 像素时吸附，移到 10 像素仍保持，11 像素脱离。按 Alt 自由移动，松手位置与预览一致。
- 双图对比按点选顺序标注左右，可交换。放大到 300% 后两图同步平移，双击分割线回到中间，保留当前缩放和偏移。
- 混合拖入图片、视频、音频、损坏的 PNG 和 PDF，提示新增 3 个节点、失败 1 个、跳过 1 个。刷新后节点 ID 一致。

## 画布 AI 设计师的看图、追问与生成

在 Ego Lite 从固定开发入口登录，使用共享开发库的持久渠道。验收时记录原话、参考图顺序、实际提交的提示词、任务 ID、连线、回看和最终成图。退出再登录，通过原项目直链继续改稿。误执行、漏图、串图、重复任务和缺失回看都需保留记录并复测。每张成图单独检查。以下五项覆盖本轮结束条件。

### 从真实创作过程抽样复测

从生产编辑记录按账号、来源、项目和时间取样，直接阅读 30 条画布和 12 条工作台提示，沿连线另查 8 条三代改稿链，样本有重合。818 个仍可关联成功编辑任务的节点中，768 个有带提示词的上游。使用脱敏改写和开发素材复测。运行时只读取本轮会话和当前项目，按引用向上追溯最多三层，模型判断保留、替换和取消的要求。

| 使用场景 | 通过条件 | 共享开发库实测 |
|---|---|---|
| 继承上一版 | 先写提示词时不生图，确认后按新规格生成 | 先给出完整稿，追问“就按这版做”后生成一张，机身 AF·38，镜头焦距 f=35mm |
| 局部文字 | 选对图，成图文字正确，选区外逐像素一致 | 两次标题、一次型号改稿，选区外变化均为 0。选区内出现字色、字号或底纹偏差 |
| 多图参考 | 缺图先追问。底图和配色分开引用 | 缺第二张时 0 任务。双图换色保留正面、黑色镜头和薄荷绿，比例改变，回看指出偏差 |
| 详情页和套图 | 单页多场景只交付 1 张，独立款式各交付 1 张 | 一页三场景的标签正确，分区比例有偏差。两款各一张，来源分别对应两台相机 |
| 指定版本返工 | 并行回执按交付顺序保存。重登后只改指定版本，刷新和定位不增单 | 修复前两款的会话顺序曾颠倒。修复后连续两组顺序正确。重登追问第二张只改 MINT 为 FRESH。补第一张浅米底用本地分层，任务数不变 |

共享画布“商品详情页 · 多图与改稿验收”保留 3 段会话、18 个节点。GPT 对话和检查使用 gpt-6.3-astra。gpt-image-1.5 的 14 笔任务全部出图，12 张回看均有偏差，2 张因页面重载中断回看，重新跑双款验证了有序回看。另有 2 次本地补底，重登后四个图层的文件指纹一致。双击定位后仍为 14 笔任务。共享账号此次每笔计 0 点。**成图质量验收未通过。**

### 侧栏复验与刷新恢复

在共享开发库用 gpt-6.1-terra 对话及看图，用 gpt-image-1.5 出图。上文的 14 笔为基线。原项目新增 10 笔，另一个 127 节点项目新增 2 笔。12 笔都已成图，首组 2 张刷新中断，修复后其余 10 张均收到逐图回看。回看标出 4 张有偏差，包括字体或细节、分区比例和无法核实的参数。成图质量仍待验收。

- 在 127 节点项目选中橙色相机，侧栏从屏幕外上游长文末尾找回 BIRCH-874、奶白底和禁用防水宣传。只咨询和缺图追问均为 0 笔生图任务。受控注入两款误用同一底图、只回复“图已做好”两类错误，各纠正一次后中止，两组均为 0 笔。
- 双款实测先收到一条指令，纠正后才提交橙色和薄荷绿各一笔。生成时刷新，按原任务 ID 恢复，发出一次包含两张原图、两张成图的视觉检查。连续定位两次再重开，仍是同两笔。薄荷绿图出现原图难以辨认的 AF-28、f=32mm，侧栏提示核实。
- 三次局部改稿的选区外分别比较 1,504,836、1,509,922、1,569,732 个像素，变化均为 0。另一次本地补底生成两层，透明处填为 #FAF7EF，前景透明度和不透明像素保持一致，42,451 个半透明像素的 RGB 通道最大差值为 1。
- 开发环境两个渠道对两个 DeepSeek 模型名的四次图片请求均返回 404。单独用真实网关验证 DeepSeek 404 后 GPT 成功读取同一图片，识别 AF·35 和 f=35mm。DeepSeek 成功看图待验。

### 侧栏评审后的双候选复测

共享开发画布“侧栏复验 · 127 节点”原有 2 笔任务。受控注入追问与生图并发的回包后，页面显示白色、黑色两个选项，重新打开仍能选择，任务数保持 2 笔。

用同一张 SUNSET 原图、同一句话和相同模型生成两张 WEEKEND 候选。修复前，工具参数和单图提示词都带有交付张数，两张均出现拼版。修复后只在 count 中传数量，两张均为独立方图，实际交付顺序与批次子图一致。重新登录后追问“只修第二张”，侧栏用第二个子节点局部改成 TRIP，新增 1 笔，选区外 1,517,798 个像素变化为 0。刷新并定位两次后仍为 7 笔。该组实测使用 gpt-6.1-terra 和 gpt-image-1.5。

### 独立环境专项记录

| 检查项 | 结束条件 | 本轮开发环境结果 |
|---|---|---|
| 意图与承接 | 结合图片、前文和选择理解本轮目标。只咨询或改文案时生成 0 张，指代不明先澄清 | 问水印位置和可行性只答，接着说“弄一下”才修图 1 张。文案场景同一句保留 YOYO 和 4:5，两轮 0 张。无水印和多候选各 0 张 |
| 引用与执行 | 真实附图、最终提示词、工具参数、张数和来源连线对应。手动模式只建待生成节点 | 正面、侧面分别用各自原图生成 1 张，刷新后连线正确。手动模式 1 个待生成节点、0 笔任务。注入错图、越权和超量共 0 笔任务 |
| 成图回看 | 在任务完成后用原图和实际成图做一次只读检查。每张给出可见依据 | 3 轮真实创作共 4 张。4 张成图的 SHA-256 前 14 位均匹配检查请求，检查开始时间均晚于任务完成时间，检查请求开放 0 个工具 |
| 偏差识别 | 同一要求对照正确图和错误图，指出偏差及修正建议。看不清或检查失败时说明状态 | 注入蓝紫色原图和翠绿镜头图，真实 GPT 分别判有偏差和符合。检查服务两次返回 503 后提示检查失败，未重画 |
| 幂等与终止 | 按任务 ID 核对重复指令、切换模型及刷新定位后的任务和扣点。停止、失败和超时均结束 | 注入两次仅标题不同的调用，真实出图 1 张，刷新并双击定位后仍是 1 笔任务、净扣 1 测试点。生成失败退款后净扣 0 点。停止和两类超时均未重发，超时后完成的图可重新打开定位 |

- 等待成图上限 5 分钟，回看上限 60 秒。测试页分别缩短至 240 毫秒验证超时分支。停止等待后，已提交的生成任务仍可在节点查看。自动检查指出偏差后本轮结束，继续修图由用户发起。
- 真实创作用 gpt-6.3-astra 对话和检查，用 gpt-image-2 和 gpt-image-1.5 生图。2 张系列图判为符合。另 2 张有偏差，去水印后玩具纹理和衣服印花发生变化，局部改色后镜头有荧光和同心线。受控图片只用于验证判断和故障处理。开发热重载等导致 3 次中断，保留记录并在独立项目重测。
- 已配置 DeepSeek V4.1 时优先使用，同轮最多切换一次到 ChatGPT，显示切换原因。两个渠道直测 V4.1 和 V4.1 Flash 共 4 次均返回 404。本轮独立验收库临时列入主模型，14 次真实请求均返回 404，随后由 gpt-6.3-astra 接手，含中断前的规划及受控用例的回看。DeepSeek 成功响应仅做过模拟验证。
- 此前同图对照，问水印能否去掉时，改前模型收到 0 张图且生成 1 张，改后收到 1 张图且生成 0 张。另测过同名图选择、交换双图、海报转运镜和系列图追溯。故障注入覆盖拒图、空回复、限流、双渠道失败、鉴权、余额、停止及断流。
- Shift 多选按点选顺序附图。交换橙色正面和青色侧面相机后，两次识图、生图及刷新后的连线顺序一致。正选成图右侧更亮，反选成图左侧阴影减弱。光线强度精确复刻和全部同历史对照待验。
- 透明 PNG 蒙版编辑保留原图字节。相机镜头局部修改使用 gpt-image-1.5，460×460 原图中 92×92 的选区外共 203,136 个像素，RGBA 差异从 10,354 个降到 0 个。该结果只覆盖指定选区。

## 画布发布前回归

- 批次重试从组卡读取参考图。断网后重试，开发请求沿用主图任务 ID，原图字节校验值相同，走图片编辑接口并净扣 1 点。删除参考图后重试提示图片已丢失，新增任务 0 笔。
- 在 Ego Lite 开发环境使用独立 SQLite 和模拟上游。两张图的批次接单后丢响应，重试组卡只恢复主图，净扣点从 3 降到 2。提交前断网后两个标签页同时重试组卡，只有一笔任务，净扣 1 点。
- 同一轮用两种定位框、普通矩形和不同标题重复提交同一选区，净扣点从 3 降到 1。自动提交、关闭自动生成后手改优化稿再提交，分别改变选区内 2880 个像素，框外均无变化。写入一份失败、删除源图和取消遮罩编辑后，已写入的 1、2、2 份文件均已回收。
- 双图对比按可见图层合成，验证隐藏、调序、全隐藏提示及 PS 合成图。Kling Omni 文生视频、视频转换和参考视频模式拦截续拍，已绑定首帧的草稿切到不支持的型号时拦截提交。图生视频模式创建的草稿只绑定一张首帧。

## 画布图片重试和扣点

- 图片节点报错后点重试，先查原任务。已完成则取回图片，运行中则接着等，查询失败时保留重试入口。两个标签页重试同一失败节点时共用同一轮任务 ID。主动重新生成会创建新任务。
- Ego Lite 开发环境用模拟上游和独立测试库复测同 ID 重放、发出前断网、接单后丢响应、双标签重试、风格迁移超时、服务重启、在途恢复、查询失败恢复。每个场景最终有一张成品、净扣 1 点。重启场景中断任务退 1 点，手动重试后扣 1 点。其余场景各请求上游一次。

## 画布助手看图和定位

- 画布视野带上缩放、可见节点和节点坐标。说“画布右上角那张图”时，唯一匹配会自动附图，多个候选会提示点选。开发环境用三张同名图复测，重复修改只影响视野内的目标，歧义时双击只提示一次。
- 局部编辑支持 Qwen3-VL 和 Gemini 两种定位框。用 Ego Lite、独立测试库和模拟模型复测，两种框与原有矩形在 120×100 样图上各改变 2880 个像素，框外变化均为 0。错图、越界、取整后为空及模型拒图时均未出图。
- 参考图可提取风格、对照纠偏或迁移到另一张图。只分析时已拦截改图调用。迁移时双击和同轮重复调用共出一张图，刷新后有两条来源连线。局部编辑和图片编辑结果按来源查找空位。

## 画布图片和视频创作

- 续拍按模型写入一套首帧字段。开发渠道记录到 Seedance 的 first_frame_url、MiniMax-H3 的 first_frame 角色、Kling V3 的单张 image_urls 和 Agnes 2.5 的 keyframe 请求各只含一张首帧。旧草稿含重复字段时已核对去重。Agnes 用本机测试 URL 验证格式，纯本地文件仍提示要求公网地址。以上使用模拟上游，实际供应商参数接受情况和最终出片待验证。
- 优化窗点击遮罩保持打开。再润色失败后仍可编辑并确认当前稿，未提交的补充会在按钮上提示。局部修改去掉本图编号。双图对比支持图上拖动、滑杆键盘控制和复位。
- 拼接最多 15 张。开发环境在 14、15、16 张验证菜单边界，15 张生成 16 层。单层失败、拼接时删除源图、截帧上传中删除源视频时，分别回收 3、4、1 份已写入的本地文件。空白处右键粘贴支持剪贴板提供的视频。PS 延迟取回尺寸后仍能校正已移动的原图图层。
- 普通图片、视频节点先用已配置的助手模型优化，再确认生成。检查意图、保留条件、歧义选项、手动修改、再润色、恢复上一版、取消和重试。图片输入框默认尺寸调整为 640×84，已有尺寸偏好优先。视频优化使用文字和参考标签。
- 图片下方的优化和再润色会把本次引用图与当前图发送给支持识图的助手模型。普通图片已有内容且云端助手为零积分时，编辑停顿 650 毫秒后提前发送草稿和图片，改字取消旧请求，点击时复用当前请求。自配渠道和收费模型点击后开始优化。检查冷启动、改字、换图与切换模型时的结果。
- 确认框默认显示可编辑提示词，展开“原文与再润色”可查看意图和保留要求。模型给出单一对象占位且用户没有补充指令时，选择具体对象后直接填入，缺少追问的占位稿提示重试。共享开发画布已验证输入法组词期间暂停提前请求、改字取消、选择背景、再润色、恢复上一版、确认生成和重新登录。绿色和浅蓝色背景两次成图均保留橙色机身。
- 共享开发画布用 codex-auto-review 识别顶部 FOCUS 并指定替换为 FRESH。输入“换成绿色”后选背景，优化稿保留橙色机身。另一次选择机身并再润色为低饱和薄荷绿，用 gpt-image-1.5 普通改图生成一张。逐图标明角色后，双图优化 4 次均以图片2为底图匹配图片1机身颜色，耗时 8.9～15.7 秒。确认生成后机身变回橙色，重新登录可见三张图和两条连线。标题替换、背景和杂志风只核对了优化稿。
- 单图局部修改建议和「涂选区域修改」先确认优化稿，再画选区。双选图片后用右键打开图片对比，可滑动分界线、同步缩放和复位。视频右键可从当前帧或尾帧创建首帧已绑定的续拍草稿。
- 已复测选择追问时一并提交补充要求，再润色和恢复上一版保留局部修改选择。普通截帧和续拍按源视频防重复提交。双击截帧只新增一张图，两个视频同时截帧各新增一张图和一条连线，截帧期间删除源视频后没有新增节点或连线。
- Ego Lite 开发环境使用本地模拟模型和独立测试库。双击生图、遮罩提交和视频确认各产生一次生成请求。遮罩样例刷新后笔刷包围框内变化 10914 像素，框外变化 0。当前帧和尾帧与测试视频目标帧逐像素相同，续拍创建的两条连线和首帧绑定已回读。500 节点全可见时，打开对比前和关闭后各平移 72 步，帧间隔中位数均为 16.7 ms，P95 均为 16.8 ms。

## 100 节点混排画布

普通图片和带连线的短文本在空闲时复用轻量显示。Ego Lite 开发环境使用 50 个图片节点（复用 3 张 460×460 本地图片）、50 个短文本和 30 条连线，视口 1400×905。50 张图全部加载。以下数据对比本轮混排优化前后，单位为毫秒。

- 39% 放大到 42.9%，最长更新间隔从 100、107、118 变为 39、36、36、30、32，中位数改善 2.97 倍。修复标题显示后合成层峰值从基线 44 变为 45。平移 48 步的滚动间隔中位数从 17 变为 16.6。
- 打开耗时从 863、894、838 变为 852、937、883、862、856，中位数基本持平。PS 先前记录的首绘和重开可见中位数分别为 185 和 39。新脚本从点击计到画布可见且中心有像素，首开 179，重开 36、37、42、37、40。两种 PS 计时终点不同。
- 文字节点向右下各拖动 20 像素后，数据库和刷新回读一致。30 条连线保留，目标连线终点误差小于 0.1 像素。脚本还检查缩放后标题、PS 偏心放大后重开复位和 A、B、A 切图后各自中心 160×160 像素。不同大图和生产构建待验证。
- 在 Ego Lite 独立开发空间登录本机 127.0.0.1:2327 测试账号，在同一页导入 `web/tests/canvas-performance.ego.mjs` 并运行 `await checkCanvasPerformance(page)`。每轮保留一份新样本。预热后 5 次打开、缩放最大间隔、合成层峰值的中位数上限分别为 1200 ms、50 ms、50 层。平移间隔中位数上限 30 ms，PS 首开上限 300 ms，5 次重开中位数上限 80 ms。

## 大画布性能和 PS 编辑

独立短文本节点跨过 40% 缩放时保留轻量显示，悬停和选中时挂载交互控件。平移画布时，小地图视口框在松手后更新。没有可编辑图片的项目跳过 PS 弹窗挂载。PS 入口预热首图并复用已解码图片和图层。

Ego Lite 独立开发环境使用 Next.js 开发模式、独立 Go 服务和 SQLite 测试账号，视口 1388×892。下表每组为 3 轮毫秒数。打开耗时从点击项目卡开始，到节点出现后第二次动画帧回调为止。缩放从画布中心滚轮放大一格，记录相邻两次画布缩放样式更新的最大间隔。

| 场景 | 修改前 | 修改后 | 中位数加速比 |
| --- | --- | --- | --- |
| 2000 个文本节点，7% 全部同屏 | 2025、1823、2038 | 1070、1454、1103 | 1.84 倍 |
| 2000 个文本节点，72.321% 挂载 90 个 | 1013、955、1042 | 665、684、713 | 1.48 倍 |
| 39% 放大到 42.9%，挂载 288 个 | 348、304、296 | 59、58、60 | 5.15 倍 |

- 同一缩放操作的合成层峰值从 308 降至 56。500 个节点平移 48 步，关闭小地图时两次滚动间隔中位数均约 17 ms，合成层峰值均为 38。打开小地图后，视口框样式改写从 48 次降至松手后 1 次，滚动间隔中位数从 28.9 降至 16.9 ms。
- 另用 React 开发版组件和脱敏布局测 5 次同步挂载。2000 个节点同屏的中位数从 349.4 降至 185.3 ms，保存视口挂载 70 个时从 60.5 降至 16 ms，500 个同屏从 83.6 降至 53 ms。
- 2000 个文本节点加 1 张 460×460 图片。点击 PS 后，首张图首次绘制单次从 187 降至 137 ms。随后 5 次弹窗可见耗时从 70、78、70、70、73 降至 31、32、32、27、25 ms。预热可提前绘图，修改后另查可见画布中心像素，5 次均匹配。两张图片按 A、B、A 打开，各次中心 160×160 像素均与对应源图匹配。
- 按住 Alt 拖动文本节点 32×25 屏幕像素，双击编辑后再调整尺寸。数据库与刷新后页面回读一致。请继续用实际项目检查深色主题、长文本、连线、分组和大图切换。各项耗时仍未达到 100 倍目标。

## 画布局部编辑、排列与拼接

- 局部编辑涂抹后按住「按住看原图」，松开后检查选区恢复。服务端在选区内侧羽化 4 像素，需用实际生成图复核接缝和选区外像素。
- 右键多选中的节点可排成一行或网格，检查撤销、重做和组内相对位置。空白处右键可添加节点、上传、选素材、粘贴和全选。「查看全部节点」按内容居中，「重置视图」回到原点和 100% 缩放。
- 选择 2 至 15 张图片，右键「多图拼接」，核对图片等比排列、2000 × 2000 像素导出和 PSD 独立图层。PS 编辑中检查原色、明亮、暖调、黑白的预览、撤销和下载结果。

## 生图渠道熔断补齐包装错误、参考图按内容识别

线上依据（生产 2422 条图片记录）：旧判定下熔断按历史回放只触发过 1 次，没有任务因此改道。Grsai 的余额、负载、`generate failed` 三种报错共 67 个失败任务，只有 3 个是 HTTP 400，其余 64 个是 HTTP 200 包着错误体（`insufficient credits` 45、`generate failed` 12、`excessive system load` 10），旧判定都不计入渠道故障。类型为 `application/octet-stream` 的参考图涉及 13 个任务（一张 `.avif`、一张扩展名 `.png`），全部在 `/images/edits` 上以上游「reference image upload failed」失败。

- 熔断判定：新增 `IsImageChannelFailure`，5xx、408、429 不变，文案命中 `excessive system load`、`insufficient credits` 的失败也计入渠道故障；HTTP 200 包着错误体的分支接同一个判定，错误体的 `msg` 和 `message` 字段都能取到原文。`generate failed` 不计入：线上有同一条提示词连续三次失败、同时段同渠道别的提示词成功的情况，属于输入问题。模型未注册、内容违规、413、404 仍不计入，仍是 10 分钟内连续 3 次才冷却。按线上历史回放：两个 Grsai 模型共冷却 6 次，67 个失败里 35 个在创建时就改道到同模型的其他渠道或直接提示冷却，同一时段有 43 个本来成功的任务改走其他渠道。需实测：同一渠道连续 3 次返回 HTTP 200 + `{"code":1,"msg":"insufficient credits"}` 后，下一个任务改用备用渠道；单个孤立失败不触发冷却。
- 参考图预检：`ValidateImageReferences` 改为读文件头识别格式，PNG/JPEG/GIF/WebP 放行，其余提交时直接报「参考图 N 的格式不受支持，请换成 PNG 或 JPG 后重试」，文件头损坏报「图片头无效或已损坏」，都不再发往上游。线上 26256 条参考图文件记录只有 PNG 22740、JPEG 3464、octet-stream 52，正常请求不受影响。需实测：用 AVIF 做参考图改图，提交时立即提示且后台没有新增任务；PNG、JPG 改图不受影响。
- 新增测试：`go test ./service -run TestImageChannelFailure -count=1`；`go test ./router/imagemedia -run TestImageArchive -count=1`（新增 AVIF 参考图被拦、HTTP 400 负载故障和 HTTP 200 余额故障触发换渠道三处断言）；`go test ./handler -run TestReadWrappedTaskErrorMessageField -count=1`（错误体字段是 `message` 时取到原文）。本机无 Go 工具链，均未执行。

## 线上后台配置调整

以下是直接在生产后台 API 设置里改的配置，不随代码发版，和上一节的代码改动无关。

- KIE 渠道地址改为 `https://api.kie.ai/api/v1`。此前 AI 超分 6 次全部 404，原因是地址少了 `/api/v1`。KIE 未充值，超分需充值后实测。
- Relaycore 去掉 `gpt-image-2.5-flare`、Chatgpt订阅 去掉 `gpt-image-2.5-sunburst`。这两个组合线上从未成功（11 次、8 次全部失败），两个模型在其他渠道仍可用。需实测：这两个模型在其他渠道能正常出图。

## 图片改图降级、Agent 标题与状态汇报、文本代理取消

- 后端 `/images/edits` 若返回模型未注册类错误（`model not register` / `model not found`），自动把 multipart 里的 `image` 参考图与 `model`/`prompt`/`size`/`quality`/`n` 组装成 JSON `/images/generations` 重试一次；原请求失败算力点先退还再重试扣费，局部编辑遮罩合成逻辑不变。已在 Grsai 直连验证 `nano-banana-2` 用参考图走 `/images/generations` 改图成功，单测在 `handler/canvas_task_edit_fallback_test.go`（本机无 Go 工具链未执行）。需部署后端后实测右侧 Agent `edit_image` 选 `nano-banana-2`（Grsai）自动重试成功并归档。
- 前端画布生成根图片节点保留非默认标题（`sourceNode.title` 不同于 prompt 前 32 字时沿用），批量生成的子节点仍用 prompt 前缀；Agent 生成工具提交后返回值带 `message` 明确提示「已提交、仍在处理中、未返回成品」，并要求用户追问进度时先调 `get_generation_task`。
- Agent 降级补充（本地 dev 接线上后端已实测）：`structured-json` 下工具参数解析失败（`actionError`）或批次校验失败（`batchError`）会自动降到 `prompt-json` 重试；`native` 空回复降级不再受 `hasExecutedActions` 限制（部分工具已执行后又遇空回复会继续降级完成剩余要求）并立即记忆 `jsonFallbackMode`，下一轮直接走记忆模式（实测 Grsai `gemini-3-flash` 一轮内 native 空 → json_schema 参数错 → prompt-json 成功执行，约 20 秒；下一轮直接走 prompt-json）。注意 Grsai 原生 tools 仍会偶发返回纯文本 JSON，若发生在 native 模式会先作为文本展示再继续降级。生图工具修复了 `handleGenerateNode` 提前返回 `undefined`/`false` 被误判为 `submitted: true` 的问题（模型渠道未选中、配置未就绪或节点仍 `idle` 时返回明确失败原因）。开启 Agent「流式响应」「自动生成」并确认模型渠道已选好后，本地实测 `generate_image` 标题「E2E橘猫2」保留、`gpt-image-2.6` 出图成功并归档。
- 后端 `/chat/completions` 与 `/responses` 非媒体任务代理上下文改用 `r.Context()`：浏览器点击停止、刷新或断开会立即取消上游请求（图片等媒体计费任务仍保持后台跑完）。需实测停止 Tokenfree 这类慢上游请求后后端日志不再继续等待。注意 Tokenfree 下 `gemini-nano-banana-*` 属于图片模型，不适合作为 Agent 文本模型；Opencode 月度额度耗尽、Grsai `gemini-3.1-pro` 维护属于上游账号/服务状态，非代码可修复项。

## 画布滚轮手感、Agent 空回复降级与本地工具入口

- 滚轮缩放改为按目标倍率做 rAF 插值（每帧追 24%），鼠标下锚点不动；连滚滚轮从目标倍率继续累乘；点「重置视图」、聚焦补间或拖动平移会立即取消未播完的缩放动画。需实测：滚轮快速连滚是否顺滑不回弹、鼠标锚点是否跑偏、大节点画布下缩放帧率。保留原生滚动容器平移（scrollLeft 取整回写容差放宽到 1px）。
- 触控板双指滑动分流（已修正生产实测回归）：仅非 Ctrl 且带横向 `deltaX` 判为触控板双指平移；`Ctrl+滚轮` / 触控板捏合、以及纯垂直滚轮（含 Chrome 平滑滚轮拆出的非整数 `deltaY`）一律走平滑缩放，不再把非整数步长误判成平移。shortcut：Mac 触控板纯垂直无横向分量的双指滑动暂走缩放而非平移，暂未提供模式开关；需实测鼠标滚轮缩放（含顺滑滚轮）与触控板斜滑/捏合。帮助里滚轮说明已同步更新。
- Agent 工具调用降级：当用户消息疑似需要画布操作（`userLikelyRequestedCanvasAction`）且模型整轮无动作、无文本回复（含中转渠道吞掉 tools 返回 200 空内容的情况）时，自动按 `native → structured-json → prompt-json` 各重试一轮再报「没有返回可执行的画布工具指令」；重试不消耗步数配额，成功后沿用已有的按渠道+模型记忆回退。非空文字问答不受影响。需用 Grsai 等返回空内容的中转渠道实测能否自动进入 JSON 模式完成任务，以及单轮最坏延迟（最多额外 2 次模型请求）。
- 本地排版加底板露出手动入口：图片节点悬停工具栏本地行首新增「加底板」按钮，弹窗可选比例（原比例/1:1/4:3/3:4/16:9）、底色、主体大小与底部柔影，本地合成「底色/底部柔影/原图」图层后上传生成右侧新节点并连线（不调模型、不扣算力点，可导出 PSD）。
- 个人工作流进画布工具栏：本地行同时列出个人渠道（`localChannels` 中 ComfyUI/RunningHub）启用的图片类工作流（悬停提示「个人工作流 · 渠道名」），点击复用现有工作流参数弹窗或直接运行；个人 `inputs` 由 `fields` 推导（不展示 scale/toggle 高级开关，沿用工作流默认值；若本地 IndexedDB 缺 `fields` 缓存则回退用 `workflowSummaries` 直接跑，服务端仍按 `workflowRef` 解析完整配置），个人 ComfyUI 的参考图槽位与顺序也按 `imageSlots` 截取。需实测个人 ComfyUI 与个人 RunningHub（App/工作流）各跑一条带提示词和带底图的工作流，确认扣费、入参映射与结果回填正常。

## 商品图快捷操作

- 单图输入「只修改婴儿衣服的颜色，其他不变」时显示「涂选区域修改」。Ego Lite 开发画布连续切换五次局部、否定、全图指令，输入框始终只有一个。点击后原图和原文进入编辑框，取消后保留草稿。
- 局部编辑按原图尺寸输出 PNG。工作台、画布涂选和 Agent 框选都保存原图和选区，完成合成后再返回结果。旧任务缺选区时需从原图重新涂选。检查商品边缘、选区接缝和反复修改后的细节。
- Ego Lite 开发环境用带透明边缘的 460×460 相机图和模拟渠道的 640×400 结果做逐像素对比。工作台、按原参数重新生成和画布涂选各有 202182 个选区外像素，变化 0。Agent 先建节点再手动生成，中心 92×92 区域外 203136 个像素变化 0。
- 归档入队后立即唤醒后台处理。开发环境先预览再让临时链接失效，归档只下载一次，回读文件与原图逐字节相同。局部编辑的接口结果与归档文件也通过了逐字节对比。
- 在工作台引用单图、选择画布中的单张原图或在右侧 Agent 引用成图，输入「把镜头玻璃换成翠绿色」「做一套商品图」「把机身换成黑色和绿色」。检查对应的快捷操作、取消后草稿和普通生成。套图和 SKU 每行生成一张，可编辑、删除，确认前检查总张数。
- Ego Lite 开发环境通过模拟渠道验证。节点套图提交三张，每张带同一张原图，三张图各自有结果 ID。右侧 Agent 分别提交黑色和绿色，两个节点均成功。工作台重复行禁用确认，删掉蓝色后仅提交一次红色。Agent 对话连续两次分别调用生成和带图编辑，两个结果均已保存。
- 用独立模型验证相机局部改色，玻璃变绿，外圈高光也有变化。真实商品需核对标识、文字、轮廓及颜色。自动识别仅覆盖常见中文表达，规格可手动逐行填写。

## 生图任务的参考图校验、渠道调度和图片归档

- 画布和工作台创建图片任务前先在浏览器检查 @图片编号，multipart 上传前检查空文件和参考图总大小。服务端限制 multipart 整个请求为 96 MiB，图片编辑时再校验编号、空文件和常见图片格式的文件头。渠道返回 HTTP 413 时显示请求字节数。
- 云端标准图片生成和编辑任务按渠道和模型统计连接失败、传输中断、空响应、损坏的 JSON、HTTP 408、429 和 5xx。滚动 10 分钟内连续 3 次渠道故障后暂停 15 分钟。新任务改用同模型、同协议、能力配置相符的可用渠道，按实际渠道记录成本。MiniMax 官方与 Metaso 分开调度。所有兼容渠道都在冷却时直接提示。自建渠道和自定义参数转换请求独立处理。
- 冷却结束后放行一次真实请求，成功即恢复。再次发生渠道故障则依次暂停 1 小时、6 小时、24 小时。状态保存在服务进程内，重启清零。开发测试连续 3 次 413 后主渠道仍可用，连续 3 次 503 后下一次任务只提交给备用渠道一次。用 Go 模拟时钟验证半开、取消和恢复。
- 服务端图片生成和编辑接口在尚未取得连接、请求体可重放且还有超时预算时，对超时或 EOF 在原渠道重连一次。已取得连接后发生的断开、响应截断和无效 JSON 应显示不同原因。
- 后台归档下载远程结果图最多等 45 秒。管理端预览最多等原图 10 秒，超时后后台可继续用同一次下载。图片源连接异常、空内容、读取中断及超过 32 MiB 分别记录。
- 五次失败的归档在一小时后可补试一次。历史记录到期时间为零时可立即补试，空闲时每分钟最多取一条。开发测试用原链接过期、同一用户同一任务有副本的历史记录验证第六次归档，回读 640×400，新增生图请求为零。
- 工作台首次打开时等历史记录和分类存储都就绪再读。选片区常显「局部重绘」，并按记录展示当前图片的模型和渠道。画布 Agent 可定位待生成节点，选定一张成图后点「继续改图」将它加入下一轮对话。
- Ego Lite 开发环境使用隔离账号和模拟渠道。在两个全新站点存储中分别登录、切换云端并生成，均直接显示 640×400 图片和模型渠道。涂选区域后点「AI 修改」能收到结果。画布两轮对话依次触发 generate_image 和带图片引用的 edit_image，两次手动生成均回显。真实模型的商品一致性和改图质量待实测。
- 开发环境运行 `go test ./router/imagemedia -run 'TestImageArchive|TestArchiveProcessRestart' -count=1 -v`。登录后提交缺图、空图、坏图，上游均收到 0 次请求。11 张图重连后只发出一次 POST，延迟 10.5 秒的图片归档后回读为 640×400。图片任务复用已解析的表单字段和文件摘要。成功任务扣 2 点，截断、断开、413、空响应、损坏 JSON 各收到一次 POST，每次任务扣点为 0，账户余额保持 98 点。
- 工作台引用一张图或画布 Agent 指定一张成图后，输入「把杯身换成红色，保持 Logo 不变」，点「涂选区域修改」检查原图和文字。取消后检查草稿。涂选后点「AI 修改」才提交。Ego Lite 开发测试中，工作台取消后请求数保持 1，确认后变为 2。画布首次生成自动切换至备用渠道，继续改图沿用备用渠道，两个保存节点均有实际渠道和结果 ID。真实模型对标记区域和 Logo 的保留效果待验。
- 待实测真实渠道的多图任务、失败提示及外链归档。检查用户端和后台记录的任务 ID、提示、归档状态与结果图。

## 画布图片失效修复

线上表现：画布上的生成图变白块，预览是破图标。实测到的三类成因：节点还指着上游临时链接（前端转存失败后没人再管，上游删图就白屏）；服务端收下了 0 字节的上传；节点图片加载失败没有任何提示。

- 任务接口：图片任务已完成且结果归档就绪（后台「图片记录」显示「已归档」）时，`/api/v1/canvas/image-tasks/:id` 和 `/status` 批量接口对这些结果返回 `/api/files/<归档对象>/content`，第一张带 `storageKey`，并在 `source_urls` 里带回上游原链接。只换 `ready` 的位置，归档中、归档失败的位置仍返回上游链接；base64 结果不动。前端拿到这类地址不再下载重传。需实测：后台显示「已归档」的任务，生成完成后节点地址是 `/api/files/...`；多图任务（拆图层）每一层都有服务端地址和 `storageKey`。
- 存量修复：打开画布时，对「已完成、还指着上游外链、没有 `storageKey`、带 `imageTaskId`」的节点重拉一次任务，按 `source_urls` 把节点和图层里的旧链接换成归档地址。从图层组提取出来的单层节点没有任务 ID，自己不会被选中，但只要图层组节点还在画布里，它引用的旧链接会被一并替换。重试节奏：生成完成后 15 分钟内每 30 秒重拉一次（归档是异步的）；超过 15 分钟的节点每次打开画布只重拉一次，那一刻归档还没就绪的话要等下次打开。每轮最多重拉 5 个节点。换地址不占撤销记录，撤销栈里的旧快照一并替换，撤销此前的编辑不会让旧链接回来；修复时若恰有编辑还没提交，那条快照在 1 秒后补扫一次，用户连续编辑超过 1 秒不停手则会漏掉，下次打开画布再修。同一任务里字节相同的结果（如空白透明层）会归档成同一个对象，多条原链接都映射到它。页面有保存错误（含版本冲突）时不执行；但请求发出后如果另一个页面刚好保存成功，这次修复仍可能只进冲突草稿。需实测：以前白屏的「已归档」节点打开画布后恢复显示；图层组里未转存的层和提取出的单层一起恢复；做过几次编辑后按 Ctrl+Z，节点显示的仍是归档地址；拆图层结果里有内容相同的两层时都恢复。
- 上传校验：`POST /api/v1/files` 拒绝空内容；声明类型或实际内容命中 PNG/JPEG/GIF/WebP 时必须能读出图片头，否则报「图片内容无效或已损坏」。SVG、AVIF 等服务端不解码的格式原样放行，不做整图解码，也不限制像素和大小。浏览器直传 WebDAV 后的登记接口（`/api/v1/files/direct`）服务端没有文件字节，只拒绝声明大小不大于 0 的，内容是否完好不校验。需实测：上传正常图片不受影响；上传空文件报「上传内容为空」；把一段文本改名为 `.png` 上传报「图片内容无效或已损坏」。
- 失效占位：节点图片加载失败时显示「图片已失效」，不再是一块空白。缩略图预览加载失败会改看原图；外链原图失败时先经服务器代理重试一次，仍失败才显示占位。占位不会自动重试，网络恢复后要刷新页面才重新加载；节点地址被存量修复替换后会自动恢复。需实测：断网或让图片地址 404 时节点显示占位，刷新后恢复显示。
- 不在本次范围：工作流来源的图片节点（走另一套任务接口）、视频和音频结果（没有服务端归档）、归档失败的记录、已经存成 0 字节的历史文件。
- 新增测试：`go test ./service -run "TestArchivedImageResult|TestValidateUploadContent" -count=1`；`go test ./router/imagemedia -run TestImageArchive -count=1`（在原有流程上补了断言：归档就绪后单条、批量接口返回归档地址、`storageKey` 和原链接，多图任务逐个位置检查；去掉归档挂载后这条会失败，已验证）；`node --test "src/app/(user)/canvas/utils/canvas-archive-repair.test.ts"`（`web` 目录下，3 条，含字节相同的结果归档成同一对象、重复结果链接、前端转存成功三种映射）。本机均通过。撤销栈替换在页面组件里，没有自动化测试，按上面的「需实测」验证。
- 已知开销：存量修复每轮会对每个归档地址发一次文件信息请求（很小的 JSON，图片本身走浏览器缓存），只在打开画布和生成完成后 15 分钟内发生。

## 多 agent 评审修复：必现问题

- 服务启动时，普通图片和音频任务中断后标记为失败，工作流任务由轮询器续上。普通图片任务按用户和任务 ID 核对扣点、退款流水，在同一事务内标记中断并退还净扣点。已复测图片任务刷新后显示失败且可重试。音频任务中断后的页面回显仍待验证。
- 画布撤销栈：任务轮询只回写进度、耗时时不再占用撤销记录。此前每 5 秒一次进度回写占一步，一次长视频生成就能把 10 步撤销记录全部挤掉。工作流批量出图时，连线没有变化也不再生成新列表（新列表同样会被当成一次编辑）。需实测：生成期间和完成后按 Ctrl+Z，每次只撤掉一步真实编辑；用画布工作流一次出多张图再测一遍。
- 画布快捷键：裁剪、局部编辑、切图、超分、换视角、音频裁剪、本地工作流、历史、清空确认、素材选择、图片预览、信息弹窗和像素编辑器打开时不再响应画布快捷键；焦点在右侧助手面板里时，删除、撤销、全选也不再作用到画布。需实测：像素编辑器里按 Ctrl+Z、Delete 只影响编辑器；各弹窗仍可用 Esc 关闭，关闭后快捷键恢复。
- 局部编辑重试：标记图先转存拿到 storageKey 再作为参考图。此前标记图只以 base64 存在、不进节点参数，结果节点点「重试」必然提示「参考图片已丢失，无法继续重试」。弹窗和助手两条路径都已改；点确认后弹窗先关闭并显示「正在准备局部编辑...」，直到标记图转存完成，期间不会重复提交。需实测：局部编辑的结果节点点重试可以重新提交并带上同一张标记图；服务端存储较慢时能看到加载提示。
- 画布保存：打开项目时异步转存的 base64 图片，现在只在保存时合并图片相关字段。此前会用打开时的整份节点数据覆盖，本次会话里改过的提示词、参数、分组和状态会被盖掉。需实测：打开含 base64 图片的画布后立刻改节点提示词和分组，保存并刷新后修改还在。
- Firefox 滚轮缩放：画布、像素编辑器、图片预览的滚轮缩放统一换算成像素（Firefox 按行上报，此前一格的缩放幅度只有 Chrome 的约 1/30）。Chrome、Edge 行为不变。需实测：Firefox 中三处滚轮一格的缩放幅度与 Chrome 接近。
- 像素编辑器文字：新增文字以画布中心对齐，比画布宽时自动缩小字号（最小 8px）。需实测：输入一长串文字后添加，文字居中且两侧不被裁掉。
- 音频设置弹层：在下拉里选选项不再让弹层关闭，与视频设置一致。
- 工作流任务状态：任务交给后端后，任务卡片和系列提示词草稿标记为完成，不再一直显示运行中、草稿也无法再次生成；部分任务创建失败时提示带上失败数量。需实测：后端任务模式下运行工作流和系列生成，卡片显示成功、草稿显示已完成，改提示词后可再次生成。
- 生图、视频工作台：「生成」「重试」等提交入口 0.5 秒内的重复触发只提交一次。需实测：工作流模式下双击生成只产生一批任务。
- 素材库：单个素材解析失败不再让整个素材库加载失败（此前水合出错后会把空列表写回本地，等于清空素材库）；删除素材、清理未引用文件时，视频历史里的首尾帧和视频、音频参考也计入引用。需实测：素材库和账号同步正常加载；删除一个曾用作视频首帧的素材后，该视频历史的首帧仍能显示和重试。
- 新增测试：`go test ./repository -run TestFailInterruptedCanvasTasks -count=1`；`node --test` 运行 `web/src/app/(user)/canvas/utils/` 下的 `canvas-history.test.ts`、`canvas-viewport.test.ts`；`web` 目录下 `bun test --isolate ./src/stores/use-asset-store.test.ts`（去掉素材库修复后这条用例会失败，已验证）。本机均通过。其余改动没有自动化测试，按上面的「需实测」人工验证。
- v1.1.7 已部署到内网服务器（宝塔容器编排 `infinite-canvas-cloud`，`192.168.1.4:2325`）：镜像版本固定在项目 `.env` 的 `IMAGE_TAG`，改成新版本并保存会自动拉取并重建，`canvas-webdav:local` 拉取报错属正常。部署后 `/api/health` 返回 ok、首页 200，启动日志无报错。上面的「需实测」项目前只做了这一步基础检查，功能还需在该环境逐项验证。

## 画布底部工具栏

- 修复底部工具栏横向滚动条闪烁：原内层用 `overflow-x-auto`，窗口变窄或撤销/删除按钮出现导致内容宽度越过阈值时滚动条反复显隐、一闪一闪。改为按可用宽度算容量（viewport 减去两侧 inset 与固定项，每工具约 40px），放不下的工具自动收进「更多」菜单，去掉 `overflow-x-auto`；更多菜单改为显示 hidden + 自动收起的工具（moreTools），引导回放定位同步改用 moreTools。需实测：拖动窗口变窄时不再出现滚动条、溢出工具进入「更多」可点、恢复宽屏工具回到工具栏。

## 像素编辑弹窗交互修复

- 修复像素编辑弹窗选区工具指针捕获卡死：画框/套索时 `onPointerDown` 调 `setPointerCapture`，但松手若落在画布外 pointerup 不落到 canvas，捕获残留会吃掉后续所有点击（"整个网页点不了"），鼠标移动还继续画框（"超过容器还是选框"）。给 `onPointerUp` 加显式 `releasePointerCapture`（用 captureIdRef 记录 pointerId），把清理逻辑抽成 `clearPointerState`，加 window 级 `pointerup`/`pointercancel` 兜底，并在 `onPointerMove` 检测 `buttons===0` 仍有绘制状态时自愈（覆盖松手在浏览器窗口外、pointerup 彻底丢失）。已用 playwright e2e 验证：画布内按下→画布外松手、以及 pointerup 丢失注入 buttons=0 移动两种场景，捕获均释放、套索按钮仍可点、鼠标移动不再画框。若用户仍复现旧行为多半是浏览器 HMR 断开未加载新代码，需硬刷新。
- **真正根因（用户报"一选选区整个页面点不了、三工具用不了"）**：智能选择/选框/切图三个 Dropdown 的触发按钮被 antd `Tooltip` 包裹，点开下拉后 tooltip 浮层仍悬停并盖住下拉菜单项（`ant-tooltip-container intercepts pointer events`），导致点菜单项时 onClick 不触发、tool 没切换（操作条不出现），点击落到浮层上像"页面点不了"。修复：这三处去掉 Tooltip 包裹，改用 button 原生 `title`/`aria-label`。playwright e2e 全绿：魔棒/快速选择/对象选择三个工具都能选中并生成选区、选区后页面各按钮可点、复制选区/添加蒙版/删除选区/填充选区四操作画面均生效。教训：antd Dropdown 触发器不要包 Tooltip，悬浮浮层会拦截菜单项点击。


## 画布图片工具栏

- 图片上方分为编辑和 AI 两行，自定义预览同步分组，窄屏溢出项进入更多。换视角打开 3D 导演台产品模式。
- 新增「像素编辑」入口：本地贴图、擦除、自由变换、调色、旋转翻转、文字水印，全部浏览器本地处理不经 AI；确认后生成带图层的合成节点，图层可下拉查看、单独提取、一键展开，下方同时保留 prompt 面板可继续交给 AI 迭代。编辑器内部撤销独立，退出只在画布历史落一次。
- 图片节点工具栏第三行「AI本地模型（快）」改回工作流按钮平铺：按短名长度估算宽度依次填充，放不下的收进末尾「…」下拉（全部放得下则不显示下拉）。像素编辑为快捷工具默认项（配置键升到 v8）。需验证：工作流按钮平铺显示、窄屏溢出进下拉、点击正常触发工作流。
- 像素编辑弹窗返工：右侧改为与其他编辑器一致的分组卡片布局（标题+描述+分区）；擦除放开到原图层（可擦成透明）；文字可选颜色、默认深色且单独按钮添加；预览画布限制最长边 1400px、擦除笔迹用离屏 buffer 实时预览、仅松手时编码一次，解决 4K 图上操作卡住；旋转/翻转后的指针命中按逆变换修正。需验证：4K 图擦除跟手不卡、原图层可擦、深色文字可见、旋转翻转后擦除位置正确。
- 像素编辑弹窗交互补强：①编辑区 canvas 从 `max-h-[64vh] max-w-full` 改为 `w-full h-full object-contain` 填满容器（解决"图片只能框在小区域、到不了棋盘格其它位置"），pointerToPainted 加 object-fit letterbox 换算修正；②Shift 等比：resizeLayerFromCorner 加 keepRatio 参数（按住 Shift 按图层宽高比等比缩放），裁剪拖拽也支持 Shift 覆盖 lockRatio；③文字水印面板改为仅 tool==="text"（点 T）时显示；④支持拖图片进编辑区(onDrop/handleDrop)和直接粘贴剪贴板图片(paste 监听)，都走 replaceCanvas 作为新画布载入。需实测：图片可在整个编辑区移动、Shift 四角等比、点T出文字框、拖入/粘贴图片成功载入。
- 套索改画开放线：用户反馈"套索为什么是画圈，不是画线吗"。render 里套索绘制原 `context.closePath()` 自动从终点连回起点形成闭合圈，改为不闭合、按手绘线原样显示；执行填充/复制/蒙版时各自内部仍 closePath 保证区域有效。需实测：套索画的是开放线、点填充仍能填充闭合区域。
- 像素编辑关闭按钮恢复：之前把Modal自带X设为closeIcon=null、只在工具栏末尾放X，用户反馈"关闭按钮不见了"(工具栏X在长工具栏右端看不到)。改回恢复Modal右上角默认X(styles.close top/right 14 zIndex2)，删掉工具栏末尾那个X避免重复，X图标import去掉。需实测：弹窗右上角有关闭X。
- 查看大图改为按选中图层：原来固定显示 activeImage.dataUrl(原图)，加进来的图层/选中图层不生效。新增 openViewLarge：有 selected 则显示该图层内容(canvas.toDataURL或dataUrl,远程URL走getProxyUrl)，无选中才用 compositePixelLayers 生成合成图；largeSrc state；Modal 标题动态显示图层名。需实测：选中不同图层点查看大图显示对应图层、无选中显示合成图。
- 像素编辑弹窗加高：外层容器 `max-h-[86vh]` 改 `h-[92vh] min-h-[560px]`(固定高度而非上限)，编辑区 flex-1 自动拿到更多垂直空间。需实测：弹窗上下更高、图片容器更大。
- 像素编辑工具"用不了"深层修复(实机定位)：①新加图片撑大：addPastedImage 改 fitToStage 自适应。②填充工具用不了：fill 工具原 onPointerDown/Move 无画选区分支(只有marquee/lasso)，改成 fill 也能画矩形选区。③**远程URL图片加载失败**：实机发现上传图在节点里是远程/blob URL，弹窗渲染核心 canvas-pixel-edit.ts 的 cachedImage/loadImage 直接 `image.src=src` 无代理→加载失败→图片不显示→填充/擦除/蒙版都无 canvas 可操作。给 canvas-pixel-edit.ts、弹窗 loadImage、image-utils.readImageMeta 都加 getProxyUrl(data:/blob: 直接用)。cachedImage onerror 清缓存避免永久pending。④裁剪框绘制去掉 !pending 限制(图片未加载时也能画框)。实机验证裁剪生效(尺寸1162x589→493x250)。需实测：上传的图能正常显示、填充/裁剪/擦除可用。
- 套索圈"看不见"修复：实机验证套索 selection 状态正常(画圈后删除选区按钮变可点)，问题是选区线用 `strokeStyle="#fff"` 白色虚线，在浅灰容器(#d9d9d9)和白色图片上几乎看不见→用户以为"圈没出现/残缺"。改为双描边：先白色衬底(lineWidth 3)再蓝色虚线(#2563eb, setLineDash [6,4])，任意底色都醒目。教训：canvas 交互反馈线要考虑背景对比度，别用单一白色。
- 像素编辑工具批量修复(用户报多个用不了)：**核心根因**=render useCallback 依赖无 selection/cropRect，setSelection/setCropRect 后 render 不重建→useEffect([render])不触发重绘→套索圈/裁剪框/选区都画不出来。修复：render 依赖加 selection,cropRect。其他：①取色显示RGB值(hexToRgb) ②擦除累计：beginErase 优先基于layer.canvas继续而非每次从dataUrl重建(之前擦除一次性) ③复制选区 copySelection(选区像素提取成新图层可移动)、添加蒙版 addMask(destination-in保留选区内) ④图层列表加复制图层按钮(duplicateLayer) ⑤切图切片紧密排列不加gap(避免散出画布遮盖) ⑥X关闭按钮从顶部独立行移到工具栏最右(closeIcon=null+工具栏末尾X)。需实测：套索/框选能画出圈、裁剪框出现、取色显示RGB、擦除可累计、复制选区/蒙版/复制图层可用、切片不遮盖、X在工具栏行内。
- 像素编辑图片改自适应容器大小：用户截图图片打开是巨大特写(原图3840x2160原尺寸放入1162x589画布导致溢出只显示局部)。新增 fitToStage(w,h,stage)：按容器92% contain 缩放(scale=min(stage.w*.92/w, stage.h*.92/h, 1))居中。同步初始化与异步meta校正都用fitToStage，图片完整自适应显示；需要放大用户用四角手柄。需实测：打开弹窗图片完整铺在画布内(不溢出不特写)。
- 工具栏旋转/翻转改为作用于选中图层(PS行为)：用户指出工具栏翻转/旋转应像PS一样针对选中图层而非整图。rotateSelection(steps)/flipSelection(axis)：有 selected 则 updateLayer 改 layer.rotation/flipH/flipV，无选中才改整图 transform。工具栏4个按钮 tooltip 动态显示"(选中图层)"或"(整图)"。删旧 rotateCanvas。需实测：选中图层点旋转只转该层、四角手柄跟随、无选中时转整图。
- 像素编辑"图不见"二次修复 + 调色数值可编辑：用户再次反馈弹窗空(图层0)。真因=ResizeObserver effect 依赖[open]，destroyOnHidden 下 effect 执行时 stageRef.current 仍为 null，`if(!el)return` 后再不执行→stageSize 永远0→初始化effect永远return。修复：改 callback ref `setStageRef`，容器挂载时立即 measure 并 observe(用 stageObserverRef 管理 disconnect)。调色4项右侧数值 span 改 InputNumber(min/max同滑块,onChange更新adjust)。需实测：打开弹窗图片立即显示(最重要)、调色数值可直接输入。
- 像素编辑删右侧"选中图层"块（用户确认全删，认为和工具栏重复）：删掉选中图层区的旋转角度/水平翻转/垂直翻转/删除整块；图层删除功能移到左侧图层列表(非base层加红色垃圾桶按钮，onClick pushHistory+过滤+重置选中)；删不再用的 deleteLayer 函数和 InputNumber import。工具栏保留整图翻转/旋转。需实测：右侧无选中图层块、图层列表能删除图层、工具栏整图翻转旋转仍正常。
- 像素编辑新增轻量PS工具（用户按场景选）：①Modal关闭X从弹窗外(top/right -34)移回弹窗内(top/right 12)，body paddingTop 40 让X独占顶部避开工具栏；②新增选框M(矩形/椭圆Dropdown)、套索L、取色器I、填充G工具：选区存原图坐标Selection state+ref，render画蚂蚁线(sourceToPreview转换)；取色器从预览canvas getImageData取色到pickedColor；applySelection(op)作用选中图层离屏canvas，toImage把原图坐标转图层像素坐标，clip后delete(clearRect透明)/fill(fillRect pickedColor)，结果挂layer.canvas延后编码。选区操作条显示颜色选择器+删除选区/填充选区按钮。需实测：M框选矩形椭圆、L套索自由选区、I取色、G填充、删除选区擦透明、选区不串图。
- 像素编辑弹窗修复与UI调整：①修复"图层0/图不见"严重bug——初始化原来依赖异步readImageMeta(3秒超时)+images数组引用变化导致不初始化；改为同步建layer(用client-page传入的node.width/height，PixelEditorImage加width/height字段)立即显示，再异步校正真实尺寸。②底色`#1e1e1e`→`bg-[#d9d9d9] dark:bg-[#2b2b2b]`变浅。③调色4项改为单行(标签w-12+Slider flex-1+数值w-9)。④"还原/undo"移到工具栏最右侧；去掉底部"取消"按钮(右上X代替，走requestClose未保存提示)；"保存此图"改名"保存并添加至画布"。需实测：打开弹窗图片立即显示、底色变浅、调色单行、底部只剩一个保存按钮、右上X关闭有未保存提示。
- 提示词面板切换节点内容不更新修复：用户反馈"编辑框内容一直跟随到新图片"。根因 `CanvasPromptChipInput` 的 useLayoutEffect 有焦点保护 `if (document.activeElement === editor && value === lastEmittedRef.current) return`，切换节点时编辑器 DOM 可能不重建导致旧文本残留。修复：`canvas-node-prompt-panel.tsx` 两处 `<CanvasPromptChipInput>` 加 `key={node.id}`，节点切换强制重挂载重置 DOM。需实测：选中不同节点打开提示词面板，内容随节点正确切换、输入正常。
- 像素编辑支持多图切换与独立保存（用户要求）：client-page `pixelEditorNodeId`→`pixelEditorNodeIds:string[]`，底部工具栏 PS编辑收集所有选中图片节点；弹窗 props `dataUrl`→`images:{id,title,dataUrl}[]`、onConfirm 带 imageId。弹窗内用 statesRef 缓存每张图 EditorSnapshot(size/layers/selectedId/adjust/transform/history)，activeIndex 切换时 capture/apply 快照；initialStatesRef+fingerprint(layers 用 canvas 占位符)检测未保存改动；底部笔刷大小条位置改多图缩略图切换条(未保存黄点/已保存✓)，笔刷大小移到右侧面板；"完成并合成"改"保存此图"(saveCurrent 合成后 onConfirm(imageId) 生成新节点并标记saved)；关闭/取消走 requestClose，有未保存图时 Modal.confirm 提示。需实测：多选图片打开弹窗、缩略图切换各图编辑状态独立、保存此图生成新节点并显示✓、未保存关闭提示、单图流程仍正常。
- 像素编辑导入与工具栏整理（用户反馈）：①拖放/粘贴挂到整个编辑区容器(stageRef)不再只挂canvas，容器加拖拽高亮(dragOver state, onDragEnter/Over/Leave/Drop)；粘贴补 clipboardData.items 兜底；②工具栏"替换图片"→"添加图片"带文字，accept 加 .psd，新增 `psdFileToDataUrl`(ag-psd readPsd + initialize-canvas 合成可见图层为 PNG)；③删掉工具栏末尾关闭X和more下拉，把more里的锁比例(Scan图标)/图片信息(Eye)平铺到工具栏；Modal 自带X用 styles.close top/right -34 外移。需实测：拖图到深灰容器空白区成功、Ctrl+V粘贴成功、PSD导入成功、工具栏无重复X。
- 像素编辑弹窗画布系统重构（用户5点反馈）：①PS编辑按钮去蓝色圈改朴素带文字样式；②工作画布改为=编辑区容器尺寸(ResizeObserver stageRef→stageSize)，canvas内部像素=容器尺寸、CSS=容器尺寸1:1，viewScale 直接作用于绘制(drawScale=viewScale)——解决"图片只能框在小区域"和"放大缩小无效"(之前object-contain抵消viewScale)；背景棋盘格改PS深灰#1e1e1e；③新增切图(Scissors按钮Dropdown选2×2/2×3/3×3/4×4，用splitDataUrl把选中图层切片成多个图层平铺)；裁剪保留；④右侧选中图层区去掉重复的"缩放"和"擦除"，保留旋转/翻转/删除。上传/拖拽/粘贴图片改为作为新图层叠加(addPastedImage)。需实测：图片可拖到整个容器、缩放真生效、背景深灰、切图/裁剪可用、右侧无重复控件。
- PS 编辑入口收敛：悬浮工具栏移除「编辑(PS功能)」整行（PS 功能已全部在弹窗），`ImageToolRows` 不再渲染 edit 行、把「更多」下拉移到 AI 线上渠道行末尾；底部工具栏 `canvas-toolbar.tsx` 左侧（选择按钮后）新增独立「PS编辑」按钮（ScanLine 图标，仅选中图片节点可点），经新增 prop `onPixelEdit` 由 client-page 打开 `setPixelEditorNodeId`。需实测：悬浮工具栏只剩 AI 行+本地模型行、底部 PS编辑按钮点击弹窗、未选图片时按钮禁用。
- 像素编辑弹窗二次优化（用户给截图）：①工具栏改 PS 风格纯图标按钮 + tooltip（去掉文字、size-8 紧凑、分组细分隔线 ToolDivider、当前工具蓝色激活态），支持移动/擦除/文字/替换图片/裁剪/下载/撤销/旋转/翻转/缩放/查看大图/更多。②图片可在整个编辑区自由移动+缩放：工作画布 = 图片尺寸×1.5（WORKSPACE_FACTOR/makeWorkspace），图片居中放入带留白画布，可在其中拖动/四角缩放，导出含留白。③右侧压缩：图片信息压成紧凑两行（尺寸/图层/处理/缩放），调色区 p-2.5+space-y-1 紧凑，图层区 flex-1 占满剩余高度。需实测：工具栏图标对齐、图片在留白画布内移动缩放跟手、右侧图层区够大。
- 像素编辑弹窗重构为 5 区布局并加大：弹窗宽 1600（原 1180）、最高 86vh。①顶部工具栏分组：移动/擦除/文字 + 替换图片/裁剪/下载 + 撤销/旋转/翻转 + 视图缩放(缩小/百分比/放大/适应/查看大图) + 更多下拉(锁比例/图片信息/下载/重置视图)/关闭；②左侧大编辑区(画布可随意移动，裁剪模式拖拽框选+应用/取消，笔刷大小条)；③右上图片信息区(尺寸/图层数/处理方式/缩放)；④右中调色(亮度/对比度/饱和度/色温)+选中图层控制+文字水印；⑤右下图层区+还原/取消/完成。新增裁剪(拖拽框选、可锁比例、应用则画布缩到框内并平移各图层)、下载合成图、视图缩放、查看大图。需实测：五区布局在明暗主题对齐、裁剪/下载/缩放/查看大图各功能正确、编辑区图片拖动缩放正常。
- 注意：git 历史曾发生回退(reset 到 48b7b23 后 cherry-pick)，导致像素编辑优化提交(性能/图层框/替换画布)一度丢失；已从游离 commit 46f2f37 恢复完整文件。后续改动前先确认工作区代码版本。
- 像素编辑上传图片改为「替换画布并自动贴合图片尺寸」（用户选画布自动贴合）：`replaceCanvas` 把上传图设为 layer-base、size 改为该图 meta 尺寸、清空旧图层/历史/调色/变换，图片铺满画布不留透明边；按钮文案改「上传图片（替换画布）」。addImageLayer 仅保留给文字图层用。需实测：上传宽扁图后画布贴合、无透明边、可继续擦除/文字/缩放。
- 像素编辑选中图层加可视化选框与四角拖拽缩放手柄（用户反馈"图层没有拉尺寸的功能"）：move 工具下选中图层画蓝框 + 四角白方块；拖角点直接改图层 width/height 与位置，对角固定。坐标换算用 `canvas-pixel-edit.ts` 新增的 `layerHandlePoints`/`previewToSource`/`resizeLayerFromCorner`（支持整图旋转/翻转与图层自身旋转/翻转）。pointerToCanvas 统一改用 previewToSource。需实测：拖四角能等比/自由拉伸图片、对角不漂移、旋转翻转后位置正确；透明棋盘格区域是画布留白（上传图按 0.8 缩放居中），拉角点可放大铺满。
- 像素编辑擦除/拖动卡顿修复（用 playwright 实测定位，非猜测）：实测——4K 图纯绘制仅 0.02~0.09ms/帧、4K 解码 4.5ms，但 **4K PNG toDataURL 编码 ~590ms、toBlob ~830ms 且同样阻塞主线程**。真正根因是原 `onPointerUp` 每笔擦除松手都同步 `toDataURL` 编码整张 4K buffer。修复：① `PixelEditLayer` 加可选 `canvas` 字段作实时绘制源，擦除松手只把离屏 canvas 挂到图层、立即重绘，绝不在交互路径编码；dataUrl 延后到「完成并合成」由 compositePixelLayers 一次性生成。② `canvas-pixel-edit.ts` 加 `paintCompositeSync`（图片命中缓存时零 async/await）+ 模块级 `decodedImageCache`；`filterString` 默认调整返回 `none`（避开 canvas 软件滤镜管线）。③ 弹窗 `renderRef`+`scheduleRender` 走 rAF 不经 setState，移除 `strokeTick`。④ 图层缩略图改 memo 化 `LayerThumb`，优先用内存 canvas，避免 `<img src=4K dataUrl>` 反复解码。实测新方案每帧合成 0.09ms（最大 0.5ms）。需实测：4K 图连续擦除每一笔都跟手、无松手卡顿；完成后图层快照正确。

## 画布换视角

- 换视角使用画布默认生图模型和渠道，不继承原图模型。Ego Lite 添加背视图后，水平角度 -180°、180° 均禁止再添加，-179° 允许。开发页前两项模拟请求均包含画布模型，随后跳回登录页；不同来源模型及全部结果回填待复测。
- 同一画布的换视角请求最多同时提交 2 个，不限制服务端已接收的任务数。独立断言验证 8 项请求中 1 项失败、7 项成功，峰值 2；排队时取消和删除各 1 项，仅提交 6 项。

- 图片上方和底栏共用「换视角」。无选图时可选画布图片或上传。八个预设可多选，自由机位按需加载 Three.js。示意相机不参与生图，实际只发送产品原图与各机位要求。场景导演台仍可从导演台节点打开。
- Ego Lite 开发页实测上传、双入口、切换原图视角及添加两个机位。左右 45° 的视口截图每隔 4 像素采样，桌面和 390px 窄屏分别有 5142 和 833 个采样点变化。
- 测试标签页拦截四面图请求并模拟失败：正、背、左、右各一个请求，4 个失败节点横坐标相同，纵向间隔 132px，4 条连线起点相同。真实出图、重试、比例和遮挡面一致性待测。

## 全景图节点：通用抗变形提示词

- 全景固定提示词 `COMMON_PROMPT` 末尾新增一句通用几何约束：画面几何自然、避免物体被不合理拉伸扭曲变形、透视符合真实空间。不指向具体形状，对厨房/草地/球场/各类产品都适用，不加"横平竖直"这类只对方正建筑有效的词。
- 预期效果有限但无副作用；几何错误属内容级问题，此句只做同方向加强，不改动生成逻辑、查看器配置和用户输入拼接方式。

## 全景图节点：使用引导文案

- 空全景节点中间显示简短引导：想象站在场景正中央、上传物品围绕四周、写下场景和物品方位，并给出厨房摆放示例；不显示图片占位图标，只留文字。普通图片节点仍显示图标 + "空图片节点"，不受影响。
- 节点小输入框与放大编辑弹窗的占位说明均改为通俗引导：说明站在场景中央、场景类型、物品分别摆哪个方向，并附厨房示例。小输入框用较短版本以适配默认高度，弹窗用完整版。
- 两处文案均使用画布主题 token，浅色深色主题下可读；不改动生成逻辑和默认提示词组装。

- WebDAV 同图重传：复用归档前验证原文件，缺失或损坏时原位修复并回读；网络异常应报错且不覆盖。

## 灵感画廊分页

- 画廊先排除空封面再计数和分页，日期格式不匹配的记录后排，同时间按 ID 排序。连续三页无新增可展示图片时停止自动请求，仍可手动继续。提示词库应保留纯文本记录。

## 生图工作台：中间看图，右侧历史

- 评审修复：查看时按图片 ID 聚焦。新批次保留原始张数，旧批次按仍可确认的独立任务数回填，单张重试不扩大到整批。实时与已保存记录使用相同分类条件，关闭抽屉不计算搜索和分类。
- `node --test "web/src/app/(user)/image/image-history.test.ts"`：4 组通过，覆盖 1 到 10 张、序列化恢复、部分失败、拆分输出、重试张数和分类边界。
- Ego Lite 开发页，测试标签页内临时 React 样例（4 条同批记录、2 条实时任务）：关闭抽屉输入时分类字段读取 0 次；B 分类只显示 live-B 和 saved-2。查看后显示第 3/4 张，草稿仍为 keep-draft-typing；点击复用后提示词为 saved-2，张数从 1 变为 4。已恢复 1 张和全部视图。未调用模型或写入真实历史。
- 生图页移除左侧作品和顶部全部、分类、新建。右侧历史可折叠，展开管理可搜索、分类和批量操作。查看不回填，点击复用参数才回填。新批次逐张保存，共用批次 ID 前缀；不根据时间或提示词推断旧批次。
- Ego Lite 开发环境：从首页进入生图页，账号无记录。历史栏宽 104px，收起并刷新后宽 32px。390px 窄屏仅显示历史按钮，文档宽 390px。
- 仅在测试标签页的 React 状态中放入三条样例记录：同批两张图并排宽度各 398px，点击后单图宽 804px，切换 1/2、2/2、返回对比、切换历史后输入框都保留 `draft-check`。搜索 `solo` 后只剩一条，点击查看关闭抽屉且保留草稿。
- 未验证真实模型生成、任务进度和重试请求、批次同步后恢复、分类写入、批量下载和删除。未测试其他工作台。

## 生图工作台：默认侧栏和提示词布局

- 宽屏无布局记录时默认显示侧栏。切换到底部或侧边后刷新，确认保留选择。窄屏仍使用底部布局。
- Ego Lite 开发环境：首次从首页跳转时脚本加载失败，重载后无布局记录时侧栏宽 360px。切换到底部、侧边并分别刷新后，工作台宽度依次为 896px、360px。窗口缩至 390px 后仍保留侧边偏好。
- 视口高度从 905px 增至 1200px，参数下方输入框高度从 110px 增至 405px。输入 4000 字符后内容高度为 1768px，输入框内部滚动，生成按钮顶部仍在 1131px。未提交生成请求。

## 后台图片记录：新图逐张异步归档

- 全局 WebDAV 开启全量同步并允许该账号使用时，普通和工作流任务完成后分别检查多图缩略图与原图；删除画布、隐藏历史、原链接失效后，已归档图片仍应可读。历史记录不批量回填。
- 关闭存储或模拟校验失败，刷新后台确认显示待重试和原因，不影响生成状态。单进程两个处理器，失败后间隔 5 秒、30 秒、2 分钟、10 分钟重试。没有可用副本时第 5 次失败停止；已有暂存时改为每小时重试，暂存满 24 小时后最后尝试一次，失败则清理并显示归档失败。
- 先在 `data/image-archive` 暂存再上传，最多 16 份，每份最多 32 MiB；临时盘写满时仍尝试直接归档，但不保证中断恢复。重启后依赖持久数据卷和任务租约到期。文件缺失或哈希不符时用已验证的同内容图片修复，网络异常不覆盖。容量判断依赖现有容量检查和 WebDAV 响应。
- 开发回归覆盖上传中断后独立进程重启、WebDAV 故障恢复、缩略图与原图、预览和归档复用下载、WebP 解码及暂存到期。长时间间隔通过调整测试数据库时间和文件时间验证。

## 后台图片记录：读取画布和生图工作台已存原图

- 已完成任务只有外链时，先按同一用户、画布、节点、结果任务 ID 或同一用户和工作台任务 ID 匹配生成结果。只读取归属一致且未删除的服务端文件，不使用参考图，不回写匹配成功的任务。
- `go test -count=5 ./router/imagemedia`：旧版画布缩略图和原图连续三次返回 502。修复后两种来源分别连续三次读取成功，原图逐字节一致，不访问过期外链；他人文件、被替换的节点和仅有参考图的记录均未返回图片。
- Ego Lite 隔离开发环境：图片源失效后，管理员列表同时显示两种来源的 160×100 缩略图，逐项打开 640×400 原图。没有可核实副本且上游已失效的记录仍不可预览。

## 后台图片记录：外链过期后查看生成图

- 普通图片任务完成前，服务端尝试将后台展示的首张外链图保存到任务已有的内联图片字段。列表不返回内联图片。下载失败保留外链，后台取图时重试补存；旧记录仅在任务已完成、原地址未变且没有存储键时补存。单进程内同一任务的并发请求共用一次读取。取图失败不缓存，页面可重试。
- `go test -count=5 ./router/imagemedia`：隔离 SQLite，普通用户通过任务接口生图，管理员查询。测试图片源到期返回 410，旧实现缩略图返回 HTTP 200 和错误 JSON。修复后每轮生成和下载各一次，连续读取三次原图与源文件逐字节相同；历史图四个并发请求只下载一次，后续三次预览不再下载。伪装成图片的 HTML 连续两次被拒绝且不覆盖原地址。
- Ego Lite 开发环境：本地测试渠道、两个不同来源分别登录普通用户和管理员。生图工作台提交 `Archive-E2E-125`，关闭用户页后使图片源失效。管理员禁用缓存，三轮均显示 160×100 缩略图和 640×400 原图，原图 SHA-256 为 `f28631f5cf7b8a21fd2e643f9c4c5fed36ec559b29185c03fb6be59ef2473a06`。无效图点击重试仍返回 502，其他图片正常。浏览器验证后新增的并发合并由接口回归覆盖。
- 未连接生产，也未调用付费渠道。未验证真实渠道出网、特殊工作流、超限图片和生产库容量。内联保存增加数据库占用。已失效且没有副本的外链不能靠重试恢复。

- 旧建模编辑页增加同账号标签互斥。开发环境管理员双标签实测：第二页等待，第一页保存方块并离开后第二页读取到 1 个对象，撤销回空场景。生产导航隐藏导演台，直达页及两条渲染接口限制为开发管理员，普通账号及生产模式仍待实测。
- 发布前回归：Go 全量测试通过，web 下 `bun test --isolate ./src` 96 项通过。非隔离运行存在画布测试模块替身污染，不作为通过依据。

## AI 导演台与工作台导航

- 通过开发导演台用 B0HCK5DR3G 的 112 件原工程生成运镜样片。长边 960 的初次尝试在 280 秒超时；改为长边 640 后耗时约 119 秒，页面保存的 H.264 为 640×360、6 秒、24 fps、无音频，解码 144 帧的校验值均不同。播放器跳至 3 秒继续播放，另一次任务取消后未发现对应进程或临时目录。390 像素视口下输入区与方案区相隔 16 像素。仅验证静态三维商品和相机运动，不是人物使用或广告交付规格。
- 开发站完整备份 12 版、8 张去重参考图。确认恢复前下载的备份保留选区和提示词，历史及图片与原始备份逐项一致；恢复后刷新当前模型仍有 112 件。模拟读取到损坏的第 13 版，页面提示具体编号，选择保留原稿并恢复后能重新打开原有 12 版。未在另一台设备实测。
- 开发管理员通过 walker-100 的 gpt-6.3-astra 单次修改第 93 件保鲜盒盖颜色，耗时约 3.9 秒，导出逐项比较仅颜色由 #338FB7 变为 #196FAC，另 111 件、机位与其他属性不变。撤销后以原场景推荐 Amazon 主图视频提示词，约 6.6 秒返回印度家庭厨房建议，点击采用前输入框为空，采用后可编辑；未自动触发建模。两次均未勾选发图。只有一个可选渠道，未核对账单。
- 草稿按账号在同一浏览器、同一站点串行编辑，需要支持 Web Locks 的安全上下文。开发站 Ego Lite 双页实测：首件选中后连续输入 12 个字符只写入一次，刷新保留选区及原文；第二页等待，第一页离开后第二页读取最新修改。切换版本时清除原部件的局部提示词。
- 同一开发管理员同时发出两次 Blender 导出请求，分别返回 200、429，未排队。`web/tests/studio-3d.ego.mjs` 的 `checkDirectorRender` 实测 1 MiB 工程带尺寸参数返回 200，多一个字节的工程返回 400。用 bpy 重开 182612 字节的边界工程，750 个部件编号连续，每件 18 个轮廓点，机位 [0, -20, 0] 米，50 mm，1920×1080。
- 用原 112 件商品工程验证机位：Blender 重开镜头 49 mm，距目标 208.30 厘米。开发站预览拉至 2000 厘米再返回，WebGL 同一对象的深度变化 1791.70 厘米，返回后可直接导出。390 像素宽度下视窗缩放前后可见像素变化，页面无横向溢出。
- 首页 `/3d` 为 AI 导演台，旧工程可从立方体进入 `/3d/modeling`。生图、视频、导演台左上角使用同一菜单。开发环境 `127.0.0.1:2327` 通过四页导航回归，生图切换侧边与底部布局，视频高级 A+ 选中 1920×1080 后恢复 1280×720。导演台 390 像素宽度下无横向溢出。
- 两张商品图组成 10 秒视频，拖选 4–7 秒调整字幕与运镜，撤销、重做、刷新后恢复四段和用途，播放 5–7 秒在末帧停止。导出在第 2 帧取消后重试成功，实测 H.264、1920×1080、25 fps、250 帧。3.8 和 7.2 秒无字幕，4.2 和 6.8 秒有字幕。实际文件为静图运镜无声视频。
- 开发环境管理员实测：空场景附 B0HCK5DR3G 商品图一张及文字，通过 walker-100 的 gpt-6.3-astra 请求一次，约 331 秒返回 112 个部件。原样预览并导出 JSON、1920×1080 PNG、Blender 工程。重开核对 112 个独立对象、49 mm 镜头。水槽显浅，窗边缺少墙面，尺寸是估计值。未制作真人使用视频，未验证正式环境。
- 另用手工构造的 529 件测试工程检查导入、旋转、采用机位、刷新、局部修改及撤销。点选蓝碗改材质，导出后其余 528 件与相机不变。该样例不是渠道输出。以下旧版本测试记录只对应当时版本。

## 全站响应与交互回归

Ego Lite 在 `127.0.0.1:2327` 使用同一管理员会话，预热后按相同顺序完整导航，改动前后各三轮。单位毫秒，按页取中位数。就绪点为巡检脚本核对页面标志、公开配置、适用的登录校验和目标请求后再等两帧，不代表所有图片和后台任务完成。`/prompts` 和 `/admin` 包含跳转，回调只测缺少授权参数的错误提示。使用统计返回格式异常，排除在汇总外。

| 入口 | 调整前 | 调整后 | 调整后首字节 |
| --- | ---: | ---: | ---: |
| 首页 | 1048 | 755 | 131 |
| 提示词入口 | 1432 | 899 | 111 |
| 登录 | 901 | 619 | 204 |
| 授权回调（失效） | 788 | 546 | 126 |
| 画布列表 | 1023 | 836 | 132 |
| 画布编辑（208 节点） | 1537 | 1182 | 139 |
| 3D 创作 | 1234 | 999 | 115 |
| 我的素材 | 948 | 611 | 142 |
| 素材库 | 1009 | 753 | 139 |
| 生图工作台 | 841 | 797 | 112 |
| 视频创作台 | 898 | 688 | 108 |
| 工作流 | 764 | 770 | 126 |
| 后台入口 | 1352 | 1332 | 128 |
| 用户管理 | 1102 | 1147 | 114 |
| 使用统计（错误提示） | 919 | 821 | 115 |
| 算力点日志 | 1087 | 977 | 124 |
| 图片记录 | 1016 | 884 | 102 |
| 视频记录 | 993 | 1006 | 138 |
| 模型成本价 | 1296 | 1085 | 119 |
| 提示词管理 | 1730 | 1369 | 124 |
| Skill 管理 | 1312 | 1086 | 115 |
| 素材库管理 | 1500 | 1155 | 122 |
| 系统设置 | 1481 | 1196 | 115 |

- 22 个可比入口的中位数从 1067.5 降至 938。逐次扣除首字节等待、逐页再取中位数后为 807.5 → 767。开发服务响应波动且同期有主题改动，不能把全部降幅归因于本轮代码。工作流、用户管理、视频记录另外交替测五次，中位数分别为 730、1087、850，不替换原始结果。首轮曾遇到首页 14794、首字节 14041，冷编译慢的问题尚未排除。
- `web/tests/canvas-sidebar.ego.mjs` 的 `checkAdminSearch` 在用户、提示词、素材、算力点日志页逐字派发 13 次输入事件，事件至下一帧的中位数依次为 88 → 17、126 → 20、110 → 20、46 → 17。核对未提交不查询、回车查询、清空及重置、选择日期带上最新输入。日志列表原始结果为 0 行。`checkWorkbenchPanels` 核对生图、视频桌面侧栏和 390 像素弹窗，开发账号作品为空，未覆盖复用有历史的作品。
- 合并启动状态更新后，首页、生图、用户管理、3D 的配置和会话写入合计各从 8 次降到 6 次。3D 空场景首次网格绘制 9 → 1，核对了桌面、窄屏拖动和桌面适应视图。画布两轮启动各有一次账号配置和一次素材请求，8 组提示词共 340 条与接口一致，滚动吸顶、切换和回滚通过。
- 开发服务进程在复跑的 72 秒内工作集由 6.03 增至 6.16 GiB，进程历史峰值 7.61 GiB。这不是浏览器内存，未验证长时间运行、生产性能、真实生成或外部授权。
- 使用统计单独复测：更换本地 Go 进程后重新登录，连续三次完整导航各请求一次统计接口，页面就绪 1007、859、812 毫秒，接口 74、29、33 毫秒。三次均显示同一组 8 次图片调用，金额未知 8 次，与本地任务表一致。原表计时仅代表错误提示，不与正常结果比较。

## 3D 创作首期

- 首页独立入口 `/3d`。Ego Lite 在开发环境从首页进入，添加方块和球体，锁定球体后连续修改方块宽度 10 次，验证撤销、重做、单对象恢复、解锁和刷新后保留两个对象及选中状态。草稿按账号保存在当前浏览器。`web/tests/studio-3d.ego.mjs` 的编辑检查需要无草稿的开发账号。
- 开发页导出 PNG、Blender 工程和 10 秒环绕 MP4，确认贴色、重开工程以及 120 个不同的视频帧。导出自动取景，不沿用预览视角。宝塔隔离容器用相同脚本单独试渲两个基础物体，未接入线上页面。
- Ego Lite 从 1388 切到 390 像素宽度后，两件物体均完整显示，可拖动视角、展开属性；未带登录凭据的导出请求首次超时，重试返回 401。
- 已提供文本模型与渠道选择。测试账号无可用文本模型，提交后提示先配置渠道，未验证真实 Astra 响应、同名模型跨渠道切换或费用。

## 用户导航与图片、视频工作台

- 生图和视频工作台的侧栏、展开面板、创作栏和放大编辑弹窗同步使用各自的明暗配色。Ego Lite 在 `2325` 实测两个工作台左栏均宽 48 像素，固定面板从 280 拖到 384 像素后，页头起点同步移到 432 像素。两页从提示词库填入 152 字后切换到素材库，编辑区均保留原文。320 和 390 像素下顶栏未溢出，390 像素下可开关素材和提示词弹窗。未验证历史作品回填或真实模型生成。
- Ego Lite 在 `2325` 用隔离图片文件和历史样本验证删除：复用四图后单删第二张，余下红、蓝、橙三张依次编号。再批删红、蓝后，原第四处引用指向橙色「图片1」，另外三处标记为「引用已断开」。未删除账号记录。
- Kling 工作台两种布局复用同一组 Amazon 尺寸。Ego Lite 用隔离 APIMart 配置逐项选择，V2.6 两处均为三项，V3 两处均多出 3840×2160。切换布局后分别保留 1080×1920 和 3840×2160。未调用模型。同名多渠道单测在原提交与当前工作区均未通过。
- 3D 空场景在 1388 和 390 像素宽度下旋转，再切换浅色、深色。对比视口内同一区域，旋转前后分别有 5825、3654 个像素的红色通道变化；切换主题往返后与旋转完成时相比，两次差异均为 0。
- 画布、图片、视频、3D 工作区分别使用暖米灰、薄荷绿、雾蓝、薰衣草紫，深色模式保留对应色调。新画布默认淡点阵，已有项目沿用保存的背景选项。Ego Lite 在 `2325` 核对了四页明暗色值和新画布点阵；3D 在 1388 和 390 像素宽度下拖动视角，地面点阵均随视角移动。未验证旧画布跨设备同步。
- 视频创作台空白页点击配图打开提示词库。底栏、放大编辑和普通侧栏共用画布提示词输入框。Ego Lite 在 `2325/video` 插入两张素材，输入 `@` 引用 `imgqa500-1`，拖到第二位后编号变为 `@图片2`，方向键移回后为 `@图片1`。已验证点击预览、切换布局保留文字和图片引用、390 像素触屏排序，320 像素下六个编辑工具同排。测试账号的模型菜单显示「暂无可用模型」，未验证真实生成、视频与音频引用或剪贴板图片上传。
- 用户端二级页由左上角箭头返回首页，点页面名切换工具；右上角保留配置、主题和账号。工作台默认使用底部创作栏，保留已保存的布局偏好。画布编辑器与管理后台仍使用各自的导航。
- 生图和视频的成果计数、页面工具与账号操作合为单行。桌面左栏复用画布的作品、素材和提示词面板；小屏保留编辑区入口，页面工具收进「更多工具」。Ego Lite 在 `2325` 验证两个工作台返回首页、布局切换、提示词与素材选择，生图插入 `imgqa500-1` 后预览为 1024×768，视频选择提示词后编辑区回填 161 字。320 与 390 像素宽度下顶栏未横向溢出。一次 `/image` 路由请求耗时 46.7 秒，慢加载仍待排查。
- 视频设置新增 Amazon 广告尺寸。通用面板逐个选择 1280×720、1920×1080、3840×2160 和 1080×1920 后，宽高、清晰度及横竖屏回显一致。竖版对应 Twitch / Amazon Publisher Direct。侧边布局选择 1920×1080 后切回底部仍显示 1080p 横屏。未实测专用模型、实际生成文件或广告审核。
- Ego Lite 登录后从 `127.0.0.1:2325` 首页点击生图、视频，到编辑区出现分别用时 1074、941 毫秒，刷新分别为 1765、1608 毫秒。刷新时两个页面各有一次历史和一次任务请求，均返回 200。另一次生图路由请求耗时 25.87 秒，同期开发日志显示编译 `/image`。首页也曾 60 秒未响应，不能判定间歇超时已解决。已看到首页视频入口显示「正在打开」后进入视频创作台。
- 在独立开发入口 `2327` 验证画布列表、我的素材、素材库、工作流、工作台切换与返回、设置弹窗、明暗主题和提示词库；管理后台侧栏仍有 10 个菜单项。390 × 844 窗口下，两个底栏的内容宽度和可见宽度均为 364 像素，参数面板可打开。手机首页导航进入图片页再返回，导航抽屉已关闭。
- 生图从素材库插入两张图片，输入 `@` 选择 `imgqa500-5`，拖到第二位后该图片和提示词引用同步从「图片1」变为「图片2」。图片和视频放大编辑后切换侧边布局，编辑文本均保留。视频设置可见任务数、清晰度、尺寸和秒数。
- 测试账号两页均无历史成果。待用真实成果验证原比例展示、复用、裁剪、放大、局部重绘、视频播放与重试；待用支持首尾帧的模型验证首尾帧传递。本次未调用付费生成，未部署。

## 图片右键与 AI设计师

- 图片右键直接显示 PNG、JPEG（白底）、WebP 和 Photoshop PSD 层数。普通图片可保存原文件；分层图片复制、保存和常规导出只合成可见层，PSD 还保留隐藏层及其可见性。分享 PSD 前注意隐藏内容。
- 「交给AI设计师」打开右侧「AI设计师」并引用图片。用透明图片测试居中、留白、纯色底和可选底部柔影；本地排版保留原图并连接分层结果，不自动抠图。对成品选择「提炼为 Skill」，检查来源和各步参数。
- 从 Codex 或历史记录交给AI设计师，应回到设计师对话并保留草稿，不重复引用；执行中不切换。设计师和 Skill 视觉复盘只发送分层节点的可见合成图。全隐藏时提示错误，不发送。复盘会另附勾选的上游图片，不想发送的原图需取消勾选。
- 在已登录的本地开发画布列表，用 Ego Lite 执行 `web/tests/canvas-designer.ego.mjs` 的 `checkDesigner(page)`，再用 Node 执行同模块的 `verifyPsd(dir)`，传入前者输出的目录。实测原图中心为 `#cc4400`，隐藏后两个请求及 PSD 合成图中心均为 `#e7e8ed`，PSD 隐藏图层仍为 `#cc4400`。
- 开发环境 Ego Lite 验证：连续交给AI设计师两次只有一份引用；800×600 的三层 PSD 隐藏柔影后，合成像素与另存 PNG 一致。原图经排版、裁剪、放大、对半切分得到 6 个节点、5 条连线，复盘单个成品显示 5 步。模型响应使用测试替身，真实模型选工具和 Photoshop、PhotoCraft 打开文件仍待验证。

## 画布引用、视觉预设与成品验收

- 图片或视频节点输入 `@`，按名称搜索当前画布的素材。选择未连接素材应自动连线；已连接的素材不重复连线。检查拖动排序、断开引用、撤销和刷新后，提示词缩略图是否仍对应原素材。使用配置节点输入时，不从编辑器追加无效的直连。
- 在普通和放大编辑里打开「视觉预设」。切换风格，重复点击取消；手写段落应保留。给已连接图片指定商品、角色或场景。视频额外提供运镜和节奏。检查断开的引用、缺少的编号、重复的同类预设及超时长时间段会在节点手动生成前提示。
- 在创作 Agent 中选中有内容的图片或视频，连续点击「成品验收」应只追加一份草稿和一份素材引用，不自动发送。使用已授权的视觉模型另测成品证据、视频时间点和无法判断项；自选 Skill 仍优先于内置导演规则。
- 开发环境 Ego Lite 已验证两图搜索连线、换序、普通和放大编辑预设、商品引用、断开提示、6 秒视频的 `2-9s` 拦截，以及图片验收草稿去重。直接删除连线再撤销，连线数为 `1 → 0 → 1`，恢复后指向原图节点。没有调用付费模型，未验证实际出片质量与模型验收准确率。
- 回归验证：通过开发画布设置回调指定首帧后，在编辑器用 `@` 追加侧面图。正面图从图片1改为图片2，两个引用的节点 ID 刷新后仍正确。6 秒视频拦截 `0秒至9秒`，包装文字「静置10-12秒」可进入模型配置。断开侧面图后，手动生成提示引用已断开；调用 Agent 的 `run_canvas_flow`，等待与不等待模式均返回 `invalid_prompt`，执行列表为空。仍需用可用渠道验证首帧选择器和实际生成。

## 全站启动性能

- 在本机 `bun run dev:compare` 的 2327 端口，用 Ego Lite 登录开发管理员账号。固定 `Sidebar-E2E-208` 的画布侧栏后，运行 `web/tests/canvas-sidebar.ego.mjs` 的 `measurePages(page)`。预热一轮，再连续测两轮。记录页面内容出现时间、HTML 首字节、脚本数量以及启动读取次数。跳转页以落地页计时；授权回调只验证缺少授权参数的提示。
- 图片、视频工作台的历史和任务列表，工作流列表、模型成本价和系统设置的初始化请求应各一次。手动刷新应重新请求。使用统计必须显示实际汇总才算通过，`invalid-response` 只表示识别出异常，不能计为零用量或统计成功。
- 首页两次打开「添加素材 → 我的素材」，切换素材库、关闭并重开，确认回到我的素材。前台两次打开「模型与设置」检查加载与关闭，后台检查账户菜单、版本内容和手动刷新。不要触发生成、同步价格或保存设置。

## 画布灵感库

- 画布左侧「灵感」与「作品」「素材」平级，外站在新标签页浏览。开启全局 WebDAV、全部素材云端同步并允许当前账号使用全局存储时，插件、粘贴、拖入、文件导入均保存到「我的灵感」。未启用时仍显示本机暂存，旧暂存不会自动上传。
- 账号 A 分享后，账号 B 刷新「团队灵感」可选择图片加入画布。检查撤回、删除后 B 不再能从团队库读取原图，已加入 B 画布的副本仍可加载。每页 24 张，选择仅针对当前页。
- 「采集素材」插件由管理员通过可信渠道分发仓库 `inspiration-extension/` 目录，不从 HTTP 网站下载。Chrome / Edge 在扩展管理页开启开发者模式，加载已解压的目录，检查扩展列表和工具栏显示网站图标。在浏览器里登录并打开一次画布网站（首页或画布详情页均可，`http://内网IP:端口` 或域名均可）即可自动获取登录状态，不用点扩展图标连接，也不用保持画布标签页打开。
- 连续采集逐张串行下载并直接调 `POST /api/v1/inspirations` 保存到全局 WebDAV 灵感库。登录过期（默认 7 天）返回 401 时清除缓存 token 并提示重新登录；退出登录或换账号后由内容脚本自动同步（SPA 内切换最多约 3 秒延迟），重新登录画布后无需手动重连。插件与导入同时写入同一张新图时，按图片 SHA-256 唯一键只保留一份。
- 刷新花瓣、Pinterest、站酷页面后，检查图片悬浮「采集」和右键「采集到画布灵感」。核对云端灵感库、去重、来源去参数、未登录提示（请先登录画布）和拒绝不支持的图片；仅采集网页当前展示的图片，不保证是原图。
- 多选后导出分享包，接收者从同一入口导入。包内仅含编号原图，不附来源链接和原文件名；原图可能自带拍摄信息。单图不超过 32 MB，包不超过 64 MB。
- 开发页实测：4 个文件去重后剩 3 张，选 2 张导出后逐字节核对原图，移除后导回，再次导入跳过 2 张。模拟拖入图片和带参数的来源后只保留来源路径，伪装成 PNG 的文本被拒绝。
- 独立开发环境双账号验证：A 分享 2 张后 B 的个人库为 0、团队库为 2；B 批量加入画布，A 撤回并删除后，B 刷新同一项目仍能加载 2 张，走 2 次鉴权读取，公开文件请求为 0。模拟 WebDAV 文件已删但数据库删除失败后，同图重新采集成功。24 张图首屏读取 18 张，峰值并发 2，滚到底部后读完其余图片。
- 修复采集插件在 Chrome / Edge 下所有图片都提示「暂不支持这张图片」：`worker.js` 原来用 `new URL("https://*.huaban.com/*").hostname` 取域名，Chrome 会把 `*` 编码成 `%2A`，截取后域名变成 `A.huaban.com`，导致页面和图片的域名判断全部失败。改为按字符串截取域名；`web/tests/inspiration-extension.test.mjs` 加了模拟 Chrome 编码的 `URL`，旧代码下现有用例会失败。已在本机 Chrome 159 加载未打包扩展验证：Pinterest 页面悬停出现「采集」、点击后能下载图片并走到「请在已登录的画布页点击扩展连接」（未连接画布时的正常提示）；花瓣、站酷的页面和图片域名在扩展运行时判断均通过，站点页面本身因反爬（花瓣 405、站酷滑块）未做真实点击验证。需实测：三个站点上点击「采集」能正常保存到画布灵感。
- 采集插件新增 Behance（`https://*.behance.net/*` 同时加入页面匹配和图片权限，Behance 图片在 `mir-s3-cdn-cf.behance.net` 等子域下）。本机访问 Behance 返回 403，未能做真实页面点击验证；单元测试补了 Behance 页面和 CDN 图片的放行用例。需实测：打开 Behance 项目页刷新后，图片上出现「采集」，点击后能保存到画布灵感。画布「灵感」弹窗顶部的外站入口（花瓣、Pinterest、站酷旁）也加上了 Behance，需重新部署前端后可见。
- 采集插件支持手动添加站点：扩展管理页「采集素材」→「扩展程序选项」打开 `options.html`，填站点主域名（如 `dribbble.com`，会自动去掉 `https://`、`www.` 和路径）和可选图片域名，点「添加站点」后在 Chrome 弹窗里允许访问，扩展动态注册采集脚本并把域名写入 `chrome.storage.local` 的 `customSites`；内置站点域名会被直接拒绝。后台校验、右键菜单站点范围都会带上自定义站点；扩展重新加载或更新后由 `onInstalled` 按配置重新注册采集脚本并重建右键菜单。删除时同步注销脚本，只回收未被内置或其他自定义站点使用的域名权限，权限回收失败也会继续保存删除结果。以上均已由 `web/tests/inspiration-extension.test.mjs` 覆盖（10 条用例）。本机在无头 Chrome 里验证了选项页加载和列表渲染，权限弹窗无法在无头环境点确认，真实添加流程需人工验证。需实测：选项页添加一个站点并允许授权后刷新该站页面能看到「采集」并能保存；重新加载扩展后该站按钮仍在；删除后采集按钮消失、该站右键菜单项消失。以上三项合并随 1.0.6 发布，分发包 `internal-only/采集素材-1.0.6.zip`。
- 采集插件 1.0.7（本机同步到 `D:\chrome\inspiration-extension`，不再打 ZIP 包）：新增 `auth.js` 内容脚本（匹配 `http://*/*`、`https://*/*`）读取画布 `localStorage` 的 `infinite-canvas-auth-token-v1` 并上报 token/退出；缓存缺失时后台扫描已打开标签页并用 `GET /api/auth/me`（要求返回 `code:0` 且 `role !== "guest"`）校验来源确实是画布且 token 有效后才缓存。采集前若该来源有打开的标签页，直接读其最新 `localStorage` token（退出登录立即清缓存，避免旧 JWT 未过期继续写入旧账号）；仅在没有该来源标签页时使用缓存 token。`host_permissions` 放开 `http://*/*` 与 `https://*/*`（支持内网 HTTP IP+端口，添加自定义站点不再弹权限框），不再使用画布页 `window.postMessage` 中转。`web/tests/inspiration-extension.test.mjs` 更新为 14 条用例并全部通过（含实时 token 覆盖旧缓存、退出清缓存、伪造 localStorage 来源拒绝）；无头 Chrome `Extensions.loadUnpacked` 实测加载及自动抓 token 通过。需实测：内网 IP 地址下关闭画布页真实外站采集、退出后重新登录自动恢复、token 过期提示、手动添加站点不弹权限框。前端未改动，无需重新部署。
- 采集插件 1.1.0（同样只同步 `D:\chrome\inspiration-extension`）：点击工具栏扩展图标弹出 `popup.html` 站点面板，顶部显示是否已登录画布（来自后台 `status` 消息，打开时刷新一次标签页 token），按「设计社区」（花瓣、Pinterest、站酷、Behance）和「家居与素材」（一兜糖、Unsplash、Pexels）两个分类列出 7 个精选内置站点（`sites.js`，卡片使用 `site-icons/*.png` 本地图标、名称和一句简介，点击在新标签页打开），全部可采集，页面匹配和图片权限写进 manifest（一兜糖页面和图片都在 `*.yidoutang.com`）。选项页添加的自定义站点显示在「我的站点」；底部按钮打开站点设置。原「点击图标检查登录并设置角标」的逻辑由弹窗取代，`chrome.action.onClicked` 不再注册。`web/tests/inspiration-extension.test.mjs` 19 条用例全部通过（站点目录与 manifest 页面/图片域名一致性、每个站点本地图标存在、popup 分类与渲染、内置站点图片放行、popup 状态消息无 frameId 也能返回登录来源）；无头 Chrome 加载扩展打开 `popup.html` 实测 7 张卡片、7 个图标全部加载、无报错。需实测：登录画布后点图标显示「已登录画布：地址」、未登录显示红字提示；点站点卡片新标签页打开；添加自定义站点后「我的站点」出现；一兜糖上实际点「采集」保存成功。
- 采集插件（1.1.9，同步 `D:\chrome\inspiration-extension`）：安全修复——画布登录来源只信任 localhost、内网 IP（10/8、172.16/12、192.168/16）或选项页保存的「画布地址」，公网网站即使伪造 `localStorage` token 和 `/api/auth/me` 返回也不会被缓存为上传目标（连校验请求都不发）；已有画布登录时只从该来源的标签页同步 token，不会被其他来源覆盖；弹窗刷新登录状态不再重复扫描两遍标签页。选项页底部新增「画布地址」输入（域名访问画布时填写，留空清除）。`web/tests/inspiration-extension.test.mjs` 22 条用例全部通过（新增公网伪造 `/api/auth/me` 被拒、选项页保存画布地址、已有登录锁定来源）。需实测：内网 IP 打开画布后弹窗显示已登录并采集成功；在选项页保存域名画布地址后该域名可正常识别登录；清空后恢复只信任内网 IP。
- 待在实际内网验证 Chrome / Edge 开发者模式安装后的外站采集、跨设备登录与公司 WebDAV。此前本机暂存测试出现过冲突草稿，仍需复核。

## 画布左侧栏

- 开发性能对照：默认本机后端和 `bun run dev:compare` 启动后，在 `web/tests/canvas-sidebar.ego.mjs` 调用 `checkDevReads()` 对照七组响应及缓存头。Ego Lite 打开固定侧栏的 `Sidebar-E2E-208`，用 `measureCanvas(page, 5)` 比较两端口。区分首次编译和后续刷新，记录节点列表就绪、目录可见耗时及服务进程内存，不等同于生产性能。
- 刷新时检查素材只读一次，同一会话的启动配置只共享未完成的请求，认证返回较晚时可另读一次。提示词库清空搜索后运行 `measurePromptToggle(page)`，同时展开前八个目录，反复开合第八个，核对其余七组行数和点击至下一帧耗时。再用 `checkPromptTopics(page)` 复核分页与搜索。
- 新画布默认收起。点击画布、作品、素材、提示词临时展开，固定后再调整宽度、刷新，检查面板状态。选中折叠组内节点，检查展开和定位；切换入口后检查搜索词与滚动位置。
- 作品按任务开始时间排列，批次封面不重复计入。检查按类型、状态筛选，失败重试确认与取消、生成中停止、同批对比、定位、预览与重复加入素材。
- 单选生成配置后，检查应用提示词的替换确认、取消、重复应用与刷新回显。插入文本节点是独立操作。收藏和最近使用按账号保存在本机，最近使用最多 20 条。
- 提示词库 → 全部：展开两个相邻且有多条内容的文件夹，在深浅主题下分别运行 `checkStickyFolders(page)`。检查标题吸顶、下一个标题紧贴顶替、向上滚动恢复，标题可点击且不透出下方文字。
- 提示词按商品上架、营销推广、视觉创意展示有内容的用途目录。用 `checkPromptTopics(page)` 对照开发库的八组电商标签，核对分页、标题和材质，并验证搜索、折叠与吸顶。未归类提示词通过「浏览全部」和全库搜索访问。
- 搜索「卖点与尺寸副图」时保留匹配目录，不显示空的「搜索结果」文件夹。目录和正文均无匹配时只显示「未找到相关提示词」。
- 在开发画布运行 `checkPromptTimeout(page)`，只延迟测试页的提示词请求，确认 15 秒后显示超时提示，解除延迟后点击重试可恢复目录。
- 开发回归：`node web/tests/canvas-sidebar.fixture.mjs` 生成临时压缩包，仅在开发环境导入一次。打开 `Sidebar-E2E-208` 后在 Ego Lite 调用 `web/tests/canvas-sidebar.ego.mjs` 的 `checkSidebar(page)`，连续运行两次。样本中的任务状态只验证显示与取消，不代替实际生成请求。

## 品牌图标

- 对照 README、登录页、侧栏、后台和浏览器标签页，确认标志为右上开口的细圆角框和两个对角方块。切换深浅主题，检查侧栏标志是否跟随文字颜色。

## 从画布成品提炼 Skill

- 右键成品图，或在助手中选中一张图后说「把这张图的制作方法保存下来」。复盘按当前连线展示上游素材、提示词、参数和参考顺序；不还原已删除的连线或未记录的操作。多张成品时先选一张。
- 取消勾选不需要的步骤。默认只发送文字；主动勾选图片才把相应图片交给当前文本模型，需要模型支持图像输入。复盘请求不提供画布工具，不自动保存。确认草稿后从「我的」复用；从侧边助手发起时，保存后直接选中该 Skill。
- 排除文字节点时，不发送可能带有原文的下游标题和提示词；附图本身仍可能包含文字。同名同正文复用已有 Skill，只更新非空的新描述和封面。
- Ego Lite 开发页使用测试模型响应，真实登录、保存和裁剪。否定句进入设计师，提炼请求进入复盘。6 节点、5 连线的画布列出 5 个相关节点；排除文案后发送 4 条记录、0 张图，另排除配色参考并启用附图后发送 3 条记录、3 张图。两次均无工具、无排除的标记文案，原画布节点和连线数不变。
- 更新描述和封面后再次保存，数据库仍为 1 条，字段和更新时间不变。另一画布读取新描述，设计师请求含 Skill 正文，裁剪生成 165×165 子节点并连接原图。真实模型的画面理解、提炼质量和换图效果仍待验证。

## 全站深色主题

- 首页、登录、素材、提示词和后台使用石墨灰，创作区保留各自的深色底调。检查明暗切换、悬停、选中和输入框聚焦，确认文字可读且没有大块亮白闪动。
- Ego Lite 开发环境实测：首页和后台主背景为 `#1D1D1D`，后台表格悬停为 `#303030`。两处素材页切换到图片后，标签为 `#393939` 底、`#E0E0E0` 字。画布新建文本节点后切到浅色再切回，节点和网格仍可见。
- 生图工作台从深色切到浅色再切回，画质、比例、格式和张数选中底色均恢复为 `#324E3F`。画布生图参数、帮助分类和模型筛选选中项为 `#393939` 底、`#E0E0E0` 字。开发账号无可用模型，模型菜单使用浏览器内临时样例，仅检查显示与筛选，未调用生成。
- 自定义图片工具栏放大文字后，预览滚动条轨道为 `#393939`，滑块为 `#929292`，按 End 滚动到最右端。视频、3D 和后台设置页已抽查深色背景。

## 画布模型选择与图片工具栏

- 图片提示词编辑框不重复显示模型、尺寸和张数。右上角选中单张图片时设置当前节点，未选中时设置新建图片。检查全景图固定尺寸、张数边界及默认模型不覆盖已有节点。
- 底部主工具栏按可视画布水平居中，缩放栏固定在左下角。画布宽度不足 1100px 时分两排。Ego Lite 开发页实测 7 种画布宽度（含 1099、1100、1101px），主栏中心偏差均为 0px。Agent 展开、收起后两栏不重叠，三项演示均可沿引导线找到问号并回看。
- 底栏「更多 → 自定义底部工具栏」可显示、隐藏和恢复工具。镜头风格、360° 全景、3D 导演台分别播放一次演示，播完停在末帧，中断不计完成。观看进度和编辑框尺寸按账号保存在当前浏览器。
- 首次看完底栏演示后，镜头风格的细线从工具栏下方掠过，360° 全景沿高弧从上方落下，3D 导演台回旋一次后从右侧靠近问号。窄屏时分别沿缩放栏外侧、两栏之间和右侧留白收束。问号轻亮并提示「可在这里随时回看演示」，约 3 秒后淡出。开启「减少动态效果」时直接显示提示。点击问号定位到刚看过的演示，导演台对应「换视角 · 导演台产品模式」。中途关闭不计完成。
- 首次看完但未使用的功能满 5、10、20 天后，仅图标外环缓慢转动。点击对应图标查看演示即停止本轮提醒，不影响其他图标。跳过多轮只提示最近一轮，隐藏工具不提醒。
- Ego Lite 开发页隔离进度实测：三个演示均可回看，390px 下提示完整可见。模拟三项同时到期，外环每圈 4 秒，逐个点击由 3 个减至 0 个，刷新不重复。持续打开跨轮、隐藏工具、模拟已使用及减少动态效果通过。实际生成、全景加载成功和导演台截图发送后的停止提醒仍需结合真实素材与可用渠道复验。
- 选中图片后新建文本或多选，旧图片编辑框和工具应一起收起。框选松手或取消后不移动鼠标也能操作底栏。窄屏轻点调整手柄不改写已保存的宽高，横屏编辑框不盖住底栏，镜头风格关闭按钮留在屏内。
- 已有商品图可从「换视角」或底栏导演台进入产品模式。检查右下角拖动编辑框、刷新回读宽高、镜头风格两处同步、窄屏工具和缩放分行。
- 模型菜单保留推荐、全部、收藏、最近。检查筛选中的用途与渠道、同名模型展开渠道、搜索和旧版对比 Image 2.6；无可用模型时只显示配置入口。工具栏拆层仍自动选渠道。
- 实测单个空图片节点悬停弱描边、选中 2 像素蓝边及 4 像素外环、取消选择清除高光。开发接口返回 0 个渠道，另用浏览器临时样例验证用途与渠道组合筛选、同名多渠道展开、搜索和重开重置；未发起付费生成。
- 有内容的图片节点（含透明背景抠图）静止态新增常驻细框：1px、`theme.node.faint` 淡灰实色（浅色 #a8a29e、深色 #959595），勾出边界但不抢眼；悬停/选中/关联的蓝框或橙色关联框逻辑与宽度（2px）不变。之前用 stroke 色 60% 透明在浅色背景几乎看不见，改实色淡灰。需实测：透明抠图节点能看出矩形边界但不抢眼、明暗主题下淡框都可见、悬停和选中仍正确切换高亮。
- 关联高亮配色改为淡陶橙：新增独立主题色 `node.related`（浅色 #DEA47C、深色 #D9A07E），只用于关联节点边框和关联连线，替换原来的近黑/暖灰。调色历程：琥珀黄（#C47F1C）嫌太黄→砖橙（#C05621）嫌太深→提亮橙（#D0702F）仍嫌浓（高饱和）→降饱和到淡陶橙。关键是降饱和度而非只提亮，让关联高亮柔和退后。当前 hover、选中的蓝框蓝线完全不变，关联节点的 48px 黑色重投影去掉改为砖橙细光晕。批量生成子节点去掉 `!isBatchChild` 限制，hover 关联时同样显示砖橙边框。需实测：hover 一个节点时，当前节点仍为蓝、关联节点和连线为砖橙且一眼可分；浅色深色主题下都清晰；选中单节点触发的关联高亮同样是砖橙；批量子节点被关联时也变砖橙；非关联节点和连线仍是原灰色。
- 注意：本机 2325 端口跑的是 `next build` 生成的 `web/.next/standalone/server.js` 生产构建（非 dev），不会热更新；改这类前端样式后须重新 build 并重启服务、硬刷新才能看到效果，否则一直是旧配色。重新 build 时若环境无 go，用 `CANVAS_PREBUILT_BRIDGE=1 bun run build` 复用 `web/public` 下已有的桥接产物跳过 bridge 编译。build 后必须把 `web/.next/static` 拷到 `web/.next/standalone/.next/static`（否则 chunk 404），静态资源就位后再启动 standalone，启动后才拷贝不会生效。需实测：本次已按此流程重构建重启，hover 关联显示琥珀；后续改样式沿用此流程。
- 图片工具栏随主题切换，单行显示，其他操作及自定义设置在「更多」。检查缩放、取消设置和隐藏按钮文字。
- 模型仅有一个匹配渠道时使用该渠道；多渠道且原渠道失效时须重新选择。顶部助手只设置创作助手的文本默认值，不修改已选文本节点。账号确认保存后才更新默认值。
- 回归命令（`web` 目录）：`bun test './src/app/(user)/canvas/utils/canvas-model-selection.test.ts' './src/app/(user)/canvas/utils/canvas-overlay.test.ts'`。开发页隔离样例验证保存失败、重试和刷新回读，拦截的 `gpt-image-2.6` 请求体和请求头渠道均为 `qa-b`。工具栏预览和实际顺序一致（带文字 7 项，隐藏文字后含更多共 15 个图标）。
- Ego Lite 开发页实测：默认图片工具栏 510×42。开发接口返回 0 个渠道；同名分组、用途筛选、收藏、最近及节点与默认选择使用浏览器内临时样例验证。真实多渠道生成和计费未验证。

## 画布微动画引导

- 单选图片后，右侧圆点旁显示拉线演示入口。成功拉线、完成拉线练习或点 × 后收起；仅观看或取消拉线不算完成。同一浏览器按账号记忆。
- 从缩放栏问号进入画布操作、图片编辑、AI 创作、进阶工具、素材与助手五组，共 20 个演示。可暂停、重播或做三步示例练习；切换「快捷键」停止播放并显示原列表。
- 图片「更多 → 自定义工具栏」支持悬停或聚焦预览：局部编辑、裁剪、切图、超分、拆图层、换视角、反推提示词、存素材。
- 进度按账号和步骤分别保存。开发页双标签实测：分别完成节点连接、局部编辑，两页均显示 2 / 20。模拟引导写入超额时，真实拉线仍创建节点并关闭菜单；撤销后恢复原两个节点。节点连接拖到空白处不前进，局部编辑播放结束和回到开头均无残留笔迹。
- Ego Lite 开发环境逐项验证播放、跳至结尾与练习。刷新后进度为 20 / 20，练习前后的两个画布节点 ID 一致，未观察到生成或 Agent 请求。八项悬停预览均可暂停，取消后勾选项不变。未测试真实付费生成。

## 3D 导演台弹窗

- 产品模式：图片工具「多角度」直接取景；普通图片连到导演台后，可在「产品模式」与原场景间切换。方盒或圆柱仅示意构图，不能还原被遮挡的结构。可拖动环绕、微调机位、切换镜头或选择 8 个预设。
- Ego Lite 开发页实测：1280×720 下常用参数一屏可见，390×844 下可局部滚动，生成按钮可见。切回场景未重载。准备生成时切回场景，临时参考图写入和删除各 1 次，未提交任务。
- 仅在测试标签页模拟模型渠道和任务响应：从图片、导演台分别选择右前、左前 45°，首图均为同一张 460×460 原图，第二张为不同的 900×900 构图参考。连续点击生成 10 次只提交 1 次。失败后刷新，再连续两轮各点重试 10 次，每轮只提交 1 次，沿用同一节点和两张参考图。移除模拟后刷新，仍有 7 个节点、6 条连线，两张新结果均未与其他节点重叠。
- 开发环境未配置生图渠道，点击生成会打开设置。服务端图片键解析只做了局部测试，仍需验证真实远端原图重试，并用支持双参考图的真实模型核对角度、商标和结构。
- 从画布打开导演台，默认宽高约为窗口的 94%。右上角可最大化、还原或关闭。点击遮罩或按 Esc 不关闭；窗口打开时画布不响应删除和粘贴快捷键。
- Ego Lite 开发页实测：在 1280×720、1366×768、1440×900 和 1920×1080 下，未打开时间轴时，场景（未连接全景图）、角色和机位（含 3 张截图）的属性面板均无需纵向滚动。1280×720 下展开时间轴后，右侧面板可局部滚动到底。已检查机位切换、截图列表及地面高度滑杆与数值同步。
- 1280×720 窗口内，3D 视口高度从 623px 放大到 666px 再还原，内嵌页没有重新加载。导演台宽度为 390、919、920 和 921px 时均只有一组可见窗口按钮；宽度不超过 920px 时沿用原窄屏布局。
- 明暗主题下重开可见已添加的机位。发送截图后画布由 2 个节点、1 条连线变为 3 个节点、2 条连线，成功提示可见。点击遮罩后按 Delete 不删除节点，关闭后 Ctrl+A 可选中全部节点。未实测 MP4 导出和全景图联动。

## 使用统计、导出与跨页保护回归

- 在隔离开发环境用 Chat 和 Responses 各生图一次。统计中各增加 1 次图片、实返各 ¥0.25，文本不增加。旧日志缺少来源标记，不自动纠正历史金额。
- 开发环境使用本地模拟上游，通过 Chat 和 Responses 代理发送 14 个超过日志长度限制的流式样本，在后台逐行核对：9 次失败或未确认完成的请求金额未知，2 次成功且无实返的请求各估算 ¥2，3 次有实返的请求分别为 ¥0.25、¥0.25 和 ¥0。仅收到 `[DONE]` 不算成功。
- 分页导出后核对唯一 ID、总金额、内联图链接。开发样本图片 2,003 行合计 ¥20.51，视频 3 行合计 ¥1.50。未验证大规模真实账单，CSV 原图链接需要原服务可用。
- A 页保存受阻后才打开 B 页，A 继续修改，再放行 B 的旧保存。两页刷新后都应保留新标题。B 上传本地原图，A 删除另一张画布后，B 刷新原图仍可解码。自动清理不再按单页引用扫描删除全账号的本地文件，孤立文件可能占用浏览器空间。

## 电商首页与画布打开速度

- 首页顶部、手机菜单和其他页面的侧栏均可进入「灵感画廊」或「提示词库」。旧 `/prompts` 跳转至 `/#prompts`，不再显示独立的提示词中心。首页切换时检查草稿、素材与创作模式是否保留。
- 画廊默认「全部」，优先展示电商和广告示例，向下滚动追加其他作品，按封面去重。提示词库保留搜索、来源、标签、八类电商模板与材质筛选，列表用正文代替重复的示意封面。视频模板切回画布 Agent。
- 波浪横贯首页，静止和流动时中间都要连贯。点击按钮开启或暂停流动，检查两侧起伏更明显、输入时减弱、滚出视口后停止绘制。
- 本地开发库：用支持 `node:sqlite` 的 Node.js 运行 `node web/scripts/import-commerce-prompts.mjs` 预检，追加 `--apply-local` 才写入 `data/infinite-canvas.db`。34 种构图各含通用版和 9 个材质版，共用 7 张示意封面。首次新增 340 条，重复运行新增 0 条，原 1,608 条内容校验值未变。
- Ego Lite 开发页：首批 16 张图加载完成，滚动后 40 张不重复。连续切换 6 次保留草稿与直接生图模式。390px 菜单显示六个入口。Amazon 主图 30 条，筛选透明玻璃剩 3 条；取消替换保留草稿，重复套用后与原文 161 字一致。未调用付费生成。
- 在开发页给提示词请求加 `exclude=电商创意库`，验证仅显示「全部」且可浏览其余 1,608 条。仅在测试页阻止封面加载，验证精选和普通页各请求一次后停止，显示重试；手动加载只追加一页。
- 从「我的画布」重复打开同一张 3 节点、1 连线画布，预加载后四次点击到反馈为 7/7/15/7ms，画布首帧为 333/353/302/291ms，节点 ID 均一致。开发环境热重载会中断采样，未覆盖大画布及生产环境。

## 渠道模型分类

- 私有配置的渠道表：按模型名跨渠道搜索，点击类型标签打开抽屉，检查长列表仅在抽屉内滚动。修改分类后分别取消、保存、刷新、恢复自动识别，确认同名模型互不影响，重复选择已保存的分类不再提交。
- JSON 修改模型 A 后切回表单，在抽屉保存 B，确认 A 的草稿保留且未提交。两人同时在抽屉改不同模型应都保留；同一模型改成不同分类时拒绝冲突。保存成功后若公开配置刷新失败，提示已保存并要求刷新。

## 后台紧凑布局

- 系统设置：切换公开、私有配置和 JSON 编辑，核对提示词、算力点和存储配置折叠后仍保留编辑值。保存后重新加载，确认设置一致。
- 后台列表：检查查询、回车搜索、重置及窄屏换行。确认宽表格可独立横向滚动，模型成本价页能展开供应商对比和计价规则。

## 画布网页素材与截图

- 在画布空白处粘贴单个 HTTP(S) 链接。在「信息」查看「来源网页」，刷新后重贴相同链接，确认不新增节点。普通文字仍可粘贴。
- 拖入网页图片，核对原图和来源网页；仅提供原图地址时不应显示来源网页。同一图片在同一位置连续投放只新增一次。下载或解码失败不建节点，替换为其他文件后不再标注原网址。
- 在 HTTPS 或 localhost 的 Agent 输入框粘贴截图，继续输入文字并取消画布选择，检查引用和文字顺序。重复粘贴相同截图只保留一个节点、一个引用。删除引用后再贴可重新引用。损坏图片不应生成引用或清空草稿。
- 对链接和网页图片各连续点击两次「存素材」，到「我的素材」按来源或原图地址搜索，检查每项仅一条。打开详情核对地址，回插画布后再查节点信息，确认地址一致，再收藏不重复。
- 仅修改素材标题或标签应保留来源。替换图片文件、图片 URL 或文本后，保存并立即刷新，不应显示旧内容、旧来源地址或自动域名。图片外层的跳转链接不作为来源网页。
- 贴图上传期间不能切换 Agent/Codex、切换会话或发送。上传结束后切换再返回，原草稿应只有一个引用。覆盖生成后再贴原截图，不应引用新生成的图。
- 在仓库根目录运行 `node --test web/src/lib/image-utils.test.ts` 和 `go test ./handler -run '^TestProxyImageLimit$' -count=1`，检查来源、重复导入、素材替换和代理的 32 MiB 边界（含分块响应）。

## 画布快捷插入

- 画布节点提示词框和放大编辑中，Enter、Shift+Enter 换行，Ctrl+Enter 生成。右侧 AI设计师中，Enter、Ctrl+Enter 发送，Shift+Enter 换行。确认输入法选字和 `@`、`/` 菜单选项不会误提交。
- 在画布 Agent 输入框开头或空格后输入 `/`，按名称或描述查找技能，按标题或正文查找提示词。用上下键、回车或鼠标选择，确认 `@` 素材、已选技能和原有文字都保留，且不自动发送。
- 从助手 `/` 和 Skill 的「通用」页选择「电商主图策划」「电商详情页策划」「图片提示词反推」。技能和提示词分开加载，先返回的结果可以直接选，某一类加载失败时另一类仍可用。
- 文本节点点击「编辑」，在普通提示词框和「放大编辑」中用 `/` 选择以上三套技能，确认展开为可修改的正文，不自动执行。图片、视频、音频节点的 `/` 只查提示词。
- 在两段文字之间插入提示词，确认两边内容保留；撤销应恢复原查询，重做应恢复插入内容。关闭弹窗、刷新画布后检查节点提示词。
- 粘贴网址不应弹出菜单；搜索中、没有匹配项时回车不提交，Esc 关闭菜单并保留输入。用中文输入法选字时回车不应误发送。
- 选中文字或单个网页链接，拖到画布空白处创建文本节点。浏览器同时提供文字和不同的来源地址时保留两者，不加载网页。确认多链接、非 HTTP(S) 的 URI 列表、带账号密码的链接不会创建节点。
- 幂等复测：同账号、同浏览器的两个标签页导入相同 Markdown，刷新后应只找到一个技能。ZIP 按原包、原包、仅改附件、原包的顺序导入，应只出现两个版本，最后一次复用最初的 ID。跨标签页互斥依赖浏览器 Web Locks，不覆盖跨设备并发。
- 长按回车选中快捷项不应继续提交。文本节点重复插入、撤销与重做，核对正文一致。在两个画布坐标交替重放同一份拖入内容，各生成一个节点；等侧栏展开、画布位置稳定后刷新复测，核对节点 ID 不变。

## 后台使用统计与费用核对

- 登录管理后台，按日期、员工、模型、渠道、类型筛选「使用统计」。图片、视频、音频按任务计次；文本按保留期内的服务端调用日志计次。实返点数折算金额和估算分列，未结算或缺少换算依据的记录不按零元统计。
- 删除个人图片、视频历史后，个人端不再展示，后台仍可查询。新任务轮询不再清理已结束的视频、音频任务。历史已删除数据无法自动恢复，需关注任务表容量。
- 视频最终响应含已配置扣费字段时，以实返为准。失败任务不计预估费用。图片和视频列表按查询条件分批导出，核对 CSV 行数和金额。
- 回归：`go test ./router ./handler ./service -count=1`。开发测试使用独立 SQLite；不代表生产已部署或供应商账单已核对。

## 画布保存与编辑操作

以下为 Ego Lite 在隔离开发环境的实测结果，使用真实前端、Go 接口和独立 SQLite。前后端需配套更新，未在原站点部署复验。

1. 两页打开同一画布。新页保存第 3 个节点后，旧页平移，接口返回 `code: 1` 和「画布版本冲突」。刷新与数据库均保留 3 个节点。冲突不自动合并，未同步的修改可在画布库中作为冲突草稿打开或导出。
2. 添加节点后分别在 221、179、267 ms 内发起刷新，节点数从 3 依次变成 4、5、6，新增节点 ID 与数据库一致。未覆盖浏览器进程被强制终止。
3. 同一浏览器依次切换三个账号。第三个账号打开第二个账号的画布链接后回到空列表；数据库中三个账号的有效画布分别为 1、1、0，节点数为 6、2、0。旧的无账号归属缓存不自动导入。
4. 添加节点后约 102 ms 和 440 ms 分别执行撤销、重做，节点数分别为 2→1→2 和 3→2→3，重做后节点 ID 不变。
5. 拦截单画布保存请求，页面提示自动重试。解除拦截后不刷新，接口返回 `code: 0`，数据库保留全部 4 个节点。
6. 编辑页首次测试未弹确认，重新加载后在新测试画布复测：确认前无删除请求，拦截删除请求后提示失败且画布保留。取消后仍可操作，回滚到空画布后新增节点能保存。再次确认删除成功，列表为空，数据库已记录删除时间。
7. 右键拖动节点 6 px 坐标不变，左键对照移动 6 px。右键拖动缩放角和连线点时尺寸不变、无预览线；左键对照从 340×240 放大至 368×258，拖连线时出现预览线。

### 保存异常与清理回归

- 两个标签页从同一节点开始编辑。拦截第一页保存，另一页保存 3 个节点。重新加载画布库后同时显示 3 个节点的原画布与 2 个节点的冲突草稿。打开草稿核对节点 ID，继续编辑后数据库中两份画布 ID 不同、各自新增的节点均保留。
- 先后用两个账号各上传一张图片、一段 WAV。删除第二个账号的测试画布后，IndexedDB 中两类文件均从 2 个降至 1 个，保留的键与第一个账号的画布记录一致。自动清理跳过无归属的本地文件。
- 使用 Ego Lite 在响应阶段拦截已成功写入的请求，继续新增节点。三次接口响应均为 `code: 0`，节点数 2→2→3，前两次版本号相同。另一次在第 4 个节点写入后拦截响应、继续编辑，约 203 ms 后刷新，页面和数据库中 5 个节点 ID 完全一致。
- 回归命令：在 `web` 目录运行 `bun test './src/app/(user)/canvas/stores/use-canvas-store.test.js'`，在根目录运行 `go test ./repository -run TestCanvasProjectVersion -count=1`。数据库用例覆盖重复请求、旧版本冲突、批量写入、删除后重试和账号隔离。未验证 MySQL、PostgreSQL 或大项目连续编辑性能。

## 图片记录和提示词封面

- 后台优先使用记录缩略图和原图接口，缩略图失败可尝试外链。提示词本地缩略图不可用时再尝试原图、代理。
- 在仓库根目录运行 `node web/scripts/warm-prompt-covers.mjs`，读取本机开发接口，生成 128 和 512 像素两档 WebP。需要 web 依赖中的 sharp，视频封面需要 ffmpeg。新增提示词后重跑，原地址内容改变时加 `--refresh`。缓存目录 `web/public/prompt-thumbs/` 不提交。
- 开发库 624 条提示词对应 607 个不同 GitHub 封面，1214 个缩略图通过本地 HTTP 获取及解码。Ego Lite 禁用浏览器缓存，计时从进入视口到图片完成加载、可见且下一帧绘制，不含页面启动和列表查询。后台 8 张测试图平均 141 ms，原图预览 1024흶8；侧栏素材库 8 张内联测试图平均 37 ms；侧栏提示词首屏 10 张平均 19 ms，含滚动 24 张平均 13 ms；首页 20 张平均 152 ms。未覆盖生产历史外链、其他图片源或无封面条目。
- 画布提示词分类首批加载 24 条，检查分类总数、加载更多、搜索及失败重试。

## 画布图片拆图层

- 图片节点工具栏新增「拆图层」：用 Nano Banana 3（`gemini-nano-banana-3`）把图片拆成一张不透明背景板加若干透明前景层；没有该模型的渠道时回退到 `seedream/5-pro-layer-decomposition`，两者都没有时提示先配置，不创建节点。
- 结果落在原图右侧的新节点里，作为一个图层组：节点内各层叠放显示并带层数标记，缩略图、下载和助手上下文仍使用原图。
- 选中图层组出现图层面板：显示/隐藏、选中、上移/下移、提取为独立节点、全部展开。
- 选 KIE 拆层模型生成的多图结果同样落成图层组，不再铺成平铺的多张子节点。
- 快捷工具的本地配置版本升级，自定义过的快捷工具组合会回到默认值（新含「拆图层」）。
- 拆图层识别为 Nano Banana 3 时，请求固定按 `apiMode: "chat"` 走 `/chat/completions`，不改动其它模型的接口模式；回退到 KIE 拆层模型时保持原请求方式。
- 后端图片解析新增 Markdown 图片（`![alt](url)`）提取，兼容聚合渠道把图片包在正文文本里返回的情况。
- 后台「默认模型」新增第 5 个下拉「拆图层」（`defaultLayerModel`），选项只列识别为拆层的模型；留空则由用户侧按渠道自动识别。用户侧拆图层优先用该配置选中的模型和渠道。
- 拆层模型统一判定覆盖 Nano Banana 3、Seedream 5 Pro/Flash 拆层版、Qwen-Image-Layered；NB3 仍强制走 chat，其它模型保持原请求方式。
- 图层面板「全部展开」：一次把所有图层提取为独立图片节点，在图层组右侧竖向排开（对应面板从上到下顺序）并各自连线。
- 后台「拆图层」配置改为按已启用渠道的全部模型校验：未发布任何可用模型（`availableModels` 为空）或模型在渠道里但未勾选发布时，保存不再清空已选拆层模型；只有不是拆层模型、或模型已不在任何启用渠道里才清空。
- 后端解析上游返回的图片 URL 改用带私网/回环拦截的 HTTP 客户端（`service.SafeProxyHTTPClient`），不再直接 `http.Get`。
- 未做：图层拖拽排序、不透明度、重命名；聚合渠道的别名和成本价未登记；Seedream 5 Flash 拆层版只在判定层支持，KIE 输入配置与模型市场列表未登记。

验证方式：

1. 渠道里有 `gemini-nano-banana-3` 时：选中有内容的图片节点，点工具栏「拆图层」，右侧出现加载中的子节点，完成后显示叠放的图层和层数标记。
2. 点击图层组节点打开图层面板：逐个切换眼睛，节点内对应层跟着出现或消失；上移、下移后叠放顺序变化；「提取为独立节点」在右侧生成带透明背景的新图片节点并连线；面板不再显示 X/Y 和「合成导出 PNG」。
3. 隐藏部分图层后点「全部展开」，展开出的所有图层仍各自生成独立图片节点并排在右侧。
4. 关闭再打开项目，图层组的各层仍正常显示。
5. 渠道里没有 Nano Banana 3 时回退到 KIE 拆层模型；两个模型都没有时提示且不新增节点。
6. 用 KIE 拆层模型直接生成，结果应是一个图层组节点，而不是多张子节点。
7. 留意扣点：Nano Banana 3 上游按层计费，平台目前按任务扣点。
8. 聚合渠道（如 relaycore）的 `gemini-nano-banana-3`：拆图层应走 `/chat/completions`，上游返回多图后能落成图层组，不再报「图片接口没有返回图片」。用网络面板确认请求体 `endpoint` 为 `/chat/completions`；后端为 Go 代码，改动后需重启后端或用新镜像才生效。
9. 后台设置「拆图层」下拉只出现拆层候选模型；选定某模型后，画布拆图层用该模型及其所在渠道；下拉留空时仍按渠道自动识别。切换渠道协议不影响其它默认模型。
10. 选中图层组打开图层面板，点「全部展开」：所有层一次性变成独立图片节点、在节点右侧竖向居中排开、各自带连线，原图层组保留在左侧。

## 500 节点以内的画布刷新和点击

- 直链按当前账号和项目 ID 读取，返回列表时补齐项目。校验本地未同步草稿和跨标签页冲突，保留当前编辑。单击跳过拖动对齐，松手时一起显示工具栏和面板。缩小时保留节点中心的点击区域。空闲短文本和独立本地图片减少了 DOM 元素。
- Ego Lite 使用固定 admin 账号。刷新从导航开始计到节点挂载后第二次 requestAnimationFrame，点击上屏取浏览器 Event Timing 同一交互中最长的事件耗时。**30 ms 用户体验验收未通过。**
- [生产基线](http://192.168.1.4:2325/canvas/ProdE2EWKPERF01)中账号可见 29 张画布，最大 100 节点，含 50 图、50 文、30 线。刷新 861.7、746.4、755.3 ms，首字节 62–78 ms。24 次点击 72–136 ms，中位 88 ms。节点和连线 ID 均匹配。新版线上结果和线上 500 节点结果为 UNKNOWN。
- [共享开发画布](http://localhost:2325/canvas/wbaccept1228perf16024)在 16% 缩放下同屏显示 250 个图片节点、250 个文本节点和 5 条连线。图片节点使用同一张示例图。直链原全量请求 145,347,360 字节，当前项目请求 76,822 字节。此浏览器另有草稿版本核对请求 6,277,296 字节。节点内部元素从 2,063 减到 760。开发刷新原为 6,612.5 和 8,248.4 ms，复测 1,331.2、1,292.7、1,272.5 ms，期间开发服务有重启。
- 本机生产构建连接共享开发库。500 节点刷新 729.1、776.6、717.2 ms，项目请求 16、19、20 ms，首屏主线程长任务 192–253 ms。常规点击 16 次，选中 DOM 更新 12–24 ms，上屏 40–64 ms。连续点击 12 次，选中 DOM 更新 11–45 ms，上屏 40–80 ms。两组上屏中位数均为 56 ms。同浏览器简单按钮对照 16 次上屏 32–64 ms。
- [开发入口](http://localhost:2325/)用本机开发配置的 admin 登录。回到列表可见冲突草稿，重新打开并刷新核对 500/500 节点、5/5 连线 ID、250/250 图片。拖动、撤销重做、连线新增再撤销、多选、文本编辑入口、图片预览、自定义工具栏开关均已检查。平移 55 个间隔中位 16.8 ms、P95 24.8 ms、最大 33.2 ms，缩放 16% → 17.6% → 16%。[图层与对话画布](http://localhost:2325/canvas/vXgmPCtIaZ0-VbrbWrT2R)回读 2 个节点、1 条线、4 张图、2 条消息，引用节点 ID 与标签一致。尚未覆盖 250 张不同大图、真实模型生成、长时间连续编辑和生产新版。

- 评审复测发现一条草稿读取失败会遮住同批成功的编辑，清理素材也会在引用不全时删除文件。现逐条恢复可读草稿，引用检查异常时保留文件。隔离测试中图片和视频各删除一份，云端删除请求从 4 次降为 2 次。[共享开发素材验收画布](http://localhost:2325/canvas/6LBQcpXeSvXXmq88ohcA2)存素材再移除后，素材数 0 → 1 → 0，重开后原图仍为 460×460。缓存故障和云端物理删除仅做隔离测试。
- [共享开发新建验收画布](http://localhost:2325/canvas/0DXyqJoA2Uig6UML5jhaL)从直链菜单连续触发两次新建，服务端 73 → 74 个项目，计入本地冲突草稿后标题为「无限画布 75」。默认名称改为只查询本人有效项目 ID，响应从 145,355,535 降至 1,790 字节，操作到新画布挂载单次对照为 3,520 → 324 ms。以上本机生产构建性能数据采于评审修复前。

## 画布大规模节点性能
- 开发环境 Ego Lite：中键按下后逐帧回放 300 次指针位移（水平往返 420 px），再回放 12 次滚轮和 40 次拖动。各轮平移位置均与预期一致。记录滚轮帧间隔、拖动事件到读取节点位置的最大值，不代表物理输入到屏幕呈现延迟，也不含按下和松手成本。
- 文本 500 / 2000（约 72%，各挂载 63）：平移 59.5 / 59.9 FPS，滚轮 17 / 17 ms，拖动 21 / 36 ms。5000（约 8.55%，挂载 2400）三轮平移 59.9 / 59.7 / 59.9 FPS，滚轮 33 / 33 / 34 ms，拖动 44 / 51 / 43 ms，仍超 50 ms 硬上限。此前版本曾出现 66 ms 拖动和 317 ms 平移长帧。
- 图片 500（180×120 本地 PNG，约 21.76%，500 张解码）：平移 57.3 / 59.9 / 59.9 FPS，首轮长帧 250 ms，单独采样复现 234 ms；滚轮均 17 ms，拖动 20 / 26 / 27 ms。工具栏定位拆分前滚轮曾达 83 ms。中间版本三轮回收后 JS 堆约 47 MB，不能证明长时间无泄漏。
- 复核分组移入与整组拖动、撤销重做、多选后连线命中、吸附线松手隐藏；继续检查低缩放文本编辑、尺寸调整及更长时间连续操作。性能待办不关闭。
- 检查缩小连线层后远离原点的连线显示、选中和新建。开发环境 5000 文本节点、约 9% 缩放、挂载 2064 个节点时，交替切换旧尺寸与新尺寸，短距离滚动 3 轮各 24 帧，帧间隔中位数均从 83 ms 降至 33 ms；未覆盖图片密集画布。
- 检查低缩放下连续往返平移：附近节点短暂保留，松手恢复常规裁剪，确认边缘无缺失、隐藏节点不出现。
- 智能吸附默认开启，在底栏「画布外观」中切换，按住 Alt 临时关闭。核对单选和多选的同边、贴边、居中，以及同一行或列等距插入和续排的品红色间距标注。缩放视图后再检查松手位置、四角调整大小、图片比例和撤销重做。
- 移动或缩放原图后再次生成，核对新图从原图实际右边缘向右留 96 像素，遇到已有节点或生成占位时向下找空位。批量子图按两列、间距 36 像素排列。折叠图片组再生成，重新展开后子图不与新图重叠。生成中拖动占位图，确认任务完成、工作流追加多图和重复回写都不重排已有节点；覆盖生成仍使用原节点。
- 检查明暗主题下首页点阵和画布细线；平移缩放时核对节点显隐及顺序，保留点阵与空白选项。

- 平移、缩放、拖动节点、调整节点大小、框选、拉连线过程中，页面不再整体重渲染，只有受影响的节点、连线和浮层跟着更新；松手才写回节点数据。
- 节点、连线、助手面板、侧栏节点行、Markdown 消息做了渲染隔离，页面重渲染时它们不再重复渲染。
- 引用输入、配置输入、视频首尾帧和素材选项改为按连线建索引一次算完，不再每个节点各扫一遍全部连线。
- 助手流式输出时只刷新助手面板，画布页面不再跟着每个片段重渲染。
- 图片预览按图片订阅：一张预览就绪只刷新对应的图片，不再让所有图片节点和侧栏行重渲染。
- 配置节点和导演节点的内容不再随页面每次渲染重建。
- 平移交给浏览器合成器处理：平移改成滚动位置，主线程不再每帧重算合成层（之前每帧的耗时和节点数成正比）；网格画在滚动容器的背景上，随内容一起滚动。
- 连线层不再强制独立合成层：之前它和网格层一起把每个节点都推成独立合成层（500 个节点 516 层）。
- 页面只在「看得见的节点集合」变化时重渲染，连线和节点单独订阅；平移跨过裁剪档位但集合没变（比如整张图都在视野里）时不重渲染。
- 悬停状态放到画布舞台 store：悬停换节点只重渲染相关的节点和连线，页面不重渲染。
- 平移、拖动、框选、调整大小期间用一层透明遮罩挡住指针，指针下面换节点不触发悬停；悬停工具栏和节点面板在平移期间不跟着视口移动，平移结束后回到节点上。
- 画布的滚动容器可以滚动但滚动条隐藏，触摸拖动和方向键、翻页键的原生滚动都挡掉了，滚轮仍然是缩放。
- 去掉了页面每秒一次的整体刷新，计时只在加载中的节点内部进行。
- 修复画布容器尺寸没有随窗口测量的问题（之前一直停在默认的 1200×720）：重置视图、新建节点的居中位置、小地图视口框、工具栏靠边时的位置现在按真实画布大小计算。
- 打开大画布提速：图片预览和本地图片各合并成一次批量读取，不再每张图单独访问 IndexedDB；base64 图片转存本地放到首屏之后，不再阻塞打开，转存结果只在保存项目时写入，页面不跟着重渲染。
- 左侧面板「画布」页只渲染滚动窗口内的行：节点很多时切换和滚动不再一次挂载全部行和缩略图。
- 缩放低于 40% 时，没被选中、也没被悬停的节点只渲染内容本身：不再渲染标题、缩放手柄、连线圆点和底部渐变，配置/导演节点用一段轻量文字代替表单控件；悬停或选中后恢复完整显示。

开发模式下的实测（无头浏览器，1920×1080，从「全部节点可见」的比例开始）：

| 操作 | 50 节点 | 500 节点 | 2000 节点 |
| --- | --- | --- | --- |
| 平移帧间隔 p50 / p95 | 17 / 33 ms | 17 / 50 ms | 67 / 150 ms |
| 滚轮缩放一步 p95 | 50 ms | 150 ms | 250 ms |
| 点击选中 | 290~500 ms | 370~580 ms | 600~650 ms |
| 拖动节点松手 | 170 ms | 280 ms | 480 ms |

平移在节点或面板被选中后测的，数值包含跨过裁剪档位时的卡顿；2000 节点快速甩动时每帧约 250ms。生产构建没有实测，预计比开发模式快。对照 300ms 目标：平移和缩放在 50、500 节点达标，点击、拖动和 2000 节点的大部分操作在开发模式下没达标。

验证方式：

1. 打开一个节点很多的画布（几百到上千个），平移、缩放、拖动节点、框选、拉连线、调整大小应流畅，节点和连线跟随到位。
2. 点击节点、打开面板、右键菜单、粘贴、删除、撤销、重做等操作的响应不超过 300ms。
3. 助手面板连续对话（流式输出）的同时平移缩放画布，不应卡顿。
4. 粘贴或批量生成多张图片，预览逐张出现时不应整页卡顿。
5. 松手后节点位置和尺寸不回弹；连线端点在拖动和调整大小过程中实时跟随。
6. 浅色和深色主题下网格、选框、工具栏显示正常。
7. 打开项目后不做任何操作：画布右侧、底部边缘上看得见的节点都应显示，不需要先平移一下才出现；缩小到很低的比例时同样如此。
8. 把窗口拉宽或拉窄，或在较宽的窗口里对靠右的节点点「重置视图」，视图应居中，节点面板和小地图里的视口框位置正确。
9. 打开一个有一千张以上图片的画布，首屏应很快出现；打开后图片正常显示，平移到远处也正常。
10. 左侧面板「画布」页在节点很多时切换、滚动流畅，行与行之间没有重叠或错位；在画布上选中节点，列表会滚到对应行；搜索、类型筛选、组展开收起正常。
11. 缩小到 40% 以下：节点上方的标题、四角的缩放手柄、左右连线圆点消失，图片/文字内容照常显示，配置节点只剩「生成配置」和提示词文字；边框仍能区分选中、关联状态。
12. 在 40% 以下悬停或点选节点：标题、手柄、连线圆点和配置节点的完整内容应立即出现，拖动、调整大小、拉连线、双击编辑都正常；放大回 40% 以上全部恢复。
13. 打开一个图片仍是 base64 的画布，等十几秒后刷新：图片仍正常显示，再次打开不再重复转存。
14. 网格跟节点一起动：平移时网格线和节点同步，缩放后网格线仍落在节点的世界坐标整线上；浅色、深色和点阵背景都看一下。
15. 缩放以鼠标位置为中心：把鼠标放在某个节点的一个角上滚轮缩放，那个角在屏幕上基本不动（误差在半个像素内）；左下角滑块缩放、「重置视图」、小地图拖动都正常。
16. 点一下画布（空白处和节点上都试），再按方向键、PageUp、PageDown、Home、End：画布不应滚动，快捷键照常；在节点标题输入框、文字编辑里这些键照常移动光标。
17. 画布上不出现滚动条；触摸屏上手指拖动不会像网页那样滚动画布。
18. 鼠标悬停在节点上出现工具栏后，按住空格或中键平移：工具栏先隐藏，松手后回到节点上方；打开的节点面板跟着节点移动，贴到画布边缘时松手后收回到画布内。
19. 平移、缩放后刷新页面：视口停在原来的位置和比例。

## 画布缩放滑块

- 鼠标拖动左下角缩放滑块后焦点自动释放，快捷键无需先点一下画布就能继续使用；用 Tab 键聚焦到滑块时仍可用方向键连续调整。

验证方式：

1. 拖动缩放滑块后直接按 Delete、Ctrl+Z、Ctrl+V，快捷键应生效。

## 画布节点悬浮工具栏

- 工具栏出现时直接落在最终位置：尺寸改为在布局阶段同步测量，不再先用上一次的尺寸画一帧再跳过去。
- 工具栏折成两排时，下排按钮的提示气泡会盖住上排按钮、并且可以被鼠标悬停：气泡改为不接收指针事件，被盖住的按钮可以直接悬停和点击。
- 工具栏翻到节点下方时留在画布内，不再被底边裁掉；调整节点大小过程中工具栏实时跟随。

验证方式：

1. 选中一个节点后马上把鼠标移到工具栏上，工具栏应一步到位，不先跳一下。
2. 默认快捷工具下工具栏是两排：在上下两排之间来回移动鼠标，气泡不应挡住按钮，按钮高亮和点击都正常。
3. 把节点拖到画布顶部、右上角、底部边缘再悬停工具栏，工具栏完整留在可视区域内。
4. 拖动节点的角调整大小，工具栏跟着节点顶边移动。
5. 若仍有抖动，记录是整个工具栏在跳位置，还是按钮高亮在闪，以及节点所在位置。

## 画布 AI 超分

- 图片节点工具栏的「超分」不再是占位弹窗，改为直接提交 `recraft/crisp-upscale` 任务，在原图右侧生成超分子节点并连线。
- 模型与渠道由前端按 `recraft/crisp-upscale` 自动匹配；渠道里没有这个模型时提示先去后台配置，不创建节点。
- 未做模型选择和倍数选择：请求体没有透出放大倍数参数的通道，要加得先补这条参数链路。

验证方式：

1. 图片节点 → 更多 → 超分，应出现加载中的子节点，完成后是放大 2 倍的图并连回原节点。
2. 渠道里去掉 `topaz/image-upscale` 后再点超分，应提示没有可用模型，画布不新增节点。

## 后台外链图改浏览器直连

- 之前列表统一用 `/api/image-tasks/:id/thumb` 服务端取图，外链图（如 grsai 返回的 `file.zcoai.im/...`）一旦 CDN 不可达或服务器出网受限就裂图，且绕开了浏览器缓存。
- 改法：列表接口对 `http(s)` 外链图额外返回 `imageUrl`（base64 内联图仍返回空，避免大字段），前端 `src` 用 `item.imageUrl || 缩略图接口`，外链图由浏览器直接加载/命中缓存，base64 图继续走服务端缩放。

验证方式：

1. 后台「图片记录」里外链图（grsai 渠道）若上游地址可达或浏览器有缓存，应正常显示缩略图；点开预览能看到原图。
2. base64 内联图仍走 `/api/image-tasks/{id}/thumb`，显示正常。
3. 列表接口响应体仍然很小（不含整段 base64）。

## 后台保存不再清空可用模型与默认模型

- 现场问题：后台「设置 → 公开配置」点一次「保存设置」后，`settings` 表 `public` 行里的 `availableModels` 从 40 条变成 0 条，四个默认模型也被清成空，页面显示「一保存又空了」。
- 现在保存前会确认设置已经成功读取过；没读到就直接报「设置还没读取成功，请刷新页面后再保存」，不再拿一份空表单去覆盖服务端配置。
- 「系统可用模型」与「系统可用工作流」只有在本页真的读到了渠道模型/工作流时才做交集过滤，读到空列表就保留原值，不再整体清空。
- 后端 `repairDefaultModel` 在可用模型为空时保留管理员已设的默认值，不再回落成空字符串。

验证方式：

1. 打开后台「设置 → 公开配置」，确认「系统可用模型」有多条标签，四个默认模型有值。
2. 点「保存设置」，刷新页面，确认四个默认模型仍是刚才的值，没有变空。
3. 把某个默认模型换成另一个模型再保存、再刷新，确认改动保留。
4. 前台「模型与设置」里未自行选过模型的账号，确认默认文本模型显示的是后台设的那个。

## 后台图片记录打开与滚动提速

- 卡片里慢的根因是图片字段：`canvas_image_tasks.image_url` 在上游返回 base64 时是整段 `data:image/...;base64,...`（单张几 MB），列表接口原样返回 20 条就是几十 MB，浏览器解析 JSON、把大字符串塞进 `<img>` 解码，打开和滚动都被拖慢。上一轮只去掉了 `request_body`/`response_body`，没有处理图片字段。
- 列表接口 `GET /api/admin/image-tasks` 改为精简字段查询（`adminImageTaskListSelect`）：不再返回 `image_url`、`image_urls`、`request_body`、`response_body`、`error_detail`，只多返回一个 `hasImage`（查询时按 `image_url <> '' OR storage_key <> ''` 计算，不落库）。
- 新增 `GET /api/image-tasks/:id/thumb`（最长边 160px 的 JPEG，服务端内存缓存 300 条）与 `GET /api/image-tasks/:id/image`（原图），带 `Cache-Control: public, max-age=86400`。两个接口由 `img` 标签直接加载，无法携带 `Authorization`，因此按不可枚举的 UUID 任务 ID 公开只读（与现有 `/api/files/:id/content` 一致）。
- 前端表格单元格改为用缩略图地址 + `loading="lazy"`、`decoding="async"`，点击预览时才请求原图，不再把整张原图塞进列表 DOM。
- webp 等 stdlib 解不了的格式缩略图直接回原图，不引新依赖；超过 2400 万像素的超大图同样跳过缩放直接回原图（避免解码占用几百 MB 内存）。

验证方式：

1. 打开后台「图片记录」，Network 里 `GET /api/admin/image-tasks` 响应体应在几十 KB 量级（原来可能几 MB～几十 MB）。
2. 缩略图请求走 `/api/image-tasks/{id}/thumb`，尺寸很小；再次打开或翻页回来时命中浏览器缓存（200 from disk cache）。
3. 点击缩略图预览，能正常看到大图；把某条记录的图片地址改坏，表格只显示固定「生成图」的裂图占位，不撑破表格。
4. 横向滚动表格、上下翻页，确认不再明显掉帧；分页、日期筛选、导出 CSV 行为与之前一致（导出仍带原图地址与请求/返回体）。

## 后台刷新黑底修复

- 后台布局（`admin/layout.tsx`）的鉴权加载态原来用 antd `colorBgLayout` 内联背景；服务端默认深色主题会渲染成 `#000000`，浅色模式刷新时 JS 水合前就是整屏纯黑。
- 改为跟随主题 CSS 变量的 `bg-background` + 主题无关转圈，首帧颜色随用户深浅色主题，不再出现整屏纯黑。

验证方式：

1. 浅色主题下刷新 `/admin/settings` 等后台页面，确认不再先闪纯黑，而是浅色背景 + 转圈。
2. 深色主题下刷新，确认是深灰背景而不是纯黑。
3. 后台内容正常加载、登录失效时仍跳转登录。

## 画布素材较多时的拖拽性能

- 根因是多处「每节点一次全表扫描」的二次复杂度热点，素材越多每帧成本越高：
  - `visibleNodes` 过滤、框选、连接命中判断里的 `isHiddenBatchChild` 逐个 `nodes.find`；
  - 渲染时每个节点都 `nodes.some(...)` 判断 `isConvertingDraft`；
  - 每帧重算 `mentionReferencesByNodeId`、`configInputsById`、`videoFrameOptionsByNodeId`、`videoResourceOptionsByNodeId`、`mediaReferencePanel` 等派生数据。
- 改法：新增 `hiddenBatchChildIds` 一次遍历算出被折叠的批量子节点集合（O(n) 取代 O(n²)）；`isConvertingDraft` 改为预计算 `Set` 查表；拖拽 mousemove 只在 rAF 内做一次全量计算并用 `Map` 取初始位置；新增 `useDragStableMemo`，拖拽期间复用「只依赖节点内容与连线」的派生数据，位置变化不再触发重算。
- 功能保持不变，只是去掉了重复计算。

验证方式：

1. 在一个有较多节点（建议 100+）的画布上拖拽单个节点和框选多个节点，确认移动跟手、不再明显掉帧。
2. 拖拽带连线的节点，确认连线、对齐辅助线、拖入分组的高亮/吸附行为与之前一致。
3. 折叠图片批次前后拖拽，确认批量子节点显隐、连接线显隐正常。
4. 拖拽结束后刷新画布，确认节点位置正确保存。

## 刷新黑屏与后台图片记录提速

- 登录态额外缓存用户信息到独立 key（不放进 zustand 持久化，避免水合首帧与服务端不一致）；刷新后 `hydrateUser` 先用缓存用户放行首屏，`/api/auth/me` 改为后台刷新，失效时仍清空会话与缓存并跳转登录。
- 后台图片记录列表不再读取/脱敏 `request_body`、`response_body`，点「详情」时才通过新增的 `GET /api/admin/image-tasks/:id` 单条读取；导出仍使用全量字段。
- `canvas_image_tasks` 增加 `created_at` 索引，日期筛选由 `LIKE` 前缀改为范围查询，列表按时间倒序分页走索引。

验证方式：

1. 分别刷新画布、生图工作台、后台任意页面，确认不再出现整屏黑屏/空白等待，页面内容随首屏直接出现。
2. 退出登录后刷新画布等二级页面，确认仍会跳转登录页；会话失效时也不会停留在已登录界面。
3. 后台「图片记录」打开、翻页、按日期筛选，确认列表正常返回；点「详情」仍能看到请求体、返回体与失败原因。
4. 后台「图片记录」导出 CSV，确认「请求体」「返回体」列仍有内容。

## 上游价格同步修正

- RelayCore 快照结构改为 `groups[].models[].effective_pricing.per_request_price`，同步器改用 JSON 解析，不再依赖失效的正则；解析结果按供应商 + 模型去重。
- 移除 PriceAI / TokenFree 自动抓取：第三方比价数字与平台实际扣费差 10 倍，TokenFree 价格改为后台手动维护（7 条 manual，¥0.06/张）。
- RelayCore 12 条 gpt-image 价格交回自动同步（¥0.055/张），同步失败时保留原自动价格。
- 新增 `TestParseRelayCorePrices` 和 `TestParseRelayCorePricesInvalid`：前者样本采用真实快照的缩进/换行形态（旧正则在该样本上 0 命中），覆盖重复模型、非图片平台、零价、跨分组；后者覆盖空串、非 JSON、空分组、无价格模型。

验证方式：

1. 本地执行 `go test ./service/ -run 'TestParseRelayCorePrices|TestModelUnitPriceCNY'`，全部通过。
2. 部署后执行「同步上游价格」，确认日志显示 `relaycore: 12 条`，不再有 `tokenfree` 源。
3. 确认「模型成本价」页 RelayCore 12 条为自动来源、单价 ¥0.055；TokenFree 7 条为手动来源、单价 ¥0.06，同步后没被覆盖。

## 成本价按供应商匹配，修复同名模型串价

- 渠道新增「成本价供应商」字段，对应「模型成本价」表里的供应商（grsai / tokenfree 等）。
- 成本计算按「供应商 + 模型 + 分辨率 + 质量档」匹配；渠道配了供应商就只认该供应商的价格，没配则保持旧行为（任意供应商）。
- 前端生图成本预览按同样规则匹配，取渠道上的供应商。
- 定时同步的价格去重键加入供应商，避免同名模型不同供应商互相覆盖。
- 测试覆盖同名模型不同供应商、大小写、未匹配返回 0、未指定保持旧行为。

验证方式：

1. 在「系统设置 → 渠道」给 Tokenfree(openai) 渠道填成本价供应商 `tokenfree`，保存后生成一张 `gpt-image-2`，确认「图片记录」上游扣费为 `¥0.0600` 而不是 grsai 的 `¥0.0300`。TokenFree 平台的 `$` 是自有计价单位，充值倍率 1 CNY = 10 USD，后台使用记录扣 `$0.60/张` 对应真实成本 ¥0.06/张。
2. 给 Grsai 渠道填 `grsai`，生成 `gpt-image-2`，确认上游扣费为 `¥0.0300`。
3. 给 Relaycore 渠道填 `relaycore`（该源拉取失败、表内没有该供应商价格），生成图片，确认上游扣费显示 `-`，不会误用别家价格。
4. 渠道不填供应商时生成，确认仍按旧行为取到第一个匹配价格。
5. 本地执行 `go test ./service/ -run 'TestModelUnitPriceCNY|TestChannelUpstreamCost'`，全部通过。

## 模型用途说明浮层

- 后台「模型成本价」页新增「用途说明」列，按模型名填写后全局生效，同一模型在不同渠道、不同分辨率/质量档共用同一条说明；保存时自动去掉空值。
- 公开设置新增 `modelDescriptions`，后台保存成本价页时一起写入；自动拉取上游价格不会覆盖这段说明。
- 画布和生图/视频工作台的模型下拉，鼠标悬停或键盘聚焦某个选项时，下拉旁显示独立浮层：模型名 / 别名、一句话用途说明、能力标签，以及价格行里已有的分辨率和质量档（没有则不显示）。不显示单价和渠道名。
- 新渠道加入已配置说明的模型会自动带出用途；新模型没填时显示「未标注用途」。选择/关闭下拉后浮层消失；窗口空间不足时自动放到触发按钮左侧。

验证方式：

1. 后台「模型成本价」给 `gpt-image-2.6` 填「结构最准，适合最终成图」并保存；刷新页面确认说明仍在。
2. 打开画布任意生图节点，点开模型下拉，悬停 `gpt-image-2.6`，确认下拉旁浮层显示模型名、刚填的说明和「生图」标签；悬停别的模型确认内容跟着变。
3. 悬停一个没填说明的模型，确认显示「未标注用途」，不会串用别的模型说明。
4. 在生图工作台和视频工作台重复确认浮层可用；选择模型或关闭下拉后浮层消失。
5. 在后台清空 `gpt-image-2.6` 的用途说明并保存，确认前台回到「未标注用途」。

## 生成记录上游计费口径与对账

- 渠道配置新增「上游计费口径」：计费单位（张/次/秒）、每单位点数、多少点折 1 元、直接人民币单价、上游扣费字段路径；两项价格都留空视为未配置。
- 图片、视频、音频任务新增 `amount_cny`、`upstream_billing`（口径原文）、`upstream_points`（点数）、`cost_source`（`actual` 上游实返 / `channel` 渠道规则 / `price` 成本价表）。
- 成本取值优先级：上游响应里 `costPath` 命中真实扣点 → 渠道计费规则 → 全局「模型成本价」表；都取不到则不记录。
- 计费单位决定乘数：`张` 乘生成张数、`秒` 乘视频秒数（取请求里的时长，响应没回显也不影响）、`次` 固定按一次请求算。
- 只填「上游扣费字段路径」不填价格也会保留配置，此时只记录点数、不折算人民币。
- 上游报错导致算力点被退回时，失败记录的「扣点」会一起清零，不会留下没发生过的扣费。
- 图片任务创建时补记「扣点」（此前普通生图记录的扣点恒为 0，只有工作流任务有值）。
- 后台侧边栏「生成记录」改为「图片记录」，新增「视频记录」页，支持关键词/日期筛选、详情和 CSV 导出。
- 图片和视频记录列表新增「上游口径」「上游扣费」列，悬停显示成本来源；导出 CSV 增加上游口径、上游点数、成本来源列。

验证方式：

1. 在「系统设置 → 渠道」里给一条图片渠道填「单位=张、每单位点数=300、多少点折 1 元=16161.62」，保存后生成一张图，确认「图片记录」里上游口径为 `300 点/张`、上游扣费约 `¥0.0186`、成本来源为「渠道规则」。
2. 把该渠道「上游扣费字段路径」填成上游实际返回的字段（如 `usage.credits`），再生成一张，确认成本来源变成「上游实返」且点数与响应一致。
3. 清空渠道计费口径后生成一张，确认回退到「模型成本价」表，成本来源显示「成本价表」。
4. 两者都不配时生成，确认上游口径与上游扣费都显示 `-`。
5. 给一条视频渠道填「单位=秒、每单位点数=30、多少点折 1 元=1000」，生成一个 5 秒视频，确认「视频记录」口径为 `30 点/秒 × 5 = 150 点`、金额 `¥0.1500`。
6. 把同一渠道改成「单位=次」，再生成一个视频，确认口径变成 `30 点/次`、金额 `¥0.0300`，不再乘秒数。
7. 打开「视频记录」详情，确认请求/返回两段有内容；导出 CSV 的对应列不为空。
8. 故意让一次生图失败（如填错 Key），确认该行「扣点」「上游扣费」都是空，没有留下未发生的扣费。
9. 确认普通生图记录的「扣点」不再恒为 0。

## 渠道额外 API Key 轮换（仅生图）

- 渠道新增「额外 API Key」配置，每行一个；主 Key 和额外 Key 组成池，生图请求时随机选一个。
- 轮换只作用于 `/images/generations` 和 `/images/edits`，视频、聊天等其他请求仍用主 Key。
- 保存配置时留空的额外 Key 会沿用已保存值；后台隐藏真实 Key，不会被清空。
- 老渠道没有额外 Key 时行为不变（只用主 Key）。

验证方式：

1. 给一条渠道填主 Key + 两个额外 Key，保存后重新打开，确认三个 Key 都在。
2. 连续生成多张图，确认请求分散到不同 Key（看供应商用量或日志）。
3. 发一个视频请求，确认只用主 Key。
4. 只改其他配置后保存，确认额外 Key 没被清空。

## 生成记录显示上游扣费金额

- 后台侧边栏新增「模型成本价」入口，点开即原有的成本价主表（供应商 / 模型 / 单价 / 更新时间 / 来源），可手动「立即拉取上游价格」。
- 图片任务创建时按「模型成本价」表的当时单价 × 张数算一次上游费用，存进 `canvas_image_tasks.amount_cny`；之后改价不影响已生成的记录。
- 单价按「模型 + 分辨率 + 质量档」匹配，尺寸像素折算成 1K/2K/4K，兼容参数翻译包装后的请求体；未匹配到单价时显示 `-`。
- 生成失败的任务不显示上游费用（失败通常不产生上游成本）；工作流任务按独立计费，显示「工作流计费」而不是图片单价。
- 后台「生成记录」列表新增「上游扣费」列，详情弹窗新增「扣点」「上游扣费」两行。
- 新增 `service/model_unit_price_test.go`，覆盖单价匹配、尺寸折算、无匹配返回 0。

验证方式：

1. 打开后台，确认侧边栏能看到「模型成本价」，表里能看到供应商、模型、单价、更新时间，点「立即拉取上游价格」能刷新。
2. 在「模型成本价」确认所用模型有单价，去画布或生图工作台生成一张图，回后台「生成记录」确认这一行的「上游扣费」等于单价 × 张数，格式如 `¥0.0300`。
3. 再次修改该模型单价，刷新「生成记录」，确认刚才那条金额不变，之后新生成的记录用新单价。
4. 用一个没有配置单价的模型生成图片，确认「上游扣费」显示 `-`。
5. 故意让一次生成失败，确认该行「上游扣费」显示 `-`。
6. 用工作流生成一张图，确认该行「上游扣费」显示「工作流计费」。
7. 点开「详情」，确认弹窗里有「扣点」和「上游扣费」两行且数值与列表一致。
8. 本地执行 `go test ./service/ -run 'TestModelUnitPriceCNY|TestNormalizeImageResolution'` 应全部通过。

## 模型成本价定时拉取

- 新增 `modelPriceSync` 私有配置，默认开启，每天 09:00 执行（Cron `0 9 * * *`），可在「系统设置 → 模型成本价自动同步」关闭或改时间。
- 定时任务从 grsai 模型页、RelayCore 公开快照、PriceAI 的 TokenFree 线路拉取图片模型单价；上游全部失败时保留现有价格。
- 价格行新增「来源」字段。自动来源的行每天被覆盖，手动添加或修改的行保留。
- 后台「模型成本价」页新增「立即拉取上游价格」按钮，可手动触发同一流程。
- grsai 价格取模型页公开 ¥/张标价；RelayCore 取公开快照余额价（1 CNY = 1 余额）；TokenFree 平台 $ 为自有单位（1 CNY = 10 $），后台维护 $0.60/张 ÷ 10 = ¥0.06/张。三家统一为人民币估算价，不是对账数字。

验证方式：

1. 打开后台「模型成本价」，确认预置价格来源为「自动」，点「立即拉取上游价格」后价格更新且手动行不变。
2. 在「系统设置 → 模型成本价自动同步」关掉开关并保存，确认调度不再执行。
3. 手动添加一条价格（来源显示「手动」），再次拉取，确认这条没被覆盖。
4. 断网或上游改版时触发拉取，确认旧价格仍在，设置里记录失败原因。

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

## 首页输入支持直接生图

- 首页输入框上方新增「画布 Agent / 直接生图」切换。默认仍是画布 Agent，链路不变。
- 选「直接生图」时隐藏 Skill 选择，提交后把提示词与图片素材经 sessionStorage 转到 `/image` 生图工作台，提示词里的素材引用标记会去掉，非图片素材提示已忽略并跳过。
- 生图工作台首次加载时读取交接数据，填入提示词和参考图后立即清除该临时数据；Skill 不在生图工作台提供入口。

验证方式：

1. 首页保持「画布 Agent」，输入提示词并选素材、Skill，确认仍进画布并自动执行。
2. 切到「直接生图」，确认 Skill 入口消失；上传图片、输入提示词后提交，确认跳到生图工作台且提示词和参考图都在，提示词里不含「图片1」这类标记。
3. 刷新生图工作台，确认交接数据不会再填一次；带视频/音频素材提交，确认有忽略提示且它们不进参考图。

## 画布图片自动存素材开关

- 设置弹窗新增「画布图片自动存素材」，默认关闭。开启后画布里上传或生成的图片自动加入「我的素材」，关闭后维持原来的手动「存素材」。
- 只在图片内容真正变化（首次上传、生成成功、重试出新图、裁剪/变换/导演截图等）时存一次；按图片地址去重，批量图片组只存子图避免重复；打开画布时不补存历史图片，切项目/关开关再开会重新初始化。
- 自动存不弹成功提示，失败仍提示。

验证方式：

1. 保持开关关闭，在画布上传图片、生成一张图，确认「我的素材」里没有新增。
2. 打开开关，重新打开画布（不补存历史图），再上传和生成，确认两种图都自动出现在「我的素材」。
3. 批量生成多张，确认素材里是每张子图各一条，没有重复的父节点图；重试出图后确认新图也进素材。
4. 关掉开关再生成，确认不再自动存；手动点节点「存素材」仍能正常保存。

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
2. 打开首页「提示词库」，确认「全部」能看到 7465 条，标题、正文、标签显示正常，点击详情检查封面。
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

### 生成记录标注用户所点功能

- `canvas_image_tasks` 新增 `feature` 字段，记录用户实际点击的功能：`图片生成`、`局部编辑`、`AI超分`、`拆图层`、`换视角`、`全景生成`、`工作流`；重试沿用原节点功能。旧记录该字段为空。
- 前端在提交画布、生图工作台、工作流图片任务时随请求带上功能名，后端落库并在接口原样返回。
- 后台「生成记录」列表、导出 CSV 和详情弹窗都新增「功能」列，方便区分同一 `/images/edits` 下用户到底点了哪种编辑。

验证方式：

1. 在画布分别点「局部编辑」「AI超分」「拆图层」「换视角」「全景生成」和直接生成，去后台「生成记录」确认每条的「功能」列对应正确。
2. 对已有节点点重试，确认重试产生的新记录「功能」与原记录一致。
3. 导出 CSV，确认「功能」列有值；点详情确认弹窗显示「功能」。

## 首页调整：隐藏 Banner 轮播

- 移除首页的 Banner 轮播（含首屏和提示词瀑布流下方两处展示），首屏只保留作图输入框。
- 首屏高度从 `min-h-[620px]` 收窄为 `min-h-[400px]`，去掉输入框上方多余的 `mt-12` 间距。
- `home-banner-carousel.tsx` 组件保留但首页不再引用，方便以后要恢复。

验证方式：打开首页，确认首屏只有输入框、页面不再出现 Banner 轮播。

## 隐藏顶部站点公告条

- 移除用户布局（含首页、画布等非 404 页面）和 404 页顶部的蓝色公告轮播条（TokenDance 补贴、ComfyUI 工作流、微信群、模真真等比价引流）。
- `announcement-banner.tsx` 组件保留但不再被引用，方便以后要恢复。

验证方式：打开首页和 404 页，确认顶部不再出现蓝色公告条，也不留空白占位。

## 前台隐藏版本号与音乐入口

- 用户侧页面（含画布编辑器）的状态区不再显示版本号和 GitHub 入口，后台页面仍保留。
- 侧边栏和移动端导航抽屉不再展示「音乐创作台」入口，`/music` 页面本身保留，直接访问仍可用。

验证方式：
1. 打开任意用户侧页面和画布编辑器，确认顶部/侧边栏看不到 `vX.Y.Z` 和 GitHub 图标。
2. 打开管理后台，确认版本号和 GitHub 入口仍在。
3. 桌面侧边栏和移动端导航抽屉都看不到「音乐创作台」；直接访问 `/music` 仍能打开页面。

## 生成记录长期保留

- 后台「生成记录」不再自动清理已完成的图片记录，历史记录会一直保留。
- 视频和音频任务的自动清理保持不变。
- `repository.DeleteFinishedCanvasImageTasksBefore` 已无调用方，保留函数本身，方便以后需要时加开关恢复。

验证方式：生成一张图，等待超过 10 分钟并再次触发生成，回后台「生成记录」确认先前那条记录仍然存在。

## 用户名登录不区分大小写

- 用户名查询改为不区分大小写，`Terry` / `terry` / `TERRY` 都能登录同一个账号。
- 注册查重、后台保存用户名也统一不区分大小写，不会出现仅大小写不同的重复账号。

验证方式：

1. 已有 `Terry` 账号时，退出后分别用 `terry`、`TERRY` 登录，确认都能登录且进入同一个账号。
2. 已存在 `Terry` 时尝试注册 `terry`，确认提示「用户名已存在」。
3. 后台用户列表把 `Terry` 改成 `terry` 保存，确认不报重名，并能用任意大小写登录。

## 画布操作动线生成 Skill（第一阶段）

- 画布项目新增 `actionLog`，随项目一起存本地与云端，最多保留最近 200 条。
- Agent 的写操作（生成、创建/更新/删除节点、连线、分组、整理画布）会在成功后记一条可归纳的操作；回滚也记一条。手动操作暂不记录。
- 助手输入框的 Skill 弹窗 →「AI 生成」现在会列出操作记录，默认勾选**最近 30 条**助手成功操作，可手动取消；必须填写一句意图才能生成。
- 勾选记录 + 意图一起交给 AI 生成 Skill 草稿，交给 AI 的操作按发生时间从旧到新排列。列表有记录但全部取消勾选时只用意图生成，不会回退用画布节点提示词；只有完全没有操作记录时才回退。未登录时记录照常保存，但生成草稿仍需登录。

验证方式：

1. 登录后在画布里让助手生成一张图，打开 Skill 弹窗 →「AI 生成」，确认列表里有刚才的「创建图片节点」记录且默认勾选。
2. 让助手累计产生超过 30 条操作记录，再打开弹窗，确认默认勾选的是**最近**的 30 条，而不是最早的 30 条。
3. 填一句意图点生成，确认生成一份可编辑的 SKILL.md 草稿；不填意图时提示先填意图。
4. 有操作记录时把勾选全部取消再生成，确认只按意图生成，不携带画布节点的提示词。
5. 回滚一次历史版本，确认操作列表里出现「回滚到历史版本」。
6. 退出登录后重复操作，确认动线仍能记录、保存，点生成时提示需登录。
7. 刷新页面后重新打开弹窗，确认操作记录仍在（本地或云端）。

## 模型选择列表优化

- 模型下拉换成带搜索的 antd Select，支持按模型名、别名、渠道名、用途说明过滤，几百个模型不用滚动翻找。
- 下拉按最近使用（如有）、各渠道、工作流分组；每个模型只占一行。
- 选过的模型自动进入「最近使用」，最多记 8 个；记录存浏览器本地配置，不随账号云端同步。
- 用途说明不占列表行，改为悬停模型项时的独立浮层：显示模型名/ID 和用途说明，跟随画布主题，含约 120ms 防抖，空间不足时翻到选项左侧；不显示价格、分辨率、质量标签。

验证方式：

1. 在画布或生图页打开模型下拉，确认顶部有搜索框，输入模型名/别名/渠道名/说明片段都能筛出对应模型。
2. 确认模型按渠道分组、每项只占一行，工作流单独一组。
3. 后台给某个模型填用途说明后，悬停该模型项约半秒，确认下拉旁浮层显示模型名与这行说明，列表行本身不显示；快速划过多个选项不应闪烁。
4. 选一个模型，再次打开下拉，确认它出现在顶部「最近使用」组；再选另一个，确认新选的排在最前。
5. 连续选超过 8 个不同模型，确认「最近使用」只保留 8 个。
6. 刷新页面后打开下拉，确认「最近使用」顺序仍在。
7. 在画布上打开模型下拉，确认滚轮不会带动画布缩放；打开两个模型下拉时，确认只有一个保持展开。

## 画布浮层边界修复

- 节点悬停工具栏会按实际宽度限制在画布内；节点上方空间不足时改为显示在节点下方。
- 节点展开面板与画布右键菜单同样限制在可见区域内，不再被窗口边缘或侧边栏遮住。

验证方式：

1. 把图片节点拖到画布最左侧，悬停节点，确认工具栏按钮完整可见，没有伸到侧边栏下面。
2. 把节点拖到画布顶部，悬停确认工具栏翻到节点下方且完整可见。
3. 打开节点展开面板，把节点移到左右边缘，确认面板仍完整可见。
4. 在画布右上角和左下角右键，确认右键菜单完整可见。

## 模型用途说明 AI 预填与后缀继承

- 后台「模型成本价」页新增「AI 预填说明」按钮：按公开模型资料生成用途说明，只填当前还没有说明的模型，不覆盖人工已填内容；填完需点保存生效。
- 预填文案按可区分维度写（速度快慢、精度取向、擅长场景），不含价格和"质量高"这类无决策价值的描述。
- 模型浮层匹配说明时支持后缀回退：`gpt-image-2.5-flare` 找不到会回退到 `gpt-image-2.5`；先查人工填写，再查预填种子。

验证方式：

1. 清空某模型的用途说明，点「AI 预填说明」，确认该模型被填上说明；再点一次，确认提示"没有可预填的"。
2. 手动改一条说明后点「AI 预填说明」，确认人工改的那条没有被覆盖。
3. 预填后保存，在画布或生图页悬停 `gpt-image-2.5-flare`，确认显示的是 Flare 自己的说明（速度优先），不是回退到的基础模型说明。
4. 悬停一个带自定义后缀、没有单独说明的模型，确认显示其基础模型的说明，而不是"未标注用途"。
5. 悬停一个完全未知的模型，确认浮层只显示模型名，没有编造的说明。

## 未登录禁止生成（图片/视频/音频）

- 生图、视频、音频的底层请求函数统一加登录检查：没登录时直接抛「请先登录后再生成」，不再走本地直连请求第三方接口。拦截放在最底层，画布节点、生图/视频工作台、首页直接生图、画布助手、创意工作流等所有入口一次性生效；工作流路径本来已要求登录，行为不变。
- 生图工作台和视频工作台另在入口处提前检查登录：没登录时直接提示并返回，不创建进行中的任务、不写生图记录，避免留下垃圾失败记录。
- 画布、配置等页面仍可未登录查看，只是不能生成。
- 未登录的图片此前只会存浏览器本地（`localOnly`），本次改动后这类生成不再发生；不会产生上服务器的图，也不会在本地留下失败记录。

验证方式：

1. 退出登录后打开画布，确认画布和历史项目仍能正常查看。
2. 未登录时从画布节点、生图工作台分别点生成，确认都提示「请先登录后再生成」，且没有向第三方接口发出请求、没有产生新图和新记录。
3. 未登录时在视频工作台和画布视频节点生成视频，确认同样被拦截。
4. 音频生成同样被拦截。
5. 登录后重复上述生成，确认图片/视频/音频都能正常生成，行为不受影响。
6. 登录工作流生成仍正常；未登录工作流仍提示需登录。

## 画布侧边会话文本模型配置引导

- 创作 Agent 的文本模型配置错误文案统一改为一段清楚的说明：说明 Agent 需要文本模型、去哪配渠道，不再出现「应用原有的全局配置入口」这类生硬表述。
- 未登录时的前端配置检查、已登录时后端返回的配置类错误（指定模型渠道不可用 / 本地渠道不存在 / 模型未开放等）都归一到这段文案，并在消息下方显示「去配置」按钮，点击直接打开全局「模型与设置」弹窗。
- 「Agent 设置」弹窗新增一行「文本模型」说明 + 「去配置」按钮，点它同样打开全局「模型与设置」。文本模型只在这里配，不在 Agent 设置里重复放一个下拉（那里的选择不会同步到账号，登录后会再次报错）。
- 后端纯登录类错误（如「请先登录」）不再被误判成文本模型配置错误。
- Codex 模式不受影响，仍不显示这些文本模型配置。

验证方式：

1. 未登录时打开画布侧边会话发一条指令，确认助手回复是一段清楚的中文说明（提到 Agent 需要文本模型、去「模型与设置」配渠道），下方有「去配置」按钮，不再出现旧文案。
2. 点「去配置」，确认直接打开全局「模型与设置」弹窗，且保存后提示是「配置已保存」，不是「请继续刚才的请求」。
3. 在全局配置里选好文本模型及其渠道并保存，回到会话再发指令，确认正常流式回复。
4. 登录一个后台没开放云端文本渠道的账号触发「指定模型渠道不可用」，确认会话里显示同一段友好文案 + 「去配置」按钮，而不是后端原始错误串。
5. 打开「Agent 设置」，确认「文本模型」那行有「去配置」按钮，点击打开全局「模型与设置」。
6. 切到 Codex 模式打开「Agent 设置」，确认看不到「文本模型」「文本接口」「流式响应」这些 API 模式专属项。

## 生成记录缩略图裂图不再撑破表格

- 后台「生成记录」页的缩略图 `alt` 从整段 Prompt 改为固定的「生成图」。图片加载失败时不再把整条 Prompt 当成替代文字吐到表格外、占两行看着像报错，只显示固定的短文字。

验证方式：打开后台「生成记录」，找一条图片地址失效的记录（例如未登录本地生成、只存浏览器本地没有服务器文件的记录），确认该格只显示一个小裂图图标和「生成图」文字，不会把 Prompt 长文本挤到表格下面。

## 模型与设置弹窗简化 + 默认模型跟随后台

- 弹窗标题从「配置与用户偏好」改为「模型与设置」，和左侧入口、错误提示里的叫法一致，不再出现点了「模型与设置」却弹出「配置与用户偏好」的情况。
- 弹窗默认只显示「默认模型」四个下拉（生图 / 视频 / 文本 / 音频）。画布生图张数、音色与语速、节点再次生成行为、流式传输、Base64 回传、Codex CLI 兼容这些选项收进默认折叠的「更多设置」。
- 删掉云端模式下那句「由系统后台渠道转发请求，当前可用 N 个模型」，下拉里能看到的就是可用模型，这句话对用户没有额外信息。
- 前端四个默认模型的初始值改为空（原来是硬编码的 `gpt-image-2` / `grok-imagine-video` / `gpt-5.5` / `gpt-4o-mini-tts`）。用户没有自己选过时，现在会真正使用后台设置的默认模型，而不是被这几个写死的名字顶替。
- 后台「设置 → 公开配置」给默认模型加了「默认模型」分组标题和说明，并把原来的「默认模型」改名为「通用默认模型」，避免和分组名重复。
- 后台四个默认模型下拉原来只取「系统可用模型」这一个表单值，页面没读到它时就整个空着显示「暂无数据」。现在改为同时列进各渠道里已有的模型；如果一个可选模型都没有，下方会直接提示先去勾选「系统可用模型」。

验证方式：

1. 打开「模型与设置」，确认标题就是「模型与设置」，默认只看到「默认模型」四个下拉和一行「更多设置」，展开后才出现其余选项。
2. 后台「设置 → 公开配置」把默认文本模型设成某个可用模型，用一个没自行选过模型的新账号登录，确认前台「默认文本模型」显示的就是后台设的那个。
3. 该账号自己改成另一个模型后，后台再改默认值，确认该账号保持自己选的那个不被覆盖。
4. 后台把默认图片模型设成和之前不同的模型，新账号首次生图用的是后台设的模型。

## 失效模型渠道 ID 兜底

- `channelIdForActiveModel` 现在只返回真实存在于当前渠道列表里的渠道 ID。后台关掉「允许自定义渠道」后，本地配置里遗留的 `local-default` 等渠道 ID 不会再被当成有效渠道发给后端，改为返回空、由后端按模型和权重自动选渠道。
- 修掉的报错：已登录、后台开放了云端渠道，但本地配置残留旧渠道 ID 时，文本 / 图片 / 视频 / 音频请求会一直返回「指定模型渠道不可用」，点「去配置」重新选模型也无效。
- 影响范围：文本、图片、视频、音频共用这个函数，四类请求同时修好。

验证方式：

1. 登录后打开画布侧边会话发一条指令，确认能正常流式回复，不再出现「指定模型渠道不可用」或文本模型配置提示。
2. 在浏览器本地配置里留一个不存在的渠道 ID（例如把 `textChannelId` 改成 `local-default`），再发指令，确认仍然正常回复。
3. 分别触发一次生图、生视频、生成语音，确认都正常出结果。

## 画布 Agent 图片操作工具

- 创作 Agent 和 Codex 新增 5 个图片工具：`crop_image`（裁剪）、`upscale_image`（放大）、`split_image`（切分）、`angle_image`（新视角）、`edit_image_region`（局部改图）。前三个是本地处理，不提交生成任务；后两个按 Agent 自动生成设置决定是否提交。
- 裁剪区域、局部编辑矩形用 0-1 归一化坐标；切分线位置、放大长边、角度范围对齐画布现有界面参数，非法值在工具层直接拒绝。
- `edit_image_region` 会把矩形区域画成蓝色标记参考图，复用现有局部编辑链路；`angle_image` 复用现有 AI 多角度生成链路。
- Agent 新增 `update_node_layout`（改节点位置尺寸，图片按原比例）与 `focus_canvas`（聚焦节点、缩放、平移视口）。
- 建立来源连线时新增成环检测：执行器拦截单条循环连线；运行器在执行前对整批操作做预检，形成循环的整批拒绝、不写入画布，并给 Agent 一次纠错机会。
- 图片 Skill 增加这 5 个工具的映射说明，核心 Skill 增加布局与视口工具说明。
- 新增 `run_canvas_flow`：按连线拓扑顺序批量执行待生成的图片/视频/音频节点，默认逐个等待完成再执行下游，`waitForCompletion=false` 时只提交；单次执行总等待上限 5 分钟，用户停止后立即退出，节点未真正提交时中止后续执行；Agent 自动生成关闭时直接拒绝。
- 节点生成进度在两次轮询之间按时间缓慢推进，最多领先真实进度 8 个点，避免进度条长时间停在同一个数字、也避免把排队误显示成快完成；收到真实进度后立即对齐。

验证方式：

1. 在画布选中一张成功生成的图片，让 Agent「把这张图居中裁成正方形」，确认生成一个裁剪子节点并带来源连线，且没有提交新的生成任务。
2. 让 Agent「放大到 2K」，确认生成放大子节点，图片尺寸变大且比例不变。
3. 让 Agent「切成九宫格」，确认生成 9 个子节点、各自有来源连线，画面内容与原图对应。
4. 让 Agent「换个俯视角度重新生成」，确认生成图片编辑子节点；自动生成关闭时只建节点不提交，打开时正常提交并出图。
5. 让 Agent「只把图片左上角这块改成红色」，确认蓝色标记参考图正确覆盖指定区域，生成结果只改该区域。
6. 让 Agent 把节点 A 连到节点 B、再把 B 连回 A，确认第二条连线返回循环错误且画布上没有形成环。
7. 传入超出 0-1 的矩形或超过 4096 的放大长边，确认工具参数被拒绝并提示修正，不创建任何节点。
8. 让 Agent「把某个节点移到画布左上角」或「把它改成 600 宽」，确认节点位置/尺寸变化；对图片节点改宽度时高度自动按原比例跟随。
9. 让 Agent「聚焦到这两张图」或「把画布缩到 50%」，确认视口切到对应节点或缩放比例正确，且不影响节点数据。
10. 让 Agent 在同一批里先建 A→B 连线、再建 B→A 连线，确认整批被预检拦下、没有创建任何连线，Agent 收到明确错误提示后能自行修正。
11. 在画布上连好一条「文本→图片→视频」的链，节点都有提示词且尚未生成，让 Agent「把这条链跑起来」，确认按上游到下游顺序提交；开启等待时逐个完成后才进入下一个。
12. 生成过程中观察节点进度条，确认不再长时间停在同一个百分比，而是在两次轮询之间平滑推进；真实进度返回后立即跳到对应数值。

## 未登录只能访问首页

- 用户布局的登录守卫从只挡 `/asset-library` 改为挡除首页、登录页和 TokenDance 回调页外的所有页面。
- 未登录访问画布列表、画布编辑器、我的素材、生图/视频/提示词/工作流等二级页面时，统一跳转到登录页，并带上 `redirect` 参数，登录后回到原页面。
- 首页和登录流程相关页面仍可未登录访问；管理后台沿用原有独立守卫。

验证方式：

1. 未登录打开首页，确认能正常浏览，不被跳转。
2. 未登录在地址栏输入 `/canvas`、`/canvas/任意ID`、`/assets`、`/image`、`/video`、`/prompts`、`/workflows`、`/asset-library`，确认都跳到 `/login?redirect=...`，画布内容不闪现。
3. 从登录页完成登录，确认跳回跳转前的目标页面。
4. 登录后访问上述页面均正常；退出登录后再访问，确认再次被拦截。

## 提示词源可配置

- 后台「提示词」页新增「提示词源」入口，可管理内置源的启停，也能新增自定义来源。
- 自定义来源填 JSON 地址 + 字段映射（`listPath` / `title` / `prompt` / `coverUrl` / `tags` / `createdAt` 等），保存后即可同步该源；映射为「字段=键名」每行一条。
- 内置源可被停用；停用后前台不再展示该分类的提示词，后台仍可见并可随时恢复。
- 提示词来源配置存在 `settings` 表的 `prompt-sources` 行，未配置时全部内置源默认启用，不影响现有数据。
- 前台新增 `/api/prompt-categories` 接口，只返回已启用的分类，且不暴露来源地址与字段映射。

验证方式：

1. 后台「提示词」→「提示词源」，能看到全部内置分类，状态列为「启用」。
2. 停用其中一个内置分类，确认前台提示词页不再出现该分类标签，其提示词也不再出现在列表里；后台仍能查到。
3. 新增自定义源，填 `https://example.com/prompts.json` 与映射 `listPath=data.items`、`title=title`、`prompt=content`，保存后列表出现该分类。
4. 对自定义源点「同步」，确认提示词按映射写入该分类；JSON 结构不匹配时应给出「未找到数组节点」之类的明确报错。
5. 删除自定义源，确认该分类从前台消失，内置源不受影响。

## happywan 视频模型接入

- APIMart 渠道新增 `happywan` / `happywan-prime` 模型支持：支持首尾帧、参考视频、参考音频，时长可选 2~45 秒。
- 分辨率填 2k/4k 时自动降为 1080P；画面比例填 auto 时自动改为 adaptive；音频开关映射到 `audio` 字段。
- 传首尾帧时会清掉参考视频、参考音频与参考模式，避免与首尾帧互斥。

验证方式：

1. 视频页模型选 happywan，时长下拉应出现 2~45 秒；填 4k 后实际提交为 1080P。
2. 用首尾帧生成时，不应再带参考视频/音频参数，也不应出现参数互斥报错。

## image[] 参考图别名修复

- KIE 与 APIMart 的图片/视频参考字段新增 `image[]` 别名，OpenAI 兼容接口用 `image[]` 传多图时不再丢失参考图。

验证方式：

1. 用 OpenAI 兼容格式传 `image[]` 数组做多图编辑，确认后端能正确取到全部参考图。

## 模型成本价供应商对比图

- 「模型成本价」页新增供应商成本对比条形图：同一模型并排对比各供应商（grsai / relaycore / tokenfree / gemiaude 等）单价，横轴为「元 / 张」。
- 供应商配色改用 hex 而非 oklch：Chart.js 内置颜色库解析不了 oklch()/lab()，原来条形会整片变黑；组件内把 CSS 变量计算值经 canvas 规范成 rgba() 后再喂给 Chart.js，保留十六进制兜底。
- 刻度文字、网格线颜色随明暗主题走（不再固定用浅色主题的灰白值）；未登记供应商的配色也回 CSS 变量名，不再渲染成黑色。
- 图表跟随明暗主题（MutationObserver 监听 class 变化重设颜色），只在「图表」开关打开时渲染。

验证方式：

1. 后台「模型成本价」打开「图表」，确认条形按供应商着色显示（不再全黑），无价格的供应商不留空位。
2. 切换浅色 / 深色主题，确认条形、刻度文字与网格线颜色跟随变化，深色下网格线不再刺眼发白。
3. 对照列表中的单价，确认图表数值与表格一致。
4. 单元测试：`bun test src/lib/model-price-comparison.test.ts`（聚合取最低价、过滤、颜色解析判定）。

## 后台账本与设置保存修复

- 渠道密钥回填改为两遍认领：先按「名称+BaseURL」精确匹配；改过名的渠道按未被占用的原位置兜底；新增渠道密钥留空待填。修复删除+新增一次保存时新渠道可能继承别的渠道 API Key 的问题。
- 上游价格同步改为「拉完上游再读设置」，拉取几十秒期间管理员保存的设置不再被旧快照整份覆盖。
- 后台调整算力点改为原子 UPDATE 并在事务内落日志，不再覆盖并发扣点；算力点流水编辑只允许改备注，金额/用户/余额/类型锁定为账本事实。
- 删除用户：不能删除当前登录账号，且至少保留一个管理员。
- 图片记录导出上限 2000 条（记录含 base64 大图，不设上限会撑爆内存）。

验证方式：

1. 渠道列表里删除渠道 A、新增渠道 C（密钥留空），保存后重新打开设置，确认 C 的密钥为空、其他渠道密钥不变。
2. 渠道 B 原地改名后保存，确认 B 的密钥仍在。
3. 用户正在生成图片时后台调整其算力点，确认生成扣点流水和余额都对得上。
4. 编辑一条已有流水改金额，保存后确认金额/类型/余额未变，仅备注生效；新增流水仍可用。
5. 尝试删除自己、删除最后一个管理员，均应被拒绝；删除普通用户正常。
6. 图片记录不筛选直接导出，最多返回 2000 条。

## 画布陈年老 bug 修复（评审发现）

- 画布 store 本地持久化数据损坏时不再卡死：`JSON.parse` 解析失败会回退为空并继续尝试云端恢复（原逻辑解析异常会让整个 hydration 失败，登录用户云端画布也拉不回来）。触发方式极难复现（本地写入截断/配额溢出），主要靠代码正确性保障。
- 视频节点「取首帧/尾帧/当前帧」增加 15 秒超时兜底：视频源网络挂起或编码异常既不触发事件也不触发 error 时，超时后给出「Failed to read video frame」错误并回落代理下载重试，不再永久转圈。

验证方式：

1. 视频节点播放到中途点「取当前帧」，正常出图；断网状态点取帧，约 15 秒内出现明确失败提示而非无限 loading。

## 画布生图尺寸：顶栏选择不生效

- 画布顶栏选的尺寸只写入 `generationDefaults.image`，但 `buildGenerationConfig` 只读节点 `metadata.size` 和全局 `config.size`（默认 `1:1`），导致改图/新图没带顶栏尺寸，出成 1:1。现在图片生成在两者都没有时回退到顶栏尺寸，节点自身尺寸仍优先。

验证方式：

1. 顶栏选 1464x600，不选中节点，用文本节点生成图片，出图应为横图。
2. 上传一张横图，顶栏选 1464x600 后改图，新图不应变成 1:1。
3. 单独选中某个节点改尺寸，仍以该节点尺寸为准，不受顶栏影响。

## ComfyUI 内网直连

- 管理后台「系统设置」新增与公开/私有配置并列的「ComfyUI配置」页签：可配置启用、显示名称、ComfyUI 地址、超时秒数，以及多条工作流（工作流 ID、显示名称、用途、启用、粘贴 API JSON 解析后配置字段映射）。配置存于私有设置的 `comfyui` 字段。
- ComfyUI 统一由后端直连，不再要求 Bridge：提交时服务端上传参考素材到 `/upload/image`、覆盖字段后 POST `/prompt`，后台轮询 `/history/<prompt_id>`，结果图片以 `/api/proxy-image?url=...` 形式返回；`/api/proxy-image` 仅对已配置的 ComfyUI 地址放行内网。
- 管理后台「ComfyUI配置」页签支持「从 ComfyUI 读取」：调用 ComfyUI 的 `/userdata?dir=workflows` 列出机器上的工作流文件，选中后读取画布 JSON 并按 `/object_info` 自动转换为 API 格式、生成字段映射（参考图、提示词、宽高比、随机种子），同名工作流覆盖、否则追加。也可粘贴/导出 API JSON 手动添加。
- 本地 ComfyUI 工作流入口改到图片节点悬浮工具栏第三行：第二行 AI 工具改名为「AI线上渠道」，第三行「AI本地模型（快）」与编辑行一致：按后台配置的简称和排序把能放下的工作流按钮（图标+简称）依次填进本行，放不下的收进末尾「…」下拉。模型选择器不再混入本地工作流（画布右上角「生图/视频/助手」选择器只列三方渠道；节点或默认配置带本地工作流时显示「本地 · 工作流名」，选择任意模型即切回线上渠道）。
- 从节点拉线弹出的「引用该节点生成」菜单新增「AI本地模型（快）」分组（仅当拉线源节点是有内容的图片节点时显示），列出与悬浮工具栏相同的本地工作流，点击后关闭菜单并走同一套本地工作流链路（需要提示词/蒙版的同样先弹配置面板）。
- 点击本地工作流按钮时按工作流输入要求弹出配置面板：需要提示词的显示提示词输入框（必填项空着会提示，选填项留空使用工作流默认提示词）；需要蒙版的在节点图片上涂抹要处理的区域（画笔/擦除/笔刷大小/重置，导出蒙版提交）；使用宽高比字段的可选输出比例；放大类工作流可选择放大倍数（默认取工作流倍率字段）。弹窗确认后把提示词、蒙版、比例、倍率一起提交到本地直连链路。
- 后台「ComfyUI配置」工作流新增「简称（工具栏按钮名）」与「排序（小的在前）」字段，工作流表格展示，自动导入时按规则从文件名提取简称（可手动修改）；已给现有工作流预填简称与排序。
- 「从 ComfyUI 读取」弹窗改为复选列表：支持搜索、全选当前列表、勾选多条后「导入所选」，或「全部导入」；导入已有同名工作流时保留启用状态、简称、排序并合并字段配置。
- 工作流主表增加启用复选框：只有勾选的工作流才会出现在用户端（画布工具栏与拉线菜单），勾选/取消后点击右上角「保存设置」生效。
- 修复本地工作流结果图偶发显示旧图：放大类工作流原 `SaveImage` 前缀含无效的 `%date:yyyyMMddhhmmss%`，ComfyUI 每次输出同名文件 `_00001_.png`；代理图片接口又返回 `Cache-Control: public, max-age=86400`，浏览器复用同名 URL 的旧缓存，导致新任务结果被旧的缓存图顶替。现在放大工作流输出前缀改为固定值（由 ComfyUI 递增编号），代理图片对 ComfyUI 目标返回 `Cache-Control: no-store`，结果地址附带 `v=<promptID>` 保证每次任务 URL 唯一。
- ComfyUI 任务排队状态：后端查询 ComfyUI `/queue`，任务在等待队列中时接口返回 `status: queued` 与 `queuePosition`（前面还有几个任务），画布节点加载态显示「排队中 · 前面还有 N 个」。
- 修复后台「ComfyUI配置」工作流表格不显示：表单里 `private.comfyui.workflows` 不是注册的 `Form.Item`，`Form.useWatch` 默认只读已注册字段导致永远拿到空数组；改为 `{ form, preserve: true }` 读取完整表单值，后台工作流表格和「可用工作流」下拉都能正常显示。
- 画布 JSON 转换支持节点声明的自定义控件类型（如自定义颜色控件）。
- 已用后端直连链路实测全部已配置工作流（生成测试图提交、轮询 `/history`、经 `/api/proxy-image` 取回结果）：移除物体、局部重绘、编辑图像、放大、放大增强、移除加局部重绘、提示词优化版、去水印等各类型均成功出图。
- 优化后台「ComfyUI配置」页面视觉与文案：启用开关改为与「连接设置」标题同行的横排开关（保留可访问名称），去掉地址字段重复的说明文字；工作流区说明精简为「勾选后才会出现在用户端，改动需点右上角保存设置生效」；工作流表格的名称和 ID 改为超长截断显示，避免长 ID 撑破行高；勾选列「显示」固定宽度并禁止标题换行。
- 待实测：后台「ComfyUI配置」页面的保存、管理员登录后「从 ComfyUI 读取」的点击流程（接口已实现）；本次界面优化在浅色/深色主题下的对齐与长 ID 截断效果。
- 适配全部工作流的画布交互：后端 `workflowScaleInput` 新增对「节点内直接写倍数」的识别（某放大节点把倍数写成 TEXT 字段如 `upscale_factor="x4"`，原先只认 `upscale` 链接到整数节点的写法，导致该工作流一点就跑、无法选倍数）；识别出的倍数带 `options`（保留 x 前缀，如 x1/x2/x4），前端放大面板据此渲染下拉并原格式回写。未导入的同类工作流导入后也会自动适配。
- 后台「ComfyUI配置」工作流表：名称前显示绿色「已适配」标记（按字段映射里的交互 source 或可识别倍数节点判断，仅显示层，不改数据库 title）；名称列宽压缩、让给简称和工作流 ID 列。
- 适配放大工作流的开关参数：其内部有一个布尔开关（PrimitiveBoolean.value）接到 Switch 节点的 switch 输入，控制放大节点用「原图」还是「缩放预处理图」（当前 True=原图）。新增通用识别 `workflowToggleInput`（`service/settings.go`）：凡 class_type 含 switch 的节点，其 switch 链接指向的布尔字段（source 为空、启用）暴露为 `WorkflowInputs.toggle`；标签取 on_true 分支节点语义（LoadImage→「使用原图」），避免开关值与标签方向颠倒。`model.WorkflowInputs` 加 `Toggle`、前端 `WorkflowInputs` 同步加 toggle，弹窗在未涂抹/有开关时渲染 Switch 行，通过 `fieldValues["field:<节点>:<字段>"]` 回写布尔值。带对应单测用例。
- 「从 ComfyUI 读取」弹窗的远程工作流列表每条也显示绿色「已适配」标记（表示该工作流导入时会自动走通用字段识别，导入即可用）；列表接口只返回文件名、不做逐条读取，标记为统一的预适配声明。
- 修复「停止任务只停本地、ComfyUI 那边仍一直跑到结束，只能去机器上手动停」：`service/comfy_direct.go` 新增 `InterruptComfyDirectTask`（POST `/interrupt`，带 `{prompt_id}` 精确中断指定运行中 prompt）；`service/canvas_task_stop.go` 的 `StopCanvasTask` 在停止成功后调 `interruptComfyWorkflowOnStop`（查任务快照拿 ref+upstreamID(prompt_id)，解析 comfyui 渠道，Bridge 模式跳过、直连模式发中断，5s 超时，失败仅记录不影响本地停止）。ComfyUI 收到后在当前 step 结束时中止执行。
- 说明：当前直连链路**不接收 ComfyUI 实时执行日志**，只查 `/queue`（排队位置）与 `/history`（最终结果/错误）；画布状态为排队中/生成中/成功/失败，节点级进度与控制台日志不展示。接 WebSocket 实时进度属于后续可选增强。
- 已在本机重新编译后端并部署（以受管后台任务常驻）。此前画布点放大工作流直接生图、不弹面板，根因有两个：① 运行的旧后端返回的输入摘要没有 scale/toggle；② 前端跑的是旧 `.next` 构建产物（`next start`），改的前端代码根本没生效。已停掉旧前端生产进程，改用 `npm run dev`（next dev --turbopack，热更新）启动，`GET /api/settings` 验证放大工作流返回正确的 scale options 与 toggle；`TestWorkflowInputSummary` 单测通过。重启后 JWT 密钥变化需重新登录。
- 重要：本地前后端必须用受管后台任务（run_in_background）常驻，不能用 `nohup ... &` 或普通 `Start-Process`（会话结束会被回收，前端报「接口连接失败」）。前端用 `npm run dev` 而非 `next start`，否则改源码不生效。
- 修复放大倍数选到节点不支持档位的报错：根因是倍数选项靠臆造生成了多余档位，而该放大节点只支持部分档位。① `service/comfy_convert.go` 的 `discoverComfyFields` 现在接收 object_info，COMBO 字段从 object_info 提取真实选项存进 `field.Options`（`comfyFieldOptions`），`InspectComfyUIWorkflow` 两种格式都取 object_info（有缓存）；② `service/settings.go` 的兜底 `workflowScaleValues` 用常见放大档位、不臆造多余值；③ 存量放大工作流数据补上真实 `options`。重新编译部署后，`/api/settings` 验证 scale options 与节点实际支持档位一致。
- 澄清：ComfyUI 日志里的 `got prompt` 指「收到一个生成任务」（POST /prompt），不是文字提示词；纯图像放大工作流不需要文字提示词，但每次生成仍会打印 got prompt，属正常。
- 对倍数修复做了逐环节实证（非口头声明）：① 前端实际代理路径 `GET /api/settings` 返回放大工作流 scale.options 与节点实际支持档位一致；② 新增端到端测试跑 `ResolveWorkflowFields`：模拟提交倍数字段与开关字段，断言最终 override 保留原值格式（如 x 前缀）且开关值正确，测试通过；③ 全量核对所有工作流识别摘要，无任何 scale options 含节点不支持的档位。
- 待实测：放大工作流在画布上点击应弹出「放大倍数」下拉与「使用原图」开关，选择后出图倍数正确；后台工作流与远程列表「已适配」标记显示是否符合预期；画布点停止后 ComfyUI 机器上的任务应随之停止（不再需要手动去停）。

## 画布滚轮缩放：文本节点滚动不一致

- 文本节点（含低缩放纯文字节点、未编辑的文字内容区）原先在捕获阶段 `stopPropagation` 拦截滚轮，截断了原生事件，导致容器 `preventWheelScroll` 收不到事件、不 `preventDefault`，浏览器默认去滚画布滚动容器，出现整块画布上下滑动而非缩放。现在移除这两处捕获拦截，滚轮在文本、图片、视频、背景上统一为缩放。
- 编辑中的文本框仍保留滚轮拦截（本就该滚动文字，且是冒泡阶段，不会触发该问题）。代价：未编辑文本节点里超长文字不再随滚轮滚动，需用节点滚动条查看。

验证方式：

1. 滚轮分别停在文本节点、图片节点、视频节点和空白背景上滚动，四处都应一致缩放画布，不再出现整块上下滑动。
2. 文字很长的文本节点，滚轮改为缩放画布；节点内文字可用滚动条查看。
3. 双击进入文本编辑后滚轮仍滚动文本框内容，不缩放画布。

## 画布文本节点：框自动增高（只增不减）

- 文本内容超出框高时自动增高：编辑态读 textarea、非编辑态读内容 div 的 `scrollHeight`，超出当前框高就把节点高度补到刚好容纳（多留 4px）。只在内容、字号、宽度、编辑态变化时测量，`node.height` 不在依赖里，长高后不会反复触发。
- 只增不减：溢出量为负（框比内容高）时不动，尊重用户手动拉出的尺寸；删除文字不会让框缩回。编辑和显示（含初次加载长文本）都生效。

验证方式：

1. 双击文本节点输入很多行，框随内容自动长高，文字不被截断，无需手动拉框。
2. 缩小节点宽度让文字换行变多，框相应增高；再拉宽，框不再缩回。
3. 手动把框拉得很高后输入少量文字，框保持手动高度不被压回；删掉文字框也不缩小。
4. 打开含长文本节点的画布，加载后框应已足够高、内容不溢出。

## 画布节点状态内容随节点放大同步缩放

- 节点被拉大后，节点内居中的加载状态（生成中/排队中、进度、计时）、错误提示与「重试」按钮、已停止与空节点占位提示，会按节点相对默认尺寸的较小比例同步放大（1～4 倍），不再缩在中间一小团。

验证方式：

1. 把报错的图片节点拉得很大，错误文字和「重试」按钮应跟着变大并保持居中。
2. 拉大正在生成/排队的节点，加载状态、进度条与计时同样放大。
3. 普通尺寸节点内容大小不变。

## 提示词面板默认三行与参考缩略图压缩

- 节点提示词编辑框默认高度改为三行（76px），用户仍可拖右下角调整；文本超出当前高度时编辑框自动拉高（不超过最大高度，只增不减）。旧的高度偏好改用新键 `prompt-size-v2`，刷新后回到三行默认值。
- 提示词面板「参考内容」缩略图、加号按钮压缩到 24px，删除按钮与间距同步缩小。

验证方式：

1. 刷新画布选中图片节点，提示词面板初始高度约为三行，不再出现大块空白。
2. 在提示词框连续输入多行，编辑框随内容自动增高到上限后出现滚动条；拖右下角可手动调大或调小。
3. 连接参考节点后，参考缩略图与加号按钮为紧凑小方块，悬停可看大图。

## 画布缩小时连接圆点保持可见

- 节点左右两侧的拉线圆点与 48px 热区改为按画布缩放 `1/k` 反向放大（上限 6 倍），画布缩小时圆点在屏幕上仍保持固定大小、可悬停可拖出连线；仅圆点显示（悬停/选中/连线中）时订阅视口，不影响其他节点。

验证方式：

1. 把画布缩到 50%、25%，选中或悬停节点，左右两侧的圆点仍清晰可见且容易点中拉线。
2. 放大画布时圆点不会变得巨大。

## 画布缩小时选中蓝边保持可见

- 节点边框宽度与选中蓝色发光改为按画布缩放 `1/k` 反向补偿，画布缩小时蓝边在屏幕上仍保持固定粗细、清晰可见；只有高亮（选中/悬停/关联/分组拖放目标）节点订阅视口，其余节点不重渲染。与连接圆点同样针对"缩小后看不清"的问题，这次覆盖整圈边框。

验证方式：

1. 把画布缩到 50%、25%，选中图片节点，四周蓝边仍清晰可见，与 100% 时视觉粗细一致。
2. 悬停或关联节点的蓝边同样保持可见；放大画布时边框不会变得过粗。
3. 缩小画布时非高亮节点不会因此额外重渲染（性能无明显回退）。

## 全选后按比例批量缩放节点尺寸

- 多选节点（如 Ctrl+A 全选）后拖动其中一个节点角上的手柄，所有选中节点按被拖节点的宽/高变化比例同步缩放尺寸，位置各自保持不变，类似 PS 全选后一起调大小。单选时行为不变。
- 实现：舞台 store 的 `resizePreview` 增加 `sizes` 映射，`getResizeSizeFor` 统一读取；节点、连线、悬浮工具栏都从该映射取各自的预览尺寸，批量拖动时一起动、松手一次性写回。只处理选中集合，不缩放未选中节点。

验证方式：

1. Ctrl+A 全选画布上多个不同尺寸的图片节点，拖其中一个角手柄，其余节点应按同一比例一起变大/变小，位置不移动。
2. 缩放过程中相连连线的端点、悬浮工具栏都应跟随各自节点；松手后尺寸稳定，不闪回。
3. 只选中其中两个节点拖动，只有这两个缩放，其他节点不变；单选节点拖动仍按原逻辑（含保持比例、最小尺寸、对齐吸附）。

## 像素编辑器质量评审修复（ponytail-review）

- **撤销被污染**：applySelection 原来直接原地改 `layer.canvas`，而 pushHistory 存的是同一引用，撤销时拿到的是已改过的图。改为始终新建 canvas 复制内容再改，绝不原地改。需实测：框选填充/删除后点撤销，能回到操作前的图。
- **保存后再编辑不提示未保存**：fingerprint 把 canvas 统一序列化成字符串，内容变化无法识别。给图层加 `rev` 版本号（擦除/填充/蒙版完成时 +1），fingerprint 展开 layer 时自然包含它。需实测：保存后再次擦除，直接关闭应弹出未保存提示。
- **解码缓存无上限**：反复擦除/换图的新 dataUrl 会让 decodedImageCache 无限增长（4K 图每张约 30MB）。加上限 24 张，超出淘汰最早项。
- **4 处重复的坐标变换**：beginErase/applySelection/copySelection/addMask 各写了一份相同的原图→图片像素坐标换算，抽成 `layerToImage` 共用。纯几何函数（含此函数）迁到 `canvas-pixel-geometry.ts`，`canvas-pixel-edit.ts` re-export 保持调用方不变，使这些函数可脱离浏览器单测。
- **补齐单测**：新增 `canvas-pixel-geometry.test.ts`（8 例），覆盖坐标正逆变换在旋转/翻转/缩放下互逆、transformedSize、layerToImage 中心映射、resizeLayerFromCorner 对角固定/等比/最小尺寸、filterString。`node --test` 全部通过。
- **小修**：readImageMeta 的 3 秒超时定时器在图片加载完成后清除；hexToRgb 移到组件外；render 依赖去掉恒为 1 的 previewScale。

## PS 编辑弹窗打开提速（点击→可见 <50ms）

- 问题：点 PS 编辑按钮到弹窗出现 350-500ms（实测），用户要求 50ms 内。profile 定位：点击瞬间同步渲染 35 个重型控件（Tooltip/Dropdown/Slider/Button）+ 触发巨型 canvas-client-page（上千节点）重渲染。
- 方案（功能完全不变）：
  1. 新建 `stores/use-pixel-editor-store.ts`：把弹窗开关与编辑目标从 client-page 抽到独立 zustand store，点击只通知弹窗订阅者，不再触发画布页重渲染。
  2. Dialog 拆两层：外层薄壳只订阅 `open` 并渲染 Modal（`forceRender` 常驻 + `transitionName=""` 关入场动画）；内层 `PixelEditorContent` 用 memo 隔离全部 state 与 35 个控件，open 切换时引用稳定、跳过重建。关闭确认（未保存提示）经 `closeRef` 转发。
  3. 工具栏 PS 按钮 `onPointerEnter`/`onFocus` 触发 `prewarm` 提前致好编辑目标；`openIfReady` 命中预热只切 open。初始化经 store 的 `initHook` 同步触发，省去 useEffect 一帧延迟。
- 实测（生产构建）：click→弹窗可见 首次 51ms、后续稳定 30-37ms（测量粒度 ±16ms）；dev 模式约 180ms（jsxDEV + 双渲染开销，生产无此问题）。
- 需实测：真实用户环境下点击秒开；hover 按钮后点击更快；未保存修改关闭仍弹提示（已验证）；图片正常显示、擦除/调色等功能不变。
- 提速回归修复（图片空白）：常驻挂载 forceRender 后，弹窗隐藏时容器 clientWidth/Height=0，measure 用 `Math.max(1,...)` 写成 1×1 伪尺寸，图片按 1×1 初始化→显示空白（截图"尺寸 1×1"）。修复：measure 遇到 0 尺寸直接返回不写；doInit 守卫要求 stageSize>1。这样点击时同步 init 因尺寸无效跳过，等 ResizeObserver 测到真实尺寸后 doInit(false) 再初始化。实测生产版：click→可见 46ms、尺寸 1162×864、非透明像素 766021（图片正常）。
- 保存去掉容器透明格子：编辑容器按 92% contain 缩放居中，四周留透明边；保存用整个容器尺寸合成，节点就带棋盘格。新增 `findContentBounds`（纯函数，已单测）扫描非透明像素包围盒；`compositePixelLayers(..., trim=true)` 裁合成图并返回 bounds，`buildPixelLayerSnapshots(..., bounds)` 用同一裁剪框裁各层保证叠加对齐。getImageData 失败时兜底跳过裁剪。实测：容器 1162×864，保存后节点图片 600×400（内容尺寸，透明边已去掉）。需实测：擦除/贴图后保存透明边也正确裁掉。
- 棋盘格仍显示（真根因）：trim 已生效（2000×1200→保存 1069×641、边缘 alpha 全 255），但画布上保存节点仍显示棋盘格——根因是 `LayerStackContent` 容器永远铺 `CANVAS_LAYER_CHECKER` 背景，与图片透明无关。修复：像素编辑合成节点（`pixelEditComposite: true`，成品图）不铺棋盘格，改用主题纯色背景；其他图层节点（分解图层等需表示透明的）保持棋盘格。实测：保存节点容器 `backgroundImage` 无 linear-gradient。
- 保存后留在弹窗：改成独立 store 控制开关后，confirmPixelEdit 成功分支只 `setDialogNodeId(null)`（关的是另一个对话框），漏关像素编辑弹窗。修复：成功分支加 `usePixelEditorStore.getState().close()`。实测：保存前 wrap display=block、保存后=none，自动返回画布。
- 像素编辑节点空白背景块（二次）：去棋盘格后露出主题纯色 `theme.node.fill`（浅色 #e7e5df）形成的规整灰块。修复：pixelEditComposite 节点背景设 undefined（完全透明透出画布）；且各层快照是同尺寸画布图，必须用 `object-fill` 才能像素级对齐（object-contain 因快照与盒子比例微差留白）。实测：图层节点 backgroundImage=none、img object-fit=fill、各层 naturalWidth 一致。注意：修复前保存的旧节点快照尺寸可能不一致，object-fill 会拉伸铺满（可能轻微变形），新保存的节点无此问题。
- 空白块始终在（最终根因）：改背景透明+object-fill 后旧节点仍有对角空白。真根因是 `canvas-node.tsx:613` 只要有 layers 就走 `LayerStackContent` 拼各图层，忽略了保存时那张已 trim 的干净合成图 content。修复：像素编辑成品节点（`pixelEditComposite`）跳过图层拼合，直接走 `ImageNodeContent` 显示合成图（等比 object-contain 铺满、无留白）。这样旧节点也立即生效无需重存。实测：LayerStackContent 计数从多个降到 0。代价：这些节点的"图层拼合显示"入口没有了（图层数据仍在 metadata.layers）。
- AI 生图参考图透明区展平：用户问"背景会不会参与 AI 生图"。追链路确认：AI 用 `node.metadata.content`（像素编辑保存的合成图），经 `imageToDataUrl` 原样发模型，透明区会参与且各模型处理不一（黑/白/透明）。选方案 B：不动节点数据，只在发 AI 时临时铺白底。实现：`canvas-pixel-geometry.ts` 加纯函数 `hasTransparentPixels`（已单测）；`services/api/image.ts` 加 `flattenReferenceOnWhite`，在 `createCanvasImageTask` 和 `requestEdit` 两个公开入口对 references 展平——只处理含透明的图，不透明图原样传（零重编码），展平后清掉 storageKey/url 强制用新 dataUrl，加载失败兜底原图。实测：透明区 alpha0→白255，原内容不变。需实测：真实 AI 生图请求正常、上传的透明 PNG 参考图也能稳定工作。
- 裁剪框乱跳+Enter无效：根因 onPointerUp 没清 `cropStartRef`，拖完框松手后鼠标再移动仍用旧起点不断重画框。修复：onPointerUp 清 cropStartRef；新增 Enter 确认裁剪、Esc 取消（经 cropHandlerRef 转发 applyCrop/cancelCrop）。实测：拖框后移动鼠标再按 Enter，尺寸 1162×864→336×250（裁剪框未被鼠标带跑、Enter 生效）。
- 裁剪后撤销图缩小：根因 `HistoryEntry` 只存 layers/adjust/transform，没存 size；裁剪改了 size（1162×864→389×257），撤销只恢复图层不恢复尺寸，图按大画布坐标塞进小画布→显示缩小错位。修复：HistoryEntry 加 size，pushHistory 存 size，undo 恢复 setSize(entry.size)（applySnapshot 恢复整段 history 已自动含 size）。实测：裁剪前 1162×864、裁剪后 202×150、撤销后恢复 1162×864。
- 像素编辑成品节点跟随上一张：用户反馈新节点编辑框还显示上一张的 prompt（"换成冰山"）、参考内容还有上一张缩略图。根因是 confirmPixelEdit 保存时故意 `prompt: node.metadata?.prompt` 继承源提示词 + 自动加源→新节点的连线（原为方便继续 AI 迭代）。按"成品图干净"诉求改为：不继承 prompt、不加源连线；图层数据仍保留（提取图层能力不受影响）。实测：保存后新节点面板 prompts 为空、无参考内容条。取舍：想继续 AI 迭代需自己输入 prompt/加参考。

## requesting-code-review 独立评审修复（全部未发布提交）
- 评审范围 origin/main..HEAD 43 提交/47 文件，独立评审员报 1 Important/Likely + 1 Minor/Likely，辩证确认均为真风险并修复。
- **同步 init 闭包陈旧（Important）**：openAndInit 先 `set({images:B})` 再同步调 initHook，此刻 React 未重渲染，hook 仍是上次预热 A 时注册的闭包→用 A 初始化图层但 activeImage 是 B→保存把 A 内容以 B id 提交（静默错图）。修复：doInit 内始终读 `usePixelEditorStore.getState().images` 而非闭包 images。新增 `use-pixel-editor-store.test.ts`（3 例）锁住"hook 触发前 store 已是新 images"契约。需实测：hover 预热 A→改选 B→点 B 的 PS 编辑，图层应只有 B。
- **异步尺寸校正吞新增图层（Minor）**：`snap.layers = [base]` 整体替换数组，会丢掉校正窗口内新增的图层。修复：改为 `[ {...layer,...fit}, ...snap.layers.slice(1) ]` 只校正基础层、保留其余。
- 评审员其余结论：无 Critical；几何单测 10/10、tsc 改动文件无新错误；既存类型错误（admin/settings 等）与本批无关；所有 bug fix root cause 判定 Proven/Partial，change shape 基本 Minimal/Acceptable。

## 拆图层不完整（NB3 官方 prompt 对齐）
- 用户反馈拆层后每个个体物体被裁掉一部分、大小参差。查证（anysearch）：Nano Banana 3 是当前最强拆层模型，2026-12-08 发布，原生支持 layer decomposition，无专门开关、靠 prompt 触发；官方要求每层 full-canvas / pixel-registered，物体保持原坐标，明确"do not re-center, enlarge, or crop any layer"。
- 根因：我们的拆层 prompt 缺官方硬约束关键词，模型自由发挥把层裁成贴物体小图。不是显示 bug（已确认查看大图里也不完整）。
- 修复：buildLayerDecompositionPrompt 按官方指南强化——3-6 full-canvas pixel-registered 层、Layer0 不透明背景板、1..N 透明前景、CRITICAL 每层同尺寸原坐标不裁切不留边。
- 已确认 NB3 是当前最新最强，之前"换专用拆层模型"的判断错误。
- 需实测：重新拆层一次，确认各层是整张画布尺寸、物体在原位不裁切；旧数据救不回需重拆。

## 像素编辑视图交互丝滑化（借鉴 mukeshsoni/react-image-editor）
- 参考同技术栈 MIT 项目 `mukeshsoni/react-image-editor`（纯 React+Canvas 非破坏性编辑器）的交互思路，只补三项核心手感，不加新功能：滚轮指针中心缩放、空格/中键拖拽平移、双击适配。
- 几何函数 sourceToPreview/previewToSource/layerHandlePoints/paintCompositeSync 加可选 pan 参数（默认 0，向后兼容）；新增纯函数 zoomPanAt 保持缩放锚点不动（已单测）；render 与各调用点传 pan。
- 跳过惯性滑行（锦上添花，工作量大）；工具栏 +/- 按钮仍只改 scale（滚轮/双击可正确定位）。
- 实测（生产构建）：滚轮缩放 100%→182%、双击回 100%；空格+拖拽白色块位移 (78,79)→(278,199) 精确等于拖拽量 (200,120)；几何单测含非零 pan 互逆与 zoomPanAt 锚点不变，11/11 通过。平移后选区/手柄命中共用同一 pan 参数，坐标一致。
- Shift 拖拽图片自由移动：原 shiftRef 只用于裁剪/等比缩放，普通拖拽图层忽略 shift→仍自由移动。按 PS 行为补约束：拖图层时若 shift 按下，dx/dy 取主轴（|dx|>2|dy| 水平、反之垂直、接近取 45° 等距）。实测：拖 (120,80) → 位移 (100,100)，45° 约束生效。
- 填充点击无反应：fill 工具原只在拖拽画选区后经"填充选区"按钮生效；单击图层=0×0 无效选区→没反应。按 PS 油漆桶补 fillAtPoint：单击时从点下像素 flood fill 连通同色区（容差32、透明/非透明不互通），拖拽仍走选区填充。实测：双色图(左红右蓝)设黄#ffeb3b、fill 单击红区→红区变[255,235,59]、蓝区[30,136,229]不变，连通隔离与填充色均正确。

## 成本价统一人民币公开口径
- grsai 自动同步改为读取模型页公开的 ¥/张标价，不再用小额充值档把 credits 折算成更高单价；预置价同步改为 GPT Image 2/2.5/2.6 系列 ¥0.03、flare ¥0.13、sunburst ¥0.14，Nano Banana 2/2.1 ¥0.06、pro ¥0.09。
- RelayCore 沿用公开快照余额价（平台 1 CNY = 1 余额），TokenFree 保留人工维护的 $0.60/张 ÷ 10 = ¥0.06/张；三家统一为人民币估算价，不是对账数字。
- 后台「模型成本价」页顶部说明、「计价与同步规则」和供应商对比图底部均标清各供应商的换算依据与「估算价、非对账数字」。
- 新增 `TestParseGrsaiPrices`：页面样本含 credits 时仍按公开 ¥ 标价取价，防止再次回退到充值档折算。

验证方式：

1. 本地执行 `go test ./service/ -run 'TestParseGrsaiPrices|TestParseRelayCorePrices|TestModelUnitPriceCNY'`，全部通过。
2. 后台「模型成本价」点「立即拉取上游价格」，确认 grsai 自动行变为公开 ¥ 标价（gpt-image-2/2.5/2.6 = ¥0.03、flare = ¥0.13、sunburst = ¥0.14、nano-banana-2/2.1 = ¥0.06、pro = ¥0.09）；TokenFree 仍为 ¥0.06 手动，RelayCore 仍为 ¥0.055 自动。
3. 展开「供应商成本对比」，确认图下方列出三家的人民币口径，且有「均为估算价，不是对账数字」说明。
4. 给 grsai 渠道生成一张 gpt-image-2，确认「图片记录」上游扣费为 ¥0.0300，而不是旧的 ¥0.0371。

## 助手文本接口统一 Responses
- 用户要求移除 Chat 选项，OpenAI 兼容渠道统一走 Responses。改动：① requestCompletion 把 isGeminiConfig 判断挪到 responses 之前（保护 Gemini 原生工具调用不被强制走 OpenAI responses）；② 默认 textApiMode 改 responses（canvas-client-page 含强制覆盖旧存储值、首页 page.tsx）；③ 助手设置弹窗移除「文本接口」Chat/Responses 切换 UI 与 Segmented import。
- 类型检查通过、go test 全过。需实测：助手发消息走 /responses、Gemini 渠道助手仍走原生 generateContent。

## ponytail-review 评审(未发布6提交)
- 评审 v1.1.3..HEAD 6 提交/18 文件。发现并修 2 处：
  1. flood fill 用 `[[x,y]]` 小数组栈 + 入栈不查边界 → 300万像素耗时 1693ms。改一维索引栈(存数字)+入栈查边界 → 505ms(快3.3倍)。
  2. 空格平移松手时 fill 单击判断不看 panGestureRef，可能误触发上一次 0×0 选区的填充。加 `!panGestureRef.current` 保护。
- 类型检查通过、go test/几何单测全过。价格改动(统一人民币口径)有 parseGrsaiPrices 单测覆盖，分支顺序改动(gemini 先于 responses)逻辑正确。

## flood fill 性能优化到200ms内(用户指定目标)
- 用户要求大图 flood fill <200ms。300万像素纯色图(极端case)分步优化实测：
  逐像素[x,y]栈1693ms → 一维索引栈+入栈查边界505ms → scanline(整段填充,栈存段起点)301ms → 标量局部变量near 211-253ms → Uint32Array视图一次写1像素 250/114/97ms(首次含冷启动)。
  最终稳定约100ms,远低于200ms目标。填充色RGBA正确(字节序用0x01020304探针处理)。
- 其余操作实测已达20ms:300节点画布缩放/平移帧间隔16.7ms(60fps)、弹窗擦除16.7ms(p95 17.2)。一次性操作(弹窗打开46ms、图片解码)无法压到20ms,属等待计算非帧率问题。

## 助手文本接口恢复切换 + /responses 不兼容自动降级
- 用户反馈助手换 terra-6.1、gemini-3.1-pro 都执行不了画布指令，截图四种错误：限流、模型维护中、上游暂不可用、当前接口没有返回可执行的画布工具指令。根因是 v1.1.4 把 textApiMode 强制锁 responses 并删掉 Chat 切换 UI，而很多 OpenAI 兼容中转只实现 /chat/completions。前三条是渠道服务端问题（透传，换接口无用），第四条是接口不兼容。
- 改动：①助手设置弹窗恢复「文本接口」Chat/Responses 切换；②canvas-client-page 去掉对 agentConfig.textApiMode 的强制覆盖，尊重项目存值；③requestCompletion 在 /responses 抛错时判断是否接口不兼容（404/405、空结构、unsupported/找不到端点等），是则自动用 /chat/completions 重试；限流 401/403/408/409/429、5xx、上下文超限不降级；④修正过期提示文案（原来让切 Chat/Responses 但 UI 已删）。
- 需实测：第三方中转（terra/gemini 别名）渠道下助手默认走 Responses 失败后自动降级到 Chat 并能执行画布指令；设置里手动切 Chat 生效且刷新后保持；限流/维护错误不做无谓的二次请求；Gemini 原生渠道仍走 generateContent 不受影响；首页文字创作入口不受影响。
- ponytail-review 评审后修 3 项：①流式已吐文本后才失败（输出未完成/流式未完成）不再降级，否则 Chat 重发会让文本重复；降级判断抽到零依赖纯函数 `canvas-agent-fallback.ts`；②新增 7 个单测（404/405 降级、限流鉴权 5xx 不降级、维护/上游不可用文案不降级、空结构降级、流式失败不降级、上下文超限不降级、非助手错误不降级），node --test 全过；③无可执行指令的提示文案改为中性，不再让已在 Chat 的用户切 Chat。改动文件类型检查 0 错误、go test 全过。
- 默认接口从 Responses 改回 Chat（canvas-client-page 两处默认值 + 首页 page.tsx）：用户反馈"给用户一个开关让他切没用，真实用户第一次报错就关掉"，且接口是渠道属性不是模型属性，无法按模型分栏。默认 Chat 让绝大多数第三方中转开箱可用；Responses 保留为设置里的可选项 + 自动降级兜底。需实测：全新项目助手默认走 Chat 直接能执行画布指令；v1.1.4 期间在设置里改过配置、项目里存了 textApiMode:"responses" 的老项目仍走 responses（设置里有 Chat 开关可切）；设置切 Responses 生效且刷新保持。
- requesting-code-review 独立评审 4 提交发现 2 个 Important 并修：①流式已吐文本后若遇到"没有返回内容/端点不匹配"仍会降级，Chat 重发导致文本重复——requestCompletion 包一层 onTextDelta 记录 streamedText，吐过就不降级（shouldFallback 加 streamedText 参数）；②规范错误码 invalid_request_error 用下划线，原正则 invalid\s+request 漏判导致不降级——错误详情按 `[_-]→空格` 归一化后再匹配（与 isToolCompatibilityError 一致），上下文超限仍用原始串判断避免正则失效。新增 2 个单测（下划线错误码降级、吐过文本不降级），共 9/9 通过。

## 智能选择三工具重做：效果、跟手、响应
- 用户反馈卡死已修但"效果差、不跟手、反应慢"。根因：①SAM wasm 单线程推理实测仍要 14 秒（WebGPU fp32 也要 9 秒，机器无 COOP/COEP 无法多线程），对象选择不可用；②快速选择原半径受限生长是串珠条带；③每次点击都全图 getImageData + 分配 32MB stamp；④快速选择松手才出结果无实时预览；⑤mask 用半透明蓝覆盖在深色/蓝色图上分不清边界。
- 改动：
  1. 移除 SAM Worker 与 `@huggingface/transformers` 依赖；对象选择改为本地单击小圆盘种子 + 颜色边界生长，点击约 100~180ms 出结果。
  2. 颜色距离改为 YCbCr 加权（亮度 0.5、色度 1.8）：同一物体受光/阴影亮度变化大但色相一致可整块选中，蓝背景/白丝带被色度拉开；容差滑杆 32 约对应阈值 58。
  3. 快速选择重写为降采样（≤1024）上的增量区域生长：拖动中每帧 rAF 推进 5 万像素并实时画预览，松手再放大回原图尺寸（canvas 平滑缩放 + 128 阈值），并填内部孔洞 + 3x3 多数滤波平滑边界。
  4. 缓存图层 ImageData（按 canvas/dataUrl 引用）、缓存降采样图（WeakMap）、复用 stamp 数组；选中智能工具后预热像素缓存，首次点击不等 getImageData。
  5. mask 可视化改为只画选区外接矩形：淡蓝填充 + 2px 黑白相间蚂蚁线轮廓，任意底色可见；平移缩放复用缓存不重建。
  6. 快速选择新增跟随指针的笔刷圆圈光标；容差滑杆对对象选择也开放。
- 实测（commerce-blue 相机图，ego-browser）：快速选择拖动中 rAF 延迟 1~13ms、松手约 100ms，蚂蚁线贴合相机整机轮廓，删除后相机完整擦除、蓝背景与白丝带保留；对象选择单击相机机身 102~183ms 选中整机（含镜头/文字），删除后同样完整保留背景；魔棒点蓝背景选中连通蓝区、Shift 累加合并正常；单测 7/7 通过（魔棒连通/透明隔离/合并、快速选择整块生长/填洞/分段一致/不跨色）。
- 需实测：真实鼠标分别用魔棒/快速选择/对象选择处理图片并执行复制选区/添加蒙版/删除选区/填充选区；多张不同底图（纯色底、渐变底、多物体、小物体、物体贴边、灰度图）效果与容差调节手感；4K 大图上的耗时。

## 魔棒重做 + 选区加减模式
- 用户反馈"第三个对象选择好用很多，但魔棒不好用，另外没有 + - 选区"。
- 魔棒改为与对象选择同一套增量区域生长（种子小圆盘 + YCbCr 色距 + 强边缘阻挡 + 平滑放大），并去掉原扫描线算法：
  - 种子圆盘取短边 1%（对象选择 4%、容差 +10），整机机身/镜头/丝带/背景都能整块选中且边缘平滑；
  - 生长结束后只填"噪点/高光级"小孔洞（选区面积约 0.3%），不填大孔洞：点背景不会把被围住的相机/丝带吞进选区，点镜头能填掉镜头内部高光小孔；对象选择保持填满全部孔洞（碰到图像边缘时自动降级为只填小孔洞，点背景不再全选）。
- 新增选区加减模式：操作条智能工具行加「新选区 / 添加到选区 / 从选区减去」三按钮，三工具共用；按住 Shift 点击/拖动 = 加选，按住 Alt = 减选；`combineMasks` 处理 new/add/subtract（无原选区时减选保持不变）；快速选择拖动中仍实时预览，松手合并。
- 实测（commerce-blue 相机图，ego-browser，像素采样 + 截图）：魔棒点丝带只选中丝带、点机身选中整机机身（镜头保持未选）、点镜头只选中镜头、点背景只选中背景；新选区→加选机身→减选机身得到仅背景选区，删除后只删背景、相机与丝带完整保留；快速选择拖动选整机后减选镜头，镜头从选区移除；单测 9/9 通过（新增 combineMasks、auto/small 填洞用例）。
- 需实测：用户用真实鼠标分别试魔棒/快速选择/对象选择的加选、减选、Shift/Alt 快捷操作；多底图下魔棒效果与容差手感。
- 操作条布局优化：智能工具的「容差」「笔刷」滑块加长（w-20 80px → w-48 192px），操作条拆为两行（第一行颜色+选区模式+滑块，第二行选区操作按钮+提示），拖动调节更精细且按钮不再被挤换行。

## 智能选区性能优化 + 笔刷取样修正
- 用户要求"性能再优化更快效果更好，功能不能减"。
- 算法层（`canvas-selection-mask.ts`）：
  - 预计算每像素 YCbCr 并缓存到降采样图，区域生长热循环不再对每对像素重复换算；
  - 色表改 `Float64Array`、去闭包与 `Math.min`；`mergeMasks`/`combineMasks` 改 `Uint32Array` 位运算；`smoothMask` 改求和判定；`fillHoles` 复用 state/queue 缓冲；降采样预计算 x 区间表；`upscaleMask`/`maskVisual` 复用模块级画布与 ImageData；
  - 新增 `prepareSelectionImage`：切到智能工具后空闲时预热降采样与颜色表，首次点击不再等；新增 `peek()` 共享缓冲给拖动预览（不拷贝）；新增 `createMaskTinter` 轻量着色器，拖动预览不重建整张 maskVisual。
- 弹窗层：拖动预览走 tinter（新选/加选蓝色、减选红色），松手一次合并后才 `setSelection`；真实选区仍走 maskVisual 缓存。
- 效果修正：快速选择笔刷圆盘不再把整盘像素都并入前景色表（大笔刷会扫到旁边镜头/丝带的颜色导致选区漏到别的对象），改为落笔点周围 3px 内且与落笔点颜色接近的像素才并入；实测机身种子 radius 30 也只选机身，镜头/丝带/背景不再被带选，对象选择点机身同样只选机身。
- 实测：单测 16/16 通过；4K 合成图离线基准 `finish` 从约 81~85ms 降到约 19ms（约 4 倍），`selectRegionAt` 约 19ms，降采样缓存命中 0.8ms，`addPoint` 0.1ms；ego-browser 实测魔棒四处点选、加选/减选/删除/撤销、快速选择蓝色/红色实时预览与松手结果、对象选择均正常，无残影串图。
- 评审修复：平滑滤波改为要求自身被选且邻域至少 3/9（只去孤立噪点，2x2 小物体/1px 细线不再被擦掉，极小选区平滑后为空时保留原样）；减选减光或点在透明区产生空选区时清掉选区，避免空 mask 被当成有效选区导致「添加蒙版」清空整层。
- 需实测：用户在真实图片上拖动快速选择/点魔棒，感受响应速度与边缘效果是否满意。

## AI设计师空状态与输入提示文案
- 输入框 placeholder 改为「@ 引用画布图片，/ 用技能和模板，可直接粘贴图片」（首页输入框不变）。
- 空状态副标题改为「你放在画布上的图我都能看见 / 想做什么图、想改哪里，直接告诉我就行」，下方新增 4 个高频改稿场景小胶囊：改字、去字去线、换底色、借配色。
- 胶囊来源：`doc/test/canvas-agent-production-prompts.md` 生产抽样中的高频改稿类型。
- 胶囊下方新增装饰性小插画条（3 个几何小图卡 + 「+2」虚线框 + 文案「点一张画布上的图，告诉我怎么改」），纯展示，不读取画布图片、随明暗主题背景色适配。
- 需实测（用户主观确认）：深浅主题观感、点击画布真实图片切换为「已选 N 张图片」引导；点击胶囊后的实际对话出图（本次仅改静态文案与引导，未消耗生产模型额度做生成）。
- v1.1.19 生产验收（入口 `http://192.168.1.4:2325`，容器镜像 `ghcr.io/ifengz/infinite-canvas:v1.1.19`，容器内 VERSION=v1.1.19，/api/health 200）：固定 `admin` 账号沿用有效会话（`/api/auth/me` 200，未重输密码），直链打开 `ProdE2EUIHMGNP2`（http://192.168.1.4:2325/canvas/ProdE2EUIHMGNP2）确认 7 个节点与原对话记录均保留；点「新对话」后空状态副标题、4 胶囊、几何小插画条与新 placeholder 全部展示正常、排版干净无溢出；点击「改字」「换底色」分别填入对应话术并聚焦输入框、发送按钮由禁用变为可用，节点数保持 7。脱敏截图留档 `.ego-tmp/prod-v1119-empty-state.png`、`prod-v1119-pill-clicked.png`。

## 近一周提交补测：生产 v1.1.19 线上 E2E 补验（多会话并行）

- 环境与边界：生产入口 `http://192.168.1.4:2325`（v1.1.19）。主要使用固定 `admin` 账号既有有效会话；AI 设计师真实对话组为避开 admin 文本模型上游维护与并发改配置干扰，另建独立普通测试账号（模型固定 `gpt-6.1-terra` 与 `gpt-image-2.6-sunburst`，渠道 `Chatgpt订阅`），用标签页内局部 localStorage 钩子隔离登录态，未覆盖 admin 的浏览器登录态。全程未测扣点/算力点，未在生产渠道人为制造故障，未改用户原有画布；所有测试专用画布均保留未删除。各组详细逐项记录与截图在本机 `.ego-tmp/week-e2e/{models,canvas-ui,perf,media,agent3}/result.md`。

### 生产补验通过项

- **生产构建性能、PS 弹窗与导演台拒绝**（`7f4fecc` / `dc2652f` / `4a10698`）：
  - 100 节点混排画布（50 图 + 50 文本 + 30 连线）直链打开到全部挂载中位 **658.5ms**（开发基线 862ms），50 图只对应 3 次真实图片网络请求（其余缓存复用）。跨 40% 轻量阈值缩放帧间隔中位 **16.6ms**、P95 **25.6ms**，平移中位 **16.7ms**。
  - PS 弹窗首开首像素 **105.3ms**（256 小图）/ **90.9ms**（460 图）/ **150.6ms**（1536×1024 大图），5 次重开中位 **31.5ms**（目标 ≤80ms）；A/B/A 切图中心像素精确匹配无串图。
  - 打开含 base64 画布后 1 秒内立即改文本与拖动位置，自动保存落库后异步转存未覆盖修改，刷新回读一致。
  - 生产模式下首页与 `/canvas` 导航无「AI 导演台」入口，直达 `/3d`、`/3d/modeling` 均显示「导演台仅供开发环境管理员试用」拒绝提示且无渲染入口。
  - 保留画布：`ProdE2EWKPERF01`、`ProdE2EWKPERF03`、`ProdE2EWKPERF04`。
- **画布本地交互、拼接、上传提示与快捷键**（`dc2652f` / `64dc389` / `e71aee2` / `c543d1b` / 快捷键隔离）：
  - 网格排列行列对齐、撤销/重做恢复；多图拼接 2000×2000 结果与独立图层/PSD 图层正确且 0 模型任务；空白右键菜单项、「全选」「查看全部节点」「重置视图（回 100%）」正常。
  - 双图对比分割线拖动、交换左右、200% 同步缩放平移、双击分割线回中 50%（保留当前缩放偏移）符合代码设计，Esc 正常关闭。
  - PS 弹窗内 Ctrl+Z / Delete 不影响画布、Esc 关闭后画布 Delete/Ctrl+Z 恢复生效。
  - 画布拖拽混合上传：正常 PNG + 0 字节 + 伪装 PNG 混合时正常图新增节点、失败项 0 新增；单独失败弹具体文案「上传内容为空」「图片内容无效或已损坏」（非笼统「操作失败」）；刷新后保留节点 ID 一致。
  - 滚轮非整数步长连滚缩放单调不回弹、鼠标锚点稳定、动画中点「重置视图」立即取消残留插值；100% 缩放下约 6px 偏差吸附、11px 不吸附、按住 Alt 不吸附。「图片已失效」占位在刷新后稳定显示。本组 0 生图任务。
  - 保留画布：`ProdE2EWKUI01`、`ProdE2EWKUI02`。
- **默认模型配置路由、过滤与后台记录**（`3b76770` / `45ec729` / `29f3684` / `4a10698`）：
  - 后台 4 个新默认下拉展示与 `模型 · 渠道名` 标签正常；后端对非法模型名、能力不符（文本填音频）与非空音频默认在候选为空时均正确清空为 `""`。
  - `defaultPromptModel` 设为 `gpt-6.1-terra` 后图片「优化提示词」真实请求 `model=gpt-6.1-terra`（渠道 `Chatgpt订阅`），恢复 `""` 后回退文本模型。
  - 助手主模型设 `gpt-6.1-terra` 时真实对话路由到该模型并返回正常回复；主模型 429 回退用浏览器单次模拟 429 验证（0 真实上游故障注入），请求切到 `gpt-6.1-terra` 并提示「已切换至 gpt-6.1-terra」后正常回复。
  - 停用渠道过滤：`gemiaude`（停用）不在新下拉来源标签中出现（同模型标签均显示启用渠道 `Chatgpt订阅`）。
  - `image-tasks` / `ai-logs` / `ai-logs?type=usage` 分页页 1/2 无交叉、超大页码空数组保留 total；关键词检索耗时未见退化；`ProConfigProvider` 移入后台布局后 `users`/`prompts`/`skills`/`assets` 等后台页与明暗主题渲染正常。
  - 保留画布：`ProdE2EWKMOD01`。
- **AI 设计师真实对话与工具执行**（`06025cc` / `7e05b03` / `cb7bb0f` / `ed361d6` / `e71aee2`，隔离普通账号 + `gpt-6.1-terra`，7/7 通过）：
  - 视野定位跨轮看图：同名 4 色块图中问右上角答出 **B / 蓝**，追问左下角答出 **C / 绿**，两轮 0 生图、原节点未变。
  - 指代不明（4 张同名候选无选择说「把那张图改成黑白的」）：AI 先提问澄清，确认前 `image-tasks` 提交为 0。
  - 只写提示词：请求带目标参考图（`imageParts:1`）并给出提示词文本，0 生图任务。
  - 生图节点标题与执行真实性：生成 1 张图（`gpt-image-2.6-sunburst` 约 11s completed）节点标题保留为 **`E2E圆环图标`**；图片未完成时未虚报完成，成图后看图检查返回符合要求；整页刷新后成图保留且 0 新增任务。全组真实生图仅这 1 笔。
  - 流式「停止」：点击后 **113ms** 恢复为发送按钮，后续同会话下一轮对话正常回复；AI 设计师输入框内 Backspace / Ctrl+Z 不穿透到画布删除或撤销（画布节点数不变）。
  - 保留画布：`http://192.168.1.4:2325/canvas/WkAgent33opp2z`。
- **2.5 图片模型非原移除渠道出图**（线上配置调整遗留）：
  - `gpt-image-2.5-flare` 在 `Chatgpt订阅`（非移除渠道）出图成功，12.92s，1536×1024，归档 `ready`，后台归属渠道核对正确。
  - `gpt-image-2.5-sunburst` 在 `ZhongYi`（非移除渠道）出图成功，21.73s，1254×1254，归档 `ready`；3 笔测试任务在后台任务表各仅 1 条记录，无重复入库。
  - 首选 `Relaycore` 的一笔 `sunburst`（任务 `media-sunburst-relaycore-001`）最终落态 **`failed`**，错误为「生图渠道响应未接收完整：请求超时（已收到 1033974 字节）」——上游响应不完整超时，服务端超时收尾正常判失败且全程仅 1 笔任务未重发（同模型在 `ZhongYi` 正常出图，归因为该笔上游慢/中断而非代码 bug）。

### 本次补验新发现的代码缺陷（未修复，待确认修复）

1. **不完整 `agentConfig` 展开 AI 设计师导致整页 Next.js 报错（P1）**
   - 现象与报错：点击顶栏「Agent」展开面板时，整页变为 `<html id="__next_error__">` 的 Next.js 全局报错页「This page couldn't load」，不是浏览器进程崩溃。捕获异常为 `Uncaught TypeError: Cannot read properties of undefined (reading 'replace')`。
   - 根因链：`canvas-client-page.tsx:602-603` 仅在 `agentConfig` 为 `null` 时补全 `imageQuality`/`videoQuality` 等默认值；当 `agentConfig` 为非空对象但缺字段（如只含 `autoGenerateMedia`）时合并结果里 `videoQuality` 为 `undefined`，`canvas-assistant-composer.tsx:85` 用 `vquality: agentConfig.videoQuality` 覆盖了 `effectiveConfig.vquality`，传入 `video-settings-panel.tsx:16` `normalizeVideoResolutionValue` 执行 `value.replace(/p$/i, "")` 抛错（同文件 `normalizeResolutionToken` 用的是 `String(value || "")` 有兜底）。
   - 生产真实影响面（`sqlite3 -readonly` 只读统计）：64 个未删除画布中 8 个命中该不完整 `agentConfig` 条件，逐行核对全部为测试脚本用 API 写入的 `ProdE2E...` 测试画布，真实用户 UI 创建画布当前 0 个命中；但一旦遇到导入/API/旧字段不完整的 `agentConfig` 就会整页报错。
   - 最小修复建议：`video-settings-panel.tsx:16` 改为 `String(value || "").replace(/p$/i, "") || "720"`；同时 `canvas-assistant-composer.tsx:84-85` 的 `vquality`/`quality`/`size` 用 `|| effectiveConfig.*` 兜底（或在 `resolvedAgentConfig` 补全默认字段）。
2. **面板收起 500ms 动画窗口内极速点击「Agent」导致面板与入口同时消失（P2 时序竞态）**
   - 复现：点面板收起后立即（实测收起后约 80ms，500ms 收起动画窗口内）点击顶栏刚出现的 `Agent` 按钮展开，约 1.2s 后出现面板不显示且顶栏 `Agent` 按钮也消失（非报错页，重开画布可恢复）。
   - 根因：`canvas-assistant-panel.tsx` `PANEL_MOTION_MS = 500`，`collapse()` 调 `onCollapseStart()` 并 `setTimeout(onCollapse, 500)`（未存定时器句柄/未取消）；`canvas-client-page.tsx` `collapseAgentPanel` 立即设 `agentPanel.open=false`（顶栏 `Agent` 立即渲染），`unmountAssistant` 500ms 后才设 `assistantMounted=false`；窗口内重开不会取消旧定时器、内部 `closing` 状态未复位，旧定时器到点仍执行 `unmountAssistant` → 最终 `agentPanel.open === true` 且 `assistantMounted === false`，两者同时消失。
   - 对照：标准节奏（等收起完成出现按钮后再等足动画、2s 间隔检查）5/5 正常且完整 `agentConfig` 不触发上述 `undefined.replace`。证据 `.ego-tmp/week-e2e/agent3/t7-collapse-v2.json`。

### 本轮按规则或环境受限未覆盖项

- **生产未配置渠道（受阻）**：生产已启用渠道与 `availableModels` 中视频模型 **0 个**（真实视频续拍/首帧出片无法线上测）；TTS/音频模型 **0 个**（音频默认下拉 0 项，非空 `defaultAudioModel` 必被清空，真实出成音无法测）；`admin` 未配置个人 ComfyUI / RunningHub `localChannels`（个人工作流运行未覆盖）。
- **外部资源受限（受阻）**：KIE 超分线上未充值未测；Grsai 渠道的 `gemini-3-flash` 上游当前返回 `api.openai.com request error`（13:11 外部审计记录中即如此，属上游渠道问题而非代码 bug）。`defaultAgentFallbackModel` 真实上游失败回退未做注入（仅用浏览器单次模拟 429 覆盖）。
- **按 `AGENTS.md` 明确排除**：算力点/扣点/退款金额口径不纳入生产验收；连续渠道故障触发冷却/熔断与直连断开核对供应商计费仅限隔离环境，不在线上共享渠道执行；未重复向线上发送裸 `/api/v1/images/edits` 的 AVIF 坏图探测（避免代理入口绕过预检产生上游消耗）；未做退出后用密码重登链路（使用既有有效会话与直链刷新验证）。
- **顺带修复的一次测试遗留配置事故**：补验期间因测试写入把 `gemini-3-flash` 从 `Grsai.models` 移除且未还原，后端保存归一化随之将 `gemini-3-flash` 从开放列表剔除并导致请求返回「模型未开放」。已用 13:00 基线备份精确恢复：`Grsai.models` 12 项含 `gemini-3-flash`、`availableModels` 43 项含 `gemini-3-flash`、`defaultModel` 与 `defaultTextModel` 恢复 `gemini-3-flash`、4 个新 `default*` 恢复为 `""`，回读核对一致。

## AI设计师面板两处线上补验缺陷修复

- 修复不完整 `agentConfig` 打开面板整页报错：
  - `video-settings-panel.tsx` `normalizeVideoResolutionValue` 入参兼容空值，`value.replace` 改为 `String(value || "")` 兜底；
  - `canvas-assistant-composer.tsx` 的 `imageConfig`/`videoConfig` 对 `quality`/`size`/`vquality` 缺省值回退到 `effectiveConfig`（`videoSize`），不再把 `undefined` 覆盖到视频/图片设置组件。
- 修复面板收起 500ms 动画窗口内重开卡死：
  - `CanvasAssistantPanel` 新增 `open` prop（父组件传 `agentPanel.open`），内部用 `closeTimerRef` 持有收起定时器；`open` 重新为 `true` 时取消旧定时器并复位 `closing=false`（覆盖顶栏按钮、hash 跳转、右键交给AI设计师等所有重开入口），组件卸载时清理定时器。正常收起 500ms 卸载与 `agentPanel.open=false` 持久化逻辑不变。
- 需实测（本地改完未跑构建）：用 API 建一块 `agentConfig` 仅含 `{"autoGenerateMedia":true}` 的测试画布（如复用 `ProdE2EWKUI01` 外的临时画布）打开画布点顶栏「Agent」展开面板，确认正常显示、画质与视频清晰度显示默认值而非空；在同一完整画布上点收起后立刻（<500ms 内）点 `Agent` 重开（以及收起后立即从其他入口触发打开），确认面板恢复展开不消失，等待 1 秒后面板仍在；随后正常点「收起对话」确认 500ms 后正常收起、`Agent` 入口按钮出现。

## v1.1.24 发版与生产部署记录

- 发布前独立代码评审基线 `fa7cd3a`（origin/main），覆盖未推送提交与评审中途新增的 `158dfe9`；2 个 Important（桌面图层 base64 写入项目 JSON、助手候选截断 80 条导致当前聚焦图丢参考）与 3 个 Minor（TS 类型、历史会话确认卡缩略图裂图、批量重拍受全局覆盖设置影响）已修复并经原评审员复核通过。Minor 遗留：服务端 `data/gemini/inputs` 原图文件暂不随任务隐藏删除（避免破坏跨设备恢复/重试），后续按保留期清理孤儿文件。
- 版本：`VERSION=1.1.24`，`CHANGELOG.md` 整理 `v1.1.24 - 2027-01-01` 并保留空 `Unreleased`。发版提交 `fc492ce`，tag `v1.1.24` 推送至 `origin`（仅 push tag 触发一次 `docker-image.yml`，未手动 dispatch）。GitHub Actions `CI`（`main`）与 `Docker image`（`v1.1.24`）均 success，镜像 `ghcr.io/ifengz/infinite-canvas:v1.1.24` 已发布。
- 生产部署：`192.168.1.4` 宝塔容器编排 `infinite-canvas-cloud`（`/opt/infinite-canvas-cloud`）原 `IMAGE_TAG=v1.1.22`；已备份 `.env` 为 `.env.bak-before-v1.1.24`，改为 `v1.1.24`，`docker compose pull app && docker compose up -d --no-deps app` 退出码 0。容器运行镜像 `ghcr.io/ifengz/infinite-canvas:v1.1.24`、容器内 `/app/VERSION=1.1.24`，容器内回环 `/api/health` 与外部 `http://192.168.1.4:2325/api/health` 200、首页 200。
- 生产页面冒烟：固定 `admin` 账号既有会话 `/api/auth/me` 200，直链打开原项目 `http://192.168.1.4:2325/canvas/ProdE2EUIHMGNP2` 作品标题与原对话保留、无 `__next_error__`，前端 chunk 已包含 v1.1.24 新功能代码。
- **用户体验验收结论：未全部通过（部分项待生产实测）**。已完成部署健康与原画布保留冒烟；尚未在生产执行真实付费出图回归（提示词确认、参考图压缩 413 复测与 100% 细节目检、批量视频/导出）。Gemini Desktop 远端桥接在生产默认关闭（`desktopEnabled=false`，服务器 `data/gemini` 证书目录尚未配置），Linux 容器到 Windows 桥接 `192.168.1.2:19447` 的跨机 mTLS、登录自启与真实拆层链路未在生产验证；本机 Windows 桥接 PS1 已同步至 `v1.1.24`（含休息提醒处理）。脱敏截图：`.ego-tmp/deploy-v1124-pull.png`、`deploy-v1124-post.png`、`prod-v1124-canvas-check.png`。

## 画布使用体验三项优化（覆盖保留原图 / 排成一列 / 组单独查看与搜索快捷键）

- 图片覆盖重生成与重试保留原图：开启「覆盖当前节点」后，图片/全景节点在生成中不再清空 `content`/`storageKey` 闪空框，仍显示原图并在右上角显示「重新生成中」角标；生成失败或手动停止时保留原图并显示「重生成失败，保留原图 / 已停止 · 保留原图」及「重试」按钮，成功后正常替换为新图。无旧图的新建失败仍走原大错误提示。
- 多选排版新增「排成一列」：右键多选菜单在「排成一行」旁新增「排成一列」，左对齐纵向排列、节点间距 48px（组与批次仍按整体占位、未选中的组不剥离成员；排成一行逻辑不变）。整理 Skill 提示词微调：仅当用户明确要求对齐/横纵顺序排开/等距排开时，允许按真实节点 position 和宽高调用已有的 `update_node_layout` 精确移动，常规整理仍走原算法。
- 组「单独查看」（Solo）：右键单个组节点新增「单独查看此组」（处于该组单独查看时显示「退出单独查看」），画布只显示该组及其成员（含组内批量子节点）、隐藏组外节点与跨组连线，并自动缩放到该组范围；顶栏下方左侧出现无边框扁平状态文字「单独查看：组名 退出」，点击退出或按 `Esc` 恢复原画布。单独查看下 `Ctrl+A` 全选与「查看全部节点」只作用于当前可见节点（`Ctrl+A` 同时不再把已折叠批量子节点选入删除集）。
- 快捷键：画布非输入状态下按 `Ctrl+F` 自动打开左侧大纲面板并聚焦、全选现有「搜索节点」输入框内容；按 `Shift+1` 触发原「查看全部节点」（多选/空白右键菜单「查看全部节点」已加快捷键提示）。
- 顺手项：多选视频右键「视频分镜」连续播放弹窗在进度条下方显示当前镜头已有的 `prompt` 文案（无文案不显示）。
- 测试入口：共享开发 `http://127.0.0.1:2325`（Turbopack dev，验收时进程内存约 2.3GB，未关闭）；固定测试账号从 `/login` 正常登录（凭据只读 `.env`，未写入仓库/报告）；验收项目已保留（含验收对话与真实生成结果）：`http://127.0.0.1:2325/canvas/CanvasUXAcceptance01`。
- 自动化验收脚本：`node web/tests/canvas-ux-acceptance.e2e.mjs`（新建）。固定复用项目 `CanvasUXAcceptance01`（幂等 upsert，冲突自动重试；保留 `chatSessions` 不删验收历史）；mock 阶段拦截图片任务接口验证失败/慢任务/停止/队列轮询（0 模型花费），真实阶段移除全部 mock 走持久配置真实渠道；结束后先关闭浏览器再通过新 token 恢复测试账号模型配置。报告 JSON 与截图在 `.ego-tmp/canvas-ux-acceptance/`（`report-run4.json`、`report-run5.json`，不含密钥/令牌）。
- 验收实测结果（连续两轮完整幂等复跑）：
  - `run4`：11/11 通过、0 失败、`pageErrors=0`、EXIT=0；`run5`：11/11 通过、0 失败、`pageErrors=0`、EXIT=0。`bun test src/app/(user)/canvas/utils/canvas-overlay.test.ts` 16/16 通过。
  - 覆盖与幂等：慢任务生成中旧图 `<img>` 原 `src` 不变且 `naturalWidth>0`、同步双击「跳过优化直接生成」只发 1 个 POST 任务、生成中途刷新原图仍在；HTTP 502 失败保留原图并显示角标重试、同步双击「重试」只发 1 个任务、成功后替换并刷新持久；异步 `queued` 响应模式双击「停止」只调 1 次 `/canvas/tasks/stop` 并保留原图；覆盖成功后不新增额外节点。
  - 排成一列：左对齐同 x、纵向间距递增、组成员同组位移且不脱离组、未选节点不动；一次 `Ctrl+Z` 完整还原原坐标；重复执行结果一致。
  - 组单独查看：组外节点不挂载、跨组连线隐藏、组内保留；`Ctrl+A`+`Delete` 只删组内节点不误删组外隐藏节点，组删除后自动恢复画布；按钮退出与 `Esc` 退出连续两轮幂等恢复。
  - 快捷键与视频分镜：面板收起时 `Ctrl+F` 自动展开侧栏并聚焦 `#canvas-node-search-input`；`Shift+1` 适应可见节点；「视频分镜」连播弹窗显示当前镜头 `prompt`。
  - 真实渠道与持久化：`gpt-image-1.5`（渠道 `walker-100`）。run4 真实任务 `client_image_task_G7x70dcMVIvE1QdQFWCXg`、`client_image_task_wyxUZ-z5oorMvC5QrQdjU`，run5 真实任务 `client_image_task_dICH-q4GryIsvTR_b4n5g`、`client_image_task_0KN4uvDpC7PAHaY_DtOmE`，后端查询均 `completed`；两轮第二次真实覆盖生成中第一张真图 `<img>` 原 `src` 保持不变、完成后替换为第二张；退出登录后重新用固定账号登录、直链打开画布，作品（`status=success` 且 `storageKey` 存在、`<img>` `naturalWidth>0` 实图渲染）与对话记录均保留。
- 本次 E2E 抓出并已修复的 3 个实现缺陷（修复前版本未通过验收，不能混用旧结果）：
  1. `Ctrl+F` 快捷键 `useEffect` 依赖数组引用了后面才声明的 `pinSidePanel`，触发 TDZ `Cannot access 'pinSidePanel' before initialization` 导致画布白屏；已改为直接使用先声明的 `setSidePanel`。
  2. 覆盖保留旧图后节点 `status=loading` 但 `content` 非空，而图片任务轮询过滤条件原为 `meta.status === loading && !meta.content`（原先依赖覆盖清空 `content`），导致后端 `queued` 异步任务完成后前端永远不轮询、节点一直卡在「重新生成中」；已改为对全部 `status === loading` 且有 `imageTaskId` 的图片节点轮询（新增 A4 用例专门回归）。
  3. 「单独查看」状态条最初放在 `top-3 z-40` 被 64px 高、`z-50` 的画布顶栏遮挡无法点击退出；已移至 `top-[72px] z-[60]` 并改为无框无阴影扁平样式。
- 注意与边界：共享开发环境存储模式为 `local_indexeddb`（服务端 `/files` 未启用），生成图在入库持久化后转为浏览器 IndexedDB `storageKey`（服务端项目 JSON 中 `content` 为空属正常设计，换全新浏览器 profile 无本机 IndexedDB 时不保证能读出纯本地旧图）。当前仍保留「已完成任务不落 variants 历史栈」的设计（刻意砍掉的过度工程）；覆盖重生成只保证本次运行中/失败不丢旧图，成功覆盖后想切回更早版本仍需先复制节点。

## 画布图片缩放松手后仍持续跟随鼠标缩放修复

- 根因（已在共享 2325 真实画布对照实验复现）：`canvas-node.tsx` 缩放只在 `window` 冒泡阶段监听 `mouseup` 结束，`handleResizeMove` 不检查 `event.buttons`，且未监听 `blur`/`pointercancel`；一旦松手事件被浮层 `stopPropagation` 拦截或在窗口外/切窗口丢失，左键松开后移动鼠标仍持续缩放（实验复现宽从 220 随鼠标涨到 604）。
- 修复：① `mouseup` 改为捕获阶段监听（`true`）；② `mousemove` 检查 `(event.buttons & 1) === 0` 立即收尾；③ 补 `blur` 与 `pointercancel` 兜底，卸载时清 `isResizing`；④ `handleResizeUp` 先解绑全部监听再计算最后尺寸，异常路径也清预览、不残留监听器。
- 回归测试：`node web/tests/canvas-resize-release.e2e.mjs`（共享 2325，自建并自动删除临时画布，0 模型花费），覆盖 ①正常松手 ②松手被上层浮层 `stopPropagation` 拦截 ③`blur` 切窗口 ④无 blur 仅 `buttons=0` 移回鼠标 ⑤只点击把手未移动不产生多余撤销记录，5/5 通过、0 pageErrors。修复前同机制 B/C 场景已实测复现卡死。
- 待人工确认：用真实鼠标在常见误操作场景（拖到浏览器窗口边缘外松手、松手在节点弹窗/工具栏上、松手时切其他窗口）手感确认缩放一次停住。
