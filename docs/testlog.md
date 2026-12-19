# codexu-ai-gateway 修正记录

修正模式的缓冲（[`AGENTS.md`](../AGENTS.md) 第 3 节）：只存上次"收一下"以来、已归档功能上的改动，一条一行；活动单元的回修记在该单元 `plan.md`「回修」，不在这里。`python scripts/validate_docs.py` 报 `testlog-debt` 时该收了，收尾步骤见 [`howto/fix-promote.md`](howto/fix-promote.md)；历史查 `git log --grep 'Mode: fix'` 和各 spec 的修订记录，不在这里。

每行记录日期、场景、改动、验证、specs、审查。specs 填 `无` 或 `待同步` 加目标和关联来源，多个目标用全角分号分开。示例见 [记录格式](howto/fix-promote.md#记录格式)。审查填 `无` 或 `待审查`（命中硬线）。

| 日期 | 场景 | 改动 | 验证 | specs | 审查 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-19 | 本机 Docker 交付 | 每轮改动含纯文档均免询问重部署，健康后清理本项目旧镜像 | 文档校验及 workflow、types、lint 通过，重建后 /health 正常，已删除 10 个旧镜像，仅留 latest | 无 | 无 |
| 2026-12-19 | 本机 Docker 交付 | 将上一条的触发条件收窄为影响实际运行的改动，纯文档改动跳过打包、重部署和清理 | 核对项目协议、开发环境和部署说明，本次仅改文档，未操作 Docker | 无 | 无 |
