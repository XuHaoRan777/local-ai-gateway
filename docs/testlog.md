# local-ai-gateway 修正记录

修正模式的缓冲（[`AGENTS.md`](../AGENTS.md) 第 3 节）：只存上次"收一下"以来、已归档功能上的改动，一条一行；活动单元的回修记在该单元 `plan.md`「回修」，不在这里。`python scripts/validate_docs.py` 报 `testlog-debt` 时该收了，收尾步骤见 [`howto/fix-promote.md`](howto/fix-promote.md)；历史查 `git log --grep 'Mode: fix'` 和各 spec 的修订记录，不在这里。

每行记录日期、场景、改动、验证、specs、审查。specs 填 `无` 或 `待同步` 加目标和关联来源，多个目标用全角分号分开。示例见 [记录格式](howto/fix-promote.md#记录格式)。审查填 `无` 或 `待审查`（命中硬线）。

| 日期 | 场景 | 改动 | 验证 | specs | 审查 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-23 | 仓库改名 | 项目、OpenAPI 标题、默认请求标识、镜像、导出包与 QA 沿用新名 local-ai-gateway。保留本机 Compose、数据库、卷和网络标识 | `python scripts/gate.py` 六门全过，隔离 QA 82 组，重建后健康检查、原挂载和 OpenAPI 标题通过，旧镜像已清理 | 待同步 `specs/gateway.md#运行边界`；`specs/gateway.md#数据契约归档时再生成` | 无 |
| 2026-12-23 | 工作台标签页 | 标题改为「取景 · Local AI Gateway」，更换图标地址，改用曜黑底薄荷青光圈 | Chrome 检查标题及图标解码、侧栏品牌色，复核 16 和 32 像素渲染，本机部署返回相同 SVG | 待同步 `specs/gateway.md#工作台导航` | 无 |
