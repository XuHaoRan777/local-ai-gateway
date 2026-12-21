# 按请求追踪调用失败和重复计费风险 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：本单元已完成。归档门通过且工作树干净后，按分批授权衔接下一批编排。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 对照外发和结果证据，按请求区分预检、选模、上游、终验和网关异常 | `done` | AC-01 至 AC-04、AC-11、AC-12。用路由、文本、助手、定位、语音和转写测试核对响应头、模拟收包、原错误体、调用与脱敏 |
| T02 | 追踪文本流、音频流和两种实时会话的中断与错误 | `done` | AC-05、AC-08、AC-10、AC-11、AC-15。默认和显式事件、首段前后、票据、异常帧、断连及用量对照 |
| T03 | 从生图和长录音任务查回原受理及失败诊断 | `done` | AC-06、AC-07、AC-11、AC-13、AC-14。提交与轮询分别模拟 503，对照两种视图和日志。检查重放、排队、取消、重启、部分交付、越权与原任务计量 |
| T04 | 在已有工作台调用详情按 ID 核对失败和风险 | `done` | AC-09、AC-11 至 AC-13。复用[升级演练](../../../tests/fixtures/upgrade.mjs)验证 004 到 005 旧调用不变和可空诊断，再验重启清算、日志范围和实际浏览器渲染，核对公共用量不变 |
| T05 | 用直连与同版本 SDK 复验请求关联、诊断和兼容行为 | `done` | AC-01、AC-03、AC-05 至 AC-08、AC-10、AC-11。OpenAPI 和原严格结构、帧协议、示例及仓库外消费对照，异常不触发重发 |
| T06 | 最终代码审查 | `done` | B 全部 AC、硬线差异与行为证据，由未参与实现的上下文按[审查范围](../../howto/final-review.md)独立只读审查 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01～T05 | failed | `python scripts/gate.py types lint`、`python scripts/gate.py qa` | `.git/workflow/` | 类型门发现 Fastify 适配器类型、对齐单测参数和 SDK 类型收窄问题，按实际使用接口修正。QA `aa1f7f07789d` 的新断言误认为轮询 503 只查一次。现有 `retryRead` 允许查询重读一次，实际提交 1 次、查询 2 次。保留恢复规则，按提交与查询分别断言。QA 栈与卷已清理。 |
| T03 | failed | `python scripts/gate.py qa` | `.git/workflow/qa.log` | 隔离栈 `c05bce8a8267` 的新增跨空间检查占用了既有工作台用例的同一幂等键，异体再次提交按契约返回 409。将原 ID、跨空间输出拒绝并入既有用例，栈和卷已清理。 |
| T01～T05 | failed | `python scripts/gate.py workflow types lint unit build qa` | `.git/workflow/qa.log` | `3df4db9a4c02` 升级演练、图像重启恢复、Chrome 详情及两类实时会话通过，公共接口检查将模型不支持的比例一概按 400 输入错误判断。按实际选择后的能力检查，比例、分辨率及超额参考图显式断言 selection。选模前拒绝的对齐 MP3、无法计时的布局另验 validation。隔离栈、镜像与卷已清理。 |
| T02～T05 | failed | `python scripts/gate.py types lint unit build qa` | `.git/workflow/qa.log` | `5b3a2a30fd66` 通过新增实时握手 403、十个并发同键生图及长录音凭据、重放、排队取消与发送后取消。新断言遗漏音频已收到的 HTTP 200，深比较失败。按实际兼容契约同时核对 200 和 ID，握手 403 另核对客户端已有领票 ID。栈和卷已清理。 |
| T01～T05 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/gate.py --status` | `.git/workflow/`、`.local/reports/billing-diagnostic.png` | 代码指纹 `8744c5c92413f225`。门记录见 `gate.json`，提交后 `python scripts/gate.py workflow` 也在同一指纹通过（187 项），其余五门按本次输入重验，单测 163 项。QA `30ac7d01bb8d` 写入仅限本轮隔离栈，升级演练回滚，运行结束后删容器、卷、网络和 QA 镜像。厂商外呼 0，剩余 50。逐项观察见下。 |
| T06 | failed | `7228933..94a7feb` | [审查范围](../../howto/final-review.md) | 独立 Subagent 按 AC-01 至 AC-15 审查 62 个文件和行为证据。发现四组问题。就绪后的实时错误可声称未发，直连示例可折叠重复键。空响应、回执和部分厂商错误响应误报成品，生图诊断受输出选项影响。恢复轮询丢失已落盘结果证据。助手不支持识图归类错误。修正后按差异补审。 |
| T01～T05 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/gate.py workflow`、`python scripts/gate.py --status` | `.git/workflow/`、`.local/reports/billing-diagnostic.png` | `ff08109f68c0f970` 六门同指纹通过，187 项工作流、163 项单测、63 组 QA 通过记录。AC-01 至 AC-15 全部复验。隔离栈 `f25d90a5431f` 升级回滚，容器、卷、网络和镜像清理完成，18787、19090 无监听。外呼 0，余 50。补审涉及的观察见下。 |
| T06 | failed | `94a7feb..a59f048` | [审查范围](../../howto/final-review.md) | 原独立 Subagent 确认首次四组问题均已修复，发现 AC-03、04、06 的回归。空错误数组在 JS 中为真，带合格图片的同步部分交付可能降为未知。改按实际提取的结果保留接收证据，补验带空数组和带警告两种情况。 |
| T01～T05 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/gate.py workflow`、`python scripts/gate.py --status` | `.git/workflow/`、`.local/reports/billing-diagnostic.png` | `05125208df805c25` 六门通过，工作流 187 项、单测 163 项、QA 63 组通过记录。AC-01 至 AC-15 全部重验。AC-03、04、06 在 [图像任务](../../../tests/integration/images.ts) 分别携带空的 errors 数组或警告，带和不带 output 共四种组合。一张保存成功、一张下载失败，普通和输出查询与日志均为 result/received，保留成品和缺图提示，不含上游警告原文。QA `5e3096daad9b` 迁移演练回滚，容器、卷、网络及镜像已清理，两个端口无监听。外呼 0，余 50。 |
| T06 | passed | `a59f048..c0dedb2` | [审查范围](../../howto/final-review.md) | 原独立 Subagent 补审 6 个差异文件及 AC-03、04、06 的新增风险。四种部分交付均保留合格图、缺图提示及已收结果的证据，拒绝、排队及异步查询未受影响。前次四组修复已在上轮核对。AC-01 至 AC-15 及硬线独立审查闭合，无遗留阻断。 |

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

### 隔离回归观察

- AC-01、02、12 见 [路由](../../../tests/integration/routes.ts)、[直连](../../../tests/integration/public-api.ts)、[音色](../../../tests/integration/voices.ts)、[对齐](../../../tests/integration/speech-alignment.ts)与 [SDK](../../../tests/integration/sdk.ts)。非法 Host、异源、跨站、业务认证、缺工作台头均拒绝。自报 ID 和风险头不覆盖网关值，响应体 ID 与当次头一致。非法 Schema、对齐 MP3 在选择前拒绝。缺默认、停用、比例与格式不支持、旧目标和并发不足在选择时拒绝。均未发出，只有 BUSY 可稍后重试，未受理不计量或更新验证。
- AC-03、04、11 见 [共用断言](../../../tests/integration/public-helpers.ts)、[结构化与图文](../../../tests/integration/structured.ts)、[工具](../../../tests/integration/chat-tools.ts)、[助手](../../../tests/integration/images.ts)、[定位](../../../tests/integration/detection.ts)、[合成](../../../tests/integration/speech-controls.ts)、[转写](../../../tests/integration/transcription-options.ts)与[工作台试用](../../../tests/integration/transcription-check.ts)。逐类比对模拟收包、原响应、请求 ID 和日志。403 明确拒绝，408、断连、超时和片段为可能受理，截断不算收齐。完整结果的结构错误、助手非法草稿、时间轴越界和音频下载失败保留已收结果。模拟签名、密钥、提示词、异常字段名与厂商错误正文不出现在诊断和排障输出，厂商未收到选择头。
- AC-05、10 见 [文本流](../../../tests/integration/chat-stream.ts)、[音频流](../../../tests/integration/speech-controls.ts)。两种文本协议首段前有 HTTP 错误，首段后默认和扩展 SSE 的 ID、已知用量与原记录对应，只有显式选择有诊断。长度截断沿用 done，流被取消、超时或中断后没有伪造成功或音频尾部错误正文。每次发生故障的推理仅提交一次。
- AC-06、13 见 [图像](../../../tests/integration/images.ts)、[输出视图](../../../tests/integration/image-output.ts)、[用量](../../../tests/integration/billing.ts)。10 个并发同键请求有 10 个 HTTP ID、一个首次 ID、一次提交和一次受理。切换默认后同体仍恢复，异体 409。素材缺失时外发 0 次。提交 503 与轮询 503 均只提交 1 次，后者查询 2 次，轮询 403 查询 1 次，均不把查询拒绝写作原提交被拒。部分交付保留图片和提示。重启后有上游号只查，未知提交待核实。跨空间查任务、报告、读取和引用素材均拒绝，不返回原 ID 或原诊断。同键跨空间的原 ID 不同。
- AC-07、14 见 [长录音](../../../tests/integration/transcription-jobs.ts)。缺失、重复、非法或以请求 ID 充当凭据均拒绝。无关有效键查询和取消与过期一致。异体冲突、同体并发重放及重复取消不重复受理。五笔传输占满时第六笔排队取消未发，前五笔发出后取消为可能受理。已收结果后格式或上限错误可查，重启后查无原任务不下风险结论，原日志为中断。
- AC-08、15 见 [握手](../../../tests/integration/live-fixture.ts)、[分轮转录](../../../tests/integration/realtime-transcripts.ts)、[独立识别](../../../tests/integration/realtime-asr.ts)与 [SDK](../../../tests/integration/sdk.ts)。仅领票不计量，无效、过期、跨路径、已用、异源和业务认证握手未泄露原 ID。选择跟随票据，握手不能改写。旧目标、失效配置与占满并发在连接上游前拒绝。核对厂商 403、握手超时、轮中失败、打断、迟到帧及断连。受理后每会话一条，错误帧和日志按领票 ID 关联。
- AC-09、13 见 [迁移演练](../../../tests/fixtures/upgrade.mjs)、[用量](../../../tests/integration/billing.ts)及 [Chrome](../../../tests/e2e/billing-ui.ts)。004 到 005 旧调用保留且无回填。按调用、请求或图像任务 ID 定位。工作台来源先限空间与来源再分页，公共汇总不含诊断。跨月、零和缺失 Token 口径不变。实看 `/` 的「用量 → 调用日志」按请求 ID 打开的 1440×900 详情，显示厂商调用、明确拒绝、直接重试否及先核对账单，未显示输入标记或厂商原文。
- AC-01、10、11 见 [OpenAPI](../../../tests/unit/openapi.test.ts)、[异常输入](../../../tests/unit/sdk.test.ts)及 [仓库外消费](../../../tests/integration/sdk.ts)。原严格结构和默认帧兼容，选择头非法或重复时 400 且不领票。缺项、重复、畸形及矛盾扩展不产生安全重试判断。连接无帧时保留可得 ID。两种示例均可运行，排障只使用分类和 ID，不输出工具参数、票据或任务凭据。

### 初审修复复验

- AC-02、04 [助手与生图](../../../tests/integration/images.ts)用合法图片搭配未开放识图的助手，保持 400 INVALID，明确为 selection/not_sent，模拟收包、受理数不变。
- AC-03、04、06 [直连](../../../tests/integration/public-api.ts)收到 202 仅任务号、204 空正文和 MiniMax 非零错误码时均为 possible。[生图](../../../tests/integration/images.ts)的 200 拒绝、排队按有无 output 两种提交及两种查询核对，分别为 rejected 和 possible。异步提交明确拒绝时亦保留证据。没有改原错误体、用量或成功判据。
- AC-06、09、10 [重启](../../../tests/integration/image-output.ts)并排验证两个已收到结果的任务，恢复后一个继续下载，另一个查询 503。后一笔首次查到成品、重启后查询含重读共查 3 次，已保存图片保留。SDK 两种查询与日志同为 polling/received，各只提交一次。
- AC-05、08、10 [异常流](../../../tests/unit/sdk.test.ts)在文本首段或实时 ready 后伪造未发送，SDK 报协议错误，保留已知 ID。两种流的直连示例分别对照正常风险、矛盾、重复对象或重复内部字段，只有有效诊断输出风险。

### 验证范围和约束

- 2026-12-22 外发在推理请求交给传输层时标记。完整 HTTP 包仍需核实协议是否明确表示截断，音频下载、图像轮询和本地校验不改写原提交。图像任务事务提交回执丢失时保守提示可能受理。SDK 保持运行时仅复制自身目录的用法，独立校验诊断与重复键。

- 2026-12-21 编排基线 `eb8be18`。上批归档门通过，活动单元、待人工验收和 testlog 待同步均空。只读本机目录未核实规划 13、14 的分割和 17 的独立对齐上游，见 [Backlog](../../backlog.md#待开单元未批准按建议顺序)。本批按[批次顺序](../../howto/multimodal-batches.md#批次顺序)单开 22，消费 02 的目录和已交付调用路径。
- 2026-12-21 独立只读复核草案后，明确[提交与轮询](../../../apps/api/src/modules/images/jobs.ts)同遇 503 分阶段记录，原提交的进度单独判断。[长录音](../../../apps/api/src/modules/speech/transcription-jobs.ts)重放与取消仍给摘要，GET 读终态诊断。实时重新领票与原票重试分开。复核后无未决冲突，沿用分批授权。此处为开单复核，T06 仍须独立审查实现和取证。
- 现有 [HTTP 错误](../../../apps/api/src/common/errors.filter.ts)与[早期拒绝](../../../apps/api/src/main.ts)分开处理。[OpenAPI](../../../apps/web/public/openapi.json)限制错误体、任务体与 SSE 字段，[SDK](../../../packages/sdk/chat.ts)对错误事件还校验字段数与重复键。保留默认结构。核对同码不同阶段、恶意字段名、异常上游原文、配置变更与发送竞态，不能只按错误码、HTTP 状态或有无调用行判断是否外发。
- [调用记录](../../../apps/api/src/modules/billing/billing.ts)在外发前建立，[重启清算](../../../apps/api/src/database/db.ts)不补发。保持 [Token 口径](../../adr/0002-token-usage.md)。按失败点传递证据，只有实际推理请求影响重复计费风险，轮询、匿名下载、文档抓取和本地结算均不当成新推理。区分本次 HTTP 和原任务，任务查无结果、流失联及无证据的历史行均不可推断免费重试。
- 验证沿用[隔离 QA](../../howto/verification.md#隔离-qa)与机器门 `python scripts/gate.py`。交审前按门指纹核对全量结果，记录每条 AC 的实际观察、相关文件、模拟外发次数与测试数据清理。用浏览器检查既有详情。审查通过并验证后按[本机重部署](../../../deploy/deploy.md#本机重部署)处理运行变更。不得直接操作个人库和卷。
- 外部调用额度按[项目协议第 14 节](../../../AGENTS.md#14-项目专属)计，本单已用 0 次，剩余 50 次。编排只查本机目录。实际仅用隔离模拟，验证网关行为，不推断真实厂商是否扣费。若需外呼，先复核授权与余量，限次并逐批记账。
- 接手对象为同一项目主目录的 AIG-022 本地执行会话。B 验收取得全证据、独立审查后自行 Promote 和归档，不推送。批尾在归档门通过、工作树干净后，依[自动衔接](../../howto/multimodal-batches.md#自动衔接)检查后继会话并自动新开下一批编排。先复查 13、14、17，仍缺上游时按 23、29 同场验收的前置和方式复核。

### 交付与对账

- 2026-12-22 代码提交 `94a7feb`、`a59f048`、`c0dedb2`。独立审查发现均在 B 验收前修复，无用户回修、延后或另需验收的事项。按 `python scripts/validate_docs.py --impact AIG-022` 复核 SYS-04 的六个目标。产品定位、计量口径、语音及长录音留存边界不变，沿用 ADR 0002、0006、0007。无待同步修正，`--downstream AIG-022` 未发现依赖本单元的活动单元。
- 按[本机重部署](../../../deploy/deploy.md#本机重部署)运行 Compose 配置与实例检查、`.\package.ps1 gateway`，导出 `deploy/codexu-ai-gateway.tar`。活动调用数为 0 后仅重建 gateway。容器和 latest 均为 `32f015c34462`，与最终 QA 使用的镜像 ID 相同。健康为 healthy，`127.0.0.1:8787/health` 返回 `{"ok":true}`，OpenAPI 4.14.0 包含四个诊断字段。原镜像 `9a57c06fefbf` 已确认无引用并删除，仅保留本项目 latest，复查健康正常。未直接操作个人库和卷，未推送。
