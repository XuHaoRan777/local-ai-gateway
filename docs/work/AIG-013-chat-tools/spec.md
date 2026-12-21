# 由调用方执行或拒绝工具并按调用 ID 回传结果

> ID：`AIG-013`
>
> 状态：`approved`

## 目标

交付[规划 10 · TXT-04](../../context/multimodal.md#第二阶段--文本与多模态理解)。同机调用方声明函数，接收经校验的调用请求，可自行执行或拒绝，再携带完整历史和结果继续对话。

## 非目标

- 不执行工具，不提供内置工具、回调、代理循环、持久会话或工具授权。无新增厂商或工作台入口。不提供图片、流式或结构化正文与工具的混合模式。

## 验收标准

- AC-01（`用户要求`）：按名称声明多个函数、描述和参数 Schema，可自动选择、禁用、要求调用或指定已声明函数。原生传递选择和定义。响应保留调用 ID、名称、参数 JSON 字符串和顺序，允许有效正文与调用共存或只返回调用。无调用时保留正常文本，普通无工具请求契约不变。
- AC-02（`用户要求`）：调用方带回同一请求历史内的 assistant 调用和随后连续的 tool 结果。同组多个结果在同一次请求中完整回传，允许组内乱序，按 ID 一一对应。末条仍须是 user，唯一例外是刚好填齐本组的最后一条 tool。仅 system、普通 assistant 或未填齐的结果组收尾均拒绝。至少两轮、同名不同 ID 可区分。结果和明确拒绝均可传回，调用方也可直接停止。网关不自动追问。
- AC-03（`AI 定`）：每次请求重带工具清单，历史中的调用都须按本次声明校验，tool_choice 只约束新输出。首条系统规则不变，每次调用组前须有用户输入或上一完整结果组。历史缺项、孤立、重复、跨轮错配、插入其他消息、未闭合、重用 ID、伪造角色和未声明调用分别拒绝。仅检查所带历史一致性，ID 不证明来源、授权或已执行。
- AC-04（`用户要求`）：无效定义、重复名称、选择不存在、参数 Schema 超出子集、未声明工具、非法 JSON、重名属性、参数类型或边界错误、无法匹配的结果均可区分。复用严格对象子集和原文终验，历史与上游每一个调用都检查，不补字段、不强转。多项任一失败不放出部分调用或伴随正文。
- AC-05（`AI 定`）：上游须为完整响应和唯一候选。含调用须 finish_reason=tool_calls，ID 唯一且未在历史使用。none 不得返回调用，required 至少一项，指定函数只收指定目标。仅 auto 或 none 可无调用且正常 stop 返回有效正文。拒答、过滤、截断、空结果、错误体、伪造完成、非函数与旧 function_call 均不放行。
- AC-06（`用户要求`）：工具只走默认 Chat Completions 的精确 gpt-6.3-astra。缺默认、停用、其他协议或型号、图片、流式、非 text 输出组合本机拒绝。目录如实声明。网关和 SDK 不依据工具名、参数或结果执行命令、读文件、请求 URL 或开放权限，不转交其他服务。用无副作用哨兵和模拟上游核对。调用方负责执行授权并核对回传数据可发给当前默认目标。
- AC-07（`AI 定`）：本机拒绝不计量、不验证、不外发。每次已受理请求最多外呼一次、独立结算一次。复核拒绝、超时、结果不明、截断、参数终验失败及重提的请求 ID、调用数和有效 Token，未知不补零。受理前复核配置、凭据和取消，已断开则回滚。受理后按整段实际结果结算，断开不覆盖验证。无自动重试。错误、日志和验证不留定义、参数、结果、正文或凭据，返回字段不得泄露连接密钥。
- AC-08（`AI 定`）：显式验证独立于普通文本、流和结构化输出。仅有合规调用才验证了工具生成，合法纯正文不覆盖。已受理失败记失败，未标记、取消、迟到和失效配置不得误覆盖。回归旧目录、普通和结构模式，流式与工具组合双向声明一致。
- AC-09（`用户要求`）：HTTP 和同提交 SDK 可运行声明、接收、拒绝一项、回传其余测试结果和多轮追问，核对实际出站、零自动执行、错误及用量，类型和 OpenAPI 一致。用公共接口复核本阶段双图结构化场景与受限组合，汇总第二阶段交接。
- AC-10（`AI 定`）：业务 Authorization 返回 403。
- AC-11（`AI 定`）：异源 Origin 含同机不同端口返回 403。
- AC-12（`AI 定`）：跨站 Fetch Metadata 返回 403。
- AC-13（`AI 定`）：非法 Host 返回 403。
- AC-14（`AI 定`）：不能用工作台标记、验证头、自报归属或 model 指定其他空间或非默认模型。工作台入口拒绝新增模式，公共入口非法或重复验证头返回 400。上述拒绝均零外发、零计量、零验证写入。

## 验收方式

`A 人工验收`

失败、越权、不执行工具、历史匹配和计量由仓库测试取证。同场由用户核对真实模型的工具选择、并存正文、调用方拒绝及按 ID 续答，分别确认两单。

## 结构与契约

- `POST /v1/chat/completions` 新增非空 tools 数组，元素 `{type:"function",function:{name,description?,parameters,strict:true}}`。名称唯一，沿用严格结构名称字符和长度，parameters 沿用[严格对象子集](../../specs/conversations.md#数据契约归档时再生成)。tool_choice 可省略（auto）、auto、none、required 或 `{type:"function",function:{name}}`。仅带 tools 时允许工具字段、角色及历史。AC-01 至 06。
- assistant 可带非空 tool_calls 数组，元素 `{id,type:"function",function:{name,arguments}}`，arguments 为 JSON 字符串。此时 content 为字符串或 null。结果为 `{role:"tool",tool_call_id,content}`，content 为非空字符串，拒绝时示例回传 `{"status":"declined"}` 的字符串，无特殊执行语义。choices[0].message 与历史同形，finish_reason 为 tool_calls 或 stop。保留 usage。AC-01 至 05。
- 每组最多 16 次调用，每请求最多 16 个工具，ID 为 1 至 128 位 ASCII 字母、数字、下划线或连字符。历史沿用 64 条、每条 48000、合计 96000 UTF-16 码元限制，计入正文、结果和参数字符串。工具定义合计紧凑 UTF-8 最多 64 KiB。返回调用同样遵守单条上限。AC-03 至 06。
- 输入错误及工具与图片、流或 JSON 格式叠加 400 INVALID，默认模型或协议不可用 422 UNAVAILABLE，上游未完成 502 INCOMPLETE，非法输出 502 FORMAT。用固定安全消息区分定义、选择、未声明、参数和结果错配。`GET /v1/models?view=conversation` 增加 chat_tools 与独立验证组，limits 列原文本上限、maxTools、maxToolCalls、maxToolBytes、maxCallIdLength、choices（auto、none、required、指定函数用 function）、textWithCalls:true、responseFormats 仅 text、images:false、stream:false。conditions 为空对象。新视图最终 10 项、最多 18 组验证，保留 chat_stream 和既有样本，旧 8 项视图及 Operation 联合类型不变。SDK 增加 chatTools 与工具类型，原 chat 和 chatStream 类型不扩大。三方法按模式约束输入，含通过变量传参，运行时误将工具字段交给原方法或误用新方法均在外发前拒绝，不能把含 null 的工具响应当普通字符串。无表、迁移、配置键或新路由。AC-04 至 09、14。

## 涉及的当前事实

- Promote `specs/conversations.md#对话与助手` ← `context/multimodal.md#TXT-04`
- Promote `specs/conversations.md#没有的`
- Promote `specs/conversations.md#数据契约归档时再生成`
- Promote `specs/gateway.md#外部项目接入`
- Promote `specs/gateway.md#数据契约归档时再生成`
- Promote `specs/billing.md#token-用量`

只读参照[运行边界](../../specs/gateway.md#运行边界)、[项目权限](../../specs/gateway.md#项目权限)和[用量字段](../../specs/billing.md#用量字段)。

## 依赖

- AIG-011：packages/contracts/structured.ts、packages/ai-core/src/text/output.ts、packages/ai-core/src/text/structured.ts、tests/integration/structured.ts
- AIG-012：packages/contracts/index.ts、packages/contracts/operations.ts、packages/ai-core/src/text/index.ts、apps/api/src/modules/chat/chat.service.ts、apps/api/src/modules/models/operations.ts、apps/api/src/modules/models/verification.ts、packages/sdk/index.ts、apps/web/public/openapi.json

## 批准记录

- 批准依据：2026-12-21 用户原话「007、008 已完成，剩下的 26 项也按这个方式分批自动串行开发，能一起验收的就一起验收，涉及重大决策再问我。」按[分批授权](../../howto/multimodal-batches.md)确定本批 AI 定的协议范围、兼容限制与验收细节，已独立复核，无额外建议项。
- 批准时间：`2026-12-21`
- 特殊授权：无。沿用项目协议第 14 节，不改配置、不直接操作个人库和卷、不接入新服务。
- 归档产物：无
- 接力探针（2026-12-21）：主目录 master 本地提交已授权，git hook run commit-msg 样例退出 0，--env-keys 缺 0 键，Codex 同项目本地自动开会话已由上批启动本次编排验证。改为用户手动：无。
