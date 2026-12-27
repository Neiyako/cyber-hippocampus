# 工作流状态机策略

> 版本：AWGS v1.0.0
> 适用范围：所有需要多步骤执行的任务

## 状态定义

| 状态 | 含义 | 进入条件 | 退出条件 |
|---|---|---|---|
| INTAKE | 已接收任务，正在提取基本信息 | 用户发出任务请求 | 目标、交付物、约束已提取 |
| ANALYZE | 诊断需求，识别歧义和风险 | INTAKE 完成 | 歧义已识别，风险已评估 |
| ALIGN | 等待用户澄清重大歧义 | 存在无法安全推断的重大歧义 | 用户已提供必要信息 |
| PLAN | 制定执行计划和验收标准 | 无重大歧义或 ALIGN 完成 | 计划、步骤、验收标准已明确 |
| EXECUTE | 按计划执行 | PLAN 完成 | 所有步骤执行完毕 |
| VERIFY | 验收成果 | EXECUTE 完成 | 所有必须验收项通过 |
| REPAIR | 修复验收发现的缺陷 | VERIFY 发现可修复缺陷 | 缺陷已修复，回归验证通过 |
| DELIVER | 交付成果 | VERIFY 全部通过 | 交付记录完整 |
| CLOSED | 任务归档 | DELIVER 完成 | 任务档案已归档 |
| BLOCKED | 横向阻塞状态 | 缺少关键输入/权限/资源 | 阻塞因素已消除 |

## 状态转换规则

```
INTAKE → ANALYZE
ANALYZE → ALIGN | PLAN
ALIGN → PLAN
PLAN → EXECUTE
EXECUTE → VERIFY | ALIGN | BLOCKED
VERIFY → DELIVER | REPAIR
REPAIR → VERIFY | ANALYZE | ALIGN
DELIVER → CLOSED
```

BLOCKED 可恢复到任何需要等待输入的状态（ALIGN / ANALYZE / PLAN）。

## 禁止的转换

- 任何状态 → CLOSED（必须经过 DELIVER）
- 任何状态 → DELIVER（必须经过 VERIFY）
- EXECUTE → CLOSED（不允许跳过验收）
- VERIFY → CLOSED（不允许跳过交付记录）
- REPAIR → CLOSED（不允许跳过回归验证）

## BLOCKED 规则

进入条件（满足任一）：
1. 缺少用户提供的关键输入，且无法通过现有资料推断
2. 缺少必要权限或资源
3. 外部依赖未就绪（API、数据、服务）
4. 连续两次修复同一缺陷仍未解决，需要重新诊断

恢复流程：
1. 记录阻塞原因和等待的具体输入
2. 向用户说明阻塞状态和需要其提供的信息
3. 阻塞因素消除后，恢复到合适的状态继续

## 防无限修复

- 同一缺陷连续两次修复仍未解决 → 回到 ANALYZE 重新诊断根因
- 预计执行成本显著超出计划 → 暂停并评估方案
- 需要改变用户确认过的核心方案 → 进入 ALIGN 暂停询问
- 存在无法验证的关键结论 → 标记为 NOT_RUN，不得伪装通过

## 暂停与恢复

任务可在任何状态暂停。恢复时：
1. 读取任务档案，确认当前状态
2. 检查是否有过期的假设或依赖
3. 从当前状态继续，不跳过已完成的状态

## 状态转换记录

每次状态转换应记录：
```yaml
- from: INTAKE
  to: ANALYZE
  timestamp: 2026-10-29T10:00:00
  reason: 已提取目标、交付物和约束
- from: ANALYZE
  to: PLAN
  timestamp: 2026-10-29T10:05:00
  reason: 无重大歧义，采用合理默认方案
```

## 与海马体记忆系统的关系

- 状态机管理任务生命周期，海马体管理跨会话记忆
- 长任务暂停/恢复时，按 `protocols/30-handoff.md` 写交接单
- 任务中发现的新事实按 `protocols/10-write.md` 写入记忆
- 任务档案（`.awgs/tasks/`）与记忆（`memory/`）独立维护
