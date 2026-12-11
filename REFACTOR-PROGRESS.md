# 知行台新架构重构进度

> 本文件是后续工程批次的持续交接记录。每次收到“继续”并开展一个新批次时，先读取本文件，再在本轮改动中更新它；不以聊天记录代替工程内进度记录。

最后更新：2026-12-11（Asia/Singapore）
仓库：`ljw-1997/zhixing-workspace-next`
PR #31 功能合并后主线基线：`8788ec1ddca8dbaccc9ff6cf3e7dc841e875b55a`（本轮最后一次已核实）
Supabase project ref：`aotkbnjdyhsvujlwwycs`

## 本轮开始前的已完成批次

| PR | 范围 | 合并提交 | CI / 发布 |
|---|---|---|---|
| [#28](https://github.com/ljw-1997/zhixing-workspace-next/pull/28) | 知识库富文本新增、加粗、分类/全文搜索、元数据编辑、刷新留存、删除撤销浏览器验收 | `ef57f51b40dc870ddbc9a380f4fcd8a41758c30a` | PR CI #125 通过；Pages #126 build/deploy 通过 |
| [#29](https://github.com/ljw-1997/zhixing-workspace-next/pull/29) | 本地 IndexedDB PNG/文本附件上传、SVG 拒绝、刷新解码、附件下载、删除撤销媒体保留 | `0c1f57ce446ea5f42ba751b732d28969ed20c53c` | PR CI #127 通过；Pages #128 build/deploy 通过 |
| [#30](https://github.com/ljw-1997/zhixing-workspace-next/pull/30) | Workspace V5 JSON 下载、有效导入、损坏 JSON fail-closed、刷新恢复和本地媒体引用保留 | `ae6dbd3fb3c42ab2fd095480eb1fcb1ff133813b` | PR CI #130 通过；合并后 Pages #131 build/deploy 通过 |
| [#31](https://github.com/ljw-1997/zhixing-workspace-next/pull/31) | 完整 ZIP 导出、manifest/媒体字节/CRC 检查、损坏归档拒绝、全新浏览器 IndexedDB 媒体恢复、刷新后图片解码和附件精确下载 | `8788ec1ddca8dbaccc9ff6cf3e7dc841e875b55a` | PR CI #133 通过；合并后 Pages #134 build/deploy 通过 |

PR #30 首次 CI #129 的失败是测试定位器同时命中 JSON 与 ZIP 两个文件输入框；已将定位器限定为 JSON MIME，CI #130 全部通过。JSON 仅包含结构化工作区和媒体引用，不包含附件二进制。

## 最近完成批次：完整 ZIP 备份/恢复浏览器验收

<badge>本批已完成</badge>

- PR：[ #31 ](https://github.com/ljw-1997/zhixing-workspace-next/pull/31)，已于 2026-12-11 合并。
- 合并提交：`8788ec1ddca8dbaccc9ff6cf3e7dc841e875b55a`；合并后已核实 `main` HEAD 与之相同。
- PR CI #133：全部通过；Vue Chromium 日志包含完整 ZIP 新增验收 PASS 标记。
- 合并后 Pages #134：build 和 deploy 均成功。
- PR 初次的文档提交漏带 smoke 脚本，随后已补入同一 PR；#132 为取消的旧尝试，不作为验收依据。最终验收以最新 head `24407dc0b20496e4406430a1aae5fc2584faf1c5` 对应的 CI #133 为准。

分支：`refactor/phase17-full-zip-browser-acceptance`
功能分支 head：`24407dc0b20496e4406430a1aae5fc2584faf1c5`


本批范围：
- 在现有 Vue Chromium smoke 中导出完整 ZIP，检查 ZIP CRC、`manifest.json`、Workspace V5 和附件清单。
- 比对 PNG 与文本附件的二进制字节，确认 ZIP 真正包含媒体文件。
- 篡改一份 ZIP 中的附件 payload，不更新 CRC；验证恢复拒绝且空白测试工作区不变。
- 使用全新浏览器上下文导入未损坏的 ZIP，证明媒体原件会在新的 IndexedDB 中重建，而不是复用导出页面已有对象。
- 刷新后验证图片自然尺寸已解码，并下载文本附件逐字节比对。
- 更新迁移矩阵、回归 README 和本进度文件。

边界：测试构建清空 Supabase URL / publishable key，仅验证本地 IndexedDB，不连接真实 Auth，不上传/删除 Supabase Storage 对象；不修改生产数据、业务逻辑、Schema、RLS 或 Bucket。

## 当前已知完成状态

- PR #28/#29/#30/#31 均已成功合并 main。
- 最新已确认线上 Pages 发布：Actions #134 success（PR #31 合并后）。
- 最新已确认业务代码主线：PR #31 合并提交 `8788ec1ddca8dbaccc9ff6cf3e7dc841e875b55a`；本轮随后仅增加进度记录文档更新。
- 已覆盖：记录、记账基础流程、资源收藏、知识库富文本基本操作、知识库本地媒体、JSON V5 导入/导出、完整 ZIP 本地导出/恢复和 CRC fail-closed。
- 完整 ZIP 云端媒体恢复仍需专用测试账号单独验收；本轮 ZIP smoke 只运行本地 IndexedDB 模式。

## 后续仍待逐项验收

1. Recovery mode 的 JSON/ZIP 恢复、异常快照下载与失败保护。
2. 记账模板复用、统计视图和更多边界交互。
3. 知识库完整富文本工具矩阵（标题/列表/对齐/缩进/链接/表格/代码块/撤销重做等）。
4. 云端专用测试账号验证：私有 Storage 上传/下载/字节级复用/用户隔离；双设备 revision CAS 和网络恢复。
5. 真实 Auth/Storage 行为只有在有专用测试账号与明确测试数据边界时才开展；不得猜测账号或改动生产数据。

## 每批执行约定

1. 开始时先读本文件、迁移矩阵和最新 `main`。
2. 每次只推进一个有限批次；测试与文档同步更新。
3. 通过隔离浏览器测试、旧版回归、类型检查、单元/合同测试和生产构建；CI 全绿后创建/更新 PR 并合并。
4. 合并后核实 PR merged、`main` HEAD 等于 merge commit，并检查 Pages 发布工作流。
5. 每次执行都更新本文件，使下一批能从仓库内的最新状态继续；达到本轮合并检查点后停止，不自行开始下一批。
