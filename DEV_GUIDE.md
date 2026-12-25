# MindMap Local 开发与维护指南

本文档面向后续二次开发、功能扩展与 Bug 排查，说明项目的模块边界、核心不变量、数据流转及常见修改入口。

---

## 1. 核心架构与不可破坏的不变量

1. **前后端严格分层**：
   * `frontend/src/core/` 为**纯 TypeScript 核心引擎**，严禁引入 `react` / `react-dom`；所有节点坐标、布局、空间索引、画布渲染、交互状态机均驻留于此。
   * `frontend/src/ui/` 为**轻量 React UI 壳层**，仅渲染顶栏、抽屉、搜索弹窗、复习浮条与单例编辑器，不持有节点坐标或高频帧状态。
2. **持久化文档态 vs 临时视图会话态**：
   * 文档态（`store.doc`）：通过 Immer `produceWithPatches`（已关闭 `autoFreeze`）变更，入 Undo/Redo 栈并同步至 SQLite。
   * 非 Undo 持久化通道（`store.commitNonUndo`）：仅用于手动折叠（`collapsed`），同步落盘但不进入 Undo 栈。
   * 会话态（`store.session`）：选区、`tempExpandedIds`、回忆临时揭示、拖拽预览、复习进度等，绝不落盘、绝不污染 Undo 栈。
3. **软删除与 FSRS 历史保护**：
   * 普通删除只写 `deleted_at`（不执行物理 `DELETE`），Undo 复活通过 `upserts` 将 `deleted_at` 置回 `NULL`，避免触发 SQLite `ON DELETE CASCADE` 误删 `srs_cards` / `srs_revlogs`。
   * 仅 30 天过期 GC（`CleanupSoftDeleted`）或永久删图时物理清理。
4. **本地单连接与并发防覆盖**：
   * SQLite 全部 `PRAGMA` 通过 DSN 注入且 `SetMaxOpenConns(1)`；热备必须使用 `VACUUM INTO`（禁止直接拷贝 WAL 下的 `.db`）。
   * 写接口受 `maps.revision` 乐观锁（`409 Conflict`）+ 前端 `SyncService` 单飞串行队列 + `BroadcastChannel` 多标签页提醒三重保护。
   * HTTP 服务端强制绑定 `127.0.0.1`，中间件校验 `Host`、`Origin` 与 `Sec-Fetch-Site`。

---

## 2. 代码目录与模块索引

### 2.1 后端（`backend/`）

| 文件 | 职责 |
| :--- | :--- |
| `cmd/server/main.go` | 启动参数（`-port` / `-db` / `-backup-dir`）、启动 GC、每 30 分钟热备、优雅停机与 `wal_checkpoint(TRUNCATE)` |
| `internal/db/migrations.sql` | 8 张 SQLite 表与局部索引定义（`maps`、`nodes`、`boundaries`、`summaries`、`relationships`、`node_links`、`srs_cards`、`srs_revlogs`） |
| `internal/db/db.go` | DSN PRAGMA 初始化、`SetMaxOpenConns(1)`、`VACUUM INTO` 热备与旧快照轮转 |
| `internal/model/models.go` | 数据库实体、快照、`MutationBatch`、SRS 队列/评分/撤回 DTO 与富文本结构体 |
| `internal/repo/repo.go` | 导图 CRUD、`CleanupSoftDeleted` 过期物理清理 |
| `internal/repo/snapshot.go` | `GetMapSnapshot` 一次性加载全图有效实体及 `srs_cards` |
| `internal/repo/mutations.go` | `ApplyMutations`：单事务 `defer_foreign_keys`、乐观锁校验、upsert/软删、`is_recall=1` 自动初始化 `srs_cards` |
| `internal/repo/export_import.go` | 无损 JSON 导入（自动重映射 ID）与 Markdown 大纲导出 |
| `internal/repo/benchmark.go` | `SeedBenchmarkMap`：3,000 节点随机树生成（含回忆节点与卡片初始化） |
| `internal/srs/srs.go` | 封装 `go-fsrs`：队列排序（到期优先 + 新卡 DFS 序 + `new_limit`）、四档间隔预览、评分结算与单步回滚 |
| `internal/api/middleware.go` | `LocalSecurityMiddleware`：防跨站 CSRF 与 DNS Rebinding |
| `internal/api/handlers.go` | 全部 `/api/*` REST 接口路由与响应封装 |
| `internal/web/embed.go` | `//go:embed all:dist` 内嵌前端构建产物与 SPA 路由回退 |

### 2.2 前端（`frontend/src/`）

| 文件 | 职责 |
| :--- | :--- |
| `core/schema.ts` | 全部前端实体类型、富文本 `Paragraph`/`TextRun` 模型、UUIDv7 生成、纯文本转换 |
| `core/store.ts` | `MindMapStore`：规范化内存文档、Immer Undo/Redo、非 Undo 通道、派生索引（`childrenByParent`、`outgoingLinks` 等） |
| `core/commands.ts` | 全部拓扑命令：增删节点、`Shift+Tab` 插父、调序、外框/概要区间校验与联删、联系线、双链、Move/Clone 祖先归约剪贴板 |
| `core/dragDrop.ts` | 拖拽循环检测、落点计算（`before`/`after`/`inside` 及左右均衡 `side`）、落位后外框/概要区间维护 |
| `core/textLayout.ts` | 离屏 Canvas 富文本混排断行与 `(boxWidth, boxHeight)` 缓存、`plainText` 搜索缓存 |
| `core/layout.ts` | 单遍自底向上 + 前序定位 `O(N)` 布局引擎（支持外框嵌套 Padding、概要防重叠扩高、左右均衡分侧） |
| `core/spatial.ts` | `rbush` R-Tree 索引构建、视口外扩裁剪、两阶段命中测试（含点到三次贝塞尔折线距离） |
| `core/camera.ts` | 世界/屏幕矩阵变换、缩放平移、平滑居中与全图适配动画 |
| `core/renderer.ts` | HiDPI Canvas 2D 分层渲染、三级 LOD（`>=0.45` / `0.20~0.45` / `<0.20`）、回忆遮罩、拖拽幽灵与框选 |
| `core/inputFSM.ts` | 键盘与指针有限状态机：IME 拦截、焦点隔离、`Space` 消歧、`Shift`/`Ctrl` 多选、直接打字覆盖触发 |
| `services/api.ts` | 类型化 REST API 客户端与 `ConflictError`（409）定义 |
| `services/sync.ts` | 单飞串行同步队列（防抖合并脏 ID）、`beforeunload`/`pagehide`/`visibilitychange` 刷盘、`BroadcastChannel` 多开检测 |
| `ui/CanvasHost.tsx` | 桥接 Canvas、引擎与状态机；管理 1:1 缩放贴合的编辑定位及透明 IME 捕获代理（实现中英文直接打字覆盖） |
| `ui/InlineEditor.tsx` | 基于 `@tiptap/core` 的单例无头富文本浮层，`transform: scale(cam.scale)` 原位覆盖无放大跳动 |
| `ui/TopBar.tsx` | 顶栏工具条（导图管理、布局切换、外框/概要/联系线/双链、回忆/掌握度/遮罩/FSRS、折叠层级、导入导出/热备/压测） |
| `ui/LinkDrawer.tsx` | 外挂双向链接侧边抽屉（出链/入链列表、搜索添加、平滑临时展开跳转） |
| `ui/ReviewDock.tsx` | FSRS 复习底栏（两段式揭示/四档打分/单步撤回/当日短间隔重排/退出恢复折叠） |
| `ui/SearchModal.tsx` | `Ctrl/Cmd+K` 全局全文搜索与临时展开跳转弹窗 |
| `ui/App.tsx` | 应用总装配、导图生命周期与 FSRS 复习流程编排 |

---

## 3. 核心交互与数据流速查

### 3.1 编辑与落盘链路
`用户输入` → `commands.ts` 调用 `store.commitDoc(draft => ...)` → Immer 生成正/逆向 Patch 入 Undo 栈 → `store.extractBatch(patches)` 抽取变更 `(table, id)` 快照 → `SyncService` 合并脏集防抖 → 单飞串行 `POST /api/maps/{id}/mutations` → Go 后端单事务落盘并递增 `revision`。

### 3.2 原位无放大编辑 & 直接打字覆盖（XMind 风格）
* **不放大节点**：`CanvasHost.buildOverlayGeometry` 保持 `cam.scale` 不变；`InlineEditor` 使用节点世界坐标的 `worldWidth`/`worldHeight`/`padding`/`fontSize`/`lineHeight`，通过 CSS `transform: scale(cam.scale)` 1:1 覆盖节点，同时 `renderer.ts` 跳过绘制当前 `editingNodeId` 的底层文字防止重影。
* **直接打字覆盖**：`CanvasHost` 维护一个追踪当前选中节点位置的透明 `<textarea data-ime-proxy="true">`（`inputFSM` 放行其快捷键）。
  * 英文/数字直接键入：`onChange`（或非代理焦点时的 `inputFSM.handleKeyDown`）立即调用 `openEditorForNode(id, { replaceText })`，忽略旧内容。
  * 中文 IME 键入：`onCompositionStart` 原位显示组字并隐藏旧文字，`onCompositionEnd` 将上屏中文无缝移交 `InlineEditor` 继续编辑。
  * `F2` / 双击 / 短按 `Space`：保留原有文本并将光标置于末尾；`Esc` 放弃本次编辑并还原原内容。

---

## 4. 常见修改入口速查（改哪里？）

| 需求场景 | 修改位置 | 注意事项 |
| :--- | :--- | :--- |
| **修改/新增快捷键、多选、拖拽、滚轮缩放习惯** | `frontend/src/core/inputFSM.ts`、`dragDrop.ts` | 必须保留 `e.isComposing \|\| e.keyCode === 229` 与 `isEditableTarget` 双重守卫；放行 `data-ime-proxy="true"` |
| **调整节点外观、颜色、字号、边框、徽标、回忆遮罩样式** | `frontend/src/core/textLayout.ts`、`renderer.ts`、`ui/styles.css` | 若改动 `fontSize`/`lineHeight`/`padding`/`maxTextWidth`，需同步保持 `textLayout.ts` 与 `InlineEditor.tsx` 一致 |
| **调整分支间距、外框边距、概要括弧距离** | `frontend/src/core/layout.ts` 顶部常量（`H_GAP`、`V_GAP`、`BOUNDARY_PAD_*`、`SUMMARY_*`） | 保持自底向上测量与前序定位同步，避免重叠 |
| **修改编辑浮层快捷键或新增富文本格式** | `frontend/src/ui/InlineEditor.tsx`、`core/schema.ts`、`core/textLayout.ts`、`core/renderer.ts` | 富文本结构需严格 1:1 映射 `TextRun` JSON，勿直接存 raw HTML |
| **修改外框/概要重叠规则或剪贴板行为** | `frontend/src/core/commands.ts`（`validateRangeOnParent`、`copySelection`、`cutSelection`、`pasteClipboard`） | Move 模式保留原 ID 以保护 FSRS 卡片与外部入链；Clone 模式生成新 UUIDv7 |
| **调整 FSRS 算法参数、分支复习范围、当日重学窗口、新卡上限** | `backend/internal/srs/srs.go`（`buildTreeMeta`、`fsrs.DefaultParam()`、`sessionWindowMs`）、`handlers.go`（`scope_node_ids`）及 `frontend/src/ui/App.tsx`（`newLimit`、`requeueWindowMs`） | 后端 `go-fsrs` 是调度计算单一事实来源，前端不做 FSRS 公式计算；`scope_node_ids` 支持单/多选分支子树限定复习 |
| **给节点/实体新增持久化字段（全链路清单）** | 1. `backend/internal/db/migrations.sql`（若已有旧库需加 `ALTER TABLE` 迁移）<br>2. `backend/internal/model/models.go`<br>3. `backend/internal/repo/snapshot.go`、`mutations.go`、`export_import.go`<br>4. `frontend/src/core/schema.ts`<br>5. `frontend/src/core/commands.ts`（新建节点默认值）与 `renderer.ts` | 涉及外键变更时保持 `mutations.go` 内的 `PRAGMA defer_foreign_keys = ON` |
| **调整自动保存防抖时长或热备周期** | 防抖：`frontend/src/services/sync.ts`（`scheduleFlush(380)`）<br>热备与 GC：`backend/cmd/server/main.go`（默认 30 分钟热备 / 保留 10 份 / 软删保留 30 天） | 切勿破坏单飞串行队列（同一时刻仅 1 个 `/mutations` 在途） |

---

## 5. 构建、测试与验证命令

```powershell
# 1. 前端类型检查与开发热重载
cd frontend
npm run typecheck
npm run dev

# 2. 后端全量单元测试（含安全中间件、乐观锁、FSRS 评分/撤回、3000 节点压测与软删除复活）
cd backend
go test -v ./...

# 3. 一键打包单一可执行文件（自动构建前端 -> 同步至 backend/internal/web/dist -> 编译 dist/mindmap-local.exe）
cd ..
.\build.ps1

# 4. 启动单文件本地服务
.\dist\mindmap-local.exe -port 8080 -db .\data\mindmap.db -backup-dir .\data\backups
```

> **提示**：若开发机未将 `go` 加入系统 PATH，可在 `C:\Users\HeWay\go-sdk\go\bin\go.exe` 找到 Go 工具链；`build.ps1` 已自动兼容该路径。
