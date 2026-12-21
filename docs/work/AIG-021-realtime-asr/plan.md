# 只用实时识别模型连续接收分轮字幕 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`in_progress`
- 归档状态：`active`
- 当前任务：无
- 阻塞：无
- 下一步：已交接，待人工验收。AIG-020 和 AIG-021 同场验收、分别确认。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 在语音识别下单独配置、发现和选择百炼实时识别 | `done` | AC-01、02、06、11，设置实渲、目录与旧默认回归 |
| T02 | 独立领票、握手、受理与失效 | `done` | AC-05 至 09，权限负例、并发、请求与用量对账 |
| T03 | 连续字幕、打断、结束和重新开始 | `done` | AC-01、03 至 05、08、09、12，模拟厂商逐帧、乱序与故障回归 |
| T04 | 桌面、直连和 SDK 同场对照两种模式 | `done` | AC-01 至 12，实渲、示例、上游记录、完整机器门与交接准备 |
| T05 | 最终代码审查 | `done` | 独立复核全部差异及硬线，按影响补测 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 至 T04 | passed | `python scripts/gate.py types lint unit build` | `1460bcdf624a2777` | 初步检查通过，补齐专项用例后按最终差异全量验证。 |
| T03 | failed | `python scripts/gate.py` | `73269dc` | workflow 187 项、lint、unit 145 项和 build 通过。types 报测试中对可变帧数组的断言将后续事件类型缩窄。4e936ad 改为断言帧快照。 |
| T04 | failed | `python scripts/gate.py` | `77f0a4ca14363555` | 首轮 QA 通用多模态夹具用 sample 型号预览实时识别被 400 拒绝，已使用专用型号并验证旧目录隔离，未放宽校验。隔离栈清理完成。 |
| T05 | failed | `73269dc` | 独立 Subagent | 初审指出反向拆分、连接名入账、异常握手、错误帧用量和两条失败路径覆盖，修订后补审。 |
| T05 | passed | `4e936ad` | 独立 Subagent | 补审确认双向编辑和删除保护、账本固定标签、握手格式与状态、错误帧保留已知用量均已修复。补充 302 重定向和旧票受理前复查失败用例，无新增阻塞。 |
| T04 | passed | `python scripts/gate.py qa` | `.local/reports/asr-config.png`、`asr-notice.png`、`asr-captions.png` | Chrome 1440×900 实渲，核对初始停用与非默认、本地预览、独立启用与试用、去向与费用提示、第一轮打断冻结临时稿、第二轮仅本人终稿，停收、隐藏和离页释放模拟音轨，结束清空。对话双向与文件入口回归通过。 |
| T05 | passed | `8f15147` | 独立 Subagent | 补审空库唯一模型、公共 SDK 两轮、finally 清理配置和后续测试隔离，未发现阻塞。 |
| T01、T02 | passed | `python scripts/gate.py types lint unit build qa` | `4e936ad` | [隔离公共入口](../../../tests/integration/realtime-asr.ts)确认预览与领票不外发不计量，域名与认证限制、文件和实时独立默认、共享拆分、Host、Origin、验证头、交叉票据、重放、受理锁内断连和并发、配置变动和复查失败按预期拒绝，历史脱敏。 |
| T03、T04 | passed | `python scripts/gate.py types lint unit build qa` | `4e936ad` | 145 项单测通过。隔离 SDK 手动与自动均两轮共一条上游连接、一笔 transcription、12 Token，终稿按 2、1 回来仍归属正确，其他路由计数不变。直连与 SDK 示例打断后继续。覆盖静音、错帧、累计上限、未提交关闭、未决结束、异常握手、超时、拥塞、收尾缺失、失败保留 6 Token、验证样本与断开清理。 |
| T04 | passed | `python scripts/gate.py types lint unit build qa` | `2d24404d368fabed` | 以上五门通过，QA 593.1 秒，隔离栈、卷、网络和镜像已清理。追加空库场景仅改集成测试。 |
| T01 | passed | `python scripts/gate.py workflow types lint qa` | `8f15147` | [空库路由测试](../../../tests/integration/routes.ts)确认初始无模型，新增并启用唯一实时识别默认，旧目录各操作仍未配置。公共 SDK 连续两轮得到本人字幕，仅增加一次调用，删除后配置为空。 |
| T04 | failed | `python scripts/gate.py workflow types lint qa` | `835d7b9e332b2800` | workflow 187 项、types、lint、空库两轮均通过。原计量回归在并发图片幂等通过后 fetch 发生 ECONNRESET，不能确定重置来源。按[隔离断连](../../pitfalls.md#隔离-qa-在读取计数或恢复配置时断连)让计量夹具独立建连，不重放请求或改动断言。隔离栈已清理。 |
| T05 | passed | `832cae4` | 独立 Subagent | 仅计量测试独立建连，未改变并发数量、幂等键和断言，无重试或重放。 |
| T04 | failed | `python scripts/gate.py types lint unit build qa` | `eb825de12fa63edc` | types、lint、unit 145 项、build 通过。空库、计量和 Chrome 均过，在 public-api 的对话转录阶段 SDK HTTP 新连接报 transport，尚未取得 HTTP 响应。隔离栈已清理。同期旧本机网关多次退出，8787 不通，未证实同因。19:36 连续三次 healthy 且健康接口返回 ok 后，未改代码再跑 QA。 |
| T04 | passed | `python scripts/gate.py qa`、`python scripts/gate.py --status` | `eb825de12fa63edc` | 最终 QA 579.6 秒。空库两轮、计量、Chrome、实时对话与识别、直连与 SDK、全部公共接口回归均通过。隔离容器、卷、网络和镜像标签已清理。types、lint、unit、build 同指纹通过，workflow 沿用输入不变的 835d7b9e332b2800，六门有效。 |
| T04 | passed | `deploy/package.ps1 gateway`、Compose 强制重建、`GET /health` | `e143e39d7001` | 原容器重启累计 54 次，恢复后连续约十分钟 healthy。活动请求为 0 时仅重建 gateway，最新镜像与 QA 一致，复查 healthy、重启 0 次、健康返回 ok。已删除无标签无引用的原镜像 086f65ed80b4，复查旧 ID 不存在，仅留 latest。旧重启原因仍未知。 |
| 人工 | blocked | 同场验收 | 等待用户 | 本机 realtime_asr 未配置，realtime_transcript 默认项不支持，未代配。真实百炼单连接连续提交、字幕时机、打断体验与计费未实测。本单已用 0 次，余 50 次。 |

## 交接

- 和讨论时不一样的：无。独立识别未配置，按批准范围使用隔离 QA，未实测百炼。
- 需要你测的：单独启用 Qwen ASR Realtime，在语音识别的实时字幕中分别试手动和自动断句，连续说两轮，打断后继续，核对只有本人字幕、没有回复音频，结束后字幕清空，单独确认 AIG-021。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 · 部署前原容器镜像 `086f65ed80b4`，先为 healthy、累计重启 22 次，随后 restarting、累计 42 次。仅核对 Docker 状态和通用启动错误计数，未见 OOM，外部 PostgreSQL 容器重启 0 次。不能据此确定故障原因。未访问个人库或数据卷。

- 2026-12-21 · 复核 AIG-020 至 8323269，无待合回修。两者复用本机断句、票据池、字幕事件与用量基础设施，按路径、操作、配置及验证组隔离。独立识别在本机暂存未提交轮，提交后分块上送，每次只允许一个尚无 item_id 的提交。关联后可交错回稿，等待从各轮提交开始。打断冻结最早的未决轮，close 丢弃未提交录音，已提交轮全部终结后才发送 session.finish 并等 session.finished。累计 60 秒封顶。未使用真实厂商。运行 `--impact AIG-021`、`--downstream AIG-021`，无活动下游，重叠目标按两单分别确认后同步。

- 2026-12-21 · 规划 21 · RT-02。外呼已用 0 次，剩余 50 次。仅已配置厂商和非敏感测试样本，先限制本轮次数，按批记消耗。失败、重连、未知结果和回修都计，每次建连计入，保守预留每轮识别或对话请求。隔离模拟不占额度。不读取个人配置或卷，不代开服务。
- 核对[百炼识别与地区费用](https://help.aliyun.com/zh/model-studio/qwen3-asr-flash-realtime)、[Manual 交互](https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-interaction-process)、[客户端](https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-client-events)及[服务端事件](https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-server-events)。本机断句，上游显式提交，session.finish 用于会话收尾。单连接多轮提交、增量到达时机和停止行为需区分模拟与真实证据。没有已配置的独立识别协议，按授权用隔离 QA，记录实测缺口，不能借对话配置验证。
- 2026-12-21 · 初次只读目录见千问实时对话别名。随后本机 gateway 反复重启，8787 健康检查失败，仅有通用启动错误，后自行恢复 healthy，/health 返回 ok，未改动实例。复查实时对话可调用、文件识别未配置。未定位重启原因。隔离 QA 可独立执行。交付前按[部署指南](../../../deploy/deploy.md#本机重部署)复核原实例与健康，恢复前不清理旧镜像，不以模拟推定真实可用。
- 在现有 tests/unit、tests/integration、tests/e2e 补仓库行为测试，按[复验](../../howto/verification.md)运行 `python scripts/gate.py`，记录完整证据、隔离清理和未覆盖条件。预计触及实时鉴权及选模硬线，提交注明硬线。按[同场验收](../../howto/relay.md#同场验收)各自审查、登记人工项和交接。
- 接手 AIG-020 及本单的验收、回修和归档，汇报两项分别确认。规划 17 未完成，不提前宣布第四阶段完成。最后归档者确认两单归档门通过、工作树干净且无后继，按[分批指南](../../howto/multimodal-batches.md#自动衔接)启动下一编排会话，先复查 13、14、17，再看 22。
- 开单独立复核已纳入规格。按用途分默认并防止编辑、首项和共享连接隐式继承，settings 绑定目标，提交与会话收尾分开取证。复核前序 docs/integration/realtime.md 及 apps/api/src/modules/realtime/live.ts 实际行为。
