# codexu-ai-gateway 文档入口

首次使用请先看[项目说明](../README.md)和[本机部署](../deploy/deploy.md#本机运行)。已有网关的本机脚本或后端可直接查看[HTTP 请求示例](integration/README.md)。

## 使用工作台与接入 API

| 要做的事 | 入口 |
| --- | --- |
| 添加模型、选择厂商预设和音色 | [接入厂商](howto/providers.md) · [千问语音](howto/providers.md#阿里云百炼) |
| 配置生图、导入旧模板或设置轮询 | [生图 HTTP 模板](howto/image-templates.md) |
| 查调用日志、解读用量或升级旧脚本 | [Token 用量与调用日志](howto/usage.md) |
| 从本机发起请求、查询结果或处理错误 | [本机 HTTP 接口](integration/README.md) · [OpenAPI](../apps/web/public/openapi.json) |
| 建立实时语音连接 | [领取票据](integration/README.md#实时语音) · [WebSocket 帧约定](integration/realtime.md#websocket-帧约定) |

## 开发与验收

| 要做的事 | 入口 |
| --- | --- |
| 确认现有功能与契约 | [正式规格](specs/README.md)和[待同步修正](testlog.md) |
| 查看当前工作、后续计划和待验收事项 | [Backlog](backlog.md) |
| 准备环境、运行检查、复现测试 | [开发环境](context/dev-environment.md) · [回归与复验](howto/verification.md) |
| 查旧项目迁移范围和历史验收结果 | [迁移与验收记录](context/migration.md) |
| 确认产品边界与决策依据 | [产品边界](context/product.md) · [架构决策](adr/README.md) |
| 创建工作单元或处理反馈 | [工作协议](../AGENTS.md) · [操作指南](howto/README.md) · [单元模板](work/README.md) |
| 查找已知故障与规避办法 | [已知问题](pitfalls.md) |

## 文档归属

根目录保留本索引、`backlog.md`、`testlog.md` 和 `pitfalls.md`。业务规则在 `specs/` 维护，操作步骤放 `howto/`，外部调用示例与协议放 `integration/`。背景与约束放 `context/`，决策依据放 `adr/`，单元材料放 `work/`。其他文档通过链接引用对应小节。

文档变更后运行 `python scripts/validate_docs.py`，查看机器门运行状态用 `python scripts/gate.py --status`。
