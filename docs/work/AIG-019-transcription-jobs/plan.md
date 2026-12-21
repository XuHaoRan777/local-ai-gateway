# 断线后凭任务凭据取回或取消长录音转写 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`in_progress`
- 归档状态：`active`
- 当前任务：T01、T02、T03、T04
- 阻塞：无
- 下一步：复验最终版隔离栈与慢上传，确认补审、重部署、同场交接。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 凭独立任务凭据提交一次长录音 | `in_progress` | AC-01、02、05、07、09、10，路由限额、凭据、重放、配置和并发竞态 |
| T02 | 断线查询、取回、取消和清理 | `in_progress` | AC-03 至 11，断线窗口、迟到、超时、过期、越权、重启与计量 |
| T03 | 验证异步目录和客户端组合 | `in_progress` | AC-01 至 12，独立样本、HTTP 与 SDK 长短录音对照，真实条件 |
| T04 | 最终代码审查 | `in_progress` | 全部 AC，审查任务凭据、结果留存、硬线与失败测试 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 | passed | `git log`、依赖路径、`git status --short`、`python scripts/validate_docs.py` | `870ecdb` | 上游提交和依赖均在，初始工作区干净，QA 端口空闲。 |
| T03 | blocked | `GET /v1/models?view=transcription` | 本机只读 | 识别默认项仍未配置，无法实测厂商识别。本单已用 0 次，剩余 50 次。 |
| T01、T02、T03 | failed | `python scripts/gate.py types lint unit` | `79ad25ba4964fdde` | 初版 lint、时钟和竞态单测通过。测试用了 ES2024 Promise 方法，OpenAPI 缺成功示例，已改用本地 Promise 辅助及补齐三个示例，重跑全量。 |
| T01、T02、T03 | passed | `python scripts/gate.py` 中 workflow、types、lint、unit、build | `17c280599fe20f72` | 187 项工作流、126 项单测及类型、lint、构建通过。可控时钟测试终态前等待不扣有效期、599999 毫秒重读、到时主动清理、读时失效、可重用凭据、64 项满额与 8 个占位失败释放。 |
| T01、T02、T03 | failed | `python scripts/gate.py` 中 qa | `50e8c1d7fe43` | 原全路由测试把所有非素材 POST 当成可验证调用，未为异步提交带必需凭据。改按契约区分支持验证的操作，保留逐入口来源检查，测试栈已清理。 |

| T04 | failed | `822bd35` | 独立 Subagent，两组按硬线及失败 AC 审查 | 200 混入大写错误状态可能被误判，取消时完整收到的 HTTP 200 用量可能漏记，结算事务临时错误需要有界恢复。 |
| T04 | failed | `f340502`、`275ddf4` | 独立 Subagent，两组补审 | 前述三项关闭。新增上传并行限制的等待队列可能被慢上传无限堵塞，改为独立的有限上传窗口，超额立即拒绝和超时断开。 |

| T04 | failed | `2375786` | 独立 Subagent，两组补审 | 一般慢上传已修。解析器在超限后清空当前文件，若未发结束边界就断开可能无法释放名额。改用已有的 truncated 检查，补超限断连和七路停写时恢复的组合回归。 |

## 交接

- 和讨论时不一样的：
- 需要你测的：

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- `python scripts/validate_docs.py --impact AIG-019` 与 `--downstream AIG-019` 无直接下游。共享严格终验的大写失败状态按上游 AC-06 在 `f340502` 修正，不改变基础同步宽松处理。异步传输中止时仅从已完整收到的严格 JSON 读取 Token，残缺正文不推算。本机结算临时失败时仅按原调用 ID 和 active 约束重试一次，不重发转写；持续数据库故障时任务报 INTERNAL，按原有重启清算处理遗留活动记录。

- 2026-12-21 受理事务与真实传输分开，复用 `beginCall` 的配置及凭据复核与断线回滚。上传独立限 8 份表单并行读入，30 秒未读完断开，不积压等待队列，单份上限 24,000,000 字节，限制 8 个活动任务，连预留容量在内最多 64 项，每项最多保留 1 MiB 的 UTF-8 结果 JSON。终态只保留摘要、状态和序列化结果或固定错误，主动定时清理并在查取和满额检查时复核时效。查询、取消及重放不触发选模。取消只发中止信号并等待同一任务在传输退出后结算，避免漏掉已获用量。进入结算时确定终态，写完调用记录才发布结果和验证。
- 沿用已批准的十分钟内存例外，未改持久化、工作台或同步留存。按[公开指南](../../integration/README.md#长录音任务)区分同机共享与单任务持有权限。异步基础与增强验证分别按实际格式和模式记录。仅显式提交可取得任务，恢复时只查原凭据。两单共享的正式小节和 ADR 等用户分别确认后按实交同步。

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
