# 精简语音合成、实时对话和语音识别 - 执行计划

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
| T01 | 语音合成只留整段，删除流式合成、字级时间轴和相关专用依赖 | `done` | AC-01、02、07、08。试听、下载、取消，核对完整音频及无效输入，回归文本流与实时音频 |
| T02 | 实时对话移除分轮转录，保留正常语音进出与打断 | `done` | AC-03、07 至 09、11 至 15。手动和自动各两轮，打断后继续，隔离迟到帧，核对身份、票据和撤权 |
| T03 | 识别保留普通文件转写与试转写，移除增强选项、长录音任务、独立实时识别和共用字幕逻辑 | `done` | AC-04 至 09、11。验证正常、无效、超限和取消，确认麦克风仍可对话 |
| T04 | 同步清理用途、设置、能力测试、报表、协议、依赖、OpenAPI、SDK、接入指南与示例 | `done` | AC-07 至 15。只验现版本，核对六项已移除、基础接口可用、权限、用量和限额。验证桌面实际渲染并跑完整机器门 |
| T05 | 最终代码审查，重点核对模型设置、项目权限、实时连接和用量 | `done` | AC-01 至 15。按[最终审查](../../howto/final-review.md)独立复核硬线改动并记录结论 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 至 T04 | failed | `python scripts/gate.py` | `d614c1d89523fdfb` | workflow、types、lint、unit、build 通过。隔离 QA 完成桌面验证后发现旧 4.0.0 快照要求合成 streaming。按 AC-07 移除快照，改验当前 DefaultCatalog，仍拒绝额外字段。测试栈已清理，修复见 `269c702` |
| T01 至 T04 | failed | `python scripts/gate.py types lint unit build qa` | `cc23f48462e63b15` | 现版目录通过。移除增强识别用例后，百炼文件转写用例隐含的“无默认项”前置失效，实际由普通默认模型正确受理。已在 `b809dce` 显式清空测试默认项，保留 422 和零外发断言。测试栈已清理 |
| T04 | failed | `python scripts/gate.py types lint unit build qa` | `9adba9a940eeeeac` | 桌面、SDK 和实时回归通过。限额测试取 WAV 发生在快照后，模拟下载 54 次、预期 53 次。已在 `9b22b21` 调整样本准备顺序，保留所有调用计数的严格比较。测试栈已清理 |
| T01 至 T04 | passed | `python scripts/gate.py types lint unit build qa` 中 Chrome 桌面实看 | `.local/reports/speech-complete.png`、`auto-capture.png`、`recognition.png`、`qwen-file-trial.png`、`settings-purposes.png`、`capability-tests-results.png` | AC-01 至 07。隔离工作台 `/` 的整段结果可播放和下载，实时自动收音可停止或断开，录音只显示全文与复制。设置的试转写显示“第一句。后一句。”，用途默认项和能力测试可操作。麦克风和厂商为模拟 |
| T01 至 T03 | passed | `python scripts/gate.py types lint qa` 中语音与 SDK 行为测试 | `tests/integration/public-api.ts`、`verification.ts`、`sdk.ts` | AC-01 至 08、11、12。Chrome 解码 WAV 与 MP3，PCM 字节、取消和整段下载通过。无默认项、非法字段、损坏或超限文件拒绝且不计次，300 秒百炼文件成功、301 秒被拒。三种实时协议各两轮，打断后继续。默认项切回或工作台停用恢复后，旧票无新增外发和账单，旧连接关闭。SDK 与直接调用示例一致 |
| T01 至 T04 | passed | `python scripts/gate.py types lint qa`、`python scripts/gate.py workflow unit build`、`python scripts/gate.py --status` | `9b22b21`，六门同一指纹 `8e7d3c6120963940` | AC-01 至 15。workflow（187 项）、types、lint、unit（147 项）、build、qa 全通过。11 项用途、21 个 HTTP 操作，旧入口和字段不可用。回归文本流、图像任务、文字设计与已填音色 ID。隔离栈和测试库、图片、密钥卷已清理，真实厂商外呼 0 次 |
| T02 至 T04 | passed | `python scripts/gate.py types lint qa` 中项目隔离及限额 | `tests/integration/projects.ts`、`project-live.ts`、`project-limits.ts`、`project-calls.ts` | AC-08 至 15。共享模式拒绝夹带认证，项目缺证、伪造、重复、过期、撤销、停用、越权管理或跨读受限。工作台缺同源、混用身份、会话失效，项目换证、跨路径、过期、重放握手被拒。手动和自动各两轮后撤权断开，各结算一次 22 Token，释放并发。超月限拒绝未外发，令牌轮换及重启后归属正确 |
| T04 | passed | `deploy\package.ps1 gateway`、本机 Compose 仅重建 gateway、核对镜像与 `GET /health` | `deploy/codexu-ai-gateway.tar`、镜像 `40d1c70cfe97` | 2026-12-22 本机沿用配置和数据卷，仅监听 `127.0.0.1:8787`。容器与 latest 镜像 ID 一致，healthy，健康检查返回 `{"ok":true}`。确认旧镜像 `2ce62b6ba726` 无引用后删除并复查，仅留当前版本 |
| T04 | failed | 不带凭据的本机公开 GET | `9b22b21` | 健康正常，但 `/v1/models`、`?view=purposes`、`?view=speech` 及 `/v1/voices` 均为 500。四条查询共用的模型读取将未注册协议直接交给当前协议表。只在隔离 QA 注入异常记录，不查看个人库、卷或日志 |
| T04 | passed | `python scripts/gate.py qa` 中 `currentCatalogOnly` | `tests/integration/purposes.ts` | AC-07、08。向隔离库注入下线和未知协议、错误类型的音色字段、空模板及下线用途。四个公开目录、工作台目录和设置保持一致，按别名或显式绑定调用异常配置返回 422，未外发也未计费。有效默认合成仍返回 MP3。查询后四条配置仍在，测试结束清除样本 |
| T01 至 T04 | passed | `python scripts/gate.py types lint unit build`、`python scripts/gate.py workflow`、`python scripts/gate.py qa`、`python scripts/gate.py --status` | `a71eb27`，六门同一指纹 `6f63c7380e07bcc1` | AC-01 至 15 完整复验。workflow（187 项）、types、lint、unit（147 项）、build、qa 通过。项目下线用途未改变本项目和另一项目的目录，项目限额、撤权、重启及跨身份拒绝仍通过。QA 栈、测试库和卷已清理，真实厂商外呼 0 次 |
| T04 | passed | `deploy\package.ps1 gateway`、Compose 重建 gateway、`GET /health` 和四个本机公开 GET | `ae7b43ccb108`、`deploy/codexu-ai-gateway.tar` | 沿用配置和卷，仍仅监听 `127.0.0.1:8787`。容器与 QA 及 latest 镜像 ID 相同，healthy，健康返回 `{"ok":true}`。删除无引用旧镜像 `40d1c70cfe97` 前后各复核一次，均为 200 且结构正确。用途 11 项，模型目录 4 项，音色 60 项，合成操作 1 项。只留当前镜像 |
| T01 至 T04 | passed | A 人工验收 | [交接](#交接) | 2026-12-22 用户确认「两个都通过，归档并推送吧。」AIG-030 整体验收通过，覆盖整段试听与下载、文件转写、麦克风对话、打断后继续及界面删减。 |
| T05 | failed | `269c702` | `eeb21b0..269c702` | 独立 Subagent，发现共享默认项和工作台模型切换恢复后旧票可用、SDK 等待期间可变参数影响 PCM 解析、接入材料和测试仍有旧术语。已在 `b809dce` 修复 |
| T05 | passed | `b809dce` | `269c702..b809dce` | 独立 Subagent，复核实时默认项与工作台目标版本、SDK 发送前快照和文档修订，原问题已修复，未发现新增阻断。本会话在隔离 QA 确认新增实时回归通过 |
| T05 | passed | `9b22b21` | `b809dce..9b22b21` | 独立 Subagent，核对 WAV 下载的计数来源和快照范围，限额拒绝断言未削弱，未发现新增问题 |
| T05 | passed | `a71eb27` | `9b22b21..a71eb27` | 独立 Subagent，目录与选模共用协议范围和配置校验，项目范围条件保留，不回退显式绑定。复核新增隔离用例，未发现新增阻断。未单独构造损坏的连接配置 |

## 交接

- 和讨论时不一样的：无
- 需要你测的：用一句不含隐私的短句试听并下载整段 MP3 或 WAV，上传同一文件核对全文。用真麦克风对话，打断后继续。确认工作台和用途设置里已无六项扩展。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |
| 2026-12-22 | 请在本执行会话继续排查修复再交接，按当前有效协议和用途限定读取，保证基础目录正常，避免无效或已移除配置拖垮当前目录。 | 做了 | 限制模型和用途查询，拒绝无效选模，补全隔离测试和本机只读复核 | `a71eb27` |

## 决策与偏差

- 2026-12-22 用户明确网关尚未投入使用，六项直接删除。不排查外部旧调用方，不做兼容层、配置迁移、历史分类或升级回归。不清库。
- 三类功能共用[用途表](../../../packages/contracts/purposes.ts)、设置和客户端，合为一单同场验收。独立复核确认两种自定义音色及普通回复文字与六项可分离，按[范围表](./spec.md#目标)保留。已列握手与权限回归。
- 2026-12-22 用户批准本单并要求另开会话实施。独立执行至方式 A 交接，不进入原多模态自动接力。
- 实施时核对[语音控制器](../../../apps/api/src/modules/speech/speech.controller.ts)、[实时领票](../../../apps/api/src/modules/realtime/realtime.controller.ts)、[目录](../../../apps/api/src/modules/models/models.controller.ts)与[客户端](../../../packages/sdk/index.ts)。按[回归与复验](../../howto/verification.md)在隔离环境验证并用 `python scripts/gate.py` 确认完整结果。归档时同步[产品边界](../../context/product.md)、[多模态规划的已交付部分](../../context/multimodal.md)和导航引用。
- 同版本破坏性删减将 OpenAPI 的版本从 4.19.0 调至 5.0.0，HTTP 前缀仍为 `/v1`。整段 MP3 能力测试仍实际解码，保留共用依赖 `mpg123-decoder`。不使用真实厂商或个人业务数据。
- 2026-12-22 交接前的目录阻断按 AC-07、08 修复，未恢复历史兼容、修改迁移或访问个人库和卷。仅用获准的四个本机公开只读目录复核。
- 2026-12-22 同场验收分别记录。已核对四笔代码提交及 `a71eb27` 的回修与补审，无延后项。下游 AIG-031 沿用 11 项有效用途，共享直连的归属与权限变化由下游单独同步。沿用同一交付版本的全量机器门结果。
- [语音范围与留存](../../adr/0009-voice-scope.md)取代旧语音决策。六项扩展退出规划，独立对齐和参考录音创建音色仍待单独评审。
