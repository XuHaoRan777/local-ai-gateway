# codexu-ai-gateway 修正记录

修正模式的缓冲（[`AGENTS.md`](../AGENTS.md) 第 3 节）：只存上次"收一下"以来、已归档功能上的改动，一条一行；活动单元的回修记在该单元 `plan.md`「回修」，不在这里。`python scripts/validate_docs.py` 报 `testlog-debt` 时该收了，收尾步骤见 [`howto/fix-promote.md`](howto/fix-promote.md)；历史查 `git log --grep 'Mode: fix'` 和各 spec 的修订记录，不在这里。

每行记录日期、场景、改动、验证、specs、审查。specs 填 `无` 或 `待同步` 加目标和关联来源，多个目标用全角分号分开。示例见 [记录格式](howto/fix-promote.md#记录格式)。审查填 `无` 或 `待审查`（命中硬线）。

| 日期 | 场景 | 改动 | 验证 | specs | 审查 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-19 | 模型配置 | 用户确认去掉独立连接管理，生图按旧版基础配置与 HTTP 模板录入，文本语音直填地址和密钥。旧自定义认证缺占位符时按协议补齐，编辑共享配置只影响当前模型，保留已有别名和项目 API。收尾复核 ADR 0001 与 Backlog。 | `python scripts/gate.py types lint unit build qa`，隔离模拟厂商验证原配置直接生图、加密密钥沿用与清除、换站点保护、共享隔离、冲突回滚、越权拒绝、四类调用和 SDK，Chrome 桌面与小屏实测。QA 库卷由脚本清理。 | 待同步 `specs/gateway.md#连接与模型` ← `context/product.md#产品边界`；`specs/gateway.md#没有的`；`specs/gateway.md#数据契约归档时再生成`；`specs/billing.md#token-用量` | 待审查 |
