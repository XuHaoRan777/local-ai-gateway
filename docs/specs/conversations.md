# 文本和语音调用

代码（归档时再生成）见 [文本及助手](../../apps/api/src/modules/chat/)、[语音合成与识别](../../apps/api/src/modules/speech/)、[实时语音](../../apps/api/src/modules/realtime/)、[工作台交互](../../apps/web/src/features/modalities/)、[合成协议](../../packages/ai-core/src/speech/index.ts)与[共享输入校验](../../packages/contracts/index.ts)。

## 对话与助手

工作台为对话指定文本模型别名，本机 API 按[用途](gateway.md#外部项目接入)选择唯一模型。先拒绝非法组合，流式和工具分别用 `chat_stream`、`chat_tools`。整段对话只要任一轮含图就用 `vision`，含图加 JSON 也在该目标检查图片、协议和输出结构。无图 JSON 用 `structured`，其余用 `chat`。文本请求由调用方携带上下文。允许 1 至 64 条消息，系统消息只能出现在首位，末条须来自用户，工具组刚好回填完整时也可由最后一条工具结果收尾。默认返回整段文本和已知用量。工作台的多轮对话在浏览器内存中保留，切换页面时仍可继续，刷新后清空。回复只提供复制，工作台之间不自动填入内容。

本机 API 的[多轮图文](../integration/README.md#多轮图文)支持在用户消息中交错放置文字和图片。每次请求重带历史，按轮次和块顺序发送原图，重复引用也按次计算。纯文字块按序无分隔拼接。公共请求不继承助手指令，工作台普通对话只接收字符串。

[素材检查](../../apps/api/src/modules/chat/images.ts)只读取本机 API 空间的可见上传或生成原图，不解析文本中的链接，不接受外部地址、路径和内联图片。每次最多 4 张静态 PNG、JPEG 或 WebP，单张不超过 12 MiB、3200 万像素，合计不超过 24 MiB。任一张不可见、已删除或跨空间均返回 404，缺文件返回 410，损坏、格式不符或超限返回 400。整单不外发、不计量。含块的请求在受理事务提交前复查素材可见性、凭据版本与断连。受理后取消只停止客户端等待，按实际结果计量一次，不写验证结论。

公共文本和图文对话均可请求[结构化输出](../integration/README.md#结构化输出)。普通文本有有效正文时允许因长度结束。JSON 模式发送一次原生约束，网关独立[终验](../../packages/ai-core/src/text/structured.ts)。`json_object` 会在系统指令末尾补充只输出一个完整 JSON 对象的要求。`json_schema` 还要求对象符合指定的严格结构。兼容中转是否执行约束须另验，合规不保证语义正确。

- HTTP 206 或含 `Content-Range` 的部分响应不能通过。Chat Completions 须有唯一正常 `stop` 候选，Responses 须为 `completed` 且只有一条完成的结果消息，允许推理元数据。无正常完成信号、截断或部分响应返回 `502 INCOMPLETE`。拒答、内容过滤、混合工具输出、空正文或格式不符均不放行。
- [正文检查](../../packages/ai-core/src/text/output.ts)覆盖整个字符串，拒绝代码围栏、尾随内容、重名字段及多份结果。严格结构按十进制原文核对数值，不转型、不增删字段。拒答或终验不合格返回 `502 FORMAT`。不修复、不降级、不自动重试。

公共[文本流](../integration/README.md#文本流)只接受纯文字和 text 格式。网关收到有效正文才发送首段，保留前导空白。角色、心跳和推理不能单独触发成功。首段前失败返回 HTTP 错误 JSON，首段后失败可写时发送错误终态，否则中断。取消、错误或缺少终态都不能当作完成。

[流式解析](../../packages/ai-core/src/text/stream.ts)按顺序还原 UTF-8 文字。Chat Completions 要求唯一候选、正常结束原因和 `[DONE]`，Responses 只发送正文增量并核对最终消息与完成事件。只有明确的输出上限才报截断。拒答、过滤、混合工具、部分传输和异常事件均不算完成。单个上游事件最多 4 MiB，全流最多 64 MiB。中途断开会停止上游传输，见[取消与计量](billing.md#token-用量)。

公共[工具调用](../integration/README.md#工具调用)只接收整段纯文字。每次重带函数声明和完整历史，历史与新调用都按本次声明[逐项检查](../../packages/ai-core/src/text/tools.ts)。选择仅约束新输出。每个调用组须紧接用户输入或上一完整结果组。随后连续回传整组结果，组内可乱序，按 ID 一一对应。孤立、重复、错配、未填齐或夹入其他消息均拒绝。调用方也可停止，不自动追问。

- 只接受 HTTP 200 完整响应、唯一候选和匹配的结束标记。有调用时允许伴随正文。无调用时须正常 stop 且正文有效。拒答、过滤、错误体、冲突完成标记、旧 function_call 或任一调用不合规均不交付正文和调用。上游未完成返回 `502 INCOMPLETE`，格式或参数终验失败返回 `502 FORMAT`。当前中转仅调用不附说明时曾因正文标记缺少或无效被拒。
- ID 只描述本次历史中的对应关系，不能证明来源、执行或授权。网关和 SDK 不执行工具，不按参数读取文件、访问链接或调用其他服务。调用方决定执行、拒绝或停止，每轮须确认历史和结果允许发给当前默认目标。拒绝可回填 `{"status":"declined"}` 的字符串，没有额外协议语义。模型可能误述结果，按[调用方记录](../pitfalls.md#工具结果按-id-对应模型仍可能把对象说反)核实。

图像提示词助手使用模型设置中的独立系统指令，支持写作、优化和按所选图片识别。一键优化用默认或首个可用文本助手，直接回填提示词并可撤销。采用助手建议后仍需手动创建任务。助手的[Token 用量](billing.md#token-用量)归属工作台，按 `assistant` 来源单独记录。

[生图配置草稿](gateway.md#生图配置与验证)只接收文本，最多 32000 字。可选择连接和模型均已启用的文本助手，优先选默认项，没有可用助手时不能生成。发送前替换已知密钥、常见认证信息、签名参数和内嵌图片。原文仍需自行检查个人信息。每次生成只调用一次助手，不自动重试、保存或生图。

- 保留可执行的映射，用相互印证的同一接口示例补缺。接口站点须有文档依据，未知时保留相对路径，不拿文档站点代替。无效的可选错误路径可略过。图片路径、提示词或轮询信息不全时保留已识别字段，不能直接执行。无法提取可用信息或生成失败时保留上一次表单。含凭据的输出、不安全的请求头或站点仍拒绝。
- 支持文件上传和内联参考图。缺传输方式时保留字段、上限和编辑路径供选择。仅接受公网链接且原图可选时只配置文生图，必填时提示限制。建议公网链接但未明确排除内联时可生成待验证的 Data URL 草稿，本地预览不证明厂商接受。

## 语音合成

工作台指定合成模型，本机 API 的整段二进制、流式和同次对齐分别用 `speech`、`speech_stream` 和 `speech_alignment`。按该用途目标一次核对音色、参数、格式和采样率。两种入口都要求非空文本，上限为 4000 个 Unicode 码点，已识别的经典千问型号上限为 600。二进制合成可指定音色 ID，默认取列表第一项。超出网关上限返回 400，超出型号限制或传入不支持的选项返回 422。校验通过前不调用上游。

- [模型目录](gateway.md#数据契约归档时再生成)的 `capabilities` 给出型号范围，实际可用组合按所选音色的 `limits` 核对。工作台与本机 API 共用的整段格式为 MP3 和 WAV。支持调速的型号接受 0.5 至 2。已识别的 Qwen-Audio 3.0、3.1 支持采样率、音量、音调和朗读指令。其中 `qwen-audio-3.0-tts-flash` 的 `loongmary`、`loongeva_v3.6` 和 `loongjohn` 在整段与流式合成中均不接受指令。OpenAI Speech 的 `gpt-4o-mini-tts` 系列也支持朗读指令。
- [整段合成](../integration/README.md#语音合成)按实际编码返回 `audio/mpeg`、`audio/wav` 或本机 API 专用的裸 PCM。省略格式时，OpenAI Speech 请求 MP3，MiniMax T2A 请求 32000 Hz MP3，Gemini TTS 和经典千问输出 WAV。已匹配的 Qwen-Audio 3.0、3.1 将未指定的格式或采样率交给上游决定。目录中的 `formats` 和 `sampleRates` 分别列出选项，不能据列表顺序推断默认值或任意配对。采样率列表为空时不可指定。
- 网关按协议读取二进制、下载地址、Base64 或十六进制数据。Gemini 的单声道小端 PCM16 按声明采样率或协议默认 24000 Hz 封装成 WAV。千问整段二进制合成收到 `stop` 后通过 HTTPS 匿名下载，下载不携带厂商认证头，传输失败可重读一次，不重发合成。Gemini 须收到 `STOP`，MiniMax 须返回完成状态 2。
- 交付整段 WAV 时保留有效文件的原始字节。仅对 `qwen-audio-3.1-tts-plus` [已知的成对长度占位值](../../apps/api/src/modules/speech/audio.ts)，在 HTTP 200 完整下载、Content-Length 匹配或分块传输正常结束、单声道 PCM16 布局与样本对齐均符合时，按实际长度填写 RIFF 和 data 大小。其他型号和上传录音不适用。
- 返回前检查 WAV 块边界、填充和样本对齐，或逐帧检查 MP3。显式采样率与 WAV 文件头或任一 MP3 帧不符、编码与请求冲突、音频为空或结构损坏时返回 `502 FORMAT`，不重采样。缺少正常结束信号或只收到 HTTP 部分响应返回 `502 INCOMPLETE`。
- 仅本机 API 可按[合成目录](gateway.md#数据契约归档时再生成)扩展参数。须同时匹配 Qwen TTS、上游 ID `qwen-audio-3.1-tts-plus` 和[四个系统音色](../../packages/contracts/qwen-voices.ts)之一（龙安灵心、许南川、龙安欢、龙安风悦）。同名别名、其他型号或自定义音色不能据此使用扩展。`language` 为中英文提示，`emotion` 转为开心或悲伤的朗读指令，与自由指令互斥。提示不保证口音或情绪强度。
- 这些音色的整段与流式 `pcm` 均从同一次、同采样率的 WAV 提取单声道有符号小端 PCM16，不发送文件头，不重采样。[流式解封装](../../apps/api/src/modules/speech/pcm-stream.ts)按到达顺序检查布局和样本，拒绝嵌套文件头、残缺样本及冲突终态。下载的长度修正规则不用于流式传输。
- [流式合成](../integration/README.md#流式合成)一次提交完整文本。OpenAI Speech 读取原生 MP3，已识别的 Qwen-Audio 3.0、3.1 从 SSE 提取 MP3 或上述 PCM，须收到正常 `stop`。不提供 WAV 流。首个完整 MP3 帧或有效 PCM 样本通过检查后才开始返回 200。此前出错返回 JSON，此后出错中断传输，调用方应丢弃残缺音频。取消会停止传输并释放并发，厂商可能已受理，请勿自动重试。
- [同次合成对齐](../integration/README.md#合成与字级时间轴)在常规调用中仅供本机 API 的整段请求显式启用，限上述四个系统音色。按[对齐目录](gateway.md#数据契约归档时再生成)选控制项。一次请求启用 `word_timestamp_enabled`，从同一条 SSE 取得 WAV 与厂商字级片段，无额外下载、转发或重发。未请求对齐时沿用二进制响应。
- [事件流](../../apps/api/src/modules/speech/stream.ts)核对已提供的请求与音频标识。[字级解析](../../packages/ai-core/src/speech/alignment.ts)检查连续句序、事件类型及重复前缀。每句须有完整音频样本和非空标注。正常收尾后才按已核实的流布局填写成对占位长度，并[终验音频和时间轴](../../apps/api/src/modules/speech/alignment.ts)。音频上限 32 MiB，SSE 合计 64 MiB，单事件及字级数组各 4 MiB。标识或终态冲突、嵌套 WAV、标注缺失、倒序、重叠或越界均整组失败，不返回部分成品。
- 字级时间以同次成品首个样本为零点，保留首尾静音。毫秒区间 `[startMs, endMs)` 非负、正长、有序、不重叠，可有间隔，不能超过实际时长。沿用厂商片段，可能合并标点、包含多个字符或规范化文本。不得按原文下标推算、缩放、平移或跨次复用。协议通过不保证与实际发音边界完全一致。
- 工作台可试听或下载，浏览器支持 MediaSource 播放 MP3 时可选边合成边播放。完成后才提供下载，离开工作台暂停播放。按请求记录[用量](billing.md#token-用量)。

工作台在当前模型内按语言、风格和参数能力[组合筛选](../../apps/web/src/features/modalities/VoicePicker.tsx)。所有已选条件须同时满足，未知属性不匹配指定值。可以清除筛选。筛选排除当前音色或刷新后原选择失效时，须重新选择。首次进入或主动切模时展示首项，若跨页修改了发送目标，即使重排后显示新默认音色，也须重新选择或确认。

- [试听音色](../../apps/web/src/features/modalities/Synthesizer.tsx)显示发送对象与费用提示。用户选音并填写非空朗读文本后，点击试听只提交一次整段合成，即使已选流式也一样。请求期间禁止重复提交和切换目标，可以取消。上游拒绝、超时、无效音频和取消分别反馈，不自动重发。
- 试听复用 `POST /studio/audio/speech`，显式传 `model`、`voice`、`input` 与所选参数。唯一的 `X-Studio-Target` 须带回工作台音色目录的 `targetRef`。界面缺标识禁用试听。标识重复、伪造、错配，或改址、换模型、同名重建后失效，服务端在受理前返回 `409 UNAVAILABLE`，不外发、不计量。须刷新重选，不回退到无标识请求。普通合成仍可省略该头。
- 试听沿用工作台合成计量，不写公共验证结论。结果标明原模型和音色，可停止或本地重播。换音、切模、离页或替换试听时释放旧试听资源。选择、筛选和回放均不调用厂商。

[Qwen TTS](../../packages/contracts/qwen-tts.ts) 按[模型设置](gateway.md#连接与模型)匹配地址和音色。已识别的 Qwen Audio 3.0 与 3.1 合成型号走 `/api/v1/services/audio/tts/SpeechSynthesizer`，已识别的旧版合成型号走 `/api/v1/services/aigc/multimodal-generation/generation`。3.1 Flash 按域名区分地域音色。工作台可在合成前用中文名临时选音，本机 API 从同一型号目录取音色 ID。请求前按型号与已有自定义音色校验。

## 语音识别

日常识别在工作台选择已启用的识别模型，选择或拖入一份 MP3 或 WAV，本地试听后点击「开始识别」才上传。本机 API 同步只传文件时使用 `transcription`，有效文件缺可用默认时返回 `422 UNAVAILABLE`，不调用厂商。两者均不依赖实时会话。

- 网关按文件内容判定格式，拒绝空文件、损坏或伪造的内容、重复文件和未声明字段。同步上限 12 MiB。OpenAI Transcription 兼容模型收到 multipart，文件名统一为 `voice.mp3` 或 `voice.wav`。基础 JSON 响应须有字符串 `text`，空串表示未识别出文字，缺失或类型错误按格式异常处理。
- 百炼 `qwen-audio-3.1-asr-flash` 仅支持[基础同步转写](../integration/README.md#语音识别)。须能从 WAV 样本或 MP3 帧确定时长，最长 5 分钟。超时长、无法确定时长、增强选项和异步任务均在外发前拒绝。客户端仍提交 multipart，网关按实际格式将录音作为 Base64 Data URI 内联到一次非流式 JSON 请求，无需文件托管。仅取 `output.text` 全文，不能用最后一句代替。拒绝上游错误、部分响应、未完成状态和无效正文。
- [设置页试转写](../integration/README.md#配置和试转写)可独立测试启用的非默认模型。「试用」仍只跳转选模。试转写弹窗显示文件、发送地址、模型和费用提示，选文件、试听和关闭不触发上传。点击「确认发送并试转写」只提交一次，等待时防重复，不自动重试。关闭释放本地媒体资源，取消不能撤回已发送的录音或保证免计费。
- 每个模型按实际格式分别保留最近一次有结论的工作台测试。字符串响应算协议通过，不表示识别质量。受理后上游拒绝、超时或响应错误记失败。按受理顺序防止迟到结果覆盖更新的结论。普通识别、公共调用、主动取消、预检拒绝及未受理的请求均不改结果。受理按[工作台转写用量](billing.md#token-用量)记录，不留录音、原文件名或正文。
- 刷新设置可重读结论。模型、连接或密钥的有效变更提交后，旧结论过期，旧请求不能回填。回滚不影响结论。停用时隐藏，删除后同名重建或进程重启均回到待验证。

### 同步增强转写

常规文件转写中只有本机 API 接受[增强选项](../integration/README.md#增强文件转写)。只传文件仍可使用未知型号并仅返回文字。工作台识别和试转写均拒绝增强选项。同步传增强选项时使用 `transcription_detailed`，目录和提交共用[精确型号规则](../../packages/contracts/transcription.ts)。

| OpenAI Transcription 型号 | 增强组合 |
| --- | --- |
| `gpt-transcribe` | 自动语言省略提示，指定中英文用 `languages[]`。热词按顺序逐个发 `keywords[]`。指定语言后可用同语言 `prompt` 提示恢复标点。返回 json，提示不保证命中 |
| `whisper-1` | 自动或用 `language` 指定中英文。仅语言取 json。请求时间时用 verbose_json 和 `timestamp_granularities[]` 取分段、词或两者，含分段时可生成字幕 |
| `gpt-4o-transcribe-diarize` | 必须显式分人，仅自动语言和分段，可加字幕。用 diarized_json 和自动分块，不传参考声音，标签只在单份录音内有效 |

[增强终验](../../packages/ai-core/src/speech/transcript.ts)只接受完整响应。部分正文、错误或失败状态混入成功响应、缺少必要标注、段词与文字错配、时间矛盾和疑似泄露凭据均整单失败。空文字只在可证实静音时标静音，其余归未识别。时间按实际样本或完整音频帧核对，录音起点为零，秒取最近整数毫秒。区间必须正长、顺序、不重叠且不越界。SRT 取自然分段，保留停顿和说话人，不补造时间。兼容型号的可用性须另行核实。

受理时复核连接、模型、凭据和断线。主动取消会尝试中止传输，排队取消不再发送，厂商仍可能计费。同步请求不留录音、热词、文字或字幕。

### 长录音任务

本机调用方显式[提交异步任务](../integration/README.md#长录音任务)，基础和增强都只在首次提交时选用 `transcription_job`，受理后可断线，使用原[任务凭据](gateway.md#项目权限)查询或取消。只支持上表三种精确型号。省略选项时只取 json 文字，分人型号另发 `chunking_strategy=auto`，不请求分人。带选项时沿用同步增强组合。两种模式都拒绝部分响应、错误与正文混合及终验异常。

- 一份 MP3 或 WAV 最多 24,000,000 字节。最多同时读 8 份表单，30 秒未读完断开。受理中和处理中合计最多 8 个任务，连同未过期终态最多 64 个。超出容量或连接并发返回 `429 BUSY`。单份结果 JSON 最多 1 MiB，超限以 `failed` 和 `LIMIT` 结束。不会提前驱逐旧结果。
- 通过来源、凭据、验证头和静态输入检查后，按凭据原子占位。仅首次选模和预留任务容量，提交前复核连接、凭据与断连。预检或受理失败释放占位。并发同体只受理一次。存活期内按文件字节和规范化选项核对重放，忽略键序、等价默认值和验证标记，区分基础和增强，保留热词顺序。换默认项或任务满额不影响已受理任务的同体重放。异体返回 409。
- 受理后最多一次文件转写，无自动分片、补发或跨重启恢复。断开查询不会中止任务。取消排队任务不再发送，取消在传任务中止本地传输并丢弃迟到结果。开始结算时确定唯一终态，重复取消不另结算。厂商仍可能处理和计费。
- [任务表](../../apps/api/src/modules/speech/transcription-jobs.ts)只在进程内存中保留摘要、状态及结果或脱敏错误，录音与选项原文只用于当前处理。从终态起保留 600 秒，主动清理并在读取时检查，查询和重放不续期。重启立即失效。没有任务列表、历史回放或公开下载。过期或重启后重新上传可能重复收费。

## 实时语音

本机 API 普通领票使用 `realtime`，显式选择分轮转录时使用 `realtime_transcript`，在同一目标核对方向和音色。工作台沿用手选。公共票据绑定当时的用途及版本，握手和会话复核包含用途中途改绑。失效时拒连或断开，改回也不能恢复旧票或迁移会话。

连接前可在当前实时模型内按语言、风格、采样率或会话能力筛选，按[实时音色目录](gateway.md#数据契约归档时再生成)中的 ID 领票。筛选和选音不会领票、启麦或建连。实时音色不提供文本试听，也不借用其他模型合成。已连接时须先断开才能更换音色。

1. 领票按[入口](gateway.md#外部项目接入)检查模型、连接和音色。可用 `instructions` 覆盖本次会话的模型指令，工作台在连接成功后清空临时输入。票据只保留 30 秒，一次有效。领票不连接上游，不增加调用记录。
2. 在 `/v1/realtime` 按约定的子协议提交票据。握手校验主机、来源、子协议和票据。桥接前复查模型、连接配置及密钥版本，取得并发名额，受理时在锁内复核后按会话创建一次[调用记录](billing.md#token-用量)。每 3 秒复核一次，删除、停用、默认标记或凭据等变化以及复核失败均断开。错误事件含错误码、消息和领票时的请求 ID。
3. 等待 `ready` 后按协商采样率发送单声道小端 PCM16。默认手动模式按 `start`、音频、`commit` 发言，每轮 0.1 至 60 秒。自动模式需显式开启，开始收音后持续发送含静音的音频。网关在本机按音量断句，静音不单独成轮。停止收音提交剩余的有效发言。详见[帧协议](../integration/realtime.md#websocket-帧约定)。
4. 两种模式均可打断等待或播放中的回复，自动收音时开口也能打断。工作台立即停止排队播放。中断轮的迟到音频、文本、结束帧和计数不得归到下一轮。旧轮尚未结束时暂存下一轮音频，若再次打断则丢弃该段。会话只汇总已完成轮次。
5. 回复等待时限按模型设置的秒数执行。就绪后最长 10 分钟，空闲约 90 秒断开。工作台点击说话或收音才请求麦克风，结束手动发言或停止自动收音释放设备，离开实时页或隐藏页面断开会话。异常断连、超时和上游失败记失败。

[Qwen Omni Realtime](../../packages/contracts/qwen-omni.ts) 已知型号保留工作空间域名，匹配 `/api-ws/v1/realtime`，按上游 ID 设置一次 `model` 查询参数。工作台可在连接前临时选中文音色，切换音色需断开重连。本机 API 按同一型号目录选音。`qwen3.8-omni-flash-realtime` 使用嵌套音频配置，指定 16 kHz 输入、24 kHz 输出和输出音色，其他已支持型号在会话层设置音色。

[分轮转录](../integration/realtime.md#分轮转录)只对百炼北京或新加坡业务空间的 Qwen Omni Realtime 精确型号 `qwen3.8-omni-flash-realtime` 开放，须用 Bearer 认证且没有额外请求头。工作台默认沿用回复文本，连接前可改选仅本人、仅模型或双向。仅本人也会播放模型回复。选本人或双向时，在同一会话启用百炼内置识别，连接前提示去向、可能额外收费和厂商留存。连接后不能改向，不另建识别或合成连接。

按轮号分别关联输入项和回复。收到提交确认后才请求回复。输入临时稿以当前 text 和 stash 整段替换，模型临时稿按增量追加。只显示厂商实际发来的选定方向，每个方向的非空终稿最多覆盖一次。完成轮须同时满足有效回复音频、回复正常结束和所选终稿到齐。缺稿按提交时开始的等待期限超时。打断即冻结该轮，迟到事件不能更新后续轮次。关闭不提交录音，未决时关闭取消验证，离页、隐藏或断开清空当次字幕，重连不恢复。

## 独立实时识别

「语音识别 → 实时字幕」使用[单独配置的识别模型](gateway.md#连接与模型)。连接前告知发送目标、按时长收费的可能性、厂商留存与停止限制。只转写输入，不请求对话回复、合成或文件识别。工作台开始收音才申请麦克风，停止收音释放设备，隐藏页面、离页或断开时释放设备并清空字幕。

- 未提交音频暂存在本机。手动模式每轮开始后提交，自动模式由本机断句，静音不单独成轮。自动停收只提交有效尾音。两种模式都能再次开始。每轮从提交时独立计时，新录音不延长前轮期限。
- 提交后按轮显示本人字幕。临时稿用厂商的 text 与 stash 快照整段替换，可直接收到终稿。仅非空终稿完成该轮。按识别项标识归属，待绑定时排队。百炼省略标识时，须有提交确认和创建通知、唯一在途轮及可去重的事件标识，收到终态后再发送下一轮。冲突标识、异常状态和错误帧结束会话。
- 打断冻结最早仍在等待的轮次，迟到结果不能改写字幕或串到下一轮。打断不能撤回已发录音或保证免计费。结束会话丢弃未提交音频，等已提交轮终结后发 `session.finish`，收到 `session.finished` 才正常收尾。等待和收尾均有时限。断开释放缓存和并发，重新连接须另领票，不恢复或重播。

## 工作台历史

文本、语音合成、实时语音和语音识别分别展示工作台的对话轮次、合成调用、语音会话和转写请求（含独立实时识别会话）。按[调用来源](billing.md#token-用量)筛选后分页，不混入助手、本机 API 或旧项目。可按月查看，默认当月。列表含开始时间、模型、状态与用量，存在进行中记录时每两秒更新当前页。

点击记录行或「详情」在原地查看厂商、模型别名、上游模型、北京时间的起止时刻、耗时、状态、返回的错误码、Token、调用与请求 ID。已打开的详情随该条记录更新，关闭后保留月份、页码和列表位置。缺失的用量显示「—」，零值正常显示。

## 没有的

工作台日常对话没有流式响应、工具调用或跨刷新聊天历史。[能力测试](gateway.md#工作台能力测试)仅对固定样本检查文本流、工具请求、图文与结构化输出，不接受自由对话、不执行工具，也不将结果写入对话。公共对话没有工具执行、持久会话、流式图文、流式 JSON、流式工具或断点续传。历史不保存对话正文、工具定义、参数、结果、朗读文本、单次指令、合成音频、字级时间轴、录音、原文件名或识别文本，不能从调用记录回放内容。请求内容仍会发送给所选厂商。显式采用为图像提示词的内容按[图像规则](images.md#创作与图库)保存。

## 数据契约（归档时再生成）

模型 POST 及任务查询使用[统一诊断](gateway.md#数据契约归档时再生成)。文本流和音频流首段前按 HTTP 错误返回。首段后丢失终态须按请求 ID 核对，二进制流不追加错误正文。

[工作台测试执行入口](gateway.md#数据契约归档时再生成)单独使用固定样本和条件，普通工作台接口与公共入参不变。文本或识别文字仅在当次 `output` 展示，最多 2000 个 UTF-16 码元。批次进度和最近摘要仅显示脱敏指标。没有合规工具请求、转写无有效文字或实时未完成均不能判通过。

- [合成与转写测试](../../apps/api/src/modules/capability-tests/audio.ts)核对实际格式、采样率和解码样本，MP3 在本机解码，WAV 检查 PCM。流式另看首个有效输出与完整收尾，对齐核对同次 WAV 与字级标注。转写须手选 WAV 或 MP3，同批选中的转写项共用该文件。创建时传 `recording.format` 和 `digest`，执行时只上传单个 multipart `file`，按实际格式和字节摘要复核，不匹配则拒绝。长录音测试以短样本检查任务协议与结果限制，不创建公共可取回任务。
- [实时测试](../../apps/api/src/modules/capability-tests/live-test.ts)返回一次性票据、对应连接路径、采样率和适用的转录方向。30 秒内握手，受理前复核来源、路径、配置、批次、清单与预留名额。过期、已用或停止后的票据不可建连。连接后须另点收音，回复不自动播放。一般只测一轮，打断测试第一轮提交后打断，第二轮须完整回复。分轮转录按所选方向核对终稿，独立识别不发起对话或合成。

- 只有公共流式对话 POST 和两种公共实时领票 POST 可用单个 `X-Error-Details: 1`（SDK 的 `errorDetails: true`）选择扩展错误事件。重复或其他值返回 400，不外发或签票。默认事件字段不变。选中时仅 SSE 与实时 `error` 增 `diagnostic`，文本流保留已知用量。实时使用领票 ID，选择与票据绑定，握手不能覆盖。实时繁忙可稍后重新领票，不能重用旧票。
- 长录音响应体的 `requestId` 为原受理 ID，提交、重放和取消只返回摘要。用原任务凭据 GET 取得终态诊断。排队取消且确定未发与外发后取消分开记录。过期、重启或无效凭据导致的查询失败不能用于判断原调用是否计费。

| HTTP 路径 | 结果 |
| --- | --- |
| `POST /chat/completions` | 整段响应含 `choices` 和 `usage`，本机 API 还可选 SSE |
| `POST /audio/speech` | 200 返回完整 MP3 或 WAV。本机 API 还可选裸 PCM，显式请求字级对齐时返回 JSON |
| `POST /audio/speech/stream` | 200 返回 MP3 流，本机 API 还可选裸 PCM 流 |
| `POST /audio/transcriptions` | multipart 上传 `file`，200 返回含 `text` 的 JSON 对象。仅本机 API 可加 `options` |
| `POST /realtime/transcription-sessions` | 201 返回 `ticket`、`path`、`expiresIn`、`inputRate`、`format`、`channels`，无输出采样率 |
| `POST /realtime/sessions` | 201 返回票据、相对路径、时效、采样率、格式和声道数 |

仅 `POST /v1/chat/completions` 支持 `stream:true`。省略或 false 沿用整段。流式 200 返回 `text/event-stream` 与 `X-Request-Id`，每个 data 是一份 JSON。先发 `{type:"delta",text}`，最终一次发 `{type:"done",finish_reason,usage}` 或 `{type:"error",code,message,requestId,retryable,usage}`。只有 stop 完整，length 表示截断。用量未知时为 `{}`。与图片、非 text 格式或工具组合返回 400，默认项不支持返回 422。

仅 `POST /v1/chat/completions` 的 `user` 消息允许 `content` 为非空数组。每块为 `{type:"text",text}` 或 `{type:"image_asset",assetId}`，素材 ID 为 UUID。文字不得为空白，按 UTF-16 码元合计，每条最多 48000，全请求最多 96000。`system` 和 `assistant` 仍使用字符串。详见[公共校验](../../packages/contracts/index.ts)与[协议适配](../../packages/ai-core/src/text/index.ts)。

公共对话可省略 `response_format`，或传 `{type:"text"}`、`{type:"json_object"}`、`{type:"json_schema",json_schema:{name,strict:true,schema}}`。名称只用 1 至 64 位 ASCII 字母、数字、下划线或连字符。`choices[0].message.content` 保留原始字符串，`usage` 沿用原格式。[结构子集](../../packages/contracts/structured.ts)校验失败返回 `400 INVALID`。

- 根为 `object`，每层只声明一个 `type`。根计一层，最多 8 层、共 100 个属性，紧凑序列化的 `schema` 不超过 32768 个 UTF-8 字节。未列出的关键字一律拒绝，不解析远程引用。
- 对象须有 `properties`、无重复且恰列出所有属性的 `required` 和 `additionalProperties:false`。数组须有单个 `items` 子结构，可设非负整数 `minItems`、`maxItems`。
- 标量限 `string`、`boolean`、`number`、`integer`，可设同类型非空去重 `enum`。数值可设同类型 `minimum`、`maximum`，与枚举须有交集。数组和数值边界均含端点，下限不得大于上限。

仅 `POST /v1/chat/completions` 接受[工具字段](../../packages/contracts/tools.ts)。与图片、流或非 text 输出叠加、本机声明或历史不合法均返回 `400 INVALID`。定义、选择、未声明函数、JSON 语法、重名属性、类型、边界和结果匹配错误用固定消息区分。

- `tools` 为 1 至 16 个 `{type:"function",function:{name,description?,parameters,strict:true}}`，名称唯一，按严格结构名称规则检查。参数使用上述对象子集。定义合计紧凑 UTF-8 最多 65536 字节。`tool_choice` 可省略或传 auto、none、required、`{type:"function",function:{name}}`，依次对应自动、禁用、至少一项、仅指定已声明函数。省略等同 auto，只有 auto 和 none 可无调用。
- `finish_reason:"tool_calls"` 时，返回及历史 assistant 消息的 content 为字符串或 null，允许空串。`tool_calls` 为 1 至 16 个有序的 `{id,type:"function",function:{name,arguments}}`。ID 是 1 至 128 位 ASCII 字母、数字、下划线或连字符，全段历史和新输出不得重复。arguments 保留通过严格终验的 JSON 对象原文，不补字段、不强转。
- 结果为 `{role:"tool",tool_call_id,content}`，content 为非空且非纯空白字符串。结果和参数原文计入 64 条历史的单条 48000、合计 96000 个 UTF-16 码元限制，返回正文与调用参数合计也受单条上限限制。

以上 HTTP 接口支持 `/v1` 与 `/studio` 前缀。本机 API 不接受 `model`，工作台必须传同类模型别名。合成可选 `speed`、`format`、`sampleRate`、`volume`、`pitch` 和 `instructions`，工作台流式仅支持 MP3。对话领票可选 `mode`（`manual` 或 `auto`）和 `instructions`。语音合成与对话领票均可传 `voice`，含空格的 ID 仅接受对应类别的千问系统音色清单中的完整值，选模后再检查型号是否匹配。助手专用 `POST /studio/assist`，配置草稿使用 `alias`、`mode: 配置草稿` 和 `text`，返回可编辑的 `template` 及可选的 `base`、`upstream`、`notice`。实时 WebSocket 使用 `gateway.v1` 和票据两个子协议。同步请求不进入图像任务队列，不能复用图像幂等键。会话票据仅在进程内有效，重启后需重新领取。

[独立识别领票](../integration/realtime.md#独立实时识别)可选 `mode`（默认 manual，也可 auto），不接收音色、指令或转录方向。工作台须提供模型和 `X-Studio-Target`。票据仅用于 `/v1/realtime/transcription`，沿用 30 秒一次性票据、来源和配置复查，与对话路径互斥。握手不能改写用途、空间、模式或验证意图。

收到 `ready` 后用 `start` 开始，发送 16000 Hz 单声道 PCM16LE，每帧非空、按双字节对齐且至多 32000 字节，每轮至少 100 毫秒，累计提交最多 60 秒。`commit` 手动提交或自动停收，`interrupt` 打断，`close` 收尾。按 `turn_started` 的 `turnId` 关联 `caption`、`done` 或 `interrupted`。只发 input 和 replace。空闲 90 秒、就绪后 600 秒或等候超过 `replySeconds` 断开。错误含领票请求 ID。

实时对话领票可传 `transcription`，值为 `input`、`output` 或 `both`。增强票据响应和 `ready` 回显方向，省略时保留原 `transcript` 追加事件。增强会话用 `turn_started`、`caption`、`done` 和 `interrupted` 共享从 1 递增的 `turnId`。字幕含 `direction`（input 或 output）、`phase`（partial 或 final）、`text` 和 `update`（append 或 replace），终稿只可 replace。控制帧只传 type。领票绑定方向、模式、归属、验证意图与配置版本，握手和帧不得改写。

仅 `/v1` 两个合成入口可选 `language`（`zh` 或 `en`）、`emotion`（`happy` 或 `sad`）和 `format: "pcm"`。预设与 `instructions` 同传、PCM 缺 `sampleRate` 或公共请求带 `X-Studio-Target` 返回 400。通过输入校验后按音色检查组合，不支持返回 422。

[二进制响应](../../apps/api/src/modules/speech/speech.controller.ts)用 `X-Audio-Format`、`X-Audio-Codec`、`X-Audio-Sample-Rate`、`X-Audio-Channels`、`X-Audio-Source` 标明成品规格和来源。裸 PCM 的类型为 `application/octet-stream`，网络分块可能截断单个样本。整段另有 `X-Audio-Duration-Ms`，按实际样本或完整 MP3 帧计算，含编码延迟和填充。流开始时不提供总长。

仅 `POST /v1/audio/speech` 可加 `alignment: {granularity: "character"}`。必须显式提供 `voice`、`format`（`wav` 或 `pcm`）和 `sampleRate`。流式或工作台要求对齐、上传已有音频、传 URL、缺项或非法枚举返回 400。MP3 或其他已知但不支持的组合返回 422。

成功返回 [JSON](../../packages/contracts/speech.ts)，含 `audio`、`durationMs` 和 `alignment`。`audio` 含 `base64`、`format`、`codec: "pcm_s16le"`、`sampleRate`、`channels: 1` 和 `source`（WAV 为 `native`，PCM 为 `unwrapped`）。`durationMs` 按实际样本计算，可含小数。`alignment` 含 `source: "provider"`、`granularity: "character"` 和 `characters[]`，每项为 `text`、`startMs`、`endMs`。响应异常返回 502，区分 `FORMAT`、`INCOMPLETE`、`LIMIT`、`REJECTED` 和 `TRANSPORT`。

`POST /v1/audio/transcriptions` 的可选文本字段 `options` 必须唯一且是非空严格 JSON 对象。[选项和结果类型](../../packages/contracts/transcription.ts)如下。

- `language` 默认 `auto`，可指定 `zh` 或 `en`。`keywords` 为 1 至 32 个互异的非空白单行词，每个最多 64 码点，禁尖括号和控制字符。`punctuation` 仅支持 true。`timestamps` 可为 `segment`、`word` 或 `both`。`diarization:true` 和 `subtitle:"srt"` 均隐含分段，与仅词级冲突。
- 字段错误、重复、截断或冲突返回 400，文件超限 413。合法组合不受支持、无可用默认或要求时间却无法可靠计时返回 422。不切换型号或丢弃选项。
- 增强响应含 `text`、`outcome`（`recognized`、`silence`、`unrecognized`）和 `applied`（语言、提示字段、热词数、标点方式及输出选项）。仅上游报告时列 `detectedLanguages`。时间输出含 `durationMs` 和所选 `segments`、`words`，每项含 `text` 与 `[startMs,endMs)`，分人段还有 `speaker`。按需返回 `subtitle` 字符串。

[长录音接口](../../apps/api/src/modules/speech/transcription-jobs.controller.ts)仅在 `/v1` 开放。每次 HTTP 请求有独立的 `X-Request-Id`，摘要中的 `requestId` 始终对应原受理请求。

| 路径 | 输入与返回 |
| --- | --- |
| `POST /v1/audio/transcription-jobs` | multipart 的 `file` 和可选 `options`。受理或同体重放返回 202，含 `requestId` 和 `status` |
| `GET /v1/audio/transcription-jobs` | 无正文，200 返回摘要。处理中为 `running`。终态带 UTC `expiresAt`，`succeeded` 附同步形态的 `result`，`failed` 附 `error.code` 和 `error.message`，`cancelled` 无正文结果 |
| `POST /v1/audio/transcription-jobs/cancel` | 无正文，200 返回已确定的状态摘要，已结束任务保持原状态 |

三者都只接受唯一的 [X-Transcription-Key](gateway.md#项目权限) 请求头，不接受查询参数、工作台目标或自报模型和空间。缺失、重复或格式错误返回 400。查询或取消时未找到、已过期或重启前的凭据统一返回 404。

[试转写](../../apps/api/src/modules/speech/speech.controller.ts)仅开放 `POST /studio/audio/transcriptions/test`。multipart 必须各带一份 `model` 和 `file`，成功返回 `200 { text }`。唯一的 `X-Studio-Target` 请求头须带回[设置响应](gateway.md#数据契约归档时再生成)中的 `targetRef`。服务端在选模时核对该别名和目标，受理时复核配置与凭据。标识缺失、重复、错配或失效返回 `409 UNAVAILABLE`，不外发、不计量、不改结论。关闭弹窗刷新后重新确认。标识只在当前进程有效，不授予权限，不含密钥或版本，不进历史、验证样本、公共接口或上游请求。

## 修订记录

接入工作流时建立基线。

- 2026-12-19 · 对话、助手和语音调用按已知 Token 统计，实时会话取消预算检查。
- 2026-12-19 · 文本回复保留复制，移除转提示词和转语音。新增三类工作台调用历史及详情，不新增内容留存。
- 2026-12-19 · 本机 API 直接领票，实时连接继续使用一次性票据。千问语音合成和实时语音按型号匹配路径、音色与请求参数，工作台可用中文名称选音。

- 2026-12-20 · AIG-002 支持从网页或粘贴内容识别图像请求和响应，缺少关键字段时允许先回填再补全。
- 2026-12-20 · 本机调用按用途采用默认项。合成按型号开放参数，校验音频完整性并支持 MP3 流式播放。实时会话支持临时指令、自动断句、打断与更换密钥后失效。新增文件转写与对应历史。
- 2026-12-20 · AIG-004 修复千问 Plus 默认与显式 WAV 下载因长度占位值被拒绝的问题。合成核对实际采样率，拒绝未完成或封装错误的音频。
- 2026-12-21 · AIG-007 支持从设置页确认发送目标后独立试转写，按实际录音格式展示结果，拒绝向已变更的目标发送。
- 2026-12-21 · AIG-008 合成与实时语音可按用途筛选音色。合成支持用自选文本整段试听、停止和本地重播，发送前核对目标与音色限制。
- 2026-12-21 · AIG-010 公共对话支持按轮引用同空间图片，保留图文块顺序并在受理前检查整单素材。
- 2026-12-21 · AIG-011 公共文本和图文对话可指定 JSON 对象或严格结构，返回前检查完整性和正文。
- 2026-12-21 · AIG-012 公共纯文字对话可逐段读取，区分完成、截断、异常与取消。
- 2026-12-21 · AIG-013 公共对话可声明函数、接收经校验的调用并按 ID 回填多轮结果。
- 2026-12-21 · AIG-016 本机 API 按音色提供语言、情绪与整段或流式裸 PCM，二进制响应标明实际音频规格。
- 2026-12-21 · AIG-017 整段合成可显式请求同次 WAV 或 PCM 与原生字级时间轴，整组检查通过后返回 JSON。
- 2026-12-21 · AIG-018 同步转写可按型号选择语言、热词、标点提示、段词时间、说话人和 SRT。
- 2026-12-21 · AIG-019 长录音可异步提交、断线取回或取消，终态保留十分钟，重启失效。
- 2026-12-21 · AIG-020 百炼实时对话可在连接前选择转录方向，按轮区分本人和模型的字幕、终稿与打断。
- 2026-12-21 · AIG-021 语音识别可独立接收实时字幕，手动或自动分轮，支持打断后继续。文件转写增加百炼同步 MP3 和 WAV。
- 2026-12-22 · AIG-022 文本流和两种实时会话可选择附带诊断的错误事件，长录音终态查询可核对原调用风险。
- 2026-12-22 · AIG-023 公共对话、合成、转写和实时领票按请求用途独立选模。图文加 JSON 只使用识图目标。
- 2026-12-22 · AIG-024 工作台可用固定样本、手选录音或另行开启的收音测试文本和语音能力，单次内容不进入测试摘要。
