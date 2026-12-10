# 全新 GitHub + Supabase 部署操作

本次建议采用 GitHub Pages 静态托管 + Supabase Free 后端。GitHub Free 的 Pages 发布源仓库需要公开；仓库中不得放用户数据、备份或 Supabase secret/service_role 密钥。浏览器端只使用 publishable/anon key，数据读写由 Auth + RLS 控制。

## 0. 正式切换前的保护动作

1. 不删除、不覆盖旧站点和旧 Supabase 项目。
2. 打开旧 V21.2.10 完整工作台，确认最新本地数据已加载；完成一次**完整 ZIP 备份**并将文件保存在本机和另一个安全位置。
3. 如旧版已连接云端，确认同步状态正常；不要在新项目尚未验证前停用旧云端。
4. 新站上线后先导入备份、抽查记录/记账/知识卡片/附件，再切换日常使用。

## 1. 本地准备

安装 Node.js 22.12 或更高版本。解压工程后在项目目录运行：

```bash
npm install
npm run typecheck
npm test
npm run test:legacy
npm run build
```

首次安装生成 `package-lock.json` 后必须提交它。GitHub Actions 已强制使用 `npm ci`；没有 lockfile 会阻止部署，避免未锁定依赖进入发布流程。当前开发容器访问 npm registry 超时，尚未生成 lockfile、没有验证真实 Vite build；必须在网络正常的本机完成上面步骤。如 `npm run typecheck` 报错，请先修复再部署，不要跳过。

## 2. 创建全新 GitHub 仓库

当前连接的 GitHub 账号为 `lay1509047489-glitch`，可访问仓库列表为空；已连接的 GitHub 操作没有创建空仓库 API。因此请在浏览器打开 GitHub：

1. 登录 GitHub，进入 <https://github.com/new>。
2. Repository name 建议 `zhixing-workspace-next`。
3. 选择 **Public**（GitHub Free 的 GitHub Pages 免费发布需要公开仓库）。
4. 不要勾选 README、`.gitignore` 或 License 初始化选项（本地工程已有文件）。
5. 创建仓库。

在本地项目根目录执行（将 `lay1509047489-glitch` 和仓库名按实际调整）：

```bash
git init
git branch -M main
git add .
git commit -m "chore: bootstrap Zhixing Workspace Vue 3 refactor"
git remote add origin https://github.com/lay1509047489-glitch/zhixing-workspace-next.git
git push -u origin main
```

首次在本机执行 `npm install` 后，把生成的 `package-lock.json` 一并提交。

如果本地已经有 Git 仓库和首次提交，不要重复 `git init` / `git commit`；只需添加 remote 并 push。

### 开启 GitHub Pages

1. 在仓库 **Settings → Secrets and variables → Actions → Variables** 中新增 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_PUBLISHABLE_KEY` 两个 Repository Variables（不是 Secret；Publishable Key 可以出现在浏览器）。
2. 进入仓库 **Settings → Pages**。
3. Build and deployment 的 Source 选择 **GitHub Actions**。
4. push 到 `main` 后，检查仓库 **Actions**：必须通过 typecheck、tests、build，再由 deploy job 发布。
5. 发布地址通常是 `https://lay1509047489-glitch.github.io/zhixing-workspace-next/`。

`.github/workflows/pages.yml` 会自动使用 `/<repo-name>/` 作为 Vite base path。`public/.nojekyll` 已包含在工程中。

## 3. Supabase 项目（已创建并初始化）

本项目已经创建并连接以下 Supabase Free 项目：

- 项目名：`zhixing`
- Project Ref：`aotkbnjdyhsvujlwwycs`
- Project URL：`https://aotkbnjdyhsvujlwwycs.supabase.co`
- 实际区域：`ap-northeast-1`（Tokyo；以 Dashboard 实际配置为准）
- 数据库：PostgreSQL 17
- 项目状态：`ACTIVE_HEALTHY`
- 前端 API Key：使用 Supabase Publishable Key（`sb_publishable_...`），已经写入 `.env.example`。该 Key 是公开客户端标识，不是 Secret；严禁放入 service_role / sb_secret key。

### 已执行的数据库迁移

以下迁移已成功应用并写入远端 migration history：

| Version | Migration | 结果 |
|---|---|---|
| `20261210011211` | `zhixing_workspace_schema_v1` | 已应用 |
| `20261210011213` | `zhixing_private_knowledge_media_v1` | 已应用 |

对应 SQL 已保存在 `supabase/migrations/`，便于后续版本控制。

### 已验证配置

- `public.embedded_learning_workspaces` 表存在，字段为 `user_id UUID`、`state JSONB`、`revision BIGINT`、`updated_at TIMESTAMPTZ`。
- RLS 已开启，且仅 `authenticated` 获得 SELECT / INSERT / UPDATE 表授权。
- `workspace_select_own`、`workspace_insert_own`、`workspace_update_own` 三条策略均限定 `auth.uid() = user_id`。没有客户端 DELETE 策略。
- `knowledge-media` Bucket 已创建且 `public = false`，单对象大小上限 `52,428,800` bytes（50 MiB）。
- Storage 的 SELECT / INSERT / UPDATE / DELETE 四条策略均限制 `bucket_id = 'knowledge-media'` 且对象路径第一段为当前 Auth 用户 UUID。
- `embedded_learning_workspaces` 已加入 `supabase_realtime` publication。
- Supabase Security / Performance / Health issues 检查均完成，未报告 findings。

### 仍需在 Dashboard 手工确认的项目设置

1. Authentication → Providers：启用 Email。
2. Authentication → URL Configuration：等 GitHub 仓库和 Pages 地址确定后设置 Site URL，并把最终站点和回调地址加入 Redirect URLs。
3. Storage Settings：检查 Global file size limit 是否允许 50 MB；Bucket 自身也已设置 50 MiB 上限。
4. 使用真实 Auth 用户完成登录、工作区读写、跨用户隔离和附件私有访问测试。当前没有创建测试用户，也没有修改邮箱确认策略。

> 注意：项目真实区域为 Tokyo，不是 Singapore。项目已由你创建，本次没有另行创建 Supabase 项目，也没有触碰旧项目。

## 4. 配置新前端

本地运行时先复制 `.env.example` 为 `.env.local`，其中已预填新 `zhixing` 项目的 Project URL 和 Publishable Key。线上 GitHub Pages 构建使用 GitHub Actions Repository Variables：

- `VITE_SUPABASE_URL` = `https://aotkbnjdyhsvujlwwycs.supabase.co`
- `VITE_SUPABASE_PUBLISHABLE_KEY` = Supabase Dashboard 中的 `sb_publishable_...` Key

这两个变量仅用于前端公开配置。也可以首次打开新站点后进入「设置与数据 → 云端连接配置」手动保存；旧版兼容 `anon` JWT。

保存后注册/登录。新前端会将公开配置同时写入旧版配置键，旧版完整工作台可以共享该 Supabase 项目和 Auth 浏览器会话。若 `.env` 编译时注入配置，也只能放 URL 和 publishable key，不放 service role。

## 5. 导入旧数据（含附件）

最安全的方式是通过**完整 ZIP**：

1. 打开新站点侧栏「完整旧版工作台」。
2. 在旧版「设置与数据」里选择 ZIP 恢复，导入第 0 步保存的完整 ZIP。
3. 检查记录、交易、资源、笔记、图片和附件能打开。
4. 回到新 Vue 首页 → 设置与数据 → 点击「重新导入旧版快照」。这一步会把旧 localStorage 工作区复制到 Dexie/IndexedDB，并在替换前留恢复快照。
5. 如果当前新站 Supabase 是空的，先点击「读取云端版本」确认 revision 0，再「推送本地到云端」。
6. 在另一台设备或无痕窗口注册/登录同一账号，先读取云端版本，再验证数据恢复和附件读取。

注意：新设置页的 JSON 备份只保存 Schema V5 结构化工作区，不包含图片/附件二进制；含媒体必须使用旧版 ZIP 流程。旧版完整工作台暂时是媒体上传、私有 Storage signed URL、附件清理和 ZIP 处理的唯一完整 UI。

## 6. 上线验收

- [ ] `npm run typecheck` 成功。
- [ ] `npm test` 成功。
- [ ] `npm run test:legacy` 为 306/306 通过。
- [ ] `npm run build` 成功，GitHub Actions build + deploy 成功。
- [ ] GitHub Pages 的 `/legacy/` 路径能打开完整旧版。
- [ ] 新工作区能读取旧版 Schema V5。
- [x] `embedded_learning_workspaces` RLS 三条策略已部署；仍需使用两个真实 Auth 账号验证用户 A 无法读取用户 B 数据。
- [x] `knowledge-media` 已验证为 private，四条 Storage RLS 策略按用户 UUID 隔离；仍需用两个真实 Auth 账号做实际下载拒绝测试。
- [ ] 同一账号第二台设备能读取云端。
- [ ] revision 冲突会拒绝覆盖，并提示重新读取。
- [ ] ZIP 导入后图片/附件均可访问。
- [ ] 整个仓库搜索不到 `service_role` 或 `sb_secret` 的真实密钥值。

全部通过之前，保留旧站点、旧 Supabase 项目和 ZIP 离线副本。
