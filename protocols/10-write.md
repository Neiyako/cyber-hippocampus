# 写入协议

## 何时写
- 用户明确说“记住 / 以后都这样”。
- 用户纠正了你（错误事实、错误偏好、错误流程）。
- 达成非显而易见且会复用的决策（选型、约定、边界）。
- 获得外部系统的稳定指针（看板、文档、仓库、API 入口）。
- 发现长期有效的用户事实（角色、领域、语言、工具链）。

## 何时不写
- 代码、git、目录里能查到的实现细节。
- 本次会话的临时进度（写交接单，不写记忆）。
- 密钥、账号、隐私、客户数据。
- 未经证实的推测。

## 怎么写
1. 先搜：`node bin/hippo.mjs search "<关键词>"`，有同类就改旧文件，不新建。
2. 位置：`memory/<type>/<kebab-slug>.md`，type ∈ user | feedback | project | reference。
3. 描述 = 触发词 + 一句话结论，≤160 字符：
   `当用户提到 A、B、C（含英文/缩写）时使用——<结论>`
   - 触发词用用户真实会说的词，不用抽象分类词。
   - 不要写“关于 XX 的记忆”这类无检索价值的描述。
4. 正文 ≤120 行，优先 ≤30 行；feedback/project 必须写 **Why** 与 **How to apply**。
5. 当轮更新索引：`node bin/hippo.mjs index`。
6. 写入后自检：`node bin/hippo.mjs lint`。

## frontmatter 字段
| 字段 | 要求 |
|---|---|
| name | 与文件名一致（kebab-case） |
| title | 中文短标题 |
| description | 触发词 + 结论，≤160 字符 |
| type | user / feedback / project / reference |
| scope | global 或 project:<slug> |
| status | 默认 active |
| tags | 3–8 个中英同义词 |
| aliases | 必填，2–12 条“用户可能怎么问”的口语说法；只参与检索，不抄正文 |
| confidence | 0–1，推断内容 ≤0.7 |
| created / updated | YYYY-MM-DD |
| source | 用户原话 / 会话日期 / 文件路径 |

## 模板
见 `memory/_template.md`。
