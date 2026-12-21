# 按识别模型选择文件转写选项并核对字幕

> ID：`AIG-018`
>
> 状态：`approved`

## 目标

[规划 18 · ASR-01](../../context/multimodal.md#第四阶段--音频与实时交互)。同机调用方用一次文件转写按能力取得文字、语言、时间、说话人和字幕，能区分选项不支持、没有文字和处理失败。沿用[文件转写](../../specs/conversations.md#语音识别)及[内容留存约定](../../adr/0006-audio-sessions.md)。

## 非目标

- 不开通或配置识别服务，不改变工作台、试转写或现有默认项。不做长任务、实时识别、独立对齐、声纹注册或二次模型加工。

## 验收标准

- AC-01（`用户要求`）：仅传 `file` 的 MP3/WAV 请求仍按内容识别，最多 12 MiB，成功只返回 `{text}`，空字符串仍属合法响应。兼容未知型号的基础调用、旧目录与 SDK。工作台日常识别和带目标确认的试转写保持原样，均拒绝新增选项。
- AC-02（`AI 定`）：一次只读查询给出默认识别的增强组合和限制。无默认、停用、多默认和未匹配精确协议型号依次为 unconfigured、disabled、unsupported、unsupported，隐藏不可见身份，不读密钥、不探测、不计量。只有唯一启用且匹配的默认项可选，提交重新校验。重复或未知视图仍返回基础目录。
- AC-03（`用户要求`）：自动或指定语言、热词、标点、时间粒度、说话人和字幕必须满足同一组合。调用方能查明已发送的提示类型和取得的结果类别，语言提示与检测值分开，热词和标点提示不保证命中。提示方式必须标明来源，要求不支持的开关、粒度或组合时明确拒绝，不悄悄丢选项、切模或追加调用。
- AC-04（`AI 定`）：仅按 OpenAI Transcription 精确上游 ID 适配。`gpt-transcribe` 用 json，自动时省略语言，指定时用 `languages[]`，热词逐项传 `keywords[]`，中英文显式标点恢复可用同语言 `prompt` 提示，关闭标点不支持。`whisper-1` 指定语言用 `language`，仅请求语言时用 json。时间信息用 verbose_json 和 `timestamp_granularities[]` 取原生分段、词或两者。`gpt-4o-transcribe-diarize` 增强只接受显式分人、自动语言和分段，可带字幕，用 diarized_json 和 `chunking_strategy=auto` 取匿名说话人分段，不传参考声音。热词和标点提示仅开放给首种，词级仅开放给第二种。隔离 QA 逐项核对多热词与双粒度表单的重复同名字段。后两种仅作兼容，标明厂商退役风险。不能从别名或兼容地址推定可用。
- AC-05（`用户要求`）：录音起点为零，按毫秒左闭右开给出分段、词和说话人时间。按实际录音时长核对首末、停顿、顺序、边界和文本对应。仅按可核实的自然分段生成 SRT，保留说话人对应关系。分段不冒充语法整句，缺时间不均分。固定标注样本验证换算与字幕，不用模拟数据承诺真实精度。
- AC-06（`AI 定`）：增强结果区分已识别、可证实的静音和未识别出文字。仅在能确定样本静音时标静音，空正文自身不足以证明静音。用全零 PCM、非静音空文、无法判定音量、正常语音和损坏文件分别验证。206、含 Content-Range、200 同含错误与正文、缺失或非字符串正文、内容与时间矛盾、有文字却缺请求的标注、非有限值、倒序、越界或凭据泄漏均整单失败，合法空文可搭配空标注。上游拒绝、超时和畸形响应保留错误分类与请求 ID。
- AC-07（`AI 定`）：缺文件、损坏、重复或多余字段、截断、选项非严格对象、超出网关参数范围返回 400，文件超限 413。合法但默认项或组合不可用、无法可靠计时的布局请求时间信息返回 422。以上均零外发、零计量，提交前核对实际文件，厂商只得标准文件名与必要字段。
- AC-08（`AI 定`）：公共增强请求夹带 `model`、工作台目标或伪造归属均拒绝，不能指定非默认识别项或写工作台验证。工作台试转写目标缺失、错配、过期仍拒绝且零外发。
- AC-09（`AI 定`）：带业务 Authorization、跨源或跨站的目录和转写请求各自拒绝，缺工作台标记不能借工作台接口绕过选模，均不外发、不计量。
- AC-10（`AI 定`）：增强调用在受理事务复核模型、连接、凭据和断连。提交前已发现断连回滚，配置或凭据失效、并发已满不外发。受理后最多一次上游、一次 transcription 结算，取消中止传输并释放并发，排队中取消不得在轮到时发出。上游拒绝、超时、取消与终验失败均保留已取得的有效 Token，未知不补零。无自动重试，取消不能保证厂商免计费。日志、历史、样本和错误不含录音、原文件名、热词、转写内容、字幕或凭据。
- AC-11（`AI 定`）：断连检测与验证意图分开，仅显式验证的增强调用更新独立样本，按实际格式分组，只在完整终验后通过。已受理失败留脱敏原因，普通调用、预检拒绝、取消、非法验证头、迟到或已失效结果不覆盖。不得污染基础验证和试转写，重启不恢复。
- AC-12（`用户要求`）：HTTP、OpenAPI、同版本 SDK、共享类型、可运行示例和接入文档一致，明确限制、提示效果、取消、计量与隐私。隔离环境对照请求字段、结果和外呼次数，真实复验按实际可用条件单列。

## 验收方式

`A 人工验收`

Agent 用仓库行为测试覆盖全部边界和失败路径。人工对照同一非敏感录音的文本、说话人、停顿和字幕，按有条件的型号分别核实。无可用默认时可核对目录与本机拒绝，真实效果记受阻。

## 结构与契约

- `GET /v1/models?view=transcription` 仅返回 `operations` 和 `verification`。`transcription_detailed` 给出 `status/alias?/adapted/providerSupport/limits?`，按实际支持组合列格式、字节、语言、热词限制、标点方式、时间粒度、说话人与字幕。独立样本沿用状态、来源和时间，条件仅含格式、语言选择、热词数量、标点及时间和输出选项。见 AC-02、03、11。
- `POST /v1/audio/transcriptions` 的 multipart 可加唯一文本字段 `options`，内容为非空严格 JSON 对象。`language` 为 auto（默认）或 zh/en，`keywords` 为 1 至 32 个不重复、单行、非空、各至多 64 码点的词，禁尖括号和控制字符。`punctuation` 为布尔值，仅 true 且指定 zh/en 可提示。`timestamps` 为 segment、word 或 both，可选 `diarization` 只接受 true，`subtitle` 只接受 srt。说话人和字幕要求分段，省略粒度时随之取分段，显式仅要词时按 400 拒绝冲突。未支持的合规组合按 422 拒绝。见 AC-01、03、04、07 至 09。
- 增强 200 JSON 含 `text/outcome/applied`，结论为 `recognized/silence/unrecognized`，已应用条件列语言方式、热词数量、标点提示方式和实际请求的输出选项。仅按厂商实际返回值列出检测语言，使用 `detectedLanguages?`。时间输出含 `durationMs`，按需返回 `segments?`、`words?` 的 `text/startMs/endMs`，说话人段另有 `speaker`，`subtitle?` 为 SRT 字符串。旧错误结构与验证头不变。见 AC-03 至 07、10、11。
- 共享增强选项、限制、响应和验证类型，SDK `transcriptionCatalog()` 和 `transcribeDetailed(file, options, callOptions?)`。既有 `transcribe` 不改。无数据库、配置键或新默认项。见 AC-01、02、12。

## 涉及的当前事实

- Promote `specs/conversations.md#语音识别` ← `context/multimodal.md#ASR-01`
- Promote `specs/conversations.md#数据契约归档时再生成`
- Promote `specs/gateway.md#外部项目接入`
- Promote `specs/gateway.md#数据契约归档时再生成`
- Promote `specs/billing.md#token-用量`

沿用[本机边界](../../specs/gateway.md#运行边界)、[共享空间](../../specs/gateway.md#项目权限)、[工作台历史](../../specs/conversations.md#工作台历史)及[验证失效规则](../../specs/gateway.md#外部项目接入)。

## 依赖

- AIG-005：apps/api/src/modules/models/operations.ts
- AIG-006：apps/api/src/modules/models/verification.ts
- AIG-007：apps/api/src/modules/speech/speech.controller.ts
- AIG-009：packages/sdk/index.ts

## 批准记录

- 批准依据：2026-12-21 [分批授权](../../howto/multimodal-batches.md)「007、008 已完成，剩下的 26 项也按这个方式分批自动串行开发，能一起验收的就一起验收，涉及重大决策再问我。」本批按规划顺序 18、19 串行，方式 A 同场、分别确认。协议细节和验证边界标为 `AI 定`。
- 批准时间：`2026-12-21`
- 特殊授权：沿用 [AGENTS.md 第 14 节](../../../AGENTS.md#14-项目专属)，每单各 50 次，非敏感样本，仅已配置目标，不新增服务或更换配置。
- 归档产物：无
- 接力探针（2026-12-21）：本地提交已授权，`git hook run commit-msg` 样例退出 0，`--env-keys` 无缺键。本地项目主目录可自动新开会话，当前编排会话已由上批在同目录启动。Docker 网关健康，QA 端口 18787、19090 空闲。改为用户手动的项目无。
