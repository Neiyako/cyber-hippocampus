# 记忆体检与巩固

## 频率
每周一次，或累计写入 20 条后。

## 检查项
1. `node bin/hippo.mjs lint`：schema、重复、过期、秘密扫描。
2. `node bin/hippo.mjs index --check`：索引是否与文件同步。
3. 合并：同一触发词的多条记忆合并为一条，旧文件 `status: merged`。
4. 归档：`status: superseded|merged|stale` 且 30 天未用 → 移入 `memory/_archive/`。
5. 拆分：单文件 >120 行 → 按事实拆成多条。
6. 索引瘦身：>60 行或 >5k tokens → 按 `topic` 拆分：
   - 每条记忆加 `topic: <主题>`；
   - `node bin/hippo.mjs index --split` 生成 `memory/_index/<topic>.md`；
   - 根索引只保留主题行（含聚合触发词）。

## 原则
- 只归档不删除（秘密除外）。
- 合并时保留所有同义触发词，命中率优先于简洁。
- 体检后跑 `eval`，确认没有回归。
