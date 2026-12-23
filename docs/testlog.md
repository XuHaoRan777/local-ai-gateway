# local-ai-gateway 修正记录

修正模式的缓冲（[`AGENTS.md`](../AGENTS.md) 第 3 节）：只存上次"收一下"以来、已归档功能上的改动，一条一行；活动单元的回修记在该单元 `plan.md`「回修」，不在这里。`python scripts/validate_docs.py` 报 `testlog-debt` 时该收了，收尾步骤见 [`howto/fix-promote.md`](howto/fix-promote.md)；历史查 `git log --grep 'Mode: fix'` 和各 spec 的修订记录，不在这里。

每行记录日期、场景、改动、验证、specs、审查。specs 填 `无` 或 `待同步` 加目标和关联来源，多个目标用全角分号分开。示例见 [记录格式](howto/fix-promote.md#记录格式)。审查填 `无` 或 `待审查`（命中硬线）。

| 日期 | 场景 | 改动 | 验证 | specs | 审查 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-23 | 统一产品名称 | 工作台侧栏、抽屉、浏览器标题、OpenAPI 与 README 统一使用 Local AI Gateway，保留光圈，更新两张截图 | `python scripts/gate.py types lint unit build qa` 前四门通过，隔离端口连接超时后 `python scripts/gate.py qa` 重跑 82 组通过。Chrome 核对侧栏两行、抽屉单行及光圈显示 | 待同步 `specs/gateway.md#工作台导航` ← `context/product.md#产品边界`；`specs/gateway.md#数据契约归档时再生成` | 无 |
