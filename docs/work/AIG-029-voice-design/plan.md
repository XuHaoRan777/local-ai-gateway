# 用文字设计音色并在创建空间内试听、合成和删除 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`in_progress`
- 归档状态：`active`
- 当前任务：T04
- 阻塞：无
- 下一步：按正常顺序跑完全量隔离回归、复核最终硬线，验证通过后重部署并按本单额度做文字复验。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 识别已授权目标并在本空间创建、查询和核对音色 | `in_progress` | AC-01 至 04、07 至 10、13、14、17。协议与前向迁移、受理事务、拦截及重启测试 |
| T02 | 在原目标按 ID 合成、停用并核对远端删除 | `in_progress` | AC-04 至 14、16、17。两项目、共享和工作台逐动作验证，含跨空间、旧入口绕行、改绑、断连、并发及迟到结果 |
| T03 | 交付桌面设计与试听流程、直连及 SDK，核对用量和留存 | `in_progress` | AC-01 至 17。真实桌面渲染、可运行示例、OpenAPI、仓库行为测试、旧数据与六门结果 |
| T04 | 独立审查最终硬线差异与失败路径，复核修复后交接 | `in_progress` | AC-01 至 17。审查结论、最终门记录、本机部署与授权范围内的真实复验，登记人工项 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| 编排 | `passed` | `python scripts/validate_docs.py --archive-gate`、`git status --short` | `cc4e909`、`e5f5234` | 规划 26、27 均归档。开单前工作树干净，无其他活动单元、待同步修正或重复执行会话 |
| 编排 | `passed` | 本机只读 `GET /v1/models?view=purposes`、`GET /v1/voices`、`GET /studio/settings` | 2026-12-22 型号及地域核对 | 当前整段目标为已启用的百炼北京独立业务空间连接，标准 Bearer，Qwen TTS 3.1 Plus，公开目录有 4 个合成音色。未调用厂商，未证明账号有设计权限 |
| 编排 | `passed` | 两个独立只读上下文复核草案，对照现行规格、代码与厂商协议 | `spec.md`、`python scripts/validate_docs.py --impact AIG-029` | 已澄清跨空间同 ID、受理判重顺序、目标身份、错配回执、原请求追踪和未决删除复核。无其他活动消费者。此为开单复核，最终代码另审 |
| T01 至 T03 | `passed` | `python scripts/validate_docs.py`、`python scripts/gate.py types lint unit build` | 开发中间核对 | 入口文档通过，开工前工作树干净。补齐测试入口和修正指南响应头示例后四门通过，最终版本以末轮机器门为准 |
| T03 | `failed` | `python scripts/gate.py qa` | 隔离栈 9ad2f25fc463 | 原路由遍历假定所有模型 POST 除取消外均有推理诊断，刷新为管理操作。修正断言并覆盖带 ID 的合成路径，已在新一轮通过路由段。隔离栈由脚本清理 |

| T03 | `failed` | `python scripts/gate.py qa` | Chrome 双参考图等待超时 | `tests/e2e/browser.ts` 原有等待在新隔离栈 ae1ad9b8aaaf 已通过，未改变该项断言。隔离数据随栈删除 |
| T01 至 T03 | `passed` | `python scripts/gate.py workflow types lint unit build` | `01c50e0d97640371` | 中间核对含协议与原生地址边界。追加故障覆盖时 lint 报测试未使用变量，改用既有独立连接测试配置 |
| T01 至 T03 | `failed` | `python scripts/gate.py types lint qa`、`python scripts/gate.py qa` | ae1ad9b8aaaf、fa1770b9bb84、ece09f7dc33c | 修正测试 UUID 和请求头类型。注入池化读写错误时未走 pg 回调，改为使用实际 SQL 异常。提前排查时覆盖两套示例、事务故障、四空间、重启和桌面截图，诊断轮主动中止，不作为门通过证据。隔离栈、卷和临时镜像均已清理，已恢复原顺序 |
| T04 | `failed` | 对照 `0f4bfee` 至实施中差异分段初审 | 独立 Subagent | 发现删除提交回执丢失可滞留、刷新期间改绑后可用性过时、已占 ID 在默认失效时状态码错误、矛盾回执与创建后读失败诊断问题，已修正。补原配置与跨空间冲突、原生地址、实时拒绝及断连等测试，待最终复核 |

## 交接

- 和讨论时不一样的：
- 需要你测的：

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-22 规划 30 单独执行。按[本批指南](../../howto/multimodal-batches.md)由主目录新会话接手本单，交接后等 A 人工验收。整单明确确认后 Promote、归档、推送。归档门通过且工作树干净后查是否已有后继，有待办且未启动才按指南开下一次编排，复核 13、14、17、28、31 的恢复条件。31 另审，禁止发送录音。无就绪项时记录阻塞，不开空执行会话。
- [百炼音色设计](https://help.aliyun.com/zh/model-studio/voice-design-user-guide)创建免费，使用按[北京目标型号原价](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-tts-plus)每万字符 1.4 元计，实际以厂商账单为准。账号音色配额共用，不能删除旧音色腾名额。[HTTP 协议](https://help.aliyun.com/zh/model-studio/voice-design-api-references)创建返回 ID 和预览，主动查询区分 `DEPLOYING / OK / UNDEPLOYED`。列表或详情可含原文，网关只从本地列自己的记录。原配置保存的路径与生效路径可能不同，按[精确型号及地址规则](../../../packages/contracts/qwen-audio.ts)核对，禁止改写用户配置。
- 首次受理可复用[计量](../../../apps/api/src/modules/billing/billing.ts)。注意限额判定前的检查也可能走到拦截提交，音色不能提早落库。[调用路由](../../../apps/api/src/common/diagnostic.ts)影响项目断开检测与失败诊断。临时工作台引用不能充当跨重启归属。旧音色可手填，须验证原始 ID 不能绕开纳管；用量报表需识别设计用途，旧合成历史不混入创建操作。
- 协议复核要点。`create_voice` 用 1 至 10 位英数字 `prefix`，按本次型号和前缀核对返回的 `voice_id`。`query_voice` 回显音色与目标型号。`delete_voice` 成功示例返回 `request_id`、空 `output` 与 `usage.count=1`，不回显音色 ID，须绑定本次请求核对，不能套用查询解析器。
- 长期目标绑定不可直接使用进程内版本或密文散列。[连接保存](../../../apps/api/src/modules/providers/providers.service.ts)同值重填也会重新加密。另核对[SDK 传输](../../../packages/sdk/http.ts)实际发出无正文的 POST 刷新和 DELETE，保留旧 GET、POST 行为。
- 验证沿用[隔离 QA](../../howto/verification.md)、[迁移兼容性检查](../../context/migration.md#结构调整后的兼容性检查)、[最终审查](../../howto/final-review.md)。用 `python scripts/gate.py` 核实全量，真实请求不放进自动化门。通过后依[本机重部署](../../../deploy/deploy.md#本机重部署)更新网关、核对健康并清理旧镜像。
- 受理前以空间和规范化 UUID 取事务锁，原子提交音色与调用。配置保存和音色认领在模型表锁内双向排斥，已删除标识不重新开放。长期绑定以主密钥 HMAC 核对实际站点和同值凭据，另存原别名、连接、型号。仅创建受理后离页继续收取原回执，整段合成仍可取消。不从创建预览推断审核或有效期。
- 外部调用截至编排已用 **0/50**，剩余 **50**。执行、重试、回修共用。每轮先核余额并设请求上限，为清理留足次数。首次真实复验用原配置、一个非敏感虚构成人音色描述和无个人信息的短句；逐次核对创建、主动查询、合成、下载和删除，含失败和结果不明，分批记计划上限、实际、累计和余额。只清理本次可确认的测试音色，记录两端结果。权限不足即停，资源或结果不明列为受阻。不得直接操作个人库、卷、密钥或把个人数据交给厂商。
