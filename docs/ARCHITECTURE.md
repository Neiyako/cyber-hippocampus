# 架构：三层分离与多 Profile 隔离

## 1. 三层职责

### 海马体（`hippo`）

- 存储：`<profile>/memory/<type>/<slug>.md`，frontmatter + 触发词（`description`）+ `aliases`。
- 检索：`memory/MEMORY.md` 常驻索引（小）→ agent 按关键词匹配 → 只读命中的详情；`hippo search` 用 BM25 兜底。
- 质量：`hippo lint`（schema、来源、复核日期、密钥模式）、`hippo eval`（golden 集 Hit@3 ≥95%、误采纳 ≤2%、负样本弃权 ≥90%）。
- 生命周期：`hippo new` 建档，`hippo index` 重建索引；`superseded`/`merged`/`stale`/`archived` 保留历史，不硬删。

### 长文本记忆（`hippo-notes`）

- 存储：`<profile>/notes/USER.md`、`MEMORY.md`、`journal/YYYY-MM-DD.md`。
- 用途：对话里要按原文保留的偏好、决策背景、每日流水；不做触发词索引，不参与 BM25。
- 命令：`path`、`append`、`today`、`show`、`search`、`stats`、`init`。
- 与海马体的边界：一句话可触发的事实放海马体；长段落、日志、原文放 notes。

### 技能分层（`hippo-skills`）

- 清单：`<profile>/skills-tiering.json`（`scanRoots`、`hot`、`families`）。
- 状态：`status` 统计扫描根、真目录/符号链接、描述 token 预算（默认 2000 tokens/轮）。
- 操作：`plan`（演练）、`apply --write`（冷技能移入归档并生成注册表）、`rollback --write`（复原）。
- 与记忆的边界：不读写 `memory/` 或 `notes/`；技能注册表落在 `<profile>/skills-registry.md`，不进入记忆语料。

## 2. Profile 解析顺序

1. 命令行 `--profile <name>`
2. 环境变量 `HIPPO_PROFILE`
3. `hub.json` 的 `activeProfile`
4. 默认 `default`

中枢目录顺序：`--hub`（install 时）/ `HIPPO_HOME` / 仓库根目录（或安装后的 `~/.hippo`）。

`default` profile 使用 `memory/`、`notes/`、`eval/` 传统路径；其他 profile 使用 `profiles/<name>/...`，两者互不读取。

## 3. 隔离保证

- 每个 profile 独立目录、独立索引、独立 golden、独立 vault 密钥（默认 `keys/<name>.key`）。
- `hippo-notes` 与 `hippo-skills` 调用同一套 `resolveContext()`，所以 `--profile A` 不会读写 `B` 的文件。
- 加密包只打包当前 profile；`keys/` 与 `vaults/` 被排除，避免把密钥加密进自己的备份。
- 更强的隔离：不同操作系统用户 + 不同 `HIPPO_HOME`；共享机器上建议这样做。

## 4. 与 agent 的接入

`hippo install` 在代理的全局或项目级指令文件里注入 `<!-- hippo:begin --> … <!-- hippo:end -->` 块，内容来自 `governance/rules/resident.md`，其中 `{{base}}` 替换为当前 profile 的路径。
非 default profile 的注入路径指向 `.../profiles/<name>/memory/MEMORY.md`，参考路径也带 profile 前缀，避免 agent 误读其他 profile。

## 5. 迁移

从旧版单目录海马体迁移：

1. `./install.sh` 得到框架；
2. 把旧的 `memory/`、`eval/` 复制进 `~/.hippo/`（default profile）；
3. `hippo index` 刷新索引；
4. 如需给另一个人使用，`hippo --profile <name> init` 新建空 profile，再按需导入。

升级框架不会覆盖已有 `memory/`、`notes/` 或 `profiles/`。
