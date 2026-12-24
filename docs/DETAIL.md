# NUL 防护（dsh-nul-guard）

当工具读取二进制文件、终端读取原始字节或用户粘贴异常文本时，模型上下文里可能混入 `U+0000`。提供方（例如 TokenRouter 的 OpenAI completions 路由）会以 `Prompt text cannot contain a NUL (U+0000) character` 拒绝整个请求，而会话历史是仅追加的，后续每轮都会重放同一条坏数据。

本插件在 Host 进程内做三件事：

1. 监听 `tools/post-execute`，在决策返回前清理接受结果中的文本块和 `additionalContexts` 消息。工具执行器自己的 `structured value`、图像、文件引用和其它元数据保持不变。
2. 监听 `agent/pre-step`，在消息被接纳前清理用户文本块。`source` 中的正常 scope 分隔符（例如 `user-global\u0000AGENTS.md`）不会被清理。
3. 插件加载时扫描 `ctx.sessions.list()` 里的活跃会话，对仍在模型可见 surface 上的含 NUL `tool/result` 追加标准替换事件（只改 `data.message.content`，`surfaceOp` 为单节点 `replace`）。历史日志保留不可变原文，后续请求只看到清洗后的投影。

## 边界

- 只处理 `U+0000`，不清除其它 C0 控制字符。
- 不重写已有日志；冷会话若要清理原始存储需要单独离线备份与处理。
- 模型生成的文本或外部写入且不经过工具/用户消息的上下文不在本插件覆盖范围内；本插件针对已确认的根因路径（工具输出）和用户输入提供防护。
