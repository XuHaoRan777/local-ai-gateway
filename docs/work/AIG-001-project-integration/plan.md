# 外部项目接入指南与统一 TypeScript SDK - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：无，B 验收通过并归档

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 从根目录发现接入指南，按文档完成只读自检，核齐公开 HTTP 和实时协议 | `done` | AC-01 至 AC-03。核对入口相对链接、OpenAPI 路由与示例，对照隔离实例响应、调用账本和模拟厂商请求次数 |
| T02 | 单文件 SDK 提供模型发现、自动选择、统一错误及旧入口兼容 | `done` | AC-04 至 AC-06、AC-11 至 AC-14。四类目录矩阵、默认切换、拒绝路径、旧客户端及工作台下载入口 |
| T03 | 外部调用方通过同一 SDK 生图、编辑、恢复和取图 | `done` | AC-07、AC-08、AC-11、AC-15。取回原图及缩略图，验证部分成功、未知结果、超时恢复、同键复用和跨项目拒绝 |
| T04 | 外部调用方使用同一 SDK 多轮对话、合成和实时语音 | `done` | AC-09 至 AC-11、AC-16 至 AC-20。用独立示例核对文本、音频字节、两轮 PCM 及预算、票据和权限失败，覆盖前三组跨能力路径 |
| T05 | 最终代码审查 | `done` | 按 B 由未参与实现的上下文核对所有 AC、最终差异和机器门证据 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01–T04 | failed | `python scripts/gate.py types lint unit`、`python scripts/gate.py` | `types`，`e3eea6b76ea8397a`、`7e59e139b7f23e96` | 测试回调参数与 PCM 类型不匹配，随后发现 ES2023 无 Promise.withResolvers。改用无参断言和 Node 事件，保留项目编译目标。 |
| T03 | failed | `python scripts/gate.py types lint unit build` | `unit`，`eda87e6f874696e5` | 新增 202 缺任务号与提交超时用例时，模拟函数内部读取框架计数误判首轮，改为在入口显式计数，复验见下。 |
| T01–T04 | passed | `python scripts/gate.py types lint unit build`、`python scripts/gate.py workflow`、`python scripts/gate.py qa` | `eb186ded23616ede`，`.git/workflow/` 六门日志 | 187 项流程测试、22 项单测、类型、静态检查、两端构建、独立 QA。仅使用本轮模拟厂商和 QA PostgreSQL，测试目录、容器、卷、网络和镜像标签已清理。 |
| T01 | passed | 同上 `unit`、`qa` | [路由与样例](../../../tests/unit/openapi.test.ts)、[指南执行器](../../../tests/integration/sdk-guide.ts)、[真实请求](../../../tests/integration/sdk.ts) | AC-01 至 AC-03。两处入口可达，Nest 元数据与健康检查及 10 个 HTTP 接口逐项相符，校验示例、请求边界、成功与错误响应及下载头。自检区分不可达、无令牌、401、同类无候选、歧义和零预算，前后用量与模拟厂商 HTTP、WebSocket 计数一致。 |
| T02 | passed | 同上 `unit`、`qa` | [SDK 单测](../../../tests/unit/gateway.test.ts)、[鉴权](../../../tests/integration/routes.ts)、`.local/reports/project-sdk.png` | AC-04 至 AC-06、AC-11 至 AC-14。项目接入页实测文案和下载，仓库外的 Node 24 调用方只依赖下载文件。旧入口及图像双客户端通过。四类按目录选择，新默认生效，零候选、歧义和冲突无 POST。10 个接口各测四种 401，覆盖能力 403、管理及来源拒绝、停用模型和连接过滤。 |
| T03 | passed | `python scripts/gate.py qa` | [图像](../../../tests/integration/images.ts)、[计费](../../../tests/integration/billing.ts)、[SDK](../../../tests/integration/sdk.ts) | AC-07、AC-08、AC-11、AC-15。顺序引用、三类终态、缺图与结果、原图和 WebP 缩略图取证。丢弃真实 202，切默认后同键同体仅一个任务、一笔 0.5 元预占、一次模拟调用，异体 409。超时保留任务号，跨项目任务、两种取图及引用均 404，用量隔离。 |
| T04 | passed | `python scripts/gate.py qa` | [SDK](../../../tests/integration/sdk.ts)、[握手](../../../tests/integration/sdk-realtime.ts)、[旧接口](../../../tests/integration/modalities.ts) | AC-09 至 AC-11、AC-16 至 AC-20。多轮回复和计量、MP3 和 WAV、两轮 PCM 共 12800 字节、转录和中断。三种 HTTP 调用与实时会话各测零上限、缺价、余额不足、未知费用，无模拟上游计数增长。领票用量不变，三种握手 403 与 SDK 错误和关闭事件、撤权断开及 429 不重发均通过。 |
| T05 | failed | `b5edb7e..1427b1d` | 独立 Subagent 首审 | 核对 AC-01 至 AC-20 及六门证据。AC-04 旧入口意外增加 120 秒超时，AC-07、AC-11 异常成功响应可能抛 TypeError 并丢失任务号。用内存模拟复现，见[已知陷阱](../../pitfalls.md#sdk-兼容入口的超时与任务恢复)。 |
| T05 | failed | `python scripts/gate.py types lint unit build` | `types`，`066723cae1a309fe` | 新测试的深比较将后续数组类型收窄到 undefined，改为比较当时的快照。 |
| T05 | passed | `python scripts/gate.py types lint unit build`、`python scripts/gate.py workflow`、`python scripts/gate.py qa` | `91442b6dceb9903a`，`.git/workflow/` 六门日志 | 首审修复后全量复验，187 项流程测试和 24 项单测。新增断言核对旧入口无额外截止时间、损坏目录不提交、异常任务按 NETWORK 保留请求与恢复信息。隔离 QA 重跑上述行为全部通过，测试栈与外部调用目录已清理。 |
| T05 | passed | `1427b1d..35e7525` | 独立 Subagent 补审 | 首审两项已修复，AC-04、AC-07、AC-11 及新增风险复核通过。内存模拟验证旧入口无附加超时信号、异常目录和查询返回带上下文的 NETWORK，未实际等待 120 秒。核对最终指纹 `91442b6dceb9903a` 和六门证据，无剩余阻塞。 |

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 归档复核 `1427b1d` 和 `35e7525`。按批准目标同步外部接入行为、数据契约及产品边界。无硬线改动、待同步修正或下游活动单元。测试仅用隔离模拟厂商，未部署个人实例或验证真实计费、物理麦克风。
- `createGateway` 默认等待为 120 秒，`generate` 从选模起共用截止时间。调用方需要更长等待时可以指定 `timeoutMs` 或按任务号继续查。旧 `gateway` 保持原生等待方式。SDK 只接受网关支持的本机根地址，禁止 HTTP 重定向。
- Ajv 及其格式扩展沿用锁文件已有版本，仅供仓库测试使用。测试按 Nest 元数据核对公开路径，再用 JSON Schema 校验示例、边界参数和隔离网关实际响应。指南的 TypeScript 代码块按首行文件名拼接，在独立目录检查 Node 类型并直接执行。
- 用户首次提供仓库路径。示例口令为“使用我的 AI 网关（`F:\project\codexu-ai-gateway`）接入生图、对话、语音”。只维护仓库入口，根 README 和 `docs/index.md` 链到唯一的接入指南。现有多模态、费用和图像资料按职责引用，避免复制协议。
- 现有 [gateway.ts](../../../apps/web/public/gateway.ts) 与 [client.ts](../../../apps/web/public/client.ts) 分开承担文本语音和图像。新 SDK 保持单文件可带走，回归原调用方式。服务端仍要求显式别名，SDK 只在新请求省略模型时选择。同一任务恢复沿用原请求与幂等键。
- 原 [OpenAPI](../../../apps/web/public/openapi.json) 描述了 9 个项目 HTTP 接口，[图像控制器](../../../apps/api/src/modules/images/images.controller.ts) 还公开缩略图和下载参数。核对 [Zod 校验](../../../packages/contracts/index.ts)、目录、错误和二进制响应。让测试能发现契约差异，不能只检查文件可下载。
- 开单独立只读复核后明确两项。沿用[预算判断顺序](../../../apps/api/src/modules/billing/billing.ts)，依次检查零上限、缺价格、未知费用和余额不足。区分实时选模或领票失败、握手拒绝和连接后预算事件，握手 403 由[协议用例](../../../tests/integration/modalities.ts)取证，SDK 验证事件。
- 按[验收说明](../../howto/verification.md#复验)复用 [routes](../../../tests/integration/routes.ts)、[images](../../../tests/integration/images.ts)、[modalities](../../../tests/integration/modalities.ts)、[billing](../../../tests/integration/billing.ts) 与独立客户端用例。对照 SDK 与原始 HTTP 的不同失败阶段，补足过期票据、跨项目缩略图、无模型、歧义和不重复提交等缺口。
- QA 中模拟一个仓库外的 Node.js 24 调用方，只给指南示例、公开下载的 SDK、隔离地址和临时项目令牌，验证示例与 SDK 无内部依赖。覆盖权限各异的令牌、目录动态变化和自检零调用。核对工作台实际下载链接和文字。验证后清理本轮产物与测试数据。
- 按[开发环境](../../context/dev-environment.md#验证命令)通过 `python scripts/gate.py` 取得全量结果，按[最终审查](../../howto/final-review.md)和[归档指南](../../howto/archive.md)完成 B 验收。不得连接个人工作台或真实厂商。
