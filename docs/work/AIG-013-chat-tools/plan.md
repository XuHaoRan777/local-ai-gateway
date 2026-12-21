# 由调用方执行或拒绝工具并按调用 ID 回传结果 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：同场两单均已验收，归档门和推送完成后查重，启动下一批编排。
- 已交付：`fe70230`、`d8a002e`、`27d023c`、`2619782`。无待同步回修，六个 Promote 目标已同步。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 选定函数并接收经校验的工具请求 | `done` | AC-01、04 至 06、08，原生映射、严格子集与多项原子拒绝 |
| T02 | 多轮回传、拒绝和越权隔离 | `done` | AC-02 至 08、10 至 14，隔离 QA 验乱序匹配、零执行、取消、用量与验证 |
| T03 | 公共调用示例和第二阶段组合复验 | `done` | AC-01 至 09，直连、SDK、OpenAPI、双图及阶段汇总 |
| T04 | 最终代码审查 | `done` | 按[审查范围](../../howto/final-review.md)独立审查目录硬线路径及失败路径实现与测试 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 | failed | `python scripts/gate.py types lint` | chat.service.ts | 工具分支用属性存在性收窄时仍可能为 undefined，改按实际准备结果分支。 |
| T01 | passed | `python scripts/gate.py types lint unit` | [工具协议](../../../tests/unit/chat-tools.test.ts) | 183eb696c1c548c1。声明子集、调用与结果组、原文边界、唯一候选、选择约束、凭据拒绝和 OpenAPI 基础对照均通过。 |
| T03 | passed | `python scripts/gate.py` | `8214beae5d83a361` | 先行 workflow、types、lint、unit、build 通过，97 项单测含仓库外严格编译和 SDK 误用零发送。QA 单列，审查修复后重新跑受影响的门。 |
| T04 | failed | `git diff 7e7ac23..fe70230` | [审查范围](../../howto/final-review.md) | 独立 Subagent 发现错误体与冲突完成标记、HTTP 202 误判完成、SDK 变量中工具字段错位和 OpenAPI 多候选限制缺口。补反例后复核。 |
| T02 | failed | `python scripts/gate.py` | [隔离预检](../../../tests/integration/chat-tools.ts) | QA 1ad184aaee0e 在停用准备时 PUT models 400。模型和连接启用标记须一致。修正测试准备后重跑，临时容器、卷、网络、镜像已清理。 |
| T03 | passed | `python scripts/gate.py types lint unit build` | `cf82b0f4ab796daf` | d8a002e 的 97 项单测及其余三门通过。补充错误与完成冲突、错放工具字段、单候选和参数类型与边界区分。 |
| T03 | passed | `python scripts/gate.py workflow` | `cf82b0f4ab796daf` | 187 项工作流测试全部通过。--impact AIG-013 见与 AIG-012 共享的六节，--downstream AIG-013 无活动下游。两单示例均按操作名读取。 |
| T02 | passed | `python scripts/gate.py qa` | [隔离 QA](../../../tests/integration/chat-tools.ts) | d9221f2f64e2，指纹 cf82b0f4ab796daf。越权和组合零外发零计量、配置与密钥锁内变更、受理前回滚、乱序 ID 和多轮拒绝、URL 哨兵零访问、按请求去重核账、迟到和断开不覆盖、202 与部分响应失败保留用量。旧视图、双图严格结构、文本流、直连和 SDK 均通过，容器、卷、网络与测试镜像已清。 |
| T03 | passed | `deploy/package.ps1 gateway`、Compose 重建、/health | `d8a002e` | 145f2c5f2b5a 健康，仍为 127.0.0.1:8787，chat_stream 和 chat_tools 可调用，已移除旧 dd1a48014a0c。 |
| T04 | passed | `git diff fe70230..d8a002e` | [审查范围](../../howto/final-review.md) | 独立 Subagent 补审。错误标记、HTTP 202、SDK 错位字段及 OpenAPI 多候选四项已修复，复核参数诊断及隔离准备。 |
| T03 | failed | `node examples/sdk.ts http://127.0.0.1:8787 tools` | `31f18e78`、`2855722d` | 第一批 2 次，首次有伴随正文和两项调用，第二次指定函数遇 FORMAT，按 ID 核账 3629、3701。 |
| T03 | passed | SDK chatTools 三次，第二轮明确要求伴随正文 | `2bfa1275`、`586c139b`、`b936b432` | 第二批 3 次，A/B 同名不同 ID，拒绝 A、逆序回传、指定 B、禁用工具后 stop，明确拒绝和测试值，逐次对账 3626、3750、3854。 |
| T03 | failed | SDK chatTools 指定调用且要求无正文 | `0fc13fb3` | 第三批 1 次，FORMAT，核账 10655。未留上游原文，不推定具体字段。对照 [Chat Completions 响应契约](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)和本单 AC-01、05，完整候选须有字符串或 null。核查发现合法调用带空字符串会被误拒，按字符串或 null 契约修正，仅合规调用可伴随空串。 |
| T03 | failed | `python scripts/gate.py types lint unit build` | `aba251e134447ff3` | 新反例的局部变量 result 覆盖同名结果构造器，类型检查和单测均检出，改名后重验。 |
| T03 | passed | `python scripts/gate.py types lint unit build` | `ea463a0120e3b489` | 27d023c 四门全过，97 项单测。含有效调用时空串保留，可作为历史继续发送，缺字段、空组或空正文 stop 仍不放行。 |
| T03 | passed | `python scripts/gate.py workflow`、`python scripts/gate.py qa`、`python scripts/gate.py --status` | `ea463a0120e3b489` | 27d023c 六门齐全，QA d95055acdd6c 复验工具空串、双图、文本流、两份仓库外示例和失败路径，临时容器、网络、卷、镜像已清理。 |
| T03 | passed | `deploy/package.ps1 gateway`、Compose 重建、/health | `27d023c` | 644c0ca8b978 健康，127.0.0.1:8787，chat_stream、chat_tools 可调用。已清理旧 145f2c5f2b5a，只留 latest。 |
| T03 | blocked | SDK chatTools 指定 B 且要求无正文 | `aa8fe7d4` | 第四批第 1 次，502 FORMAT 明确命中正文标记缺少或格式无效，核账 10655。隔离覆盖 null 和空字符串，真实中转未验证纯调用。 |
| T03 | passed | `node examples/sdk.ts http://127.0.0.1:8787 tools` | `fbf58d32`、`cd346200`、`93bbe5a1` | 第四批其余 3 次，按请求核账 3627、3755、3813。两次 tool_calls 伴随正文，A/B 逆序回填，指定 B 产生新 ID，禁用后 stop。协议通过，模型对拒绝项的复述另列。 |
| T03 | blocked | 对照回传 ID 和最终回答 | `93bbe5a1` | 第一轮拒绝 A、B 返回 42，最后复述成拒绝 B、A 返回 42。第二批仅检出拒绝与值，未验证归属。模型语义不可代替调用方记录。 |
| T03 | passed | 固定历史，两次 chatTools 选择 none | `7a63037f`、`877ab643` | 第五批 2 次，保持 ID、参数和乱序不变。仅传状态和值时复述颠倒，加入 A/B 标识后归属正确。分别核账 3657、3665。将标识加到两份调用方示例中，网关不改写。 |
| T04 | passed | `git diff d8a002e..27d023c` | [审查范围](../../howto/final-review.md) | 独立 Subagent 补审。合规调用的空串、null 和伴随正文与历史均通过。缺字段、空组、空白、ID 重用及冲突选择仍拒绝。 |
| T03 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/gate.py workflow`、`python scripts/gate.py --status` | `192004d90f991228` | 2619782 六门通过，97 项单测，187 项工作流测试。QA d1016be00f8b 逐项核对直连与 SDK 两轮 ID 和结果，测试资源已清。仅示例与断言改变，部署镜像不变。另用 node --import tsx 从 HTTP 指南读取两段 JSON 验证首轮和拒绝历史。 |
| T03 | passed | `node examples/direct.ts http://127.0.0.1:8787 tools` | `7a2fceda`、`876e85e4`、`a9412d84` | 第六批 3 次，核账 3627、3760、3807。A/B 两项伴随说明，逆序回填含样本名，指定 B 新 ID，最终 stop 正确总结首轮 A 被拒、B 两轮均为 42。一次样本不保证语义。 |
| T03 | passed | 人工验收 | [工具示例](../../integration/sdk.md#工具调用) | 2026-12-21 用户确认「012、013 都通过，继续下一批。」 |
| T04 | passed | `git diff 27d023c..2619782` | [审查范围](../../howto/final-review.md) | 独立 Subagent 补审。两份示例均只检查 A/B 和回填固定数据，未执行工具。复验两种顺序、同名不同 ID、单项与非法样本名，断言含两轮逐项对应。 |

## 交接

- 和讨论时不一样的：真实中转仅调用无正文时遇 502 FORMAT。逆序结果只传状态和值时模型曾把拒绝项说反，示例加上样本名后此次复验正确。以调用方记录为准。
- 需要你测的：按[工具示例](../../integration/sdk.md#工具调用)核对说明与调用是否并存、第一项拒绝和其余 42 是否按 ID 对应、指定 B 是否产生新 ID、最终总结是否正确。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 交接后无回修、待同步修正或未清理的 QA 资源。沿用最终代码指纹 `192004d90f991228` 的六门通过结果。复核 AIG-012 已同步的六节，追加工具规则及最终目录容量。无活动下游。保留真实中转对纯调用的限制和乱序结果语义偏差，不扩大厂商支持声明。

### 第二阶段交付核对

| 需求 | 入口、兼容性与用量 | 复验与限制 |
| --- | --- | --- |
| TXT-01 | [多轮图文](../../integration/README.md#多轮图文)沿用 chat，调用方重带素材和历史，旧字符串可用，预检不计量。 | [vision](../../../tests/integration/vision.ts)覆盖双协议和素材边界，交换双图、跨轮追问已由上批人工确认。 |
| TXT-02 | [严格输出](../../integration/sdk.md#结构化输出)按图文与格式分组，仍返回原始正文。终验不通过也保留已知用量。 | [structured](../../../tests/integration/structured.ts)用直连与 SDK 上传两张合成图、按序比较并核对嵌套结构；双图结构语义已由上批人工确认。 |
| TXT-03 | [文本流](../../integration/sdk.md#文本流)用 SSE 和 chatStream，首段后须读终态，取消向上游传播，按请求结算。 | [chat-stream](../../../tests/integration/chat-stream.ts)覆盖双协议与取消。AIG-012 实测中文 stop 和首段退出，当前中转未复现 length，未实测 Responses。 |
| TXT-04 | [工具调用](../../integration/sdk.md#工具调用)用 chatTools 和整段纯文字，调用方自行批准或拒绝。每轮重新选默认项、独立计量。 | [chat-tools](../../../tests/integration/chat-tools.ts)核对多轮、隔离、计量和拒绝路径，真实条件见证据表。 |

共用 `POST /v1/chat/completions`。同提交 [SDK](../../../packages/sdk/index.ts) 和 [OpenAPI](../../../apps/web/public/openapi.json) 配套。旧八项视图及 Operation 未扩展，conversation 视图按操作名读取十项和至多十八组验证。流与工具互斥，两者都不收图片或结构化正文。调用层不重试，Token 只汇总已知量，真实条目不证明中转持续支持、账单或留存条件。

### 接力与验证安排

- TXT-04 外呼额度（2026-12-21）第一批 2 次、第二批 3 次、第三批 1 次、第四批 4 次、第五批 2 次、第六批 3 次，累计 15 次，剩余 35 次。先隔离 QA，再按项目协议第 14 节限次实测。只用原默认目标、非敏感合成样本和固定结果。回修共用余量。
- 开单时本机公共目录 chat 可调用，上批记录为第三方 Chat Completions。依据[型号表](https://developers.openai.com/api/docs/models/gpt-6.3-astra)核对精确 ID 和协议。已有中转的地区、实际参数支持、[数据留存](https://developers.openai.com/api/docs/guides/your-data)、费用与取消结算不能由官方直连资料推定。只发到原默认目标，真实条件不足写明受阻，不用模拟冒充实测。
- [函数协议](https://developers.openai.com/api/docs/guides/function-calling)要求部分 Responses 推理模型回传推理项。[无状态推理](https://developers.openai.com/api/docs/guides/reasoning)涉及额外不透明上下文。本次只适配 Chat Completions 函数，不引入存储、推理项转发或跨协议转换。调用方每次自行决定是否提交结果及历史，示例仅用固定非敏感数据，不把模型建议当作授权。
- 从 AIG-012 接手后核对实际目录、流式拒绝与 SDK 类型，保留两单独立证据。按[共用边界](../../context/multimodal.md#共用边界)汇总 TXT-01 至 04 实现、契约、兼容性、用量、示例、测试、真实复验和未覆盖条件。记录本批一次同场交接，工具与流用独立请求测试。
- 依[同场验收](../../howto/relay.md#同场验收)分别记反馈、回修和确认，仅归档已确认项。两单都归档、归档门通过、工作树干净后，查重并按[自动衔接](../../howto/multimodal-batches.md#自动衔接)新开本地编排会话继续最早就绪批次，预期 11、12。
- 独立复核后明确历史末条、同请求完整回传与 SDK 方法误用。新目录按操作名消费，核对工具增量不破坏上游样例及旧视图。
- 交接前核对完整机器门证据（python scripts/gate.py types lint unit build qa，复核 workflow），记录隔离数据清理、行为测试与真实样本条件。运行改动按[本机重部署](../../../deploy/deploy.md#本机重部署)验证健康并清理本项目旧镜像。逐项登记人工待验，不提前通过。
