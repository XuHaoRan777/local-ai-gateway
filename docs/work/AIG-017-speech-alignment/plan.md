# 在一次合成中取得音频与原生字级时间轴 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`in_progress`
- 归档状态：`active`
- 当前任务：T02
- 阻塞：无
- 下一步：上游 20843da、11ac265、9bcb858 与三条依赖路径均已核对。已接通目录、入参、整组交付和两种客户端，正在全量验证与硬线审查。隔离 QA 通过后核对真实批次与波形。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 按音色声明原生字级能力并校验请求 | `in_progress` | AC-01、02、05–07，目录与两种入口、越权和拒绝零外发 |
| T02 | 从同次合成还原字级边界并终验音频 | `in_progress` | AC-02–04、08、09，夹具、异常、超时、断开、验证与用量 |
| T03 | 直连与 SDK 组合复验，准备音频与标注 | `pending` | AC-01、04、10，隔离对照与原配置听标 |
| T04 | 最终代码审查 | `pending` | 按硬线独立审查或记录免审依据 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01、T02 | passed | `python scripts/gate.py types lint unit` | `5c8220f2723d473e` | 首轮 111 项单测通过，覆盖两种 SDK 模式错用与序列化替换零发送、OpenAPI 和 HTTP 示例。新增集成与音色组合测试后全量重验。 |
| T04 | failed | `512cc1e..92068c0` | 独立 Subagent | 复现不同请求或音频 ID 混入、事件类型与音频块不符、后续完整 WAV 头被当作 PCM 样本。补测后限制在对齐模式修复。 |
| T02 | failed | `python scripts/gate.py unit` | `672a078136be3486` | 新增两项行为测试，修复前均错误交付。 |
| T02 | passed | `python scripts/gate.py types lint unit build` | `7dc435c3c329d5ba` | 114 项单测通过。跨事件标识冲突、错位和缺失音频、分片嵌套 WAV 两种交付均拒绝，保留已知用量。单纯 RIFF 样本不误拒。 |
| T04 | failed | `92068c0..15cc5c5` | 独立 Subagent 补审 | 原反例已修复，发现第一句仅有 WAV 头时可被后续句子的样本掩盖。 |
| T02 | failed | `python scripts/gate.py unit` | `ddca2d68b6810bbd` | 新增双句反例在修复前错误成功。 |
| T02 | passed | `python scripts/gate.py types lint unit build` | `41a83e63886127a9` | 115 项单测。每句只计实际数据区增量，不把文件头和元数据算作发音样本。补四条隔离集成反例。 |

### 外部调用

- 2026-12-21 编排已用 0，剩余 50。本单所有会话、任务和回修共用。每批先核余量并限制次数，再记实际和剩余。每次提交、下载、重试、重连、失败或未知各算一次。只读本机目录与隔离模拟不计。
- 仅在隔离 QA 通过后，依项目协议用原配置和非敏感合成文本复验。原服务不符或资料不足时记录缺口，不改配置凑结果。`python scripts/gate.py` 核全量，按[重部署](../../../deploy/deploy.md#本机重部署)验证健康、清旧镜像，记清理与门指纹。

## 交接

- 和讨论时不一样的：
- 需要你测的：

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- [HTTP 事件](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api)的句号从 0 起，字级时间为毫秒。参考[同型号事件样例](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-server-events)按句核对重复前缀，不从字符数推断位置。SSE 合计 64 MiB、单事件与输出字级列表各 4 MiB，音频 32 MiB。只在完整 stop、精确的 PCM 流布局和样本校验后填入未定长 WAV 的实际长度。真实起点与事件形态待复核。

- 2026-12-21 上游交接复核，三条依赖路径均在，无批准冲突。尚未 Promote 的 AIG-016 已用 `operations[].voices[].voice`、`formats[].source` 数组、`languages`、`emotions` 和 `synthesisOptions` 表达音色交集，另有 `speechCatalog()` 和响应 `audio`。对齐复用控制项，独立 `speech_alignment` 操作与验证组优先，不能改二进制视图或误写其样本。公共二进制输入已有 Zod refine，注意严格拆分对齐模式及 SDK。
- 已实测 Plus 16/24 kHz PCM 流可增量交付。复用 `sseEvents` 解析完整事件并检查终态冲突、保留已知用量，`PcmStream` 检查样本，`audioProduct` 核对整段。SSE 不能套用下载修正。字级事件、时间基准和同次成品仍由本单实证。上游听样在 `docs/work/AIG-016-speech-controls/evidence/listen.html`，最终汇报请同时链接并分别交接。两单各有独立外呼额度，上游按 8 次扣、余 42。

- [规划 16（AUD-03 合成部分）](../../context/multimodal.md#第四阶段--音频与实时交互)。2026-12-21 本机只读 `/v1/models?view=images` 与 `/v1/voices` 显示千问 Plus 两种合成可发起，四个 ID 与[系统音色](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list)相符。别名不作型号依据，按已启用默认项的协议、上游 ID 和音色复核。
- [百炼 HTTP](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api)与[型号页](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-tts-plus)列北京和新加坡，合成按字符收费。文本和控制项发往原配置，厂商[可能存储调用数据](https://help.aliyun.com/zh/model-studio/faq-about-alibaba-cloud-model-studio)，整段下载地址有效 24 小时，不承诺到期即删或中断免单。沿用本机不留正文的规则。
- 原生时间戳仅 SSE 可取。用同次音频消除二次合成波动，按厂商实际事件核实句内或全局起点与累计片段，缺依据不得猜。沿用音频 32 MiB 限制，另核 SSE 与 JSON 尺寸。记录固定句、样本位置、停顿和误差，真实波形标注不得从待测时间戳反推。示例和证据仅留非敏感测试数据，音频放本单 evidence/ 不入库。
- 预计触及 models.service.ts 硬线，相关提交写硬线说明并独立审查。复核两单的格式、采样率、目录和 SDK 模式，记录与上游实际交付的差异。
- 独立复核后将粒度枚举外输入归入 400，已知但不适用的格式归入 422。受理前取消和上游一致，对齐的显式验证优先于普通音频分组。
- 按[同场验收](../../howto/relay.md#同场验收)分别登记、确认与归档，只同步已确认行为。两单全部归档、归档门通过且工作树干净后查重，按[批次指南](../../howto/multimodal-batches.md#自动衔接)自动新开主目录编排会话。重新检查规划 13、14 缺口，17 的额外转发独立决策。
