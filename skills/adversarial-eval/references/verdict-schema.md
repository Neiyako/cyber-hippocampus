# verdict 文件结构

`scripts/verify_verdict.py` 的唯一输入。放在任务档案里（AWGS 任务用 `.awgs/tasks/<TASK-ID>/verdict.yaml`，临时评审用同名文件即可）。`.json` 亦可，字段相同。

```yaml
task: TASK-001                    # 可选，便于追溯
object: 第三章 GNSS 反演教案         # 被评估对象，必填
verdict: CONDITIONAL_PASS          # PASS | CONDITIONAL_PASS | FAIL | INSUFFICIENT_EVIDENCE | NOT_RUN

standards:
  locked_before_execution: true    # 必须 true，否则 V02
  entry_hash: "<sha256 of criteria>"   # 执行前算好；与 final_hash 不一致且无批准记录 → V04
  final_hash: "<sha256 of criteria>"
  fatal_checked: true              # PASS 时必须表明致命项确实查过，否则 V22
  criteria:
    - id: C1
      requirement: PDF 编译无错误且公式全部正常渲染
      must: true                   # 硬性项
      method: executed             # executed | static | human；must+executed 而无执行记录 → V15
      pass_when: exit_code == 0 且渲染错误数为 0
  scope_changes:                   # 中途改标准/缩范围，必须逐条留批准
    - change: 取消 GPU 相关实验
      reason: 无可用设备
      approved_by: user            # 缺失 → V05

findings:                          # 只列有实际影响的；BLOCKER/MAJOR 未解决时 verdict 不能是 PASS
  - id: F1
    severity: MAJOR                # BLOCKER | MAJOR | MINOR | INFO
    title: 从公式(5)到(6)缺少中间推导
    location: 第三章 3.2 节 公式(5)-(6)
    impact: 目标读者无法独立复现推导
    evidence: 原文两行之间无任何变换说明；对照教材 X 页第 4 步
    confidence: VERIFIED           # VERIFIED | HIGH_INFERENCE | TO_VERIFY | NOT_FOUND | NOT_CHECKED
    reproduce: 按读者视角尝试从(5)推出(6)，需要额外用到未给出的泰勒展开
    status: OPEN                   # OPEN | RESOLVED | WONTFIX(需 approved_by) | NOT_APPLICABLE(需 reason)

checks:                            # 执行记录；EXECUTED 缺 command/expected/actual → V12
  - id: T1
    kind: executed                 # executed | static | planned | skipped | failed | not_run
    command: pdflatex -interaction=nonstopmode doc.tex
    expected: exit 0，无 Error
    actual: exit 0，Output written (18 pages)
    exit_code: 0
    stdout_file: evidence/build.log   # 配合 --strict-files 检查文件真实存在 → V13
  - id: T2
    kind: static
    target: 浮点累积误差
    result: 未发现问题
    not_executed_reason: 无 GPU 设备，仅代码审查   # static/planned 必填 → V14

checked:                           # 实际覆盖范围，必填 → V17
  - 第三章全文逐段
  - 全部 12 个公式的推导链
unchecked:                         # 未覆盖范围 + 原因，必填 → V17/V18
  - item: 习题答案
    reason: 本次交付不含习题
residual_risk: |                   # 空或"无" → V19
  公式(9) 的数值稳定性未在真实数据上验证；结论适用范围限于课堂推导正确性。
actions:
  - 补齐 3.2 节中间推导（可验证标准：读者能从(5)推到(6)）
report_text: |                     # 或运行时用 --report 指向报告文件
  判定：有条件通过。核心问题 1 个（MAJOR）：3.2 节推导跳跃。
```

## 门禁与退出码

| 码 | 拦什么 |
|---|---|
| V01 | 结论不在五种之内（含自造"基本通过"） |
| V02/V03 | 标准未先行或标准为空 |
| V04/V05 | 偷改标准、缩范围无批准 |
| V06–V09 | 阻断级缺陷无位置/无证据/无批准地消解 |
| V10/V22 | 有未解决 BLOCKER/MAJOR 仍报 PASS；致命项未查即报 PASS |
| V11–V14 | 执行声明缺字段；静态分析冒充执行 |
| V15/V16 | 硬性项要求执行却无任何执行；零检查报通过 |
| V17–V19 | 覆盖范围与剩余风险不声明 |
| V20/V21 | 报告含免结论措辞；报告文本缺失 |

退出码：`0` 门禁满足；`1` 违规（此时不得对外报 `verdict` 里的结论）；`2` 输入不可解析。

`--hedges references/hedge-phrases.txt` 追加自定义黑名单，`--report` 用外部报告文件替代内联 `report_text`，`--strict-files` 让证据文件存在性成为硬检查。
