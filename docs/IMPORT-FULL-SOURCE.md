# 导入完整重构源码

当前仓库的第一个提交只建立了 README 和工程配置骨架。完整的 146 文件源码包已在本次交付中提供，解压后会覆盖对应的工程配置并补齐所有目录，包括 `src/`、`public/legacy/`、`supabase/`、`tests/` 与 GitHub Actions 工作流。

## 1. 下载并克隆

先从本次 ChatGPT 对话下载 `zhixing-workspace-next-supabase-ready.zip`，然后：

```bash
git clone https://github.com/ljw-1997/zhixing-workspace-next.git
cd zhixing-workspace-next
```

将 ZIP 解压到临时目录。ZIP 内部顶层目录名为 `zhixing-workspace-next/`。

## 2. 将完整源码复制到仓库根目录

macOS / Linux：

```bash
unzip -o ~/Downloads/zhixing-workspace-next-supabase-ready.zip -d /tmp/zhixing-source
cp -a /tmp/zhixing-source/zhixing-workspace-next/. .
```

Windows PowerShell：

```powershell
Expand-Archive -Path "$HOME\Downloads\zhixing-workspace-next-supabase-ready.zip" -DestinationPath "$env:TEMP\zhixing-source" -Force
robocopy "$env:TEMP\zhixing-source\zhixing-workspace-next" "." /E
```

确认仓库根目录现在包含 `src/`、`public/legacy/`、`supabase/`、`tests/` 和 `.github/workflows/pages.yml`。

## 3. 安装、验证、提交

需要 Node.js 22.12.0 或更高版本：

```bash
npm install --no-audit --no-fund
npm run typecheck
npm test
npm run test:legacy
npm run build
```

首次成功安装会生成 `package-lock.json`。必须将它提交到 Git，以便 GitHub Actions 使用锁定依赖进行后续部署。

```bash
git add -A
git commit -m "chore: import complete Zhixing Workspace source"
git push origin main
```

## 4. 配置 GitHub Pages

进入仓库 Settings：

1. Secrets and variables → Actions → Variables，新增：
   - `VITE_SUPABASE_URL` = `https://aotkbnjdyhsvujlwwycs.supabase.co`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = Supabase 项目的公开 Publishable Key。
2. Pages → Build and deployment → Source 选择 GitHub Actions。
3. 推送后确认 Actions 中的 typecheck、tests、legacy regression、build 和 deploy 全部通过。

不要将 `service_role` 或 `sb_secret` 密钥放入仓库或前端变量。完整功能、测试、迁移 SQL 和部署工作流都在 ZIP 中；在源码复制并成功验证前，不要把当前骨架仓库当作已经上线的应用。
