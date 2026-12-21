# 按识别模型选择文件转写选项并核对字幕 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：已归档，同场的 AIG-019 独立归档。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 查询可选组合，兼容旧入口并在本机拒绝非法请求 | `done` | AC-01 至 04、07 至 09，目录、严格选项、工作台回归与零外发 |
| T02 | 按型号取回文字、时间和字幕并终验 | `done` | AC-03 至 07，固定样本、实际 multipart、脱敏及异常响应 |
| T03 | 对账断连、验证、用量与客户端 | `done` | AC-01、08 至 12，隔离上游次数、失败、目录失效、HTTP 与 SDK 对照和真实条件 |
| T04 | 最终代码审查 | `done` | 全部 AC，核对硬线及修复复验 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 | passed | `git log`、依赖文件检查、`python scripts/validate_docs.py`、`git status --short` | `776a0ee` | 四组上游提交与路径齐，初始工作树干净，QA 槽位空闲。 |
| T03 | blocked | `GET /v1/models?view=capabilities` | 本机只读 | 识别仍为 unconfigured，无法复验真实文字和字幕。本单未外呼，剩余 50 次。 |
| T01、T02、T03 | passed | `python scripts/gate.py` 中 workflow、types、lint、unit、build | [选项与时间轴](../../../tests/unit/transcription.test.ts)、[客户端](../../../tests/unit/sdk.test.ts) | 187 项流程和 119 项单测通过。核对热词码点、严格组合、静音、变采样率和多 data、终验失败、字幕与独立消费编译。QA 另记。 |
| T01、T02、T03 | passed | `python scripts/gate.py` 中 qa | `9aaf295f935b0c00`、[增强回归](../../../tests/integration/transcription-options.ts)、[试转写](../../../tests/integration/transcription-check.ts) | 隔离栈 `22560e6835aa` 自动清理。核对三种型号及两热词、双粒度实际重复键，1 秒样本分段 50–360、620–950 ms，末词 650–940 ms，SRT 及 A/B 标签。HTTP、SDK 和两份独立示例每次单发，基础与工作台样本隔离，重启清空。403 来源和工作台标记、400 越权字段和截断、413、422、429 及受理前断连和换配置均无新增外发和计量。已受理失败保留已知 Token，取消不更新验证，检查迟到与改密钥后失效。 |
| T04 | passed | `python scripts/gate.py workflow types lint unit build` | `f2f5fec001a536f4` | 修正后 187 项流程、120 项单测和类型、lint、构建通过。 |
| T01、T02、T03、T04 | passed | `python scripts/gate.py qa`、`python scripts/gate.py --status` | `8c60ab4`、`f2f5fec001a536f4` | 最终六门通过。隔离栈 `fe8b34a09444` 已清理容器、卷、网络及标签。复验上述全链路，含 200 失败状态。5 个在传、1 个排队取消只外发 5 次，6 笔失败的已报告次数及 Token 汇总不增加。已收到用量再取消单发、单笔 CANCELLED，保留 7 Token，样本不变。 |
| T03 | passed | `deploy/package.ps1 gateway`、Compose 重建、`GET /health`、`GET /v1/models?view=transcription` | `f8ee9761011d` | 部署前活动调用 0，保留原配置与卷，127.0.0.1:8787，容器 healthy、健康检查 ok，旧镜像 `6b253ad6f706` 已删除，仅留 latest。目录仅一项 unconfigured，样本为空。未向个人实例上传文件。 |
| 人工 | passed | 2026-12-21 同场验收 | [增强文件转写](../../integration/README.md#增强文件转写) | 用户确认「AIG-018、AIG-019 都通过，归档推送，继续下一批。」本机无识别默认项，未复验真实厂商效果。外呼 0 次，剩余 50 次。 |
| T04 | failed | `4f4c70c` | 独立 Subagent，分两组按硬线和失败 AC 审查 | 排队取消的工作闭包、取消计量取证、基础字符串兼容、跨标注凭据、时长冲突、说话人标签和错误状态需修。 |
| T04 | passed | `8c60ab4` | 独立 Subagent，两组补审 | 核对以上修正及新增风险，复现的错配标签、矛盾时长和拼接凭据现拒绝，取消时断开原闭包，恢复基础字符规则，补齐已知和未知用量断言。无遗留阻断。 |
| T01、T02、T03 | passed | `python scripts/gate.py qa`、`python scripts/gate.py --status`、本机重部署 | `366f48e64dc8`、`ec3263c872c8` | 与 AIG-019 合并复验，六门有效，隔离资源已清理。严格终验拒绝混合大小写的失败状态，普通同步保持兼容，同一录音的文字、时间轴和 SRT 与异步一致。重部署后本机 healthy，默认项仍未配置，外呼 0 次，剩余 50 次。 |
| T04 | passed | `f340502` | 独立 Subagent，同场补审 | 共享终验按字符串状态去除首尾空白并统一大小写，失败和未完成样本均被拒绝，普通同步基础请求仍沿用原规则。 |

## 交接

- 和讨论时不一样的：无。当前没有识别默认项，模拟结果只验证协议，真实识别效果仍受阻。
- 需要你测的：与 AIG-019 同场核对未配置目录和提交拒绝。有对应型号时，用同一份非敏感录音对照文字、停顿、说话人和 SRT，单独确认 AIG-018。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 按 ASR-01 同步部分更新正式规格和规划。再次核对唯一活动下游 AIG-019 消费的 planRecording，增强组合及严格终验一致，基础分支差异符合两单约定。

- 2026-12-21 同场审查发现严格终验只识别小写状态，`" FAILED "` 带正文时可能误记成功。按本单 AC-06 修正共享终验，去首尾空白并统一大小写后再识别原有拒绝和未完成状态，保留同步基础分支。单测覆盖混合大小写，隔离回归及独立补审与后一个单元合并取证。

- 2026-12-21 `4f4c70c`、`8c60ab4`。目录与预检共用 [detailedLimits](../../../packages/contracts/transcription.ts)，输入前置检查与受理后的实际发送分开。分段、词按秒换算并取最近整数毫秒，先核原始顺序与实际时长，再核正长、不重叠和文字对应。分人标签保留冒号核对，SRT 按段合并换行并转义标记。多 data、压缩 WAV 和变采样率 MP3 不从末段推算时长。静音只判可证实的零幅样本。上游不报告语言时不回填提示值。
- `python scripts/validate_docs.py --impact AIG-018` 与 `--downstream AIG-018` 复核唯一活动下游 AIG-019，路径和契约齐备，无回修或批准范围冲突。[接手计划](../AIG-019-transcription-jobs/plan.md#决策与偏差)记同步基础响应与异步严格失败处理的区别。共享小节按单元分别同步。
- 2026-12-21 由未参与讨论的上下文独立只读复核。已明确三种型号的互斥组合、重复字段、部分响应、上游错误与正文混入、排队取消和验证意图隔离，异步与同步共用相同的结果检查。
- ASR-01 同步部分。基线 `9bf30c9`，从 `6bc4751` 试转写、`5187389` 验证和 `edb77be` SDK 接续。沿用现有 OpenAI Transcription 协议，增强时按上游 ID 选组合，已有文件接口可在缺少本机配置时独立回归。[厂商公告](https://developers.openai.com/api/docs/deprecations/)列出两项兼容型号于 2027-02-26 关闭的计划。示例优先当前型号并提示时间、分人依赖，不能推定其他型号接替。
- [上传入口](../../../apps/api/src/modules/speech/speech.controller.ts)的校验、[核心协议](../../../packages/ai-core/src/speech/index.ts)及[发送层](../../../apps/api/src/common/http.ts)要对照实际表单。已有发送层将数组转 JSON，重复键只对相应录音参数展开，回归图片模板不变。时间轴用可核实的帧或样本数，注意多 data、非 PCM 和变采样率。分人正文可带说话人前缀，词和正文可能有标点差异，核对规范化对应及 SRT 结构，不能只检查数组存在。
- 在[公共回归](../../../tests/integration/public-api.ts)、[工作台测试](../../../tests/integration/transcription-check.ts)、[客户端回归](../../../tests/integration/sdk.ts)核对基础与增强隔离。断连信号不能代替验证意图。同步更新 OpenAPI、SDK、直连和可运行示例。为下游复用同一套预检、协议、计时及终验，本单不提前开放异步。
- 按[同场验收](../../howto/relay.md#同场验收)完成两行交接、登记 Backlog 后，查 `--impact AIG-018`、`--downstream AIG-018`，核对下一单消费路径与差异。确认无重复会话再在同一本地主目录新开，原样发送 `执行 AIG-019，同场验收，按 docs/howto/relay.md「同场验收」。`。确认启动后交棒，两单分别确认，由批尾会话归档并按[分批指南](../../howto/multimodal-batches.md)续接。

### 真实复验与验证范围

- 2026-12-21 编排只读检查 `GET /v1/models?view=capabilities`，`transcription` 为 `unconfigured`。本单已用 0 次，剩余 50 次。先做隔离 QA。复验前复查默认项、适用地区、型号、数据去向、权限和余量，无条件则记 `blocked`，不改配置、不借用合成或实时服务。只用已配置目标及非敏感样本，按批预限次数并更新本节，失败、重试等逐次累计，回修共用，不跨单借用。
- [协议](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create/)与[文件指南](https://developers.openai.com/api/docs/guides/speech-to-text/)提供单次文件转写，文件至多 25 MB。按工作台原配置地址发送一次。OpenAI 直连须核[地区](https://developers.openai.com/api/docs/supported-countries/)、[留存](https://developers.openai.com/api/docs/guides/your-data/)与[按时长计价](https://developers.openai.com/api/docs/models/gpt-transcribe)。不推断中转的留存、费用或可用性。传输中止没有免单或远端撤销保证。
- 按[隔离复验](../../howto/verification.md)先核 QA 槽位，使用 `python scripts/gate.py` 核齐全量结果，按[最终审查](../../howto/final-review.md)处理硬线。记录测试路径、命令、关键观察、数据清理与证据。运行时改动验证通过后按[本机重部署](../../../deploy/deploy.md#本机重部署)执行，业务回归仅用隔离 QA。人工项先记 `blocked`，提交干净后交接。
