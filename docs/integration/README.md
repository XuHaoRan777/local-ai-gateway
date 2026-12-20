# 本机 HTTP 接口

同一台电脑上的后端或脚本直接请求 `http://127.0.0.1:8787`。先在[工作台](http://127.0.0.1:8787/)的「设置」中启用对应类别的默认模型。

- 无需安装客户端。不要发送 `Authorization`、厂商密钥或请求字段 `model`。除素材上传和语音识别外，POST 使用 `Content-Type: application/json`。
- 新请求只使用对应用途的默认配置。该配置缺失或停用时返回 `422`。图像分文生图和图生图，升级后请在「设置 → 图像」单独指定图生图默认模型。已受理的图像任务继续按原配置执行。
- 本机调用方共享任务、素材和用量，与工作台作品隔离。其他端口的网页通过自己的后端调用。真实模型调用可能计费。

[文生图](#文生图) · [图生图](#图生图) · [文本对话](#文本对话) · [语音合成](#语音合成) · [流式合成](#流式合成) · [语音识别](#语音识别) · [实时语音](#实时语音) · [默认配置](#默认配置) · [用量](#用量) · [健康检查](#健康检查) · [错误处理](#错误处理) · [OpenAPI](http://127.0.0.1:8787/openapi.json)

## 文生图

`POST http://127.0.0.1:8787/v1/images/generations`

只需 `prompt`。`operation` 可省略或为 `generate`。`referenceAssetIds` 只能省略或传空数组，带参考图请改用[图生图](#图生图)。

```json
{"prompt":"山间的晨雾"}
```

返回 `202`，用 `jobId` [查询任务](#查询任务)。可选参数和重试见[两路共用参数](#两路共用参数)。

```json
{"jobId":"11111111-1111-4111-8111-111111111111"}
```

## 图生图

`POST http://127.0.0.1:8787/v1/images/edits`

先[上传参考图](#上传参考图)，或使用本机 API 已生成的作品 ID。按顺序传入 `referenceAssetIds`，至少 1 张、最多 8 张，且不超过图生图默认模型的 `maxReferences`。合计最多 24 MiB，重复引用按次数计算。`operation` 可省略或为 `edit`。

```json
{"prompt":"改成水彩风格","referenceAssetIds":["66666666-6666-4666-8666-666666666666"]}
```

返回 `202`，用 `jobId` [查询任务](#查询任务)。

```json
{"jobId":"22222222-2222-4222-8222-222222222222"}
```

### 两路共用参数

| 请求参数 | 说明 |
| --- | --- |
| `prompt` | 必填，非空文本，最多 16000 字符 |
| `count` | 可选，1 至 8 的整数，须在模型的 `min` 和 `max` 之间 |
| `aspectRatio`、`resolution` | 可选，使用[默认配置](#默认配置)中对应的选项字符串，省略时用模型默认值 |
| `originalPrompt` | 可选，保留优化前的原文，最多 16000 字符 |

可选请求头 `Idempotency-Key` 接受 1 至 128 个可见 ASCII 字符，不含空格。建议每个新任务用一个随机 UUID。若没收到提交结果，用**原键和原请求体**重发可找回已受理任务。同键改内容返回 409。已拿到任务号就直接查询。

两路共用幂等键。旧版带参考图的请求迁移到 `/v1/images/edits` 后，保留原键和原请求体即可恢复，切换默认模型不会重复提交。不要为了重试而增删 `operation` 字段。

## 查询任务

`GET http://127.0.0.1:8787/v1/jobs/{jobId}`

把 `{jobId}` 替换成提交时返回的任务号。返回 `200`，`elapsed` 单位为秒。

```json
{
  "jobId":"11111111-1111-4111-8111-111111111111",
  "name":"插画",
  "params":{"model":"illustrator","prompt":"山间的晨雾","referenceAssetIds":[],"operation":"generate","count":1,"aspectRatio":"1:1"},
  "status":"succeeded",
  "results":["55555555-5555-4555-8555-555555555555"],
  "usage":{"total":12},
  "elapsed":3,
  "created":"2026-12-19T02:00:00Z",
  "error":null
}
```

| `status` | 处理方式 |
| --- | --- |
| `queued`、`submitting`、`running` | 稍后用同一任务号继续查询 |
| `succeeded` | 将 `results` 中的素材 ID 用于[读取原图](#读取原图)。部分成功时 `error` 说明缺图情况 |
| `failed` | 停止查询，查看 `error` |
| `needs_review` | 停止查询，先核实厂商记录和费用，避免重复提交 |

## 读取原图

`GET http://127.0.0.1:8787/v1/assets/{assetId}/content`

`{assetId}` 为结果或上传的素材 ID。可加 `?download=1` 作为附件下载。返回 `200`，按 `Content-Type` 保存 PNG、JPEG 或 WebP 字节。

```http
HTTP/1.1 200 OK
Content-Type: image/png

<PNG 二进制数据>
```

## 读取缩略图

`GET http://127.0.0.1:8787/v1/assets/{assetId}/thumb`

`{assetId}` 与原图相同，可加 `?download=1`。返回 `200`，最长边不超过 480 像素。

```http
HTTP/1.1 200 OK
Content-Type: image/webp

<WebP 二进制数据>
```

## 上传参考图

`POST http://127.0.0.1:8787/v1/assets`

用 `multipart/form-data` 提交一个必填文件字段 `file`。支持静态 PNG、JPEG、WebP，单张不超过 12 MiB 和 3200 万像素。

```powershell
curl.exe -F "file=@photo.png" http://127.0.0.1:8787/v1/assets
```

返回 `201`。每张图上传一次。

```json
{"assetId":"66666666-6666-4666-8666-666666666666","mime":"image/png"}
```

将 ID 填入[图生图请求](#图生图)的 `referenceAssetIds`。

## 文本对话

`POST http://127.0.0.1:8787/v1/chat/completions`

```json
{"messages":[{"role":"user","content":"用一句话描写清晨"}]}
```

| 请求参数 | 说明 |
| --- | --- |
| `messages` | 必填，1 至 64 条。每条含 `role` 和非空 `content`，单条最多 48000 字符，合计最多 96000 字符 |
| `messages[].role` | `system` 只能放首条，其余为 `user` 或 `assistant`，末条必须是 `user`。多轮对话自行带上历史 |
| `temperature` | 可选，0 至 2 |
| `max_tokens` | 可选，1 至 16384 的整数 |
| `stream` | 省略或传 `false`，只支持非流式回复 |

返回 `200`。读取 `choices[0].message.content` 获取正文。

```json
{
  "id":"chatcmpl-22222222-2222-4222-8222-222222222222",
  "object":"chat.completion",
  "created":1797645600,
  "model":"writer",
  "choices":[{"index":0,"message":{"role":"assistant","content":"薄雾沿山脊散开。"},"finish_reason":"stop"}],
  "usage":{"total_tokens":30}
}
```

## 语音合成

`POST http://127.0.0.1:8787/v1/audio/speech`

```json
{"input":"早上好"}
```

- `input` 必填，非空文本。按 `catalog` 中 `speech.capabilities.maxInputLength` 限制，经典千问合成型号最多 600 个字符，其他型号网关上限 4000。超过网关上限返回 400，在网关范围内超过型号限制返回 `422 INPUT_LENGTH`，不会自动拆分。
- `voice` 可选，取[默认配置](#默认配置)中 `speech` 的 `voices` 里的音色 ID，省略用首项。
- `speed` 可选，仅当该配置的 `speed` 为 `true` 时可传，范围 0.5 至 2。
- 其余字段按 `capabilities` 选择。`format` 从 `formats` 取 `mp3` 或 `wav`，`sampleRate` 从 `sampleRates` 取 Hz 整数。空数组表示不接受显式采样率。两个列表分别枚举选项，不保证任意配对可用。仅在对应能力为真时传 `volume`（整数 0 至 100）、`pitch`（0.5 至 2）或 `instructions`（非空朗读指令，最多 4096 字符）。
- 只有完整的响应可以保存。取消、断线或超时后厂商可能已经受理，保留响应头 `X-Request-Id` 在工作台用量中核对，请勿自动重发。

省略选项时按当前默认配置处理。OpenAI Speech 默认请求 MP3，MiniMax T2A 请求 32000 Hz MP3，Gemini TTS 和经典千问输出 WAV。已匹配的 Qwen-Audio 3.0、3.1 由上游决定未传的选项。以下示例仅用于支持对应组合的合成配置。

```json
{"input":"早上好","format":"wav","sampleRate":16000}
```

```json
{"input":"早上好","format":"mp3","sampleRate":24000}
```

成功返回 `200`。根据响应头决定文件扩展名，`audio/mpeg` 保存为 MP3，`audio/wav` 保存为 WAV。网关不重采样。已知不支持的选项在调用前返回 `422`，没有可用默认项返回 `422 UNAVAILABLE`，不会换模型。音频损坏、格式或指定采样率不符返回 `502 FORMAT`，缺少正常结束信号返回 `502 INCOMPLETE`。失败时读取 JSON，不要把错误响应保存成音频。

对于 `qwen-audio-3.1-tts-plus` 的整段 WAV，网关在收到合成完成信号、确认下载完整且命中已知的单声道 PCM16 长度占位值时，按实际字节数填写 RIFF 和 data 长度。已有完整 WAV 保留原始字节。这项处理不适用于上传的录音。

```http
HTTP/1.1 200 OK
Content-Type: audio/mpeg

<MP3 二进制数据>
```

## 流式合成

`POST http://127.0.0.1:8787/v1/audio/speech/stream`

```json
{"input":"早上好"}
```

提交一段完整文本，参数沿用[语音合成](#语音合成)，只接受省略格式或指定 `mp3`。要求 `capabilities.streaming` 为真，当前支持 OpenAI Speech 和已匹配的 Qwen-Audio 3.0、3.1。网关校验首个完整音频帧后返回 `200`，按收到的顺序边读边播。首帧前出现错误时读取 JSON。开始返回音频后出错会中断传输，丢弃未完成的结果。客户端关闭连接会取消上游传输。

```http
HTTP/1.1 200 OK
Content-Type: audio/mpeg

<连续 MP3 音频>
```

## 语音识别

`POST http://127.0.0.1:8787/v1/audio/transcriptions`

使用 `multipart/form-data`，只上传一个 `file` 字段，支持 MP3 或 WAV，最多 12 MiB。使用 `transcription` 的独立默认模型，录音发送给所选厂商。不要附带模型、密钥或自定义字段。

```powershell
curl.exe --noproxy "*" -F "file=@speech.wav" http://127.0.0.1:8787/v1/audio/transcriptions
```

返回 `200`，`text` 为识别结果。调用历史只记元数据，不存录音和识别文本。

```json
{"text":"早上好"}
```

## 实时语音

`POST http://127.0.0.1:8787/v1/realtime/sessions`

先领一次性票据。可选字段 `voice` 取 `realtime` 的音色 ID。所有选项均省略时提交空对象。`instructions` 可用 1 至 5000 字符的非空文本覆盖当前会话指令，省略沿用模型设置。`mode` 可选 `manual`（默认）或 `auto`（自动断句）。

```json
{}
```

返回 `201`。票据有效期 30 秒，只能用一次。切换默认实时语音配置后，旧票据和会话会失效。

```json
{
  "ticket":"0000000000000000000000000000000000000000000000000000000000000000",
  "path":"/v1/realtime","expiresIn":30,
  "inputRate":24000,"outputRate":24000,"format":"pcm_s16le","channels":1
}
```

接下来按[实时语音 WebSocket 接入](realtime.md)建立连接、发送音频帧并接收回复。

## 默认配置

`GET http://127.0.0.1:8787/v1/models`

无参数。返回 `200`。`catalog` 只列模型和连接均已启用的默认项，类别为 `image`、`text`、`speech`、`realtime`、`transcription`。`models` 给出图像参数范围。图像的 `primary` 表示文生图默认，`editPrimary` 表示图生图默认。请按标记读取各自的参数范围，勿依赖数组下标。下例为同一模型兼任两个默认项。

```json
{
  "catalog":[{"kind":"image","alias":"illustrator","name":"插画","primary":true,"editPrimary":true,"voices":[],"speed":false,"vision":false}],
  "models":[{
    "alias":"illustrator","name":"插画","primary":true,"editPrimary":true,
    "aspectRatio":["1:1"],"resolution":[],"defaultCount":1,
    "min":1,"max":4,"maxReferences":4,"defaults":{"count":1,"aspectRatio":"1:1"}
  }]
}
```

## 用量

`GET http://127.0.0.1:8787/v1/usage`

无参数。返回 `200`，汇总北京时间当月所有本机 API 调用。各计数和缺失值的含义见[用量字段](../specs/billing.md#用量字段)。

```json
{
  "month":"2026-12","calls":2,"active":0,"success":2,"failed":0,"blocked":0,
  "reported":1,"inputTokens":"100","outputTokens":"20","tokens":"120"
}
```

## 健康检查

`GET http://127.0.0.1:8787/health`

无参数。网关和数据库可达时返回 `200`。此检查不调用厂商。

```json
{"ok":true}
```

## 错误处理

先检查 HTTP 状态码，包括图片和音频下载。失败时读取 JSON，保留 `requestId` 方便排查。下面是未设置可用默认模型时的 `422` 示例。

```json
{"code":"UNAVAILABLE","message":"请在设置中为该用途启用一个默认模型","retryable":false,"requestId":"33333333-3333-4333-8333-333333333333"}
```

| 状态码 | 检查项 |
| --- | --- |
| 400、413 | 参数、是否传了 `model`、文件或请求大小 |
| 403 | 是否带了 `Authorization`、是否跨源、实时票据是否失效 |
| 404、410 | 任务号、素材 ID、文件是否存在 |
| 409 | 生图是否同键异体，语音等同步调用是否在受理前切换了配置 |
| 422 | 默认模型和连接是否启用，音色、语速等是否受支持 |
| 429 | 连接并发或待连接票据已满，检查 `retryable` 并稍后再试 |
| 5xx | 查看错误消息和网关状态。结果不明时先核实调用记录，只有生图支持幂等重试 |
