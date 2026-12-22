# 按项目、用途、厂商和模型核对用量与耗时 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：无

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 保存可核对的归属、用途、上游次数和各类资源量 | `done` | AC-02 至 07、11、12、19。升级与旧记录、输入输出、取消、轮询重读和重启对照 |
| T02 | 区分排队、首次有效结果与完成 | `done` | AC-08 至 12、19。控制时间与分帧样本，验证首段前后失败和图像异步路径 |
| T03 | 按相同权限和筛选条件提供明细、四维分组与汇总 | `done` | AC-01 至 05、11 至 19。公共新旧视图、工作台授权和隔离、OpenAPI、SDK 与运行示例 |
| T04 | 在用量页追溯两项目并行结果 | `done` | AC-01 至 20。浏览器实测、HTTP 与 SDK 两项目对账、未授权访问、跨月和门禁记录 |
| T05 | 最终代码审查 | `done` | 独立上下文按硬线范围审查迁移、计量、用量界面、权限和失败路径证据，修复后复核 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01–T02 | passed | `python scripts/gate.py types lint unit` | `8f67b627ad63b46e` | 初步检查通过。实际时长、重启及失败需结合隔离 QA 取证。 |
| T03 | failed | `python scripts/gate.py types lint unit build` | `ab18c83d19819efe` | lint、unit、build 通过。types 报增强分页 Zod 管线输入类型不符，改为先校验单个十进制字符串再转换和检查上限。 |
| T03 | passed | `python scripts/gate.py types lint unit build` | `a9623fcb6099e5bf` | 分页管线修复，增强用量契约、SDK、示例和页面构建通过。随后新增行为测试需重验。 |
| T01–T04 | failed | `python scripts/gate.py` | `c03c364fb43cf840` | workflow、types、lint、unit、build 通过。隔离 QA 进入图像草稿恢复时 `image-studio.ts` 的 reload 等整页 load 超出统一的 5 秒。单独给该页导航 15 秒，保留 5 秒交互、恢复和提交次数断言。栈、卷和本轮镜像已自动清理。 |
| T01–T04 | passed | `python scripts/gate.py types lint unit build` | `7fc5d64e1b7522b4` | 分阶段计量后四门通过，180 项单测，包含丢失快照和历史未知值。流程门在 `c03c364fb43cf840` 通过，187 项工作流测试。 |
| T04 | passed | `python scripts/gate.py types lint` | `90ceb89ff8ff9e49` | 连续重启夹具通过类型与静态检查。 |
| T01–T04 | passed | `python scripts/gate.py types lint unit build qa` | `60cdb3bec3e9e54a` | 阶段回归，QA 716.8 秒通过。运行期间补了项目回执、取消与刷新断言，并更新读取次数方案。已清理本轮栈、卷、网络和镜像，后续按完整最终输入复验。 |
| T04 | passed | `python scripts/gate.py types lint` | `be5aa3f7692afdc4` | 首次重启前等持久证据可见，类型和静态检查通过。 |
| T01–T02 | passed | `python scripts/gate.py qa` 图像和计量部分 | `tests/integration/images.ts`、`image-output.ts`、`tests/unit/usage-metrics.test.ts` | AC-03、05、06、08 至 12、19。未外发零次，503 只重读，403 不重读，四位置只交付一张，无效图片不计生成耗时。两笔下载中断任务已确认的轮询合计分别 2 和 3，未完成下载次数未知。连续重启模拟厂商只收到一次提交、三次轮询、两次挂起位置的下载，恢复后仍为原请求，交付两张并保留生图耗时，未核实的次数不进样本。 |
| T03 | passed | `python scripts/gate.py qa` 历史兼容部分 | `tests/fixtures/upgrade.mjs`、`tests/integration/billing.ts` | AC-02、04、05、11、13、19。隔离空库演练前向升级后回滚，旧金额未返回。27 行跨页样本中成功率 23/25，排队均值 5 毫秒含零值，仅 2 个样本。损坏的数值不影响其他项，未知原因及用途不回显原串。 |
| T04 | passed | `python scripts/gate.py qa` Chrome 用量 | `tests/e2e/billing-ui.ts`、`.local/reports/billing-*.png` | AC-01 至 05、07、08、11、16。实看 1440 × 900 的概览、分组统计、日志、单笔与拒绝诊断。四维切换、跨月迟到响应、翻页、按 ID 和组合筛选通过，失败码与次数同组换行，实时详情标明已传输出。共享两笔仅一笔上报，总量 120、输入 100、输出 20。 |
| T04 | failed | `python scripts/gate.py qa` | `be5aa3f7692afdc4` | 368.2 秒，隔离 QA 完成连续重启、用量桌面及详细转写，长录音套件遇一次 SDK `GatewayError transport`，未收到响应头。该处为独立连接，日志不能确定具体步骤或断连原因。仅补测试失败阶段和耗时，不改变并发、断言、SDK 或重试。已清理栈、卷、网络、镜像和端口。 |
| T01–T02 | passed | `python scripts/gate.py types lint qa` 音频部分 | `tests/integration/transcription-jobs.ts`、`speech-controls.ts`、`realtime-transcripts.ts`、`realtime-asr.ts`、`capability-tests.ts` | AC-03、05、07 至 09、11、12、19。24,000,000 字节长录音、重复结算和排队取消通过，上次传输中断未复现。无效浮点 WAV 不计首音和时长，失败 PCM 流保留已传 0.25 毫秒。分轮转录三种打断均一次建连、输入 400 毫秒，输出按实际转发字节与采样率核对。独立识别没有输出音频。 |
| T01–T03 | passed | `python scripts/gate.py types lint qa` 公共契约与计量 | `tests/integration/public-api.ts`、`chat-stream.ts`、`vision.ts`、`project-limits.ts`、`tests/unit/openapi.test.ts` | AC-03 至 13。SDK、HTTP、OpenAPI 与示例一致，原视图字段未扩展。文本首段前后取消保留各自证据。六路受理五路实际外发，五个首段、六个排队样本。跨月活动占用与受理月各自正确，回执丢失不重复计次。 |
| T03–T04 | passed | `python scripts/gate.py types lint qa` 两项目与授权 | `tests/integration/usage-metrics.ts`、`projects.ts`、`project-limits.ts`、`tests/e2e/projects.ts` | AC-01 至 05、11 至 20。同名不同默认模型同键并发，重放不增量，异体冲突，跨读、跨引用拒绝无外发。甲触顶后乙仍可用，甲改名解除后仍归同组。甲乙各受理两次，只有甲拦截一次。按原请求对照四维分组与各自 SDK 和直连。匿名、混用、重复、停用、撤销、换证、到期与伪造管理访问均核对，恢复共享后项目数据不可见。实看 `.local/reports/projects-usage-summary.png`、`projects-limit-log.png`、`projects-locked.png`。打开详情撤权、退出后迟到 200、有效会话刷新均清屏。 |
| T01–T04 | passed | `python scripts/gate.py types lint qa`、`python scripts/gate.py --status` | `b1ce75e5a2623a8e` | 代码 `38ef006`，最终 QA 707.2 秒通过。workflow 187 项沿用 `c03c364fb43cf840`，unit 180 项及 build 沿用 `7fc5d64e1b7522b4`，声明输入未变。隔离栈、卷、网络和镜像已清理，18787 和 19090 均释放。真实厂商已用 0，剩余 50。 |
| T04 | passed | `deploy/package.ps1 gateway`、Compose 重建 gateway、`GET /health` | `0aea515f8ba4` | 两次核对活动数为 0。镜像包已导出，容器与 latest 一致且 healthy，仍仅 127.0.0.1:8787，健康接口两次返回 ok。保留原配置、数据库和卷。旧镜像 `418b2d0e4b03` 确认无引用后删除，复查只留当前镜像。 |
| T04 | passed | 用户人工验收 | [同场交接](#交接) | 2026-12-22 用户原话「027、028 都通过，归档推送后继续下一批。」 |
| T05 | failed | `a0e1b6f..1da69d9` | 四个独立 Subagent 只读审查 | 覆盖迁移、计量、音频与实时、公共契约、授权投影、用量页及失败路径。发现重启可能使用落后读数、无效图像或终验失败整段音频误计、详情未标已传口径，取消、打断、会话失效与退出后迟到响应需补证。 |
| T05 | failed | `1da69d9..655d8ec` | 四个独立 Subagent 补审 | 无效图像、整段解码失败、打断音频、取消和撤权已修。发现每次外发前等待写入可能越过时限，写失败也不能保证清除旧次数。另需保留有效会话刷新后重新解锁的回归。 |
| T05 | passed | `655d8ec..ed8b534` | 四个独立 Subagent 补审 | 分阶段确认读取次数、续查领取、Qwen 下载、失效锁屏、有效会话刷新、回执及排队取消证据通过。建议补实测续查期间再次重启。 |
| T05 | failed | `ed8b534..ac99a2d` | 独立 Subagent 补审 | 已覆盖连续重启。模拟厂商开始下载不能证明独立快照已提交，首次重启前应显式等到证据可见。 |
| T05 | passed | `ac99a2d..51968c2` | 独立 Subagent 补审 | 首次重启前限时等待轮询与生图观测证据，保留独立断言。补审通过，无遗留阻断。 |
| T05 | passed | `51968c2..38ef006` | 独立 Subagent 补审 | 长录音测试只增加固定阶段和用时，原始异常保留，不重试、不打印请求或凭据，不改变七个阶段的执行顺序与断言。 |

## 交接

- 和讨论时不一样的：无。
- 需要你测的：与 AIG-027 同场，在桌面「用量」按项目、用途、厂商、模型分组并组合筛选，从「统计」和「明细」核对失败与拦截原因、样本数、零值与「—」、排队和首段耗时。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-22 归档对账。六个代码提交见[已归档](../../backlog.md#已归档)，交接后无回修或延后，无活动下游。规划 26、27 组合验收通过，隔离 QA 已对照两项目同键、拦截与解除、原请求 ID 和四维报表。HTTP、OpenAPI、类型、SDK 与示例保留原用量响应，增强视图显式选择。两单均未调用真实厂商，无法据此核实实际价格或扣费，规划 28 的金额预算仍须单审。
- 2026-12-22 按 AC-05、11、12 仅持久化可确认完整的读取次数。下载途中重启无法从旧快照确定最后一次重读有无发出，不能把部分次数当作总量。轮询完成先保存已确认的轮询次数，续查领取时同一条 SQL 取出旧证据并撤下将重新累计的读数。普通调用按结算实数记，未完成阶段跨进程保持未知。模拟厂商独立对照两笔任务的实际下载和重读，保留精确的轮询、推理、交付与生图观测证据。计量写入不阻塞每次读取。

- 2026-12-22 从 `a0e1b6f` 接手，两单均无回修，testlog 无待同步项。上游四单提交和依赖路径齐全，迁移 009 已接入。复用限额判定月与同键跟随者独立拦截，不重算项目占用。

- 2026-12-22 开单复核。独立复核了限额与报表契约。明确拦截不进耗时均值，输入与输出 Token 分别记录样本数，缺证据不补零。工作台、共享、旧记录及未知用途可按分组回查。保留旧视图的项目字段限制。
- 规划 27，本单厂商外呼已用 0，剩余 50。已使用隔离 QA，模拟不占额。确需真实复验先按[授权](../../../AGENTS.md#14-项目专属)核余量、限本轮次数、逐批记累计，含失败、轮询、下载、重连与回修。不操作个人库、卷或真实项目身份。
- SYS-05、SYS-03 以[现有汇总](../../../apps/api/src/modules/billing/reports.ts)和[项目用量回归](../../../tests/integration/projects.ts)为基线。[旧报表测试](../../../tests/integration/billing.ts)要求默认视图拒绝项目分组且不带项目字段。增强视图显式选择，不放宽旧契约。规划 26 的限额拦截与已受理记录分列，不能从月度活动条数推断跨月并发。
- 从[受理](../../../apps/api/src/modules/billing/billing.ts)、[实际传输](../../../apps/api/src/common/http.ts)、[实时桥接](../../../apps/api/src/modules/realtime/live.ts)、[图像续查](../../../apps/api/src/modules/images/jobs.ts)和流解析处核对统计。注意手选和共享基础调用可能没有路由快照。保留[现有能力测试](../../specs/gateway.md#工作台能力测试)和[用量口径](../../specs/billing.md#token-用量)。
- 按[复验步骤](../../howto/verification.md)在隔离 QA 组合两项目，记录测试位置、样本与指标、清理、兼容与未覆盖条件。按[独立审查](../../howto/final-review.md)及[机器门](../../howto/archive.md#机器门输入)取得交接证据。触硬线的提交写明改动。运行变更验证通过后按[本机重部署](../../../deploy/deploy.md#本机重部署)操作。
- 接手两单交接、回修和归档。按[同场验收](../../howto/relay.md#同场验收)一次汇报、分别等用户明确确认，部分确认只归档对应单元，不提前 Promote 另一单。两单均归档、归档门通过、推送且工作树干净后，核对无后继与仍有待办，按[分批指南](../../howto/multimodal-batches.md#自动衔接)自动新开下一批本地编排。相关契约和组合结论留供阶段汇总，不能据此批准金额预算。
