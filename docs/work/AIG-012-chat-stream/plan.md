# 流式读取公共文本并识别取消与未完成响应 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`approved`
- 归档状态：`active`
- 当前任务：无
- 阻塞：无
- 下一步：先执行 T01，完成交接后自动启动 AIG-013 同场验收。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 选择文本流并在生成中读到中文 | `pending` | AC-01 至 04、08，双协议分片、终态和错误测试 |
| T02 | 断开即停，逐请求核对用量与独立验证 | `pending` | AC-02 至 08、10 至 14，隔离 QA 验取消竞态、组合拒绝、越权、脱敏和配置失效 |
| T03 | 用直连与 SDK 跑通示例并交付契约 | `pending` | AC-01 至 09，类型、OpenAPI、提前退出、真实条件及回归 |
| T04 | 最终代码审查 | `pending` | 按[审查范围](../../howto/final-review.md)独立审查目录硬线路径及失败路径实现与测试 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |

## 交接

- 和讨论时不一样的：
- 需要你测的：

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- TXT-03 外呼额度（2026-12-21）已用 0 次，剩余 50 次。先隔离 QA，再按项目协议第 14 节核余量、限次并逐批记账，失败、取消、重连和结果不明均计。仅用已配置厂商、非敏感合成样本。
- 开单时本机公共目录 chat 可调用，上批记录为第三方 Chat Completions。依据[型号表](https://developers.openai.com/api/docs/models/gpt-6.3-astra)核对精确 ID 和协议。已有中转的地区、实际参数支持、[数据留存](https://developers.openai.com/api/docs/guides/your-data)、费用与取消结算不能由官方直连资料推定。只发到原默认目标，真实条件不足写明受阻，不用模拟冒充实测。
- 现有 SDK chat 和工作台共用部分校验，保持非流式类型和旧入口不变。[Chat 流用量](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)与[Responses 事件](https://developers.openai.com/api/docs/guides/streaming-responses)分别适配。不能把上游 finish_reason 当作已收到全部用量。现有多模态视图有 16 组上限，新视图隔离扩展。
- 按[同场验收](../../howto/relay.md#同场验收)写两行交接、登记 Backlog、提交并确认干净。跑文档校验 --impact AIG-012 和 --downstream AIG-012，复核下游契约与未 Promote 差异。仅此时在同项目主目录新开会话发送「执行 AIG-013，同场验收，按 docs/howto/relay.md「同场验收」。」确认接手后移交两单。批尾由后者分别归档，全部过门后自动编排下一批。
- 独立复核后明确 SDK 串用拦截、流内错误用量与同批目录增量。[图文回归](../../../tests/integration/vision.ts)原有图片加 stream:true 的 400 不变。公共纯文本改为可用，工作台仍拒绝，拆开[原共用反例](../../../tests/unit/openapi.test.ts)。
- 交接前核对完整机器门证据（python scripts/gate.py types lint unit build qa，复核 workflow），记录隔离数据清理、行为测试与真实样本条件。运行改动按[本机重部署](../../../deploy/deploy.md#本机重部署)验证健康并清理本项目旧镜像。逐项登记人工待验，不提前通过。
