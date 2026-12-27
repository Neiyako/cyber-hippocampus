# 赛博海马体（Cyber Hippocampus）

给 AI agent 用的可移植记忆中枢：**Markdown 记忆 + 触发词索引 + 可量化命中率门槛 + 零依赖 CLI**。
不绑定任何 agent，不依赖数据库或向量服务；Claude Code、Codex、Qoder、ZCode 等通过各自的 `AGENTS.md` / `CLAUDE.md` 接入。

v1.0 起把原来混在一起的三件事拆成三个独立模块，互不读写对方的数据：

| 模块 | 命令 | 负责 | 数据位置（当前 profile） |
|---|---|---|---|
| 海马体（触发词记忆） | `hippo` | 一事一文件、索引、BM25 检索、lint、eval、加密 | `memory/`、`eval/` |
| 长文本记忆 | `hippo-notes` | `USER.md` / `MEMORY.md` / 每日 journal | `notes/` |
| 技能分层 | `hippo-skills` | 热/冷技能清单与注册表 | `skills-tiering.json`、`skills-registry.md` |

## 为什么需要它

- 各 agent 的记忆互不相通，换工具就失忆。
- 长会话被压缩后，关键决策和约束容易丢；全量塞进提示词又浪费 token。
- “记住”没有验收标准，无法知道下次是否真的检索到了。

设计是：**常驻索引（小）→ 按需详情（大）→ 评测集（可验证）**，用 golden 集上的 95% 命中门槛约束检索质量。
这个门槛只适用于 golden 集，不代表任意口语改述都能命中；真实使用中每次 miss 都应回流成新考题。

## 安装

需要 Node.js >= 18，零第三方运行时依赖。

```bash
git clone https://github.com/Neiyako/cyber-hippocampus.git
cd cyber-hippocampus
./install.sh                    # 复制框架到 ~/.hippo，注册 hippo / hippo-notes / hippo-skills
hippo doctor                    # 自检
```

`install.sh` 是幂等的：已存在的 `memory/`、`notes/` 与各 profile 不会被覆盖。
不想改 agent 的全局指令文件时加 `--no-agents`，之后再手动注入：

```bash
hippo install --scope user --target all --dry-run
hippo install --scope user --target all
```

支持 `--scope project`（在目标项目里注入项目级 `AGENTS.md` / `CLAUDE.md`）与 `--canon <hub>`。

## 快速开始

```bash
hippo new user my-profile            # 新建一条记忆骨架（user|feedback|project|reference）
# 编辑 memory/user/my-profile.md
hippo index                          # 生成 memory/MEMORY.md
hippo search "关键词"                # BM25 检索
hippo lint                           # schema/来源/过期/密钥检查
hippo eval                           # 跑 eval/golden.jsonl
hippo stats                          # token 预算

hippo-notes append "今天决定了 X"    # 写进 notes/journal/YYYY-MM-DD.md
hippo-notes show user                # 看 notes/USER.md
hippo-notes search "X"

hippo-skills status                  # 统计技能扫描根与描述 token
```

示例见 `examples/demo/`：把 `examples/demo/memory/*` 复制到 profile 的 `memory/`，按需调整 `eval/golden.jsonl` 即可跑通完整流程。

## 多用户 / 多身份隔离

同一个中枢下，每个 profile 是独立目录，索引、笔记、评测、技能清单全部不共享：

```bash
hippo --profile owner init
hippo --profile teammate init --description "Teammate 的助手记忆"
hippo --profile teammate new user profile
hippo profile list
hippo profile use teammate             # 切换默认 profile（写入 hub.json）
```

布局：

```text
~/.hippo/
  hub.json                          # activeProfile
  memory/ notes/ eval/              # default profile（兼容旧布局）
  profiles/<name>/
    memory/ notes/ eval/
    profile.json
  keys/<profile>.key                # 0600，不在仓库内
  vaults/<profile>.hippo.vault.json # 加密包
```

也可以用环境变量 `HIPPO_PROFILE`（适合给不同 agent 分别设置）或 `HIPPO_HOME`（完全独立的中枢，例如隔离系统用户）。
不需要把多个人放进同一个目录；最稳妥的做法是每人一个 `HIPPO_HOME` 或操作系统账户。

## 加密与备份

```bash
hippo seal                                   # 加密当前 profile → vaults/<profile>.hippo.vault.json
hippo seal --out /path/to/backup.json        # 自定义输出
hippo unseal --in vault.json --to /tmp/restore [--force]
```

- 算法：scrypt（N=2^15, r=8, p=1）派生密钥 + AES-256-GCM，明文先 gzip。
- 实现：Node.js 内置 `crypto`，无外部依赖、不联网。
- 密钥：默认 `~/.hippo/keys/<profile>.key`（首次 seal 自动生成，0600）；可用 `--key` 或 `HIPPO_KEY_FILE` 指定。
- 威胁模型：密钥文件与加密包分开放置才有意义；不要提交密钥，不要把它写进聊天或日志。

加密包只包含当前 profile 的文件（memory / notes / eval / profile.json 等）；不包含 `keys/`、`vaults/` 和其他 profile。

## 仓库结构

```text
bin/hippo.mjs          记忆核心 CLI（index/search/lint/eval/stats/new/install/init/profile/seal/unseal/doctor）
bin/hippo-notes.mjs    长文本记忆 CLI
bin/hippo-skills.mjs   技能分层 CLI
bin/lib/core.mjs       路径解析 + profile + vault 加密
templates/             空 profile 模板（记忆字段、notes 骨架）
protocols/             启动/写作/检索/交接/体检/评测/截断协议
governance/            常驻规则与策略文档
skills/                随仓库分发的通用技能（awgs-workflow、adversarial-eval）
examples/demo/         可运行的示例记忆与 golden
tests/                 单元/回归测试（pytest）
docs/ARCHITECTURE.md   分层与边界说明
```

## 测试

```bash
python3 -m pip install -r requirements-dev.txt
python3 -m pytest tests -q
```

## 许可

MIT，见 `LICENSE`。
