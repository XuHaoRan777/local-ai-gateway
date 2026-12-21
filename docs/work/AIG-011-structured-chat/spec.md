# 按指定 JSON 结构返回并终验文本和图文结果

> ID：`AIG-011`
>
> 状态：`approved`

## 目标

交付[规划 08 · TXT-02](../../context/multimodal.md#第二阶段--文本与多模态理解)。同机调用方可让文本或多轮图文对话按指定的 JSON 对象或严格结构返回。成功前网关独立终验，完成本阶段的双图组合场景。

## 非目标

- 不提供任意 JSON Schema、自动修复、提示词降级、追加收费重试、流式片段验收或工具执行。不改工作台、模型管理、项目权限和素材存储。

## 验收标准

- AC-01（`用户要求`）：省略格式及显式 text 沿用原非流式行为，含允许普通正文因长度结束。json_object 只接受完整 JSON 对象。json_schema 只接受通过所给严格结构的完整对象，返回正文仍是字符串。文本、图文均可用。
- AC-02（`AI 定`）：可调用的 chat、vision 各列自己的输出格式，按协议和精确型号校验整个组合。本批仅对 Chat Completions、Responses 的精确上游 ID gpt-6.3-astra 开放两种结构模式，图文还须通过识图与素材预检。请求一次携带原生约束，json_object 由网关为请求补充输出 JSON 对象的明确指令，保留用户指令与图片顺序。协议字段可核实，兼容中转是否执行约束未知。文档区分原生请求、提示辅助与本机终验，不能以提示替代原生参数。
- AC-03（`用户要求`）：格式字段错误、无效 Schema、缺失或矛盾约束、超出声明子集或资源边界各自明确拒绝。不能忽略关键字、远程取引用或执行调用方代码。缺默认、停用、型号不明、协议或组合不支持则在本机拒绝，不暗换模型或退回文本。
- AC-04（`用户要求`）：终验覆盖嵌套对象和数组、空值与错误类型、整数、必填、额外字段、枚举、数值及数组界限。非法 JSON、代码围栏、尾随内容、多份结果不得成功。不得提取片段、补字段、删字段或强制转型后放行。
- AC-05（`AI 定`）：结构结果要求完整 HTTP 响应，206 或 Content-Range 不能通过。Chat Completions 只收唯一正常 stop 候选，Responses 要求 completed、唯一已完成的结果消息且无错误。拒答（含正文混入拒答）、截断（即使前缀恰可解析）、缺少正常完成信号、内容过滤、非预期工具输出及空正文均不得当作合规。无效输入、组合不可用、上游失败、未完成和终验不合格可区分，错误含请求 ID，不回显原文、Schema、素材或凭据。
- AC-06（`AI 定`）：不能通过验证头、工作台标记、自报归属或模型访问其他空间或指定非默认项。studio 和旧空间素材逐一验证 404，混入一张也拒绝整单。非法或重复验证头拒绝。
- AC-07（`用户要求`）：本机拒绝不发出、不计量、不写验证。成功、上游拒绝、超时、取消、结果未知及终验失败核对请求 ID、调用和 Token，最多向原目标发送一次。已受理失败保留可得用量，不追加推理或重试，不把未知记零。结构请求受理前已观察到断连则不外发、不计量。受理后断连只停止客户端等待，按上游及终验实际终态只记一次，不覆盖验证。拒答、截断或空正文也保留已报有效 Token。
- AC-08（`AI 定`）：显式验证按 chat 或 vision 和输出格式独立分组。结构结果仅终验通过才成功。不保存 Schema、名称、内容或素材 ID。回归迟到、配置变更、取消和未标记不覆盖、旧视图与普通文本样本兼容。
- AC-09（`用户要求`）：用公共入口上传两张不同的图，在一次对话按顺序比较并返回符合嵌套 Schema 的结果。另验受限组合零外发。直连与同提交 SDK 的可运行示例、目录、类型、OpenAPI、错误及用量说明一致，隔离 QA 核对组合的实际请求和结果。
- AC-10（`AI 定`）：结构请求携带业务 Authorization 返回 403，不受理、不外发。
- AC-11（`AI 定`）：跨源 Origin（含同机异端口）返回 403，不受理、不外发。
- AC-12（`AI 定`）：跨站 Fetch Metadata 返回 403，不受理、不外发。
- AC-13（`AI 定`）：非法 Host 返回 403，不受理、不外发。

## 验收方式

`A 人工验收`

失败、越权、异常输出和计量均以仓库行为测试取证。同场由用户核对真实文本和双图结构结果，分别看字段合规和图片语义是否正确。缺真实条件不以模拟替代。

## 结构与契约

- 仅 `POST /v1/chat/completions` 增加可选 `response_format`，取 `{type:"text"}`、`{type:"json_object"}` 或 `{type:"json_schema",json_schema:{name,strict:true,schema}}`。name 为 1 至 64 位 ASCII 字母、数字、下划线或连字符。原响应 `choices[0].message.content` 和用量结构不变，共享类型和 SDK `chat` 同步。AC-01 至 05、09。
- Schema 以 object 为根，每层声明单一 `type`。object 须有 `properties`、恰列出全部属性且不重复的 `required`、`additionalProperties:false`。array 必有单个 `items` 子结构，可用 `minItems/maxItems`。标量为 string、number、integer、boolean，可用同类型非空去重 `enum`，数值可设 `minimum/maximum`，界限须同类有效、上下有序，数组界限为非负整数。不接受其他关键字。根算一层，最多 8 层、合计 100 个属性，紧凑序列化后 Schema 不超过 32 KiB UTF-8。AC-02 至 04。
- `GET /v1/models?view=multimodal` 的 `limits.responseFormats` 和 `verification[].conditions.format` 按组合增加 json_object、json_schema。OpenAPI 与接入指南公开上述子集和上限。普通 text 保持原分组。AC-02、08、09。
- 输入或子集不合法用 400 INVALID，不支持的模型组合用 422 UNAVAILABLE，未完成用 502 INCOMPLETE，拒答或结果不合格用 502 FORMAT，沿用网关错误封装和上游错误分类。无数据库、配置键或访问入口变化。AC-03 至 07。

## 涉及的当前事实

- Promote `specs/conversations.md#对话与助手` ← `context/multimodal.md#TXT-02`
- Promote `specs/conversations.md#数据契约归档时再生成`
- Promote `specs/gateway.md#外部项目接入`
- Promote `specs/gateway.md#数据契约归档时再生成`
- Promote `specs/billing.md#token-用量`

只读参照[运行边界](../../specs/gateway.md#运行边界)、[项目权限](../../specs/gateway.md#项目权限)、[存储与删除](../../specs/images.md#存储与删除)。

## 依赖

- AIG-010：packages/contracts/index.ts、packages/contracts/operations.ts、packages/ai-core/src/text/index.ts、apps/api/src/modules/chat/chat.service.ts、apps/api/src/modules/models/operations.ts、apps/api/src/modules/models/verification.ts、packages/sdk/index.ts、apps/web/public/openapi.json

## 批准记录

- 批准依据：2026-12-21 用户原话「007、008 已完成，剩下的 26 项也按这个方式分批自动串行开发，能一起验收的就一起验收，涉及重大决策再问我。」按[分批授权](../../howto/multimodal-batches.md)确定本批契约与验收细节，未增加额外建议项。
- 批准时间：`2026-12-21`
- 特殊授权：无。沿用项目协议第 14 节限额，不包含推送、直接操作个人库卷、改配置或另接服务。
- 归档产物：无
- 接力探针（2026-12-21）：主目录 master 本地提交已授权，git hook run commit-msg 样例退出 0，--env-keys 缺 0 键，Codex 本地项目主目录可自动新开会话，本次编排即由上批启动。改为用户手动：无。
