# 按识别模型选择文件转写选项并核对字幕 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`in_progress`
- 归档状态：`active`
- 当前任务：T03
- 阻塞：无
- 下一步：完成隔离 QA 和独立硬线审查，核对 AIG-019 消费路径并交接。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 查询可选组合，兼容旧入口并在本机拒绝非法请求 | `in_progress` | AC-01 至 04、07 至 09，目录、严格选项、工作台回归与零外发 |
| T02 | 按型号取回文字、时间和字幕并终验 | `in_progress` | AC-03 至 07，固定样本、实际 multipart、脱敏及异常响应 |
| T03 | 对账断连、验证、用量与客户端 | `in_progress` | AC-01、08 至 12，隔离上游次数、失败、目录失效、HTTP 与 SDK 对照和真实条件 |
| T04 | 最终代码审查 | `pending` | 全部 AC，核对硬线及修复复验 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 | passed | `git log`、依赖文件检查、`python scripts/validate_docs.py`、`git status --short` | `776a0ee` | 四组上游提交与路径齐，初始工作树干净，QA 槽位空闲。 |
| T03 | blocked | `GET /v1/models?view=capabilities` | 本机只读 | 识别仍为 unconfigured，无法复验真实文字和字幕。本单未外呼，剩余 50 次。 |
| T01、T02、T03 | passed | `python scripts/gate.py` 中 workflow、types、lint、unit、build | [选项与时间轴](../../../tests/unit/transcription.test.ts)、[客户端](../../../tests/unit/sdk.test.ts) | 187 项流程和 119 项单测通过。核对热词码点、严格组合、静音、变采样率和多 data、终验失败、字幕与独立消费编译。QA 另记。 |

## 交接

- 和讨论时不一样的：
- 需要你测的：

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 由未参与讨论的上下文独立只读复核。已明确三种型号的互斥组合、重复字段、部分响应、上游错误与正文混入、排队取消和验证意图隔离，异步与同步共用相同的结果检查。
- ASR-01 同步部分。基线 `9bf30c9`，从 `6bc4751` 试转写、`5187389` 验证和 `edb77be` SDK 接续。沿用现有 OpenAI Transcription 协议，增强时按上游 ID 选组合，已有文件接口可在缺少本机配置时独立回归。[厂商公告](https://developers.openai.com/api/docs/deprecations/)列出两项兼容型号于 2027-02-26 关闭的计划。示例优先当前型号并提示时间、分人依赖，不能推定其他型号接替。
- [上传入口](../../../apps/api/src/modules/speech/speech.controller.ts)的校验、[核心协议](../../../packages/ai-core/src/speech/index.ts)及[发送层](../../../apps/api/src/common/http.ts)要对照实际表单。已有发送层将数组转 JSON，重复键只对相应录音参数展开，回归图片模板不变。时间轴用可核实的帧或样本数，注意多 data、非 PCM 和变采样率。分人正文可带说话人前缀，词和正文可能有标点差异，核对规范化对应及 SRT 结构，不能只检查数组存在。
- 在[公共回归](../../../tests/integration/public-api.ts)、[工作台测试](../../../tests/integration/transcription-check.ts)、[客户端回归](../../../tests/integration/sdk.ts)核对基础与增强隔离。断连信号不能代替验证意图。同步更新 OpenAPI、SDK、直连和可运行示例。为下游复用同一套预检、协议、计时及终验，本单不提前开放异步。
- 按[同场验收](../../howto/relay.md#同场验收)完成两行交接、登记 Backlog 后，查 `--impact AIG-018`、`--downstream AIG-018`，核对下一单消费路径与差异。确认无重复会话再在同一本地主目录新开，原样发送 `执行 AIG-019，同场验收，按 docs/howto/relay.md「同场验收」。`。确认启动后交棒，两单分别确认，由批尾会话归档并按[分批指南](../../howto/multimodal-batches.md)续接。

### 真实复验与验证范围

- 2026-12-21 编排只读检查 `GET /v1/models?view=capabilities`，`transcription` 为 `unconfigured`。本单已用 0 次，剩余 50 次。先做隔离 QA。复验前复查默认项、适用地区、型号、数据去向、权限和余量，无条件则记 `blocked`，不改配置、不借用合成或实时服务。只用已配置目标及非敏感样本，按批预限次数并更新本节，失败、重试等逐次累计，回修共用，不跨单借用。
- [协议](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create/)与[文件指南](https://developers.openai.com/api/docs/guides/speech-to-text/)提供单次文件转写，文件至多 25 MB。按工作台原配置地址发送一次。OpenAI 直连须核[地区](https://developers.openai.com/api/docs/supported-countries/)、[留存](https://developers.openai.com/api/docs/guides/your-data/)与[按时长计价](https://developers.openai.com/api/docs/models/gpt-transcribe)。不推断中转的留存、费用或可用性。传输中止没有免单或远端撤销保证。
- 按[隔离复验](../../howto/verification.md)先核 QA 槽位，使用 `python scripts/gate.py` 核齐全量结果，按[最终审查](../../howto/final-review.md)处理硬线。记录测试路径、命令、关键观察、数据清理与证据。运行时改动验证通过后按[本机重部署](../../../deploy/deploy.md#本机重部署)执行，业务回归仅用隔离 QA。人工项先记 `blocked`，提交干净后交接。
