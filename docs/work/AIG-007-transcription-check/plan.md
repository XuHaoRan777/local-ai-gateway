# 在设置页查看识别状态并独立试转写 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`blocked`
- 归档状态：`active`
- 当前任务：无
- 阻塞：待人工验收，未 Promote。
- 下一步：已交接 6bc4751，下游 AIG-008 接手两单同场验收、回修与归档，分别确认。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 区分识别配置状态、试转写记录和公开默认项 | `done` | AC-01、05 至 07、10 至 17。用设置与目录接口覆盖无配置、停用、非默认、缺头、跨源和空间隔离。 |
| T02 | 独立测试所选模型并按格式更新结论 | `done` | AC-02 至 08、10 至 18。覆盖 MP3、WAV、无效输入、目标错配、服务异常、取消、迟到结果、密钥变更、删除及重启。核对上游请求、历史与计量。 |
| T03 | 在桌面查看状态、选文件、试转写及排错 | `done` | AC-01 至 06、08、18。浏览器实际检查指引、发送前确认、跨页改址后拒发、连点、错误恢复、空文本及关闭后资源释放，记录路由和截图。 |
| T04 | 用兼容配置示例复验工作台与公共调用 | `done` | AC-03 至 09。按指南从缺默认到成功分别取证，复核私有测试与公共验证互不覆盖，注明真实复验条件及用量。 |
| T05 | 最终代码审查 | `done` | 复核最终差异，按[审查范围](../../howto/final-review.md)对硬线及其调用链做独立审查，未命中时记录免审依据。 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01–T04 | failed | `python scripts/gate.py` | `eeb4b118e1b0cdfd` | workflow 187 项通过。首轮 QA 已构建镜像后补入的 409 用例确认旧版「更换录音」仍可点，已禁用失效后的选择和拖入。测试栈与卷清理后按新代码重跑。 |
| T01–T04 | passed | `python scripts/gate.py types lint unit build` | `987ad8034915706c` | 4 门通过，74 项单测含 AC-04 扩展 WAV 正反例与 AC-15 关闭本机服务拒绝访问。 |
| T04 | blocked | 只读查看本机能力与工作台目录 | `/v1/models?view=capabilities`、`/studio/models` | 2026-12-21，识别公开状态为 `unconfigured`，工作台启用识别项为 0。缺已配置的可用识别厂商，未发真实请求、未改配置，不能证明实际账号、时延、计费或识别质量。 |
| T03 | passed | `python scripts/gate.py qa` 的 Chrome 回归 | `.local/reports/` 下的 `transcription-checks.png`、`transcription-dialog.png` | AC-01 至 06、08、18。路由 `/` → 设置 → 语音识别，1440×900 实际渲染已看。无配置、停用、缺默认、待验、模拟成功、失败及失效状态均可区分。关闭释放本地 URL，双击只提交一次，空串有专门提示。另一页改址后原弹窗 409，禁用更换和提交，关闭后显示过期，原试用跳转可用。 |
| T04 | passed | `python scripts/validate_docs.py --impact AIG-007`、`--downstream AIG-007` | `6bc4751` 与 [AIG-008](../AIG-008-voice-catalog/spec.md) | 复核前序 AIG-004 至 006 提交、实际依赖路径及未 Promote 的设置和语音变更。公共目录、整段合成和实时入口未改。仅网关的连接与模型、数据契约两节目标重叠，后续按确认范围分别同步。没有待同步修正或回修冲突，下游 AC 无需调整。 |
| T01、T02、T04 | passed | `python scripts/gate.py qa`、`python scripts/gate.py --status` | `987ad8034915706c`，workflow 沿用 `eeb4b118e1b0cdfd` | 六门有效。AC-01 至 09、18 见[识别回归](../../../tests/integration/transcription-check.ts)、[公共调用](../../../tests/integration/public-api.ts)和[指南](../../integration/README.md#配置和试转写)。无默认 422，非默认试验不改公共目录。误标文件按内容送出，两个样本记工作台 2 次、14 Token。覆盖拒绝、超时、非字符串、空串、取消、逆序、回滚、换密钥、换上游、同名重建及重启。QA 项目 `884f0e6f44a9` 容器、网络、卷和镜像标签已由脚本清理。 |
| T01、T02 | passed | `python scripts/gate.py qa`、`unit` | `987ad8034915706c` | AC-10 至 14、16、17 逐条核对设置读取、试转写、公共转写和验证视图。Authorization、非法 Host、跨源含同主机不同端口、cross-site 与 same-site、工作台缺头或错误值及 none 均 403。AC-15 见 [AccessGuard 行为测试](../../../tests/unit/openapi.test.ts)。私有路径不挂公共前缀，拒绝组的上游次数、调用总数和双方样本不变。 |
| T04 | passed | `deploy/package.ps1 gateway`、Compose 重建 gateway、`GET /health` | `9320d50dde4e` | 重建前活动数 0。本机仅映射 127.0.0.1:8787，容器 healthy，健康响应 ok 为 true，原镜像 `ad270a64c899` 已清理，仅保留 latest。 |
| 人工 | blocked | 等用户确认 AIG-007 | [交接](#交接) | 与 AIG-008 同场，未代用户验收。 |
| T05 | passed | `b2b9344..6bc4751` | 独立 Subagent 初审和补审 | 审查控制器、设置投影、选模锁、计量事务、隐私、访问拒绝及测试。扩展 WAV、409 后重选、默认状态及上游 ID 变化用例已补审通过。 |

## 交接

- 和讨论时不一样的：无。
- 需要你测的：在「设置 → 语音识别」看配置指引是否清楚。有可用配置时，用非敏感录音核对试听、发送对象、费用提示和结果反馈。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 目标标识按进程、别名保存随机 UUID，只在 `withConfiguration` 内签发及核对。提交配置变更时废弃，重启必失效。试转写必须给唯一头，`resolveModel` 在读取配置同一临界区核对，计量事务继续核对模型、连接和凭据快照。工作台和公共样本各用独立作用域。AIG-008 可在工作台音色查询的配置锁内调用 `apps/api/src/modules/models/verification.ts` 的 `studioTarget(alias)`。仅工作台整段合成带头时校验唯一值并传给 `resolveModel(alias, 'speech', false, targetRef)`，缺头保留普通合成语义。不要为试听启用公共验证。
- 独立审查发现上传 WAV 的扩展头缺失可通过原检查，另有 409 后选择文件会清掉失效提示。已将扩展长度和结构检查复用于上传，保留合成特有编码限制，失效时停用重选并保留关闭刷新指引。补无默认、停用、失败分类和同别名替换上游 ID 的复验。

- [规划 04](../../context/multimodal.md#第一阶段--已接入能力与公共契约)对应 FIX-03。复用[转写入口](../../../apps/api/src/modules/speech/speech.controller.ts)、[验证记录](../../../apps/api/src/modules/models/verification.ts)与[录音选择](../../../apps/web/src/features/modalities/Transcription.tsx)。设置页测试单独归属，避免借公共调用测试私有模型。按[验证回归](../../../tests/integration/verification.ts)和[设置回归](../../../tests/e2e/settings-checks.ts)补行为证据。
- 开单独立复核发现，按别名选模无法识别用户确认后、服务端读配置前的换站。受理前按同一选模快照核对目标并保留原有计量事务复核，保证发给已确认的目标。把工作台目标标识的实际消费路径和拒绝语义交给后单复用。
- 本单先做。按[同场验收](../../howto/relay.md#同场验收)，交接前提交本单改动，复核 AIG-008 使用的设置、语音和契约。用户已授权自动串行开会话。交接后在同一主目录新开 AIG-008 会话，提示词按指南原样发送。无需等待本单人工确认，后续两单的回修与验收由后一会话负责。
- 开工时复核上游路径、主目录、钩子和环境。按[本机回归与复验](../../howto/verification.md)和[项目协议](../../../AGENTS.md)第 10、14 节完成机器门、真实渲染取证及影响运行时的本机重部署。业务回归使用隔离 QA，写库注明清理。人工项登记 Backlog，确认整单后归档。
- 2026-12-21 交接时，外部 API 累计已用 0 次，剩余 50 次。仅在有适用的已配置厂商和非敏感样本时按需复验，沿用正常按量计费。每批外呼前核对历史，预留全部请求含失败、重试和下载，结束时更新累计用量、余量和结果。换会话或回修不重置。缺条件则记录真实复验缺口，不开通新服务。
