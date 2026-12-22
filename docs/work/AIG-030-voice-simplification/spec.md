# 精简语音合成、实时对话和语音识别

> ID：`AIG-030`
>
> 状态：`approved`

## 目标

把语音调用收回到三条基础路径。2026-12-22 用户明确网关尚处开发阶段，**不做历史兼容**。六项扩展连同专用接口、代码和依赖直接移除。

| 模块 | 保留 | 删除 |
| --- | --- | --- |
| 语音合成 | 输入文字，选预设音色，试听和下载整段音频 | ① 流式合成　② 字级时间轴 |
| 实时语音 | 选音色，开口对话，手动或自动断句，打断后继续 | ③ 分轮转录，包括只转本人、只转模型和双向字幕 |
| 语音识别 | 上传 MP3 或 WAV，同步返回全文，保留设置页试转写 | ④ 增强转写　⑤ 长录音后台任务　⑥ 独立实时识别 |

### 已确认的边界

- **基础入口**　保留整段合成和普通文件识别。删除独立实时识别后，麦克风仍能用于对话，但不能再单独边说边出字幕。
- **自定义音色**　保留文字设计音色和模型设置中填写音色 ID 的既有能力与权限边界。
- **模型回复文字**　保留对话模型随音频返回的普通回复文字，不额外转写用户发言。
- **未开发的功能**　既有音频独立对齐和参考录音复刻仍属未实施规划，本单不启动、不取消这两项。独立对齐在能力测试中有一行依赖字级时间轴用途的占位，随该用途移除。

## 非目标

- 不更换模型或厂商，不扩展普通合成参数，不改文字对话的流式输出、图像处理及其任务机制。
- 统一配置、密钥托管、项目隔离、当前调用的用量统计和限额继续工作。不清空数据库、数据卷或厂商资源。

## 验收标准

2026-12-22 用户批准后续单元移除项目隔离，并与本单同场验收。下列隔离模式、跨项目鉴权、项目限额及相应契约只描述本单交接提交 `51c010a` 的结果。两单合并运行时不再要求保留这些路径，仍核对共享直连、输入校验、同源与票据检查、目标失效、语音功能和实际用量。

- AC-01（`用户要求`）：整段合成和预设音色试听可播放、可取消，仍能下载完整音频。移除流式合成入口和专用实现，保留整段原有的格式、PCM、语言和情绪等选项及型号限制。实时对话仍能连续收发声音。
- AC-02（`用户要求`）：移除字级时间轴及相关参数，整段合成只返回音频。
- AC-03（`用户要求`）：实时语音可手动、自动对话，打断后继续，退出释放麦克风。移除转录方向、分轮字幕和等待终稿的逻辑，不启动附加识别。
- AC-04（`用户要求`）：文件识别和设置页试转写只取全文。删除增强转写的语言、热词、标点提示、分段及词级时间、说话人和字幕选项。
- AC-05（`用户要求`）：不再接受、排队、查询或取消长录音任务，移除专用凭据和结果缓存。超限文件按普通同步入口拒绝，不拆段、不转交其他服务。
- AC-06（`用户要求`）：移除独立实时识别的模型设置、实时字幕页、领票和专用连接。普通文件模型和实时对话模型仍可分别配置、选用。
- AC-07（`用户要求`）：工作台、默认项、能力查询和测试、公共契约、SDK、示例、运行代码和专用依赖同步删除六项。不留兼容接口、开关或降级逻辑，不适配旧配置、客户端或历史报表分类。
- AC-08（`AI 定`）：保留的入口按现行字段严格校验。无效输入不外发、不计次，不生成票据。基础调用仍按实际用途选模、计量和执行限额。
- AC-09（`AI 定`）：隔离时基础调用及领票拒绝缺失、伪造、过期、重复、已撤销或所属项目已停用的凭据，不外发。
- AC-10（`AI 定`）：项目无权写管理设置或读取其他项目的使用明细，项目与工作台身份不可互换。
- AC-11（`AI 定`）：无效、过期、重复使用或跨项目的对话票据不能建连。只允许从对应的对话路径握手。
- AC-12（`AI 定`）：会话中撤权或目标失效须断开，旧票不复活。打断或断开不会重复结算，连接结束释放并发。
- AC-13（`AI 定`）：共享模式的基础调用、领票和握手拒绝夹带项目认证头或隔离会话，不外发。
- AC-14（`AI 定`）：隔离模式的项目握手必须带回领票时同一有效令牌。缺失、换证或混入工作台身份均拒绝，不外发。
- AC-15（`AI 定`）：工作台握手缺少同源来源或来源不符即拒绝。隔离时管理会话失效或跨用项目票据也不得建连。

## 验收方式

`A 人工验收`

同场核对三个模块。用户试听整段音频，实际对话并打断一次，上传短录音核对返回文字，确认界面和用途设置不再提供六项扩展。Agent 在隔离环境核对精简后的接口、无效请求零外发、鉴权与跨项目失败路径，并完成硬线审查。缺真实模型时明确区分模拟与实测。

## 结构与契约

允许破坏性变更。`/v1` 是本机项目入口，`/studio` 是工作台入口。字级时间轴、增强转写、分轮转录与基础功能共用路径，按下表只删相应字段和分支。

| 影响面 | 变更 | 验收 |
| --- | --- | --- |
| 合成 | 删除两端 `POST /audio/speech/stream`。两端保留 `POST /audio/speech`，从公共请求移除 `alignment` 及带时间轴的 JSON 响应，保留整段二进制与 `GET /v1/voices` | AC-01、02 |
| 对话 | 保留两端 `POST /realtime/sessions` 和 `/realtime` WebSocket。移除领票及就绪帧的 `transcription`、`turn_started`、`caption` 和分轮专用 `turnId`。保留普通 `transcript` | AC-03、11、12 |
| 文件 | 两端保留 `POST /audio/transcriptions`。删除公共表单 `options` 及增强结果。保留 `POST /studio/audio/transcriptions/test` | AC-04 |
| 长录音 | 删除 `GET /v1/audio/transcription-jobs`、`POST /v1/audio/transcription-jobs` 与 `POST /v1/audio/transcription-jobs/cancel`，移除专用 `X-Transcription-Key`、任务状态与轮询，保留通用请求诊断 | AC-05 |
| 独立实时识别 | 删除两端 `POST /realtime/transcription-sessions`、WebSocket `/realtime/transcription` 和 `Qwen ASR Realtime` 的可选协议。基础文件转写协议不变 | AC-06、11 |
| 目录及配置 | 退出 `speech_stream`、`speech_alignment`、`realtime_transcript`、`transcription_detailed`、`transcription_job`、`realtime_asr` 六个用途。现有用途由 17 项减至 11 项。模型目录退出 `alignment`、`realtime_transcripts`、`transcription`（增强视图）、`transcription_jobs`、`realtime_asr` 五个专项视图，`speech` 仅列整段。同步精简音色限制、工作台测试、目标引用与验证样本 | AC-07、08 |
| 同版本 SDK | 删除 `speechStream`、`alignmentCatalog`、`speechAligned`、`transcriptCatalog`、`transcriptTicket`、`connectTranscript`、`transcriptionCatalog`、`transcribeDetailed`、`transcriptionJobsCatalog`、`createTranscriptionKey`、`submitTranscription`、`getTranscription`、`cancelTranscription`、`asrCatalog`、`asrTicket`、`connectAsr` 及专属类型。保留 `speech`、`ticket`、`connect`、`transcribe` 和公共查询 | AC-07 |
| 数据与权限 | 不新增表、列、索引、配置键或外部服务。不改既有迁移，不为下线用途新增迁移或维护历史映射。当前用途的鉴权、计量与归属规则不变 | AC-07 至 15 |

## 涉及的当前事实

- Promote `specs/conversations.md#语音合成` ← `context/multimodal.md#AUD-01`、`context/multimodal.md#AUD-02`、`context/multimodal.md#AUD-03`
- Promote `specs/conversations.md#实时语音` ← `context/multimodal.md#RT-01`
- Promote `specs/conversations.md#语音识别` ← `context/multimodal.md#ASR-01`、`context/multimodal.md#RT-02`
- Promote `specs/conversations.md#工作台历史`
- Promote `specs/conversations.md#数据契约归档时再生成` ← `context/multimodal.md#DEV-01`
- Promote `specs/gateway.md#项目权限` ← `context/multimodal.md#SYS-03`
- Promote `specs/gateway.md#连接与模型` ← `context/multimodal.md#SYS-02`
- Promote `specs/gateway.md#工作台能力测试` ← `context/multimodal.md#DEV-02`
- Promote `specs/gateway.md#外部项目接入` ← `context/multimodal.md#SYS-01`、`context/multimodal.md#DEV-01`
- Promote `specs/gateway.md#数据契约归档时再生成`
- Promote `specs/billing.md#token-用量` ← `context/multimodal.md#SYS-04`、`context/multimodal.md#SYS-05`
- Promote `specs/billing.md#数据契约归档时再生成`

归档时将“同步增强转写”“长录音任务”“独立实时识别”的现行说明并回语音识别的范围说明，清理旧链接。只读参照[文字设计音色](../../specs/conversations.md#文字设计音色)和[工作台权限](../../specs/gateway.md#项目权限)。

## 依赖

- 无

## 批准记录

- 批准依据：用户核对三项保留、六项删除的任务文档，明确“不需要考虑历史兼容, 我还没有用这个网关呢,现在还是开发阶段”，随后确认“确认了,你开新会话去把这个给实施掉吧”。
- 批准时间：`2026-12-22`
- 特殊授权：用户授权在当前项目另开会话实施。本单不沿用原多模态批次的外呼额度。
- 归档产物：无
- 接力探针（2026-12-22）：本单交接后追加 AIG-031 同场验收。本地提交、提交钩子和配置键检查通过，可在本项目主目录另开执行会话。两单单独确认。
