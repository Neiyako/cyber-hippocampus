---
name: awgs-workflow
description: AWGS 任务工作流：接单分级、计划与验收、提问门槛、G1–G6 质量门、证据五态、失败恢复与交接。当任务多步骤、有交付物、需验收、跨会话续接，或需要判断该不该问用户/该不该宣布完成时使用。细节唯一来源是 governance/policies/，本技能只做路由与最小动作清单。
---

# awgs-workflow · 任务工作流（接单 → 计划 → 执行 → 验收 → 交付）

> 合并自 task-intake / plan-and-execute / clarification-gate / quality-gate /
> evidence-and-verification / recovery-and-handoff 六个技能（2026-11-01）。
> 一句话：**先分级，再计划，边执行边留证据，验收后才交付**。细节不在这里展开，
> 按阶段跳到 `governance/policies/` 对应文件，避免同一句话在多个技能里各写一版。

## 0. 分级（决定要不要走全套）

| 体量 | 判据 | 动作 |
|---|---|---|
| 单步 | 一次动作可验收、可撤销、低风险 | 直接做，不建档案、不跑校验脚本 |
| 常规 | 3–9 步、单会话内完成 | 列 `todo_write` + 每步验收点；不建 `.awgs/tasks/` |
| 重型 | 有交付物、需验收、跨会话、多方并行、高风险 | 全套档案：`governance/templates/task.yaml` + `validate_task.py` / `validate_deliverables.py` |

状态机（`governance/policies/workflow.md`）：INTAKE→ANALYZE→(ALIGN)→PLAN→EXECUTE→VERIFY→(REPAIR)→DELIVER→CLOSED，BLOCKED 横向。

## 1. INTAKE / ANALYZE · 接单

提取 目标 / 交付物 / 约束 / 隐含依赖，标出「事实 / 假设 / 未知」。输出三行诊断：
目标一句话、验收什么、最大风险。未知可查则查，查不到再问。

## 2. ALIGN · 提问门槛（`governance/policies/questioning.md`）

**只在这四类提问**：A 目标歧义、B 重大方案选择、C 高风险操作、D 范围变化。
格式：问题 + 影响 + 选项 + 推荐。能查到的不问；沉默不是授权，提问也不是逃避工作的手段。
高风险（删除/覆盖/发布/push/改全局配置/花钱）走阻塞通道，必须先确认。

## 3. PLAN · 计划与验收标准

步骤动词开头、每步带验收点；依赖关系写清；标准**在执行前**固定，中途改动要用户批准并留 `scope_changes`。
计划文件只在重型任务用 `governance/templates/task.yaml`。

## 4. EXECUTE · 执行纪律

无依赖的调用并行发出；写操作串行、一文件一写手；长命令/子代理/构建一律后台跑，
收结果用 `job_output(wait: true)`；已知失败不原样重试（先分类：截断/超时/权限/网络/畸形返回）。

## 5. VERIFY · 质量门（`governance/policies/quality.md`）

G1 需求一致性 / G2 完整性 / G3 实质深度 / G4 正确性 / G5 可用性 / G6 验证充分性。
缺陷分级 BLOCKER / MAJOR / MINOR：BLOCKER 未解不过，MAJOR 默认不过。
占位符、空章节、纯自述的 PASS 一律算缺陷（脚本门禁 `validate_deliverables.py`）。

## 6. 证据（`skills/adversarial-eval`）

结论只允许 `PASS / CONDITIONAL_PASS / FAIL / INSUFFICIENT_EVIDENCE / NOT_RUN`；
**NOT_RUN ≠ PASS**；没实际执行的检查记 NOT_RUN 并说明。
证据 = 命令 + 退出码 + 关键输出行；代码/构建/来源/公式/渲染各给对应证据，禁止"我看过了"。

## 7. REPAIR · 失败恢复（`governance/policies/safety.md`）

定位根因（不是重跑）；同一失败 2 次且无新假设即停；修复后跑回归，旧证据作废。
状态保存到交接单或任务档案，不靠上下文记忆。

## 8. DELIVER · 交付

结论先行，给「步骤 / 结果 / 证据」表：做了什么、验收结果、证据（命令+退出码）、遗留项。
长任务或上下文将满时写交接单（`protocols/30-handoff.md`，≤200 tokens）。

## 9. 禁止

- 未跑就宣布通过；把计划说成已完成；拿"有优点也有不足"逃避结论。
- 为了凑绿改阈值、删测试、缩水交付物。
- 反复问同一个问题（先查 `memory/feedback/clarify-before-guessing.md`）。
