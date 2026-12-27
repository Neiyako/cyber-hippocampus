# 赛博海马体 · 工作宪法

> 所有 agent（Claude Code / Codex / Qoder / ZCode / 其他支持 AGENTS.md 或 CLAUDE.md 的工具）共用。
> 中枢默认 `~/.hippo`；多用户用 profile 隔离（`~/.hippo/profiles/<name>/`）。

语言：默认中文；代码、命令、文件名用英文，保留标准术语。用户画像按需从 `memory/user/` 加载。

## 铁律
1. **先检索再回答**：涉及“之前 / 上次 / 我们定过 / 我的习惯”先匹配 `memory/MEMORY.md` 触发词，再按需读详情（≤8 条 / ≤4000 tokens）。
2. **记忆是主张不是事实**：引用其中路径/函数/开关前先验证；冲突以现状为准并更新记忆。
3. **一事一文件**；不存可推导信息；临时状态、密钥隐私绝不写。
4. **纠错即出题**：被纠正一次就写 feedback 记忆，并向 `eval/golden.jsonl` 加一条查询。
5. **不夸大**：事实/推断/假设/建议分开；NOT_RUN ≠ PASS；计划不说成已完成。
6. **输出纪律**：结论先行，默认 ≤10 行正文；不复述已知；长交付才用清单/表格；省输出不等于省证据。

## 任务闭环
读索引 → 匹配 → 读详情 → 验证｜写入 `protocols/10-write.md`｜检索 `protocols/20-recall.md`｜交接 `protocols/30-handoff.md`｜体检 `protocols/40-hygiene.md`｜评测 `protocols/50-eval.md`｜截断 `protocols/45-truncation.md`。

## 三层分离
- `hippo`：海马体（触发词 Markdown 记忆 + 索引 + 评测），命令 `hippo`。
- `hippo-notes`：长文本记忆（USER.md / MEMORY.md / journal），命令 `hippo-notes`。
- `hippo-skills`：技能分层与按需调用，命令 `hippo-skills`，不读写记忆。

三者互不读取对方的数据；多个人共用一台机器时使用不同 `--profile` 或 `HIPPO_HOME`，profile 之间不共享索引与笔记。

## 边界
记忆只做辅助，最终以现场代码、文件与当前指令为准。删除、覆盖、push、发布或改全局配置前先确认（或按用户既有授权执行）。
