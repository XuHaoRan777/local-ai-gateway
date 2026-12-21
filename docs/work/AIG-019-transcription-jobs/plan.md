# 断线后凭任务凭据取回或取消长录音转写 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`approved`
- 归档状态：`active`
- 当前任务：无
- 阻塞：无
- 下一步：AIG-018 已交接，复核实交契约并执行 T01。作为批尾接手两单验收、回修与归档。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 凭独立任务凭据提交一次长录音 | `pending` | AC-01、02、05、07、09、10，路由限额、凭据、重放、配置和并发竞态 |
| T02 | 断线查询、取回、取消和清理 | `pending` | AC-03 至 11，断线窗口、迟到、超时、过期、越权、重启与计量 |
| T03 | 验证异步目录和客户端组合 | `pending` | AC-01 至 12，独立样本、HTTP 与 SDK 长短录音对照，真实条件 |
| T04 | 最终代码审查 | `pending` | 全部 AC，审查任务凭据、结果留存、硬线与失败测试 |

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

- 2026-12-21 AIG-018 交接复核 `4f4c70c`、`8c60ab4`。消费路径和批准假设一致，无待同步回修。[上传](../../../apps/api/src/modules/speech/recording.ts)的 `readRecording(req, maxBytes)` 已返回通过静态校验的 input。[选模后发送](../../../apps/api/src/modules/speech/speech.service.ts)的 `planRecording` 返回 run 与 applied，适合在任务中复用，勿调用会独立受理计量的同步 transcribe。仅同步基础分支保留宽松响应和原来的 json，无异步分人所需的自动分块。AC-02、06 要为异步基础分支另行启用精确型号检查、分块和严格响应，复用增强的错误与部分响应处理。AC-05 需在选模之前规范化选项，不能拿不含热词原文的 applied 来比对重放。AC-11 按任务首次验证意图绑定样本，传输取消只由任务控制。
- 2026-12-21 由未参与讨论的上下文独立只读复核。已区分首次受理与重放的校验顺序、明确基础与增强请求差异、任务凭据例外、资源耗尽、排队取消和异常响应的结算。接手时核对 [SDK](../../../packages/sdk/index.ts) 与同步契约。
- ASR-01 异步部分。按用户本批决定，仅允许显式异步任务留下短时内存结果，录音仍只用于当次请求。归档补 ADR，保留同步零留存。凭据在上传前由客户端生成，避免断在受理应答前失去查询依据。上游只走一次现有文件转写，不依赖厂商任务 ID。凭据只管单任务，不能当项目身份。
- 核查 [AIG-018 实交](../AIG-018-transcription-options/plan.md)、[上传限制](../../../apps/api/src/main.ts)、[调用结算](../../../apps/api/src/modules/billing/billing.ts)和[重启清算](../../../apps/api/src/database/db.ts)。长文件只在新路由单独设限，旧文件和图片边界回归。异步沿用原调用的 request 和空 job，避免耦合图像任务表。预留资源、异步处理、终态清理各自覆盖失败和竞态，计量与新结果发布有确定顺序。
- 在仓库内用可控时钟测 600 秒前后及主动清理，在隔离 QA 测丢应答、重启、重复提交与配置变更，确认不重放。对照[公共 API](../../../tests/integration/public-api.ts)、[SDK](../../../tests/integration/sdk.ts)、[工作台试转写](../../../tests/integration/transcription-check.ts)及图像恢复。OpenAPI、直连与 SDK 示例用运行时生成的测试凭据，禁止打印或写入真实凭据及内容。
- 按[同场验收](../../howto/relay.md#同场验收)接手两单，先分别交接、登记 Backlog，再一次汇报。用户明确确认哪单就归档哪单，共享小节只同步获确认的行为。两单全部归档、归档门通过、工作树干净且有待办时，按[分批指南](../../howto/multimodal-batches.md#自动衔接)排除已启动后继，在同一本地主目录自动新开下一批编排会话并原样发送指南指令。不要跳过 13、14、17 的前置复查。

### 真实复验与验证范围

- 2026-12-21 编排只读检查 `GET /v1/models?view=capabilities`，`transcription` 为 `unconfigured`。本单已用 0 次，剩余 50 次。先做隔离 QA。复验前复查默认项、适用地区、型号、数据去向、权限和余量，无条件则记 `blocked`，不改配置、不借用合成或实时服务。只用已配置目标及非敏感样本，按批预限次数并更新本节，失败、重试等逐次累计，回修共用，不跨单借用。
- [协议](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create/)与[文件指南](https://developers.openai.com/api/docs/guides/speech-to-text/)提供单次文件转写，文件至多 25 MB。按工作台原配置地址发送一次。OpenAI 直连须核[地区](https://developers.openai.com/api/docs/supported-countries/)、[留存](https://developers.openai.com/api/docs/guides/your-data/)与[按时长计价](https://developers.openai.com/api/docs/models/gpt-transcribe)。不推断中转的留存、费用或可用性。传输中止没有免单或远端撤销保证。
- 按[隔离复验](../../howto/verification.md)先核 QA 槽位，使用 `python scripts/gate.py` 核齐全量结果，按[最终审查](../../howto/final-review.md)处理硬线。记录测试路径、命令、关键观察、数据清理与证据。运行时改动验证通过后按[本机重部署](../../../deploy/deploy.md#本机重部署)执行，业务回归仅用隔离 QA。人工项先记 `blocked`，提交干净后交接。
