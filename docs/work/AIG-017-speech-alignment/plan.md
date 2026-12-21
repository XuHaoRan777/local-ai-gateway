# 在一次合成中取得音频与原生字级时间轴 - 执行计划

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
| T01 | 按音色声明原生字级能力并校验请求 | `done` | AC-01、02、05–07，目录与两种入口、越权和拒绝零外发 |
| T02 | 从同次合成还原字级边界并终验音频 | `done` | AC-02–04、08、09，夹具、异常、超时、断开、验证与用量 |
| T03 | 直连与 SDK 组合复验，准备音频与标注 | `done` | AC-01、04、10，隔离对照与原配置听标 |
| T04 | 最终代码审查 | `done` | 按硬线独立审查及两次补审 |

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
| T01–T03 | passed | `python scripts/gate.py` | `da77f5b2069bb7ab` | 首轮全量六门通过，187 项工作流测试，隔离 QA 469.8 秒。项目 b40c30323247 已清理。16、24 kHz × 0.8、1.2 倍 × WAV、PCM 的直连、SDK 字节相同，独立扫描四段标记的八处边界最大绝对误差 0 ms。控制项、两份示例与旧路径通过。失败项覆盖见 `tests/integration/speech-alignment.ts`，补审修正后另跑 QA。 |
| T01–T03 | passed | `python scripts/gate.py workflow`、`python scripts/gate.py qa`、`python scripts/gate.py --status` | `41a83e63886127a9` | 5a6d458 同一指纹六门通过。QA 474.7 秒，52fbdae294f9 已清理。复验预检和来源、非法验证头、上传、越权、受理前断开均无外发、计量和样本变化。两种音频、两档语速与采样率最大换算误差仍为 0 ms。模拟拒绝、超时、断流、缺 stop、空及损坏音频、错频、字级缺项和冲突、越界、超限及补审四例均整组拒绝，一次外发、不下载。已受理取消释放并发，已知累计 Token、未知缺失、验证隔离、配置失效与迟到覆盖均通过。 |
| T03 | passed | `deploy/package.ps1 gateway`、Compose 重建、`/health` | `6b253ad6f706` | 已导出镜像，队列 0 时仅重建本机 gateway。原端口 127.0.0.1:8787，healthy 和 ok。旧镜像 cbb364f65ebc 无引用已清理，仅留 latest。 |
| T03 | passed | Node 24 直连与同版 SDK、Python wave、Chrome OfflineAudioContext | `evidence/listen.html`、`evidence/listen.json`、`evidence/listen.png` | AC-01–04、10。七次原配置合成都返回了有序、正长、不重叠且不越界的原生片段。解码 75200、65600、98400、48000、65600、111360、647040 个单声道 PCM16 样本，三种方式核算时长一致。Chrome 逐段离线解码，实测切换、播放、半速、定位、单独听片段、盲标、撤销、两种边界对照。01 和 05 同参数分别 3133.33 与 2733.33 ms，时间轴只可配套使用。 |
| T03 | passed | `evidence/measure.py` 及独立盲听 | `evidence/0*.waveform`、`0*.blind`、`0*.heard` | 先由 5 ms 窗能量和独立 Subagent 分开标注 01–05。后者只读 WAV、盲听原声与逐字切片并按 10 ms 帧能量、高频和周期性复核。每字起止与绝对偏差在本地页，波形最大偏差 235 ms，模型盲听最大 280 ms。02/03 首字厂商终点 600、盲听约 880，三字起点 2400、盲听约 2180。参考边界含不确定性，不能当作人工结论。 |
| T03 | passed | 人工验收 | 同场验收（本地听样已清理） | 2026-12-21 用户原话「016、017 都通过，归档推送后继续下一批。」确认 AIG-017 同次成品与字级标注的同步效果通过。 |
| T04 | passed | `15cc5c5..5a6d458` | 独立 Subagent 补审 | 仅头首句、末句空样本和跨句半样本均拒绝，保留 9 Token。同句内拆头和样本仍成功，双句时长 200 ms。无其他相关发现。 |

### 外部调用

- 2026-12-21 编排已用 0，剩余 50。本单所有会话、任务和回修共用。每批先核余量并限制次数，再记实际和剩余。每次提交、下载、重试、重连、失败或未知各算一次。只读本机目录与隔离模拟不计。
- 2026-12-21 原配置目录有四个系统音色，第一批限 1 次，非敏感固定句、许南川、中文开心、1.2 倍、24 kHz PCM。只从原网关合成一次，不重试、下载或重连。
- 2026-12-21 第一批实际 1 次，累计 1，剩余 49。SDK 获 3133.33 ms，55 Token。第二批限 5 次，每次一个请求。02–05 补 16/24 kHz、0.8/1.2 倍、WAV/PCM、同参数 HTTP 与 SDK，06 为较长的多句样本。
- 2026-12-21 第二批实际 5 次，累计 6，剩余 44。均一次合成，02–06 分别上报 49、49、53、49、80 Token。06 的两句均可按成品起点核对。短句无法保证厂商分句，第三批限 1 次，补测长段多句及远端边界。
- 2026-12-21 第三批实际 1 次，累计 7，剩余 43。07 为 26960 ms、95 个片段、448 Token。七次均返回成功，调用计数各增 1，累计已上报 783 Token。无额外下载、重发或换模。
- 仅在隔离 QA 通过后，依项目协议用原配置和非敏感合成文本复验。原服务不符或资料不足时记录缺口，不改配置凑结果。`python scripts/gate.py` 核全量，按[重部署](../../../deploy/deploy.md#本机重部署)验证健康、清旧镜像，记清理与门指纹。

## 交接

- 和讨论时不一样的：无。1 ms 为固定样本的换算标准，真实慢速首字尾音与模型盲听相差约 280 ms，保留厂商原值。
- 需要你测的：请打开 `docs/work/AIG-017-speech-alignment/evidence/listen.html`，先听 01–05，再勾选「显示厂商标注」。重点听慢速 02、03 的「一」尾音、「三」起音、停顿和末字，判断同步能否接受。06、07 可核对多句和长段。与 AIG-016 同场，分别确认。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 归档核对。三笔代码提交均已审查，无活动下游。核对上游 AIG-016 的二进制契约、独立验证与计量后，补齐对齐模式和组合验收。仅交付规划 16 的同次合成，规划 17 的既有录音转发、服务与费用仍待独立决策。交接后无回修，最终代码指纹 `41a83e63886127a9` 六门通过。

- `--downstream AIG-017` 无下游；`--impact AIG-017` 命中同场上游 AIG-016。已核 20843da、11ac265、9bcb858、三条依赖、共用边界与 ADR-0002、0006。新视图与验证组分开，普通及流式不启用时间轴。两单分别确认、仅 Promote 已确认范围。

- [HTTP 事件](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api)的句子编号从 0 起，字级时间为毫秒。参考[同型号事件样例](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-server-events)按句核对重复前缀，不从字符数推断位置。SSE 合计 64 MiB、单事件与输出字级列表各 4 MiB，音频 32 MiB。只在完整 stop、精确的 PCM 流布局和样本校验后填入未定长 WAV 的实际长度。原配置七次均通过句序、前缀一致性和时间终验。07 的「。九」为 [26320, 26720) ms，波形为 [26395, 26775) ms，和长段末尾听辨位置相符。仅核对同次音频，未额外记录厂商原始事件或推断其内部切句次数。

- 2026-12-21 上游交接复核，三条依赖路径均在，无批准冲突。尚未 Promote 的 AIG-016 已用 `operations[].voices[].voice`、`formats[].source` 数组、`languages`、`emotions` 和 `synthesisOptions` 表达音色交集，另有 `speechCatalog()` 和响应 `audio`。对齐复用控制项，独立 `speech_alignment` 操作与验证组优先，不能改二进制视图或误写其样本。公共二进制输入已有 Zod refine，注意严格拆分对齐模式及 SDK。
- 已实测 Plus 16/24 kHz PCM 流可增量交付。复用 `sseEvents` 解析完整事件并检查终态冲突、保留已知用量，`PcmStream` 检查样本，`audioProduct` 核对整段。SSE 不能套用下载修正。字级事件、时间基准和同次成品仍由本单实证。上游听样在 `docs/work/AIG-016-speech-controls/evidence/listen.html`，最终汇报请同时链接并分别交接。两单各有独立外呼额度，上游按 8 次扣、余 42。

- [规划 16（AUD-03 合成部分）](../../context/multimodal.md#第四阶段--音频与实时交互)。2026-12-21 本机只读 `/v1/models?view=images` 与 `/v1/voices` 显示千问 Plus 两种合成可发起，四个 ID 与[系统音色](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list)相符。别名不作型号依据，按已启用默认项的协议、上游 ID 和音色复核。
- [百炼 HTTP](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api)与[型号页](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-tts-plus)列北京和新加坡，合成按字符收费。文本和控制项发往原配置，厂商[可能存储调用数据](https://help.aliyun.com/zh/model-studio/faq-about-alibaba-cloud-model-studio)，整段下载地址有效 24 小时，不承诺到期即删或中断免单。沿用本机不留正文的规则。
- 原生时间戳仅 SSE 可取。用同次音频消除二次合成波动，按厂商实际事件核实句内或全局起点与累计片段，缺依据不得猜。沿用音频 32 MiB 限制，另核 SSE 与 JSON 尺寸。记录固定句、样本位置、停顿和误差，真实波形标注不得从待测时间戳反推。示例和证据仅留非敏感测试数据，音频放本单 evidence/ 不入库。
- 预计触及 models.service.ts 硬线，相关提交写硬线说明并独立审查。复核两单的格式、采样率、目录和 SDK 模式，记录与上游实际交付的差异。
- 独立复核后将粒度枚举外输入归入 400，已知但不适用的格式归入 422。受理前取消和上游一致，对齐的显式验证优先于普通音频分组。
- 按[同场验收](../../howto/relay.md#同场验收)分别登记、确认与归档，只同步已确认行为。两单全部归档、归档门通过且工作树干净后查重，按[批次指南](../../howto/multimodal-batches.md#自动衔接)自动新开主目录编排会话。重新检查规划 13、14 缺口，17 的额外转发独立决策。
