---
title: 画布操作动线生成 Skill 方案
description: 记录画布语义操作、用户勾选、一键生成 Skill 的现状核查与可执行改动清单
---

# 画布操作动线生成 Skill 方案

目标：以画布为基准，把用户的作图过程记录成可浏览、可勾选的语义操作动线，选中后一键交给已有 AI 接口生成 Skill。

核心结论：**后端零改动，改动集中在前端。** 经辩证复核后收敛为**两阶段**：第一阶段做 agent 侧加回滚的最小闭环，手动操作埋点与全量 diff 推断降为第二阶段可选。

**当前状态：第一阶段已实施**，可测试项见 `docs/progress/pending-test.md`。动线勾选直接嵌在现有「AI 生成 Skill」弹窗内，未新增工具栏入口或独立弹窗。

## 一、现状核查：哪些操作现在有记录

### 六类语义操作逐项

| 操作 | 是否有记录 | 实际留存的是什么 |
| --- | --- | --- |
| 创建节点 | 否 | 只有最终 `nodes` 数组，无"谁在何时创建" |
| 改提示词 | 否 | 只有节点最终 `metadata.prompt` |
| 调生成参数 | 否 | 只有 config 节点最终 `model/size/count` |
| 连线 | 否 | 只有最终 `connections` 数组 |
| 生成 | 部分 | 节点结果状态（`status/content/storageKey`）、会话里的 activity 文本；运行中的任务在内存 ref 里，刷新即丢 |
| 回滚 | 部分 | 服务端快照（5 分钟节流、保留 30 条），但那是"整份状态"不是"做了什么操作" |

### 现有的三层"记录"

1. **内存撤销栈**：`canvas-client-page.tsx` 的 `historyRef`，元素是 `CanvasHistoryEntry = { nodes, connections, backgroundMode, showImageInfo }`。只有状态快照，没有操作类型、时间、来源；最多 10 步；纯内存，刷新丢失。
2. **服务端快照**：`canvas_project_snapshot` 表 + `canvas-history-modal.tsx`，存整份画布 JSON、hash、节点数、时间。是"版本"不是"过程"，只有登录同步时才有。
3. **Agent 会话协议消息**：`chatSessions[].protocolMessages`，含 `assistant.toolCalls`（工具名+参数）和 `tool` 结果。这是现有数据里最接近动线的一层，但它是为 AI 上下文服务的：会被 `compactCanvasAgentHistory` 压缩/淘汰，前端不展示成可勾选列表，且完全不含用户手动操作。

结论：**没有一份面向用户、结构化、可持久化的语义操作动线。** 三层记录各自服务撤销、备份、AI 上下文，都不是动线。缺的就是这一层，现有三层都无法直接复用为"勾选生成 Skill"的输入。

## 二、缺什么

1. **数据结构**：缺统一的语义操作对象（类型、来源、时间、目标节点、参数、可读摘要、成功/失败）。
2. **埋点**：缺统一写入口。手动操作散落在画布页面几十处 handler，agent 操作走 `executeCanvasAgentAction`，回滚走 `applyRestoredProject`，三者未汇流。
3. **持久化**：缺随项目一起存本地（`localforage`）+ 云端的能力。好消息是后端把画布 JSON 当不透明字段透传，加字段天然被保存，无需建表。
4. **UI**：缺动线列表、勾选、全选、一键生成入口。
5. **桥接**：缺把选中的操作序列化成 `records[]` 喂给已有 `draftSkill`。后端 `service/agent_skill_draft.go` 已支持 `records`（最多 40 条、每条 500 字），接口现成。

## 三、能加吗

**能，且后端零改动。** 两条已验证的事实：

- 后端 `CanvasProject.ProjectData` 是整段 JSON 字符串透传，前端项目对象加字段即可随 `saveCanvasProject` 存云端，无需改 Go 结构或建表。
- `/api/v1/agent-skills/draft` 已接收 `records: string[]` 并拼进提示词，前端只要把选中操作序列化成字符串数组。

## 四、辩证复核与修正

初版方案方向成立，但有四处必须修正，否则会做出"能跑但不好用"的东西。

### 四层辩证

| 维度 | 正方 | 反方 |
| --- | --- | --- |
| 价值 | 社区一致结论是"演示优于描述"，动线比静态节点更接近创作方法 | ALLOY 与 Record a skill 都指出真正值钱的是**决策逻辑**（"为什么第三版提示词好"），恰恰是动线记不下来的；录制质量决定技能质量 |
| 技术 | diff 低成本覆盖手动操作；agent 侧已有 `isAgentWriteAction`（4017 行）可直接复用 | diff 丢语义：撤销会记成新建、回滚混入普通操作、agent 改动与 diff 双重记账；`arrange_nodes` 只改 `position`（4238 行），被"忽略位置变化"规则整个漏掉 |
| 数据 | 后端 JSON 整段透传，加字段零改动 | 30 个完整快照之上再叠 200 条带提示词日志，本地与同步体积都涨；过程数据混进状态字段，边界模糊 |
| 交互 | 勾选给用户控制权，可剔除噪音与失败步骤 | 一次创作动辄几百步，逐条勾选会劝退；用户勾选时往往已忘了当时意图 |

核心判断：**动线是必要不充分输入**。没有它不行，只靠它生成的是操作流水账，不是可复用方法。

### 四处修正（已并入下方改动清单）

1. **收敛为两阶段**：第一阶段只做最小闭环——`actionLog` 字段 + 复用 agent 侧现成写标记 + 手动侧只记关键写操作（生成、改提示词、连线、删除），**跳过高成本的全量 diff**。第二阶段再评估是否需要 diff。
2. **勾选改为「AI 预筛 + 用户否决」**：默认只勾选 agent 写操作与成功步骤，让用户做减法，而不是从几百条里做加法。
3. **强制补一句意图**：生成时沿用现有 `aiPrompt` 输入框并要求填写"为什么"，把动线缺失的决策逻辑补回来——这是社区方案反复验证的关键。
4. **整理类操作单独记**：若要支持，`arrange_nodes` 用独立的"整理画布"事件记录，不靠 position diff。

## 五、改动清单（按文件）

### 1. `web/src/app/(user)/canvas/types.ts`
新增操作类型与对象：

```ts
export type CanvasActionType =
  | "create_node" | "update_prompt" | "update_config"
  | "create_connection" | "delete_connection"
  | "delete_node" | "generate" | "group" | "arrange" | "restore";

export type CanvasAction = {
  id: string;
  type: CanvasActionType;
  actor: "user" | "agent";
  at: string;               // ISO 时间
  summary: string;          // 可读摘要，如「把商品图换成白底并补光」
  nodeIds?: string[];
  prompt?: string;          // 相关提示词
  params?: Record<string, string>; // 模型/尺寸/数量等
  status?: "success" | "failed" | "running";
};
```

### 2. `web/src/app/(user)/canvas/stores/use-canvas-store.ts`
- `CanvasProject` 增加 `actionLog?: CanvasAction[]`。
- `updateProject` 的 `Pick` 白名单加入 `actionLog`，否则写入会被类型拦掉。
- 新增 `appendActions(projectId, actions)`，负责写入并对日志做上限截断（建议 200 条）。

### 3. 新建 `web/src/app/(user)/canvas/utils/canvas-action-log.ts`
- `actionsToRecords(actions: CanvasAction[]): string[]`：把选中操作序列化成 `类型｜来源｜摘要｜提示词｜参数` 的一行文本，适配 `draftSkill(prompt, records)`。
- `actionLabel(action)`：复用 `canvasAgentActionLabel`（`canvas-agent-tools.ts:436`）把工具名翻译成中文摘要。
- **第二阶段可选**：`diffCanvasActions(prev, next)` 对比 `nodes/connections` 推断手动操作，忽略 `position`（拖拽刷屏）。第一阶段不实现——它语义失真且会与 agent 埋点双重记账，须先解决去重再上。

### 4. `web/src/app/(user)/canvas/[id]/canvas-client-page.tsx`
第一阶段只做两处显式埋点，不做全量 diff：

- **Agent 操作**：`executeCanvasAgentAction`（约 3945 行）里已有现成的 `isAgentWriteAction` 判断（约 4017 行），在动作成功后按 `action.name` 记一条 `actor: "agent"` 的日志，几乎零额外成本。
- **回滚**：在 `applyRestoredProject`（约 700 行）记一条 `restore`。
- **手动操作**（第二阶段）：先只覆盖关键写操作的现有 handler（生成、改提示词、连线、删除），不逐处铺开；确认行为正确后，再用 diff 补齐其余，并加 agent 写入标记避免双重记账。
- **整理操作**：`arrange_nodes` 只改 `position`，靠 diff 永远采不到；若要支持，在约 4238 行显式记一条 `arrange`，不读 position 变化。

### 5.（第二阶段可选，本次未实施）新建 `web/src/app/(user)/canvas/components/canvas-action-log-modal.tsx`
第一阶段不新建独立弹窗，勾选列表内嵌在现有「AI 生成 Skill」弹窗内。以下是第二阶段的备选增强，视觉风格复用 `canvas-history-modal.tsx`（主题用 `canvasThemes`，遵循画布 UI 规范）：

- 按时间倒序列出操作：类型标签、来源（手动/助手）、摘要、时间、成功/失败状态。
- **AI 预筛 + 用户否决**：默认只勾选 agent 写操作与 `status: "success"` 的步骤，用户做减法取消不需要的；提供全选、清空、按类型筛选。
- 失败与运行中操作默认不勾选，避免噪音污染生成结果。
- 底部按钮「用选中操作生成 Skill」，**要求填写一句意图**（为什么这么做、想达成什么），与选中记录一起传给 `draftSkill(intent, records)`，补上动线缺失的决策逻辑。生成草稿后走现有编辑器确认保存。

### 6.（第二阶段可选，本次未实施）`web/src/app/(user)/canvas/components/canvas-toolbar.tsx`
如需独立动线面板，再加打开入口按钮，极简扁平风格，复用现有工具栏按钮样式。

### 7. `web/src/app/(user)/canvas/components/canvas-agent-skill-popover.tsx`
在「AI 生成 Skill」弹窗里增加一行入口：「从画布操作动线选择」，打开上面的动线 modal；选中结果回填到现有 `records` 生成流程，且该入口下必须填写意图描述。与手写的 `buildCanvasSkillRecords` 并存，用户二选一。

## 六、注意事项

- **忽略位置变化**：diff（第二阶段）只比较 `prompt/content/title/类型/参数/连线`，不比较 `position/width/height`，否则拖动节点会刷屏；整理类操作显式记事件。
- **日志上限**：截断到最近 200 条，防止项目 JSON 无限膨胀影响同步性能。
- **本地优先**：未登录时日志随项目存 `localforage`（项目约定，不用 `localStorage`）；登录后随 JSON 自动同步。
- **不依赖协议消息**：`protocolMessages` 会被上下文压缩淘汰，操作日志必须独立字段存储，不能从会话反推。
- **动线是必要不充分输入**：生成必须带用户填写的意图，否则只有流水账没有决策逻辑。
- **隐私**：日志含提示词文本，与画布内容同级存储，安全边界与现有画布一致。

## 七、实施顺序

**第一阶段（最小闭环）**

1. 数据结构（第 1、2 步）——纯类型与 store，无 UI 风险。
2. 序列化工具 `actionsToRecords`（第 3 步）——可单独验证输出。
3. agent 侧埋点复用 `isAgentWriteAction` + 回滚埋点（第 4 步）——先确认不重复、不刷屏。
4. 带意图的生成桥接（第 7 步）——在现有「AI 生成 Skill」弹窗内嵌勾选列表，让用户能看见、能通过否决筛选、能一键生成。
   - 独立动线弹窗（第 5 步）与工具栏入口（第 6 步）已降为第二阶段可选，第一阶段不实施。

**第二阶段（可选，视第一阶段反馈再定）**

5. 手动关键操作 handler 埋点；验证无误后再加 diff 推断，并加入 agent 写入标记去重。
6. `arrange_nodes` 等整理类 operation 的独立事件。

每一步完成后在 `docs/progress/pending-test.md` 登记可测试变更，用户确认通过后再更新正式功能说明。
