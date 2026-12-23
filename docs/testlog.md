# local-ai-gateway 修正记录

修正模式的缓冲（[`AGENTS.md`](../AGENTS.md) 第 3 节）：只存上次"收一下"以来、已归档功能上的改动，一条一行；活动单元的回修记在该单元 `plan.md`「回修」，不在这里。`python scripts/validate_docs.py` 报 `testlog-debt` 时该收了，收尾步骤见 [`howto/fix-promote.md`](howto/fix-promote.md)；历史查 `git log --grep 'Mode: fix'` 和各 spec 的修订记录，不在这里。

每行记录日期、场景、改动、验证、specs、审查。specs 填 `无` 或 `待同步` 加目标和关联来源，多个目标用全角分号分开。示例见 [记录格式](howto/fix-promote.md#记录格式)。审查填 `无` 或 `待审查`（命中硬线）。

| 日期 | 场景 | 改动 | 验证 | specs | 审查 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-23 | 部署改名 | Compose 项目、容器、网络与卷前缀统一为 `local-ai-gateway`，同步备份检查和切换说明，保留原数据库名 | 三种 Compose 配置解析通过，备份与恢复模拟 4 条成功、12 条拒绝路径通过。本机无网关容器且缺少部署配置，未重部署或迁移旧卷 | 待同步 `specs/gateway.md#运行边界` | 无 |
| 2026-12-23 | 首次部署说明 | 用户确认本机尚未启动，删除部署指南、README 和 Compose 注释中关于改名迁移的提示 | 文档校验和差异检查通过，Compose 配置内容未变 | 无 | 无 |
| 2026-12-23 | 本机专用库 | 部署模板、连接示例和开发环境说明使用 `local_ai_gateway`，数据库由用户更名 | 文档校验、示例配置直连解析与镜像打包通过，首次启动需本机填写 PGUSER、PGPASSWORD | 无 | 无 |
