# 按请求追踪调用失败和重复计费风险

> ID：`AIG-022`
>
> 状态：`approved`

## 目标

交付[多模态规划第五阶段](../../context/multimodal.md#第五阶段--多项目与音色扩展)顺序 22（SYS-04）。调用方能区分失败环节、厂商是否可能已经受理，以及重新提交的风险。已受理调用可按同一请求 ID 在工作台核对，包括断流、异步失败和重启中断。

## 非目标

- 不新增按 ID 公开查询日志的入口，不为预检失败建调用记录，不记录请求或结果原文。不扩展访问范围、内容留存、厂商或部署。
- 不改变选模、验证样本、成功判据、幂等、票据和计量规则。不做项目管理、限额、金额结算、实际扣费判定、自动重试或另建追踪系统。预览、测连通和文档抓取不作为模型推理计量。

## 验收标准

- AC-01（`用户要求`）：保留既有 HTTP 状态码、`code`、安全的 `message`、`retryable` 与 `requestId`。网关 HTTP API 的 `X-Request-Id` 仍由网关逐次生成，HTTP 错误体 ID 与之相同。能按 ID 区分输入校验、选模、厂商调用和结果处理失败。旧请求、成功体、错误体、目录和默认事件继续通过原契约。
- AC-02（`AI 定`）：对非法输入或 Schema、缺默认或停用、能力或格式组合不支持、配置变更、并发不足分别验证。按实际失败位置区分校验与选模，外发前拒绝为确定未发出，无重复计费风险，未受理不计量、不改验证。能区分同为 `FORMAT` 的本机预检与收到结果后终验失败。
- AC-03（`用户要求`）：明确拒绝、外发后超时或中断、收到成品后解析或终验失败可区分。只在能证明未向推理服务发送时标无重复计费风险。没有结果、缺 Token、取消或收到 408、5xx 均不能证明未受理。重试提示与可能重复计费分开，结果不明不自动重发、不换模，恢复查询与发起新调用分开。
- AC-04（`AI 定`）：普通文本、图文、结构化输出、工具对话、助手、目标定位、整段合成含对齐、同步转写含增强及工作台共用路径，逐类核对成功与代表性失败。受理记录、HTTP 诊断与实际外发一致。已有模型结果后，下载、解码、标注或本地保存再失败仍保留已收结果的证据。
- AC-05（`用户要求`）：文本流与音频流首包前返回 HTTP 错误，开始输出后按原请求 ID 核对终态、超时、取消与断流。SSE 可写时保留错误终态和已知用量，失联或二进制流不得追加错误正文。无终态按未完成处理，已受理的失败可从调用记录追踪。正常结束和已有的长度截断语义不变。
- AC-06（`用户要求`）：两种生图提交、同键同体恢复、普通及输出视图查询能由任务号关联首次请求。并发重放或更换默认后恢复不重提，同键异体仍冲突。区分发出前失败、明确拒绝、提交结果未知、轮询失败和结果处理失败。提交和轮询同遇 503 时能由查询和日志区分，查询被拒不能推断原提交被拒。部分交付保留合格图与缺图提示。重启后有上游任务号只恢复查询，未知提交仍待核实，均不多记调用。
- AC-07（`AI 定`）：长录音提交、重放、查询和取消保留原受理 ID 与各次 HTTP ID。区分排队取消未发、发送后取消可能受理及收到结果后失败。终态查询可核对原诊断，重放、迟到响应及重复取消不产生新计量。过期或重启后查无任务只描述本次查询，不能据此判断原请求未发或可免费重传。
- AC-08（`AI 定`）：实时对话含分轮转录与独立实时识别沿用领票 ID 关联会话错误及调用日志。分开验证仅领票、升级前拒绝、升级后连接厂商前失败、上游连接异常、轮中错误、超时和断连。领票与受理前失败不记调用，受理后仍按会话结算一次，打断、迟到帧及重新领票不串记录。
- AC-09（`AI 定`）：在既有「用量 → 调用日志」用请求、调用或图像任务 ID 查询同一记录，详情可见失败阶段、上游进度、能否重试与重复计费风险。旧记录无依据时不补造结论。重启中断按未知风险处理。保留原月份、来源范围、状态、有效 Token、零值与缺失值，`/v1/usage` 的响应不变。
- AC-10（`AI 定`）：HTTP 直连与同版本 SDK 均能取得实际返回的诊断、当前与原请求 ID。显式选择扩展错误事件时可在文本流和实时错误帧读取相同诊断，默认帧不变。验证重复或非法的选择头、缺失或畸形诊断与重复字段。无可用响应或事件时保留已知 ID，不伪造阶段、成功或零风险。OpenAPI、接入说明、帧约定与可运行示例一致。
- AC-11（`用户要求`）：错误、诊断、日志、调用记录与示例的排障输出不泄露密钥、票据、任务凭据、指向具体配置的目标标识、签名地址、厂商错误原文、提示词、工具参数、媒体或转写原文。用含标记的模拟输入、错误体和异常字段名检查，不回传任意原始异常。诊断标记不传给厂商。
- AC-12（`AI 定`）：非法 Host、异源 Origin、跨站标记、业务 Authorization、缺工作台所需头分别仍拒绝。自报请求 ID 或诊断头不能替换服务端证据，拒绝时不泄露原调用、配置或记录，不外发。
- AC-13（`AI 定`）：跨空间查询图像任务和输出报告、读取或引用不可见素材分别仍拒绝，不能得到原请求 ID 或原任务诊断。同键跨空间互不影响。工作台来源历史不带出其他空间或其他来源的日志，公共用量不含明细。
- AC-14（`AI 定`）：长录音缺失、重复、非法凭据以及用请求 ID 代替凭据时仍拒绝。无关有效格式凭据查取和取消均与已过期一致，不返回原诊断，不影响原任务。同凭据异体仍冲突。
- AC-15（`AI 定`）：实时握手的无效、过期、已用、跨路径票据、错误来源及携带业务认证头分别仍拒绝，不泄露领票 ID 和会话状态。无效工作台目标和已失效配置不能借诊断选项绕过原复核、发起模型请求。

## 验收方式

`B Agent 验收`

目标为可自动断言的错误契约和调用记录关联。沿用已有详情和隔离浏览器回归，不新增人工判断的业务流程。用仓库行为测试逐项核对失败与越权、模拟厂商收包、计量和实际渲染。无需真实计费或厂商质量判断。全量机器门及独立审查后归档。

## 结构与契约

- 共享 `CallDiagnostic` 的 `stage` 取 `validation`（输入校验）、`selection`（选模和组合复核）、`upstream`（厂商请求或传输）、`polling`（图像任务轮询）、`result`（解析、终验或交付）或 `gateway`（网关自身）。`upstreamState` 取 `not_sent`（确定未发）、`possible`（可能受理）、`rejected`（原请求明确被拒）或 `received`（收到完整结果，即使终验不合格）。仅有任务号、片段或证据不足按 `possible`。轮询和下载失败不能覆盖原推理进度。AC-01 至 AC-09。
- `CallDiagnostic` 另含布尔值 `retryable` 和 `duplicateChargeRisk`。前者指能否直接重试同一请求，HTTP 和 SSE 沿用原值，任务异常终态、会话错误和结果不明时为 false。实时 `BUSY` 可稍后重新领票，原票不可重用。后者仅在 `not_sent` 时为 false，明确拒绝仍保守提示核对费用，不声称已扣款。AC-02、AC-03、AC-05 至 AC-09。
- 公共与工作台模型调用 POST（含助手、试转写、领票、任务提交）的 HTTP 错误响应头 `X-Failure-Stage`、`X-Upstream-State`、`X-Retryable`、`X-Duplicate-Charge-Risk` 传递上述诊断，布尔值用 `true` 或 `false`。单任务 GET 成功取回失败、待核实、取消或部分交付时，有诊断则用同组头描述原任务。查询或取消本身失败时只给本次错误，不附原任务信息或风险结论。AC-01 至 AC-07、AC-10、AC-12 至 AC-14。
- 生图提交、幂等恢复与单任务查询有归属匹配的调用时返回 `X-Original-Request-Id`。长录音沿用响应体的原始 `requestId`。成功受理、重放或取消只返回原有摘要，原任务诊断统一凭原键 GET 取得。提交冲突不得带出原任务 ID 或原诊断。AC-06、AC-07、AC-10、AC-13、AC-14。
- 仅公共 `POST /v1/chat/completions` 的 `stream: true` 及两种公共实时领票 POST 读取单个 `X-Error-Details: 1`，非法或重复值返回 400，不外发、不签发票据。只在选中的 SSE 或 WebSocket 的 `error` 事件增加 `diagnostic`，实时选择绑定票据，握手不能覆盖。未选择时保留原字段集。无错误帧的中断依靠已知请求 ID 与调用记录核对。AC-05、AC-08、AC-10、AC-11、AC-15。
- SDK 文本流及领票选项增 `errorDetails?: boolean`，默认关闭。响应元数据与 `GatewayError.details` 按可得性增 `diagnostic?`、`originalRequestId?`，保留 `xRequestId` 和 `requestId` 各自含义。缺失或非法的扩展不能被解释为可安全重试。AC-01、AC-05 至 AC-08、AC-10。
- 前向迁移 `005` 仅给 `calls` 增可空 `diagnostic jsonb`，与原调用终态一同保存上述白名单字段，不回填旧数据。工作台 `GET /studio/billing` 的 `logs[]` 与共享 `Call` 增可空 `diagnostic`。无新表、索引、路由、环境键或配置项。AC-04 至 AC-09、AC-11、AC-13。

## 涉及的当前事实

- Promote `specs/gateway.md#外部项目接入` ← `context/multimodal.md#SYS-04`
- Promote `specs/gateway.md#数据契约归档时再生成` ← `context/multimodal.md#SYS-04`
- Promote `specs/images.md#任务与幂等` ← `context/multimodal.md#SYS-04`
- Promote `specs/conversations.md#数据契约归档时再生成` ← `context/multimodal.md#SYS-04`
- Promote `specs/billing.md#token-用量` ← `context/multimodal.md#SYS-04`
- Promote `specs/billing.md#数据契约归档时再生成` ← `context/multimodal.md#SYS-04`

沿用[运行边界](../../specs/gateway.md#运行边界)、[项目权限](../../specs/gateway.md#项目权限)、[对话与助手](../../specs/conversations.md#对话与助手)、[语音合成](../../specs/conversations.md#语音合成)、[语音识别](../../specs/conversations.md#语音识别)、[长录音任务](../../specs/conversations.md#长录音任务)、[实时语音](../../specs/conversations.md#实时语音)、[独立实时识别](../../specs/conversations.md#独立实时识别)与[留存边界](../../adr/0007-transcription-jobs.md)。

## 依赖

- AIG-005：`packages/contracts/operations.ts`、`apps/api/src/modules/models/operations.ts`
- AIG-009：`packages/sdk/errors.ts`、`examples/direct.ts`、`examples/sdk.ts`
- AIG-012：`apps/api/src/modules/chat/stream.ts`、`packages/sdk/chat.ts`
- AIG-014：`apps/api/src/modules/images/output.ts`、`apps/api/migrations/004.sql`
- AIG-019：`apps/api/src/modules/speech/transcription-jobs.ts`
- AIG-020：`tests/integration/realtime-transcripts.ts`
- AIG-021：`apps/api/src/modules/realtime/asr-turns.ts`、`tests/integration/realtime-asr.ts`

## 批准记录

- 批准依据：2026-12-21 [用户分批授权](../../howto/multimodal-batches.md#用户授权)原话「007、008 已完成，剩下的 26 项也按这个方式分批自动串行开发，能一起验收的就一起验收，涉及重大决策再问我。」本批只批准规划 22 的 SYS-04。`AI 定` 限上述兼容诊断、既有记录展示、前向迁移与回归取证，不改变权限和资金规则。
- 批准时间：`2026-12-21`
- 特殊授权：无，沿用[项目协议第 14 节](../../../AGENTS.md#14-项目专属)。
- 归档产物：无
