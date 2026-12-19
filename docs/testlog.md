# codexu-ai-gateway 修正记录

修正模式的缓冲（[`AGENTS.md`](../AGENTS.md) 第 3 节）：只存上次"收一下"以来、已归档功能上的改动，一条一行；活动单元的回修记在该单元 `plan.md`「回修」，不在这里。`python scripts/validate_docs.py` 报 `testlog-debt` 时该收了，收尾步骤见 [`howto/fix-promote.md`](howto/fix-promote.md)；历史查 `git log --grep 'Mode: fix'` 和各 spec 的修订记录，不在这里。

每行记录日期、场景、改动、验证、specs、审查。specs 填 `无` 或 `待同步` 加目标和关联来源，多个目标用全角分号分开。示例见 [记录格式](howto/fix-promote.md#记录格式)。审查填 `无` 或 `待审查`（命中硬线）。

| 日期 | 场景 | 改动 | 验证 | specs | 审查 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-19 | 用量与费用 | 用户确认全面停用金额。以 Token 用量替代定价、预算与预占、统计与核账，保留历史数据。工作台、项目 API、SDK 和接入文档改为统计已上报的 Token，旧零预算不再拦截。收尾核对 Backlog 和 ADR 0001 的预算表述。 | `python scripts/gate.py` 的 workflow 及 `python scripts/gate.py types lint unit build qa` 通过。31 项单测，隔离 QA 核对旧零预算放行、金额历史保留且不返回、同键并发只计一次、四类调用、零和缺失、越权拒绝、浏览器及下载版 SDK。测试栈和卷已清理。 | 待同步 `specs/billing.md#token-用量` ← `context/product.md#产品边界`；`specs/billing.md#没有的`；`specs/billing.md#数据契约归档时再生成`；`specs/gateway.md#连接与模型`；`specs/gateway.md#外部项目接入`；`specs/images.md#任务与幂等`；`specs/images.md#存储与删除`；`specs/conversations.md#对话与助手`；`specs/conversations.md#语音合成`；`specs/conversations.md#实时语音` | 待审查 |
