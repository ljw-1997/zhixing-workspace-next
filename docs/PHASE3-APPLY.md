# 第三阶段：记账模块集成说明

本包新增完整 Vue 记账页、金额与统计领域逻辑、领域回归测试及 store 事务方法补丁。

## 应用步骤

在 Git 仓库根目录解压本包并覆盖同名文件，然后执行：

```bash
git apply patches/store-ledger.patch
```

补丁会向 `src/stores/workspace.ts` 加入记账交易、记账人、事项模板、收支类别的事务方法。`src/app/router.ts` 已经预先指向 `LedgerView.vue`，无需额外改路由。

之后执行：

```bash
npm run typecheck
npm test
npm run test:legacy
npm run build
```

通过后提交：

```bash
git add -A
git commit -m "feat: migrate ledger module to Vue"
git push origin main
```

## 关键行为约束

- 金额输入以十进制文本解析成整数分，不使用浮点金额累计；汇总使用 `BigInt`。
- 交易写入经过 `commitMutation`，由 IndexedDB 事务统一读取、校验并提交工作区。
- 修改交易检查打开编辑器时的快照，避免旧表单覆盖新值。
- 交易保留记账人、事项、类别名称快照；目录重命名不回写旧交易。
- 有历史交易的记账人不可删除；默认类别不可编辑或删除；仍被交易/模板使用的类别不可删除或改收支方向。
- 删除事项模板只删除可复用模板，不删除交易历史。
- 收支统计、类别分布、人员占比和近六个月趋势遵循旧版过滤规则。

本阶段不修改数据库结构；所有记账业务仍保存在原有 V5 workspace JSONB 中，避免无谓数据迁移。
