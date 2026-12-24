# dsh-nul-guard

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

面向 DeepSeek Harness 的 Host-only profile 插件，用来防止工具输出或用户提示中的 `U+0000` 污染会话历史、导致模型提供方返回 `Prompt text cannot contain a NUL (U+0000) character`。

## 行为

- `tools/post-execute`：在工具结果进入会话前，删除模型可见文本块与 `additionalContexts` 消息文本中的 `U+0000`；其它控制字符（例如 ANSI 颜色码）不变。
- `agent/pre-step`：在用户消息被接纳进步骤前清理文本块中的 `U+0000`；不触碰 `source.changes[].scope` 等元数据。
- 插件加载时：如果活跃会话当前模型可见的 `tool/result` 文本仍含 `U+0000`，通过标准的 `{ op: 'replace', startSeq, endSeq }` 追加替换事件；原日志不重写。

## 验证

```powershell
node --test test/*.test.mjs
```

测试覆盖纯清理函数、两个 waterfall 决策、scope 元数据保持、活跃会话替换事件载荷以及幂等性。

## 离线修复脚本

仓库中的 `tools/repair-session-nul.mjs` 用于修复不再被任何 DSH 写者持有的冷会话文件。运行前应先确认没有写锁并保留字节一致的备份；脚本会校验备份、只清理 `tool/result` 的文本 content、重建合法的 zstd 帧并回读校验。活跃会话不要使用该脚本，交给插件的 surface 替换路径处理。

## 许可证

本仓库采用 [MIT + NO CLAUDE License（`MITNC-1.0`）](LICENSE)。该许可基于 MIT 条款，但明确排除 Anthropic, PBC 及其关联方；完整条款见 [`LICENSE`](LICENSE)，使用或分发本作品时请遵守其中的通知与排除条款。

> `MITNC-1.0` 是 source-available 许可，不是 OSI 认证的开源许可。
