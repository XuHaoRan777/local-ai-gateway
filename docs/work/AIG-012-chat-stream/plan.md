# 流式读取公共文本并识别取消与未完成响应 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：本单已验收，继续归档同场的 AIG-013。
- 已交付：公共文本流、取消与计量、独立验证、直连和 SDK。提交 `986877a`、`c9b5c4f`、`9416dc5`、`b83d1b3`。无待同步回修，[六个 Promote 目标](spec.md#涉及的当前事实)已同步。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 选择文本流并在生成中读到中文 | `done` | AC-01 至 04、08，双协议分片、终态和错误测试 |
| T02 | 断开即停，逐请求核对用量与独立验证 | `done` | AC-02 至 08、10 至 14，隔离 QA 验取消竞态、组合拒绝、越权、脱敏和配置失效 |
| T03 | 用直连与 SDK 跑通示例并交付契约 | `done` | AC-01 至 09，类型、OpenAPI、提前退出、真实条件及回归 |
| T04 | 最终代码审查 | `done` | 按[审查范围](../../howto/final-review.md)独立审查目录硬线路径及失败路径实现与测试 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 | passed | `python scripts/gate.py types lint unit` | [协议测试](../../../tests/unit/chat-stream.test.ts) | 两种协议的逐字节 UTF-8、首段空白、完成判据、伪造候选、超限及异常用例通过。新增 SDK 测试另见 T03。 |
| T03 | failed | `python scripts/gate.py unit` | [SDK 测试](../../../tests/unit/sdk.test.ts) | EOF 异常实际同时有 HTTP 200 和响应头 ID，深比较预期漏列 status，补齐后重验。 |
| T02 | failed | `python scripts/gate.py types` | [隔离回归](../../../tests/integration/chat-stream.ts) | 首段断言后数组类型被收窄成只有增量，显式声明事件联合后重验。 |
| T03 | passed | `python scripts/gate.py` | `583d8f33337c7706` | workflow、types、lint、unit、build 通过。复验 SDK 的变量误用、EOF、非法事件、错误终态两个 ID 和已知用量，仓库外严格编译通过。QA 单列。 |
| T02 | passed | `python scripts/gate.py qa` | `5641e68d2dca7e70` | QA 715c78ee189d 通过。事务锁内配置及仅凭据变更均 409、零外发。受理前断开回滚，受理后等待首段、停读、已知用量、迭代退出及超时均只结算一次。测试栈与卷、镜像清理完毕。 |
| T03 | passed | `deploy/package.ps1 gateway`、Compose 重建、/health | `9416dc5` | 旧 ffabee6bc928 已清理，f17831d1b55f 健康，仍仅 127.0.0.1:8787。 |
| T03 | passed | SDK chatStream、`node examples/sdk.ts http://127.0.0.1:8787 text-cancel` | `46b3d2fa`、`5f8ac4b5` | 第一批限 3 次。合成中文 78 段，首段 5463 ms，5711 ms stop，输出 104、总 3602。首段退出按 ID 核到 CANCELLED，未知用量留空。 |
| T03 | failed | `node examples/direct.ts http://127.0.0.1:8787 text-length` | `a9201ac2` | 第一批第 2 个样本。上游持续输出明显超过 64 Token，30 秒客户端取消，核到 CANCELLED，无用量。三次共用 3/50。 |
| T04 | failed | `git diff 717390e..986877a` | [审查范围](../../howto/final-review.md) | 独立 Subagent 复现三项问题。Responses 中间完成事件可能与最终快照冲突，SDK 重名键可掩盖错误，CRLF 归一化低估事件字节数。补反例后复核。 |
| T04 | failed | `git diff 986877a..c9b5c4f` | [协议测试](../../../tests/unit/chat-stream.test.ts) | 独立 Subagent 补审。原三例已修正，发现结束 CRLF 超限 1 字节时正文提前交付，以及推理项标 incomplete 与最终明确 length 一致时误拒。按临界前瞻与最终快照核对修正。 |
| T02 | passed | `python scripts/gate.py` | [隔离回归](../../../tests/integration/chat-stream.ts) | 先行全量 6 门通过，QA 项目 e74c33c65730 清除容器、网络、卷和镜像。审查修复与新增受理竞态用例另以最终版本跑 QA，不沿用本次 QA。 |
| T03 | passed | `python scripts/gate.py types lint unit build` | `5641e68d2dca7e70` | 93 项单测全过。两协议分片与完成判据、SDK 终态覆盖及仓库外编译、OpenAPI 对照通过。 |
| T04 | passed | `git diff c9b5c4f..9416dc5` | [协议测试](../../../tests/unit/chat-stream.test.ts) | 独立 Subagent 再补审通过。逐字节复验恰好 4 MiB 与超限 1、2 字节，超限零写入。推理完成状态与 ID 冲突均拒绝，仅一致的明确输出上限可截断。 |
| T03 | passed | `python scripts/gate.py types lint unit build qa` | `d1f1b8271aeec438` | b83d1b3 的 93 项单测及其余四门通过。隔离 QA b3b25a8cd790 核对实际出站字段、双协议 length、直连及 SDK，容器、网络、卷、镜像已清。同指纹补跑 `python scripts/gate.py workflow` 通过，六门齐全。 |
| T03 | passed | `deploy/package.ps1 gateway`、Compose 重建、/health | `b83d1b3` | 重新打包，dd1a48014a0c 健康，仍仅 127.0.0.1:8787，chat_stream 可调用，旧 f17831d1b55f 已清理。 |
| T03 | passed | `node examples/sdk.ts http://127.0.0.1:8787 text-stream`、`text-cancel` | `11761c6b`、`7a7116b9` | 第二批 3 次中的 2 次。中文 stop，输入 3498、输出 106、总 3604，首段退出 CANCELLED，未知用量为空。均按请求 ID 核账。 |
| T03 | blocked | `node examples/direct.ts http://127.0.0.1:8787 text-length` | `4e46288c` | 第二批另 1 次。上限 64，计数完整到 150，stop，核账输入 9148、输出 303、总 9451。当前中转未按上限截断，真实 length 未观察到。真实 Responses 未测，双协议截断证据仅来自隔离测试。 |
| T03 | passed | 人工验收 | [文本流](../../integration/sdk.md#文本流) | 2026-12-21 用户确认「012、013 都通过，继续下一批。」 |
| T04 | passed | `git diff 9416dc5..b83d1b3` | [隔离回归](../../../tests/integration/chat-stream.ts) | 独立 Subagent 补审通过。内存复验仅 Chat Completions 流改用 max_completion_tokens，Responses 仍用 max_output_tokens，整段及省略上限不变。示例一致，出站字段及互斥测试齐全。 |

## 交接

- 和讨论时不一样的：默认中转在上限 64 时返回了 303 个输出 Token 和 `stop`。两协议的 `length` 已在隔离 QA 验证，真实截断仍未观察到。
- 需要你测的：按[文本流示例](../../integration/sdk.md#文本流)看真实默认模型中文是否逐段出现、首段退出是否停止，核对截断提示（仅 `length` 算截断，当前中转可能返回 `stop`，无需反复重试）。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 交接后无回修、待同步修正或未清理的 QA 资源。沿用最终代码指纹 `192004d90f991228` 的六门通过结果。复核 AIG-013 的八处依赖。对话视图按操作名消费，工具增量不影响流式的条件、取消与验证。真实中转未复现 length 的限制保留。

- 首批实测后核对 [Chat Completions 文档](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)，流式请求改用 max_completion_tokens 表达上限，Responses 保持 max_output_tokens。公共输入名和既有整段路径不变。不自动降级或重发。示例改用较短的计数任务，减少中转忽略上限时的额外输出。重新过门和部署后第二批最多 3 次，先检查上限。
- 复用现有受理事务、连接并发与受理顺序。上游生成结束后仍读到 HTTP 正常收尾，避免部分传输冒充完成。有效 stop 和 length 都交付终态，后者仅验证失败。首段后错误可写才发一个错误事件。原有工作台和整段路径不使用流式取消。

- TXT-03 外呼额度（2026-12-21）第一批 3 次，第二批 3 次，累计已用 6 次，剩余 44 次。先隔离 QA，再按项目协议第 14 节核余量、限次并逐批记账，失败、取消、重连和结果不明均计。仅用已配置厂商、非敏感合成样本。
- 开单时本机公共目录 chat 可调用，上批记录为第三方 Chat Completions。依据[型号表](https://developers.openai.com/api/docs/models/gpt-6.3-astra)核对精确 ID 和协议。已有中转的地区、实际参数支持、[数据留存](https://developers.openai.com/api/docs/guides/your-data)、费用与取消结算不能由官方直连资料推定。只发到原默认目标，真实条件不足写明受阻，不用模拟冒充实测。
- 现有 SDK chat 和工作台共用部分校验，保持非流式类型和旧入口不变。[Chat 流用量](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)与[Responses 事件](https://developers.openai.com/api/docs/guides/streaming-responses)分别适配。不能把上游 finish_reason 当作已收到全部用量。现有多模态视图有 16 组上限，新视图隔离扩展。
- 已复核 AIG-013 消费路径和现行差异。conversation 视图 9 项、最多 17 组，chat_stream 条件为空、不含工具，旧 8 项及 Operation 不变。SDK chat 和 chatStream 拒绝工具字段。下游可按批准范围追加 chat_tools 至 10 项、18 组。共享小节仅按各单确认范围 Promote。
- 按[同场验收](../../howto/relay.md#同场验收)写两行交接、登记 Backlog、提交并确认干净。跑文档校验 --impact AIG-012 和 --downstream AIG-012，复核下游契约与未 Promote 差异。仅此时在同项目主目录新开会话发送「执行 AIG-013，同场验收，按 docs/howto/relay.md「同场验收」。」确认接手后移交两单。批尾由后者分别归档，全部过门后自动编排下一批。
- 独立复核后明确 SDK 串用拦截、流内错误用量与同批目录增量。[图文回归](../../../tests/integration/vision.ts)原有图片加 stream:true 的 400 不变。公共纯文本改为可用，工作台仍拒绝，拆开[原共用反例](../../../tests/unit/openapi.test.ts)。
- 交接前核对完整机器门证据（python scripts/gate.py types lint unit build qa，复核 workflow），记录隔离数据清理、行为测试与真实样本条件。运行改动按[本机重部署](../../../deploy/deploy.md#本机重部署)验证健康并清理本项目旧镜像。逐项登记人工待验，不提前通过。
