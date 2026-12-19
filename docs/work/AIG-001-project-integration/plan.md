# 外部项目接入指南与统一 TypeScript SDK - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`approved`
- 归档状态：`active`
- 当前任务：无
- 阻塞：无
- 下一步：新会话从 T01 开始，完成接入指南、只读自检和公开接口契约核对

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 从根目录发现接入指南，按文档完成只读自检，核齐公开 HTTP 和实时协议 | `pending` | AC-01 至 AC-03。核对入口相对链接、OpenAPI 路由与示例，对照隔离实例响应、调用账本和模拟厂商请求次数 |
| T02 | 单文件 SDK 提供模型发现、自动选择、统一错误及旧入口兼容 | `pending` | AC-04 至 AC-06、AC-11 至 AC-14。四类目录矩阵、默认切换、拒绝路径、旧客户端及工作台下载入口 |
| T03 | 外部调用方通过同一 SDK 生图、编辑、恢复和取图 | `pending` | AC-07、AC-08、AC-11、AC-15。取回原图及缩略图，验证部分成功、未知结果、超时恢复、同键复用和跨项目拒绝 |
| T04 | 外部调用方使用同一 SDK 多轮对话、合成和实时语音 | `pending` | AC-09 至 AC-11、AC-16 至 AC-20。用独立示例核对文本、音频字节、两轮 PCM 及预算、票据和权限失败，覆盖前三组跨能力路径 |
| T05 | 最终代码审查 | `pending` | 按 B 由未参与实现的上下文核对所有 AC、最终差异和机器门证据 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 用户首次提供仓库路径。示例口令为“使用我的 AI 网关（`F:\project\codexu-ai-gateway`）接入生图、对话、语音”。只维护仓库入口，根 README 和 `docs/index.md` 链到唯一的接入指南。现有多模态、费用和图像资料按职责引用，避免复制协议。
- 现有 [gateway.ts](../../../apps/web/public/gateway.ts) 与 [client.ts](../../../apps/web/public/client.ts) 分开承担文本语音和图像。新 SDK 保持单文件可带走，回归原调用方式。服务端仍要求显式别名，SDK 只在新请求省略模型时选择。同一任务恢复沿用原请求与幂等键。
- 原 [OpenAPI](../../../apps/web/public/openapi.json) 描述了 9 个项目 HTTP 接口，[图像控制器](../../../apps/api/src/modules/images/images.controller.ts) 还公开缩略图和下载参数。核对 [Zod 校验](../../../packages/contracts/index.ts)、目录、错误和二进制响应。让测试能发现契约差异，不能只检查文件可下载。
- 开单独立只读复核后明确两项。沿用[预算判断顺序](../../../apps/api/src/modules/billing/billing.ts)，依次检查零上限、缺价格、未知费用和余额不足。区分实时选模或领票失败、握手拒绝和连接后预算事件，握手 403 由[协议用例](../../../tests/integration/modalities.ts)取证，SDK 验证事件。
- 按[验收说明](../../acceptance.md#复验)复用 [routes](../../../tests/integration/routes.ts)、[images](../../../tests/integration/images.ts)、[modalities](../../../tests/integration/modalities.ts)、[billing](../../../tests/integration/billing.ts) 与独立客户端用例。对照 SDK 与原始 HTTP 的不同失败阶段，补足过期票据、跨项目缩略图、无模型、歧义和不重复提交等缺口。
- QA 中模拟一个仓库外的 Node.js 24 调用方，只给指南示例、公开下载的 SDK、隔离地址和临时项目令牌，验证示例与 SDK 无内部依赖。覆盖权限各异的令牌、目录动态变化和自检零调用。核对工作台实际下载链接和文字。验证后清理本轮产物与测试数据。
- 按[开发环境](../../context/dev-environment.md#验证命令)通过 `python scripts/gate.py` 取得全量结果，按[最终审查](../../howto/final-review.md)和[归档指南](../../howto/archive.md)完成 B 验收。不得连接个人工作台或真实厂商。
