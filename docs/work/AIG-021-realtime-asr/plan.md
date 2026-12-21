# 只用实时识别模型连续接收分轮字幕 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`in_progress`
- 归档状态：`active`
- 当前任务：T04
- 阻塞：无
- 下一步：前序 8323269 已交接，无回修。分开文件和实时识别默认项，复用字幕事件，独立处理收尾。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 在语音识别下单独配置、发现和选择百炼实时识别 | `in_progress` | AC-01、02、06、11，设置实渲、目录与旧默认回归 |
| T02 | 独立领票、握手、受理与失效 | `in_progress` | AC-05 至 09，权限负例、并发、请求与用量对账 |
| T03 | 连续字幕、打断、结束和重新开始 | `in_progress` | AC-01、03 至 05、08、09、12，模拟厂商逐帧、乱序与故障回归 |
| T04 | 桌面、直连和 SDK 同场对照两种模式 | `in_progress` | AC-01 至 12，实渲、示例、上游记录、完整机器门与交接准备 |
| T05 | 最终代码审查 | `pending` | 独立复核全部差异及硬线，按影响补测 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 至 T04 | passed | `python scripts/gate.py types lint unit build` | `1460bcdf624a2777` | 初步检查通过，补齐专项用例后按最终差异全量验证。 |

## 交接

- 和讨论时不一样的：
- 需要你测的：

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 · 规划 21 · RT-02。外呼已用 0 次，剩余 50 次。仅已配置厂商和非敏感测试样本，先限制本轮次数，按批记消耗。失败、重连、未知结果和回修都计，每次建连计入，保守预留每轮识别或对话请求。隔离模拟不占额度。不读取个人配置或卷，不代开服务。
- 核对[百炼识别与地区费用](https://help.aliyun.com/zh/model-studio/qwen3-asr-flash-realtime)、[Manual 交互](https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-interaction-process)、[客户端](https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-client-events)及[服务端事件](https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-server-events)。本机断句，上游显式提交，session.finish 用于会话收尾。单连接多轮提交、增量到达时机和停止行为需区分模拟与真实证据。没有已配置的独立识别协议，按授权用隔离 QA，记录实测缺口，不能借对话配置验证。
- 2026-12-21 · 初次只读目录见千问实时对话别名。随后本机 gateway 反复重启，8787 健康检查失败，仅有通用启动错误，后自行恢复 healthy，/health 返回 ok，未改动实例。复查实时对话可调用、文件识别未配置。未定位重启原因。隔离 QA 可独立执行。交付前按[部署指南](../../../deploy/deploy.md#本机重部署)复核原实例与健康，恢复前不清理旧镜像，不以模拟推定真实可用。
- 在现有 tests/unit、tests/integration、tests/e2e 补仓库行为测试，按[复验](../../howto/verification.md)运行 `python scripts/gate.py`，记录完整证据、隔离清理和未覆盖条件。预计触及实时鉴权及选模硬线，提交注明硬线。按[同场验收](../../howto/relay.md#同场验收)各自审查、登记人工项和交接。
- 接手 AIG-020 及本单的验收、回修和归档，汇报两项分别确认。规划 17 未完成，不提前宣布第四阶段完成。最后归档者确认两单归档门通过、工作树干净且无后继，按[分批指南](../../howto/multimodal-batches.md#自动衔接)启动下一编排会话，先复查 13、14、17，再看 22。
- 开单独立复核已纳入规格。按用途分默认并防止编辑、首项和共享连接隐式继承，settings 绑定目标，提交与会话收尾分开取证。复核前序 docs/integration/realtime.md 及 apps/api/src/modules/realtime/live.ts 实际行为。
