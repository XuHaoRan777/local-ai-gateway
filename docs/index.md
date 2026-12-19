# codexu-ai-gateway 文档入口

首次使用从 [项目说明](../README.md) 和 [本机部署](../deploy/deploy.md#本机运行) 开始。其他项目从[外部项目接入指南与统一 TypeScript SDK](integration/README.md)开始。另可查 [厂商与实时协议](multimodal.md)、[HTTP 模板](templates.md)、[Token 用量与调用日志](billing.md) 和 [OpenAPI](../apps/web/public/openapi.json)。

## 开发与验收

| 要做的事 | 入口 |
| --- | --- |
| 确认现有功能与契约 | [正式规格](specs/README.md) |
| 查看当前工作、后续计划和待验收事项 | [Backlog](backlog.md) 与 [未收尾修正](testlog.md) |
| 准备环境、运行检查、复现测试 | [开发环境](context/dev-environment.md) 与 [迁移和验收](acceptance.md) |
| 确认范围和决策 | [产品边界](context/product.md) 与 [架构决策](adr/README.md) |
| 创建工作单元或处理反馈 | [工作协议](../AGENTS.md)、[操作指南](howto/README.md)、[单元模板](work/README.md) |
| 查找已知故障与规避办法 | [已知问题](pitfalls.md) |

文档变更后运行 `python scripts/validate_docs.py`，查看机器门运行状态用 `python scripts/gate.py --status`。
