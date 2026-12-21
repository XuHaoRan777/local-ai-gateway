# 流式读取公共文本并识别取消与未完成响应

> ID：`AIG-012`
>
> 状态：`approved`

## 目标

交付[规划 09 · TXT-03](../../context/multimodal.md#第二阶段--文本与多模态理解)。同机调用方可在生成中读取文字、主动取消，并区分完整、截断和传输失败。

## 非目标

- 不改工作台、整段响应或已有取消行为。不做流式 JSON 终验、工具增量、图片流输入、断点续传或自动重试。

## 验收标准

- AC-01（`用户要求`）：公共对话传 stream:true，SSE 顺序返回增量文本。隔离上游先发一段并等待客户端读到才继续，证明未缓存全程。交错分割 UTF-8 中文、换行和事件边界，合并多事件，拼接无丢失、重复或乱码。省略或 false 沿用普通和结构化整段行为。
- AC-02（`AI 定`）：仅文本默认项为 Chat Completions 或 Responses 且上游 ID 精确为 gpt-6.3-astra 时可用。支持字符串和纯文字块、原有多轮规则。缺默认、停用、未知型号、不支持协议、图片或 JSON 格式组合一律本机拒绝。无素材读取、降级、切模、重发或结构合格标记。工具字段未开放时按未知字段拒绝，开放后仍禁止叠加。
- AC-03（`用户要求`）：首个有效正文前的错误、超时、空流或非 SSE 返回带请求 ID 的 HTTP 错误 JSON。角色、注释、心跳、推理和空白不能单独触发 200，保留有效正文前导空白。首段后错误或超时可写时发送唯一错误终态，否则中断。错误、取消和缺终态均不能当作完成。
- AC-04（`AI 定`）：Chat Completions 要求唯一候选正常 finish_reason 和 [DONE]，接收末尾空候选用量。Responses 只按输出文本增量拼接，核对最终消息及完成事件，不重复发送汇总正文。仅明确的输出长度上限可作为 length 截断终态。部分 HTTP、错误、拒答、过滤、工具输出、异常候选、畸形事件、缺结束信号均不得报正常结束。单个上游事件至多 4 MiB，全流上限沿用上游 JSON 的 64 MiB，超限按 LIMIT 失败，执行超时和背压控制，避免停读占死并发。
- AC-05（`用户要求`）：受理前以事务复核配置和凭据，已观察到取消则回滚、不外发。受理后在等首段、传输或等待下游可写时断开，均中止对应上游传输并释放并发。SDK 主动取消或提前退出迭代同效。取消、超时、正常结束竞态只收尾一次，不承诺厂商停止计费。
- AC-06（`用户要求`）：本机拒绝不计量。每次受理至多一次外呼，按请求 ID 核对一条调用。stop 成功，length 明示未完成，按有效普通正文记成功。异常和终态前取消记失败。只取已获有效累计用量，连续快照不相加，未知不填零。可得最终用量仅随终态发送一次。
- AC-07（`AI 定`）：只读目录按相同规则单列文本流。显式验证仅 stop 且有有效正文通过，length 记 INCOMPLETE，受理后异常记失败。取消、预检失败和未标记不覆盖样本。复验配置变更失效、迟到隔离和旧视图不变。
- AC-08（`AI 定`）：只输出允许的文本和终态字段，跨增量拆分的连接密钥也不能完整泄出。测试伪造 SSE 分隔符、凭据跨片和错误体，错误、日志与验证不留正文、密钥或原始事件。请求 ID 可关联且不信任上游自报。
- AC-09（`用户要求`）：公共 HTTP 和同提交 SDK 均可运行正常、截断与取消示例，暴露请求 ID。SDK 对无终态 EOF、畸形事件、异常和主动取消给出可识别结果，不自动重试。同步类型、OpenAPI、目录、接入、错误和用量说明。
- AC-10（`AI 定`）：业务 Authorization 返回 403。
- AC-11（`AI 定`）：异源 Origin 含同机不同端口返回 403。
- AC-12（`AI 定`）：跨站 Fetch Metadata 返回 403。
- AC-13（`AI 定`）：非法 Host 返回 403。
- AC-14（`AI 定`）：不能用工作台标记、验证头、自报归属或 model 指定其他空间或非默认模型。工作台入口拒绝新增模式，公共入口非法或重复验证头返回 400。上述拒绝均零外发、零计量、零验证写入。

## 验收方式

`A 人工验收`

仓库测试覆盖两协议与全部失败、越权、计量及断连路径。同场由用户核对真实默认模型逐段返回、截断提示和中途停止。

## 结构与契约

- `POST /v1/chat/completions` 扩展 stream 布尔值。true 仅允许纯文本和省略格式或 text。无效参数和互斥输入（图片、JSON 格式或工具与流叠加）400 INVALID，默认模型或协议不可用 422 UNAVAILABLE。首段前沿用网关错误，未完成用 502 INCOMPLETE，非法结果用 502 FORMAT。AC-01 至 04。
- 200 为 `text/event-stream`，沿用 X-Request-Id。每个 SSE data 为一个 JSON，`{type:"delta",text}` 后以 `{type:"done",finish_reason:"stop"|"length",usage}` 或 `{type:"error",code,message,requestId,retryable,usage}` 结束。usage 沿用已知 Token 字段，未知为空对象。仅 stop 表示完整。SDK 增加 chatStream，返回响应信息及可异步迭代的增量和结束数据，流内错误沿用 GatewayError，details 增加可选 usage 保留错误终态的已知用量，并同时保留 requestId 和响应头 xRequestId。覆盖首段后已获用量再异常的样本。支持 signal、verify。chatStream 自行设置 stream:true，支持 cancel() 和首次读取前退出。chat 仅允许省略 stream 或 false。两方法的输入类型互斥字段在变量传参时也须约束，运行时误用在外发前拒绝，防止整段方法接收流。AC-01 至 09。
- `GET /v1/models?view=conversation` 与 SDK conversation() 在多模态目录基础上单列 chat_stream 操作和独立验证组，沿用状态、别名、厂商声明及配置失效机制。limits 含原文本上限、responseFormats 仅 text、images:false、tools:false。conditions 为空对象。仅精确单一视图生效，旧 Operation 联合和各旧封闭响应不变。新视图使用独立类型，本单 9 项、最多 17 组验证。同批按操作名查找，允许随后追加 chat_tools，SDK 与示例不依赖固定长度或下标。无表、迁移或配置键变化。AC-02、07、09、14。

## 涉及的当前事实

- Promote `specs/conversations.md#对话与助手` ← `context/multimodal.md#TXT-03`
- Promote `specs/conversations.md#没有的`
- Promote `specs/conversations.md#数据契约归档时再生成`
- Promote `specs/gateway.md#外部项目接入`
- Promote `specs/gateway.md#数据契约归档时再生成`
- Promote `specs/billing.md#token-用量`

只读参照[运行边界](../../specs/gateway.md#运行边界)、[项目权限](../../specs/gateway.md#项目权限)和[用量字段](../../specs/billing.md#用量字段)。

## 依赖

- AIG-005：packages/contracts/operations.ts、apps/api/src/modules/models/operations.ts
- AIG-006：apps/api/src/modules/models/verification.ts
- AIG-009：packages/sdk/index.ts、packages/sdk/http.ts
- AIG-011：packages/contracts/index.ts、packages/ai-core/src/text/index.ts、apps/api/src/modules/chat/chat.service.ts、apps/web/public/openapi.json

## 批准记录

- 批准依据：2026-12-21 用户原话「007、008 已完成，剩下的 26 项也按这个方式分批自动串行开发，能一起验收的就一起验收，涉及重大决策再问我。」按[分批授权](../../howto/multimodal-batches.md)确定本批 AI 定的协议范围、兼容限制与验收细节，已独立复核，无额外建议项。
- 批准时间：`2026-12-21`
- 特殊授权：无。沿用项目协议第 14 节，不改配置、不直接操作个人库和卷、不接入新服务。
- 归档产物：无
- 接力探针（2026-12-21）：主目录 master 本地提交已授权，git hook run commit-msg 样例退出 0，--env-keys 缺 0 键，Codex 同项目本地自动开会话已由上批启动本次编排验证。改为用户手动：无。
