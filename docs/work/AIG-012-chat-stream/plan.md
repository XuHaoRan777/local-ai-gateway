# 流式读取公共文本并识别取消与未完成响应 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`in_progress`
- 归档状态：`active`
- 当前任务：T02
- 阻塞：无
- 下一步：核对隔离 QA 的逐请求计量、断开、验证与 SDK 消费，完成交接后自动启动 AIG-013 同场验收。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 选择文本流并在生成中读到中文 | `done` | AC-01 至 04、08，双协议分片、终态和错误测试 |
| T02 | 断开即停，逐请求核对用量与独立验证 | `in_progress` | AC-02 至 08、10 至 14，隔离 QA 验取消竞态、组合拒绝、越权、脱敏和配置失效 |
| T03 | 用直连与 SDK 跑通示例并交付契约 | `in_progress` | AC-01 至 09，类型、OpenAPI、提前退出、真实条件及回归 |
| T04 | 最终代码审查 | `in_progress` | 按[审查范围](../../howto/final-review.md)独立审查目录硬线路径及失败路径实现与测试 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 | passed | `python scripts/gate.py types lint unit` | [协议测试](../../../tests/unit/chat-stream.test.ts) | 两种协议的逐字节 UTF-8、首段空白、完成判据、伪造候选、超限及异常用例通过。新增 SDK 测试另见 T03。 |
| T03 | failed | `python scripts/gate.py unit` | [SDK 测试](../../../tests/unit/sdk.test.ts) | EOF 异常实际同时有 HTTP 200 和响应头 ID，深比较预期漏列 status，补齐后重验。 |
| T02 | failed | `python scripts/gate.py types` | [隔离回归](../../../tests/integration/chat-stream.ts) | 首段断言后数组类型被收窄成只有增量，显式声明事件联合后重验。 |
| T03 | passed | `python scripts/gate.py` | `583d8f33337c7706` | workflow、types、lint、unit、build 通过。复验 SDK 的变量误用、EOF、非法事件、错误终态两个 ID 和已知用量，仓库外严格编译通过。QA 单列。 |
| T04 | failed | `git diff 717390e..986877a` | [审查范围](../../howto/final-review.md) | 独立 Subagent 复现三项问题。Responses 中间完成事件可能与最终快照冲突，SDK 重名键可掩盖错误，CRLF 归一化低估事件字节数。补反例后复核。 |
| T04 | failed | `git diff 986877a..c9b5c4f` | [协议测试](../../../tests/unit/chat-stream.test.ts) | 独立 Subagent 补审。原三例已修正，发现结束 CRLF 超限 1 字节时正文提前交付，以及推理项标 incomplete 与最终明确 length 一致时误拒。按临界前瞻与最终快照核对修正。 |

## 交接

- 和讨论时不一样的：
- 需要你测的：

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 复用现有受理事务、连接并发与受理顺序。上游生成结束后仍读到 HTTP 正常收尾，避免部分传输冒充完成。有效 stop 和 length 都交付终态，后者仅验证失败。首段后错误可写才发一个错误事件。原有工作台和整段路径不使用流式取消。

- TXT-03 外呼额度（2026-12-21）已用 0 次，剩余 50 次。先隔离 QA，再按项目协议第 14 节核余量、限次并逐批记账，失败、取消、重连和结果不明均计。仅用已配置厂商、非敏感合成样本。
- 开单时本机公共目录 chat 可调用，上批记录为第三方 Chat Completions。依据[型号表](https://developers.openai.com/api/docs/models/gpt-6.3-astra)核对精确 ID 和协议。已有中转的地区、实际参数支持、[数据留存](https://developers.openai.com/api/docs/guides/your-data)、费用与取消结算不能由官方直连资料推定。只发到原默认目标，真实条件不足写明受阻，不用模拟冒充实测。
- 现有 SDK chat 和工作台共用部分校验，保持非流式类型和旧入口不变。[Chat 流用量](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)与[Responses 事件](https://developers.openai.com/api/docs/guides/streaming-responses)分别适配。不能把上游 finish_reason 当作已收到全部用量。现有多模态视图有 16 组上限，新视图隔离扩展。
- 按[同场验收](../../howto/relay.md#同场验收)写两行交接、登记 Backlog、提交并确认干净。跑文档校验 --impact AIG-012 和 --downstream AIG-012，复核下游契约与未 Promote 差异。仅此时在同项目主目录新开会话发送「执行 AIG-013，同场验收，按 docs/howto/relay.md「同场验收」。」确认接手后移交两单。批尾由后者分别归档，全部过门后自动编排下一批。
- 独立复核后明确 SDK 串用拦截、流内错误用量与同批目录增量。[图文回归](../../../tests/integration/vision.ts)原有图片加 stream:true 的 400 不变。公共纯文本改为可用，工作台仍拒绝，拆开[原共用反例](../../../tests/unit/openapi.test.ts)。
- 交接前核对完整机器门证据（python scripts/gate.py types lint unit build qa，复核 workflow），记录隔离数据清理、行为测试与真实样本条件。运行改动按[本机重部署](../../../deploy/deploy.md#本机重部署)验证健康并清理本项目旧镜像。逐项登记人工待验，不提前通过。
