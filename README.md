# MindMap Local

本地化超大规模思维导图软件（Go + SQLite + Vite + React + TypeScript），支持 3,000+ 节点流畅渲染、结构化富文本、外框/概要/联系线/外挂双链、主动回忆遮罩与 FSRS 遗忘曲线复习。

> 后续二次开发、模块定位与常见修改入口请直接查阅 [DEV_GUIDE.md](./DEV_GUIDE.md)。

## 快速运行

### 0. 一键快速启动（推荐，默认端口 `18427`）
直接双击根目录下的 **`start.bat`**（或在终端执行 `.\start.ps1`），将自动启动本地服务并在浏览器打开 `http://127.0.0.1:18427`（如尚未打包会自动先打包，如已在运行则直接打开页面；可用 `.\start.ps1 -Port 19000` 指定自定义端口）。

### 1. 手动打包单一可执行文件（内嵌前端）
```powershell
.\build.ps1
.\dist\mindmap-local.exe -port 8080 -db .\data\mindmap.db -backup-dir .\data\backups
```
启动后在浏览器访问：`http://127.0.0.1:8080`

### 2. 开发模式（前后端分离热重载）
```powershell
# 终端 1：后端
cd backend
go run ./cmd/server

# 终端 2：前端（Vite 代理 /api 到 127.0.0.1:8080）
cd frontend
npm run dev
```

## 核心快捷键

| 场景 | 快捷键 | 功能 |
| :--- | :--- | :--- |
| 导航 | `↑ / ↓ / ← / →` | 沿树拓扑结构游走 |
| 调序 | `Alt + ↑ / ↓` | 同父兄弟节点上下调序 |
| 新建 | `Tab` / `Enter` / `Shift + Enter` | 新建子节点 / 向下同级 / 向上同级 |
| 降级 | `Shift + Tab` | 在选中节点与原父节点之间插入新父节点 |
| 编辑 | `F2` / 双击 / `Space`（短按） | 进入富文本编辑（遮罩态回忆节点短按 `Space` 切换临时揭示） |
| 平移 | 按住 `Space` 拖拽 / 右键拖拽 | 画布平移（左键空白处默认框选，可在顶栏切换） |
| 折叠 | `Ctrl/Cmd + /` | 切换分支持久折叠态（不入 Undo 栈） |
| 剪贴板 | `Ctrl/Cmd + C / X / V` | 祖先归约复制（Clone）/ 待剪切迁移（Move）/ 粘贴 |
| 撤销 | `Ctrl/Cmd + Z` / `Ctrl/Cmd + Shift + Z` | 撤销 / 重做（支持软删除复活与 FSRS 历史保留） |
| 整框格式 | `Ctrl/Cmd + B` / `Ctrl/Cmd + Shift + H` | 对选中节点（支持多选）整框内容切换加粗 / 高亮 |
| 编辑内 | `Shift/Alt + Enter` / `Ctrl+B/I/U/E` / `Ctrl+Shift+H` | 节点内显式换行 / 加粗、斜体、下划线、行内代码 / 高亮 |
| 搜索 | `Ctrl/Cmd + K` | 全文节点搜索并临时展开跳转 |
| 回忆标记 | `Alt + R` | 为选中节点添加 / 取消回忆标记 |
| 掌握度 | `Alt + 0 / 1 / 2 / 3` | 设置掌握度（未标记 / 未掌握 / 模糊 / 已掌握） |
| 遮罩模式 | `Alt + M` | 开关主动回忆遮罩浏览模式 |
| 外框 / 概要 | `Alt + B` / `Alt + G` | 为选中同父连续节点添加外框 / 概要 |
| 联系线 / 双链 | `Alt + L` / `Alt + K` | 建立跨分支联系线 / 开关外挂双向链接抽屉 |
| 复习 (FSRS) | `Space` $\rightarrow$ `1 / 2 / 3 / 4` / `Ctrl+Z` | 揭示答案 $\rightarrow$ FSRS 四档评分 / 单步撤回评分 |
| 短期速背 | `Space` / `A` / `H` / `X` $\rightarrow$ `Enter` 或 `1/2/3` | 逐条揭开 / 全揭开 / 露非加粗提示 / 标错当前条（也可点击节点标错） $\rightarrow$ 结算与易错项定向加强 |
