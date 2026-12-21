# 在实时对话中按轮区分本人和模型的转录 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：本单已单独验收归档。AIG-021 仍独立处理。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 按精确配置协商转录和领票，保留旧请求 | `done` | AC-01 至 03、06、07，目录、同源、越权和兼容回归 |
| T02 | 在同一连接分轮处理双向转录与打断 | `done` | AC-01、04、05、07 至 09、11，逐帧乱序、失败、失效、计量和验证回归 |
| T03 | 桌面、HTTP、WebSocket 与 SDK 展示同一轮结果 | `done` | AC-01 至 11，实渲、直连与 SDK 对照、完整机器门与交接准备 |
| T04 | 最终代码审查 | `done` | 独立复核全部差异及硬线，按影响补测 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T02 | passed | `python scripts/gate.py types lint unit` | `b4a790bfce545141` | 初验 136 项，含手动与自动两轮、晚到终稿、四个阶段连续打断、错配、已完成用量与工作台修订。最终以全量结果为准。 |
| T03 | failed | `python scripts/gate.py` | `a38c4f97a92d8bed` | workflow 187 项及 types、lint、unit、build 通过。QA 首轮旧会话切历史未等到别名，隔离栈已清理。保留旧断开方式，补接口与渲染分步检查后重跑。 |
| T02 | passed | `python scripts/gate.py types lint unit build qa` | `9e2ce636eaa0aeb1` | 138 项单测。仅精确事件可终验，混合错误帧拒绝，缺列不跨轮拼接，双向拥塞在入队前拦截。 |
| T03 | failed | `python scripts/gate.py types lint unit build qa` | `9e2ce636eaa0aeb1` | Chrome 历史和分轮通过。隔离改址用例使下一项换钥连接仍指向无效模拟路径，收到 UPSTREAM_CLOSED。补回用例间的地址还原，未改业务拒绝规则。测试栈已清理。 |
| T01、T02 | passed | `python scripts/gate.py types lint qa` | `e9c5f43f05042c83` | [隔离实时回归](../../../tests/integration/realtime-transcripts.ts)已输出 PASS。显式三方向、默认兼容、票据与权限负例、争抢、锁内断连与配置冲突、失效、迟到、缺稿超时、失败样本、拥塞释放、两种示例、两轮共一连接一笔 realtime 共 22 Token 均按预期。 |
| T03 | passed | `python scripts/gate.py qa` | `.local/reports/omni-both.png`、`.local/reports/omni-captions.png` | Chrome 1440×900 工作台实时语音，核对费用提示、锁定选择、第一轮打断与第二轮双方终稿，历史、断开清空、离页与隐藏释放模拟音轨。 |
| T03 | passed | `python scripts/gate.py types lint qa`、`python scripts/gate.py --status` | `e9c5f43f05042c83` | types、lint、qa 通过，QA 556.7 秒，隔离容器、卷、网络及标签已清理。输入未变沿用 workflow（`a38c4f97a92d8bed`）、unit 和 build（`9e2ce636eaa0aeb1`）。六门有效。 |
| T03 | passed | `deploy/package.ps1 gateway`、Compose 强制重建、`GET /health` | `086f65ed80b4` | 空闲时仅重建 gateway，镜像与 latest 一致，healthy、重启 0 次、健康返回 ok。已移除无引用旧镜像 ec3263c872c8，仅留最新镜像。 |
| T03 | passed | `python scripts/gate.py unit build`、`python scripts/gate.py --status` | `e9c5f43f05042c83` | 按 020 交接版本复核六门，类型、lint、QA 沿用同指纹，workflow 输入不变。 |
| 人工 | passed | 同场验收 | 用户确认 | 2026-12-21 原话「AIG-020验收通过，021完全不行，你需要仔细检测」。只确认本单，Agent 外呼 0 次。 |
| T04 | passed | `42c64de` | 独立 Subagent | 只读审查选模与绑定、票据握手、受理、失败路径、用量、协议与桌面。初审指出终态名与错误混合、跨轮缺列、失败样本断言和拥塞证据问题。已修复并补审，无新增阻塞。验证结果另列。 |
| T04 | passed | `33f74b6` | 独立 Subagent | 补审确认仅在改址失效取证后恢复测试地址，AC-08 未弱化。 |

## 交接

- 和讨论时不一样的：无。默认项不支持增强转录，按批准范围使用隔离 QA，未实测百炼。
- 需要你测的：在支持增强转录的百炼实时对话配置上，用麦克风核对双向字幕、打断后继续说话的播放与分轮归属，单独确认 AIG-020。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 · 单独归档 RT-01，交接后无 020 回修。复核 AIG-021 消费的实时文档、转录方向和终态契约未变。独立识别握手问题留在 AIG-021，未同步到本次现行规格。为不推送未验收的下游实现，按 8323269 单独归档。

- 2026-12-21 · `42c64de`、`33f74b6`。已运行 `python scripts/validate_docs.py --impact AIG-020` 及 `--downstream AIG-020`。下游 AIG-021 的文档依赖在，未发现待同步修正或回修冲突。共享 [分轮转录](../../integration/realtime.md#分轮转录) 的 turn_started、caption、done 和 interrupted 及轮号，独立识别须按自己的路径隔离票据、仅 input、无回复音频并单独等 session.finished，不能照搬对话未决时的 close 取消。五处现行目标待用户确认后 Promote。

- 2026-12-21 · 原本机网关镜像 `ec3263c872c8`，复查时 healthy、累计重启 33 次，近期多次通用启动失败。未查个人库及卷，原因不明。重部署后只以实际健康与检查时的重启次数为证。

- 2026-12-21 · 复核 AC-05、08 与[现行用量](../../specs/billing.md#token-用量)。收到已完成回复即纳入统计，即使输入终稿仍未到。完成轮缺失的列按原规则保持缺失，禁止拿不同轮的输入和输出凑总数。使用 `turn_started` 标记轮次，工作台沿用 `X-Studio-Target`，增强与旧 SDK 票据分别绑定方法。未改变 AIG-021 的批准范围。

- 2026-12-21 · 规划 20 · RT-01。外呼已用 0 次，剩余 50 次。仅已配置厂商和非敏感测试样本，先限制本轮次数，按批记消耗。失败、重连、未知结果和回修都计，每次建连计入，保守预留每轮识别或对话请求。隔离模拟不占额度。不读取个人配置或卷，不代开服务。
- 核对[型号与地区费用](https://help.aliyun.com/zh/model-studio/qwen3-8-omni-flash-realtime)、[会话配置](https://help.aliyun.com/zh/model-studio/client-events)、[时序](https://help.aliyun.com/zh/model-studio/realtime)和[服务端事件](https://help.aliyun.com/zh/model-studio/server-events)。输入转录为同一连接可选的 qwen3-asr-flash-realtime，未核实内置转录单独收费规则，不承诺免费。原适配忽略输入事件，增强模式核对 committed 后再请求回复、分开关联 item 与 response，避免把晚到输入挂到下一轮。公开别名不能证明真实型号或地址。
- 2026-12-21 · 初次只读目录见千问实时对话别名。随后本机 gateway 反复重启，8787 健康检查失败，仅有通用启动错误，后自行恢复 healthy，/health 返回 ok，未改动实例。复查实时对话可调用、文件识别未配置。未定位重启原因。隔离 QA 可独立执行。交付前按[部署指南](../../../deploy/deploy.md#本机重部署)复核原实例与健康，恢复前不清理旧镜像，不以模拟推定真实可用。
- 在现有 tests/unit、tests/integration、tests/e2e 补仓库行为测试，按[复验](../../howto/verification.md)运行 `python scripts/gate.py`，记录完整证据、隔离清理和未覆盖条件。预计触及实时鉴权及选模硬线，提交注明硬线。按[同场验收](../../howto/relay.md#同场验收)各自审查、登记人工项和交接。
- 交接前核对 AIG-021 的共享协议、失效与授权，运行影响和下游校验，按指南仅启动一个 AIG-021 执行会话，移交两单。最后归档者确认两单归档门通过、工作树干净且无后继，按[分批指南](../../howto/multimodal-batches.md#自动衔接)启动下一编排会话，先复查 13、14、17，再看 22。
- 开单独立复核已纳入规格。工作台目标由 settings 锁内签发，公共接口不暴露引用。转录完成与对话完成分开，单独检查未决轮关闭。
