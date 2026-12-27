# 安全与隐私

## 数据边界

- 仓库只含框架代码、模板与示例，**不含任何个人记忆、路径或凭据**。
- 运行时数据在 `~/.hippo`（或 `HIPPO_HOME`），权限建议 0700/0600。
- 多个用户/身份使用独立 profile；每个 profile 的 memory、notes、eval、技能清单互不共享。
- 加密包（vault）与密钥分离：默认密钥在 `~/.hippo/keys/<profile>.key`，一定不要提交到 Git。
  也可以 `--key /path` 或 `HIPPO_KEY_FILE` 指定密钥位置。

## 加密

`hippo seal` 使用 Node.js 内置 `crypto`：

- 密钥派生：scrypt（N=2^15, r=8, p=1）
- 加密：AES-256-GCM（带 AAD `hippo-vault-v1`）
- 明文先 gzip 再加密；输出为 JSON 信封，内含盐、IV、认证标签
- 不依赖外部工具，不联网

限制：密钥文件本身不加密码保护；拿到密钥文件 + 加密包即可解密。请把密钥放在独立位置并做权限控制。

## 报告问题

发现安全问题请开 GitHub Issue（不要贴真实密钥或私人记忆）；涉及敏感细节请先只描述影响范围。

## 不收集

本工具不收集遥测、不自动上传任何数据；仅在你显式执行 `install`、`seal`、`unseal` 时读写本地文件。
