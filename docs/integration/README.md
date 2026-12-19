# 本机 HTTP 接口

同一台电脑上的后端或脚本直接请求 `http://127.0.0.1:8787`。先在[工作台](http://127.0.0.1:8787/)的「设置」中启用对应类别的默认模型。

- 无需安装客户端。不要发送 `Authorization`、厂商密钥或请求字段 `model`。除上传外，POST 使用 `Content-Type: application/json`。
- 新请求只使用当前默认配置。该配置缺失或停用时返回 `422`。已受理的图像任务继续按原配置执行。
- 本机调用方共享任务、素材和用量，与工作台作品隔离。其他端口的网页通过自己的后端调用。真实模型调用可能计费。

[生图和改图](#生图和改图) · [文本对话](#文本对话) · [语音合成](#语音合成) · [实时语音](#实时语音) · [默认配置](#默认配置) · [用量](#用量) · [健康检查](#健康检查) · [错误处理](#错误处理) · [OpenAPI](http://127.0.0.1:8787/openapi.json)

## 生图和改图

`POST http://127.0.0.1:8787/v1/images/generations`

文生图只需 `prompt`。改图时先[上传参考图](#上传参考图)，再把返回的 `assetId` 放进 `referenceAssetIds`。

```json
{"prompt":"山间的晨雾"}
```

| 请求参数 | 说明 |
| --- | --- |
| `prompt` | 必填，非空文本，最多 16000 字符 |
| `referenceAssetIds` | 可选，按顺序传素材 ID 数组，最多 8 张且不超过模型的 `maxReferences`。合计最多 24 MiB，重复引用按次数计算 |
| `operation` | 可选，无参考图时为 `generate`，有参考图时为 `edit`，通常省略 |
| `count` | 可选，1 至 8 的整数，须在模型的 `min` 和 `max` 之间 |
| `aspectRatio`、`resolution` | 可选，使用[默认配置](#默认配置)中对应的选项字符串，省略时用模型默认值 |
| `originalPrompt` | 可选，保留优化前的原文，最多 16000 字符 |

可选请求头 `Idempotency-Key` 接受 1 至 128 个可见 ASCII 字符，不含空格。建议每个新任务用一个随机 UUID。若没收到提交结果，用**原键和原请求体**重发可找回已受理任务。同键改内容返回 409。已拿到任务号就直接查询。

返回 `202`，表示已受理。用 `jobId` [查询任务](#查询任务)。

```json
{"jobId":"11111111-1111-4111-8111-111111111111"}
```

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

将 ID 填入[改图请求](#生图和改图)，例如 `{"prompt":"改成水彩风格","referenceAssetIds":["66666666-6666-4666-8666-666666666666"]}`。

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

- `input` 必填，非空文本，最多 4000 字符。
- `voice` 可选，取[默认配置](#默认配置)中 `speech` 的 `voices` 里的音色 ID，省略用首项。
- `speed` 可选，仅当该配置的 `speed` 为 `true` 时可传，范围 0.5 至 2。

返回 `200`。将响应体直接写入文件，`audio/mpeg` 保存为 MP3，`audio/wav` 保存为 WAV。

```http
HTTP/1.1 200 OK
Content-Type: audio/mpeg

<MP3 二进制数据>
```

## 实时语音

`POST http://127.0.0.1:8787/v1/realtime/sessions`

先领一次性票据。可选字段 `voice` 取 `realtime` 的音色 ID。用默认音色时仍需提交空对象。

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

使用返回的 `path` 连接 `ws://127.0.0.1:8787/v1/realtime`。握手子协议依次为 `gateway.v1`、`ticket.<实际票据>`，请勿把票据放进 URL 或日志。

1. 等待 `{"type":"ready","inputRate":24000,"outputRate":24000}`。以实际采样率为准。
2. 发送文本帧 `{"type":"start"}`，按 `inputRate` 发送单声道 PCM16 小端二进制帧，每帧不超过 1 秒。一轮发言 0.1 至 60 秒，结束时发 `{"type":"commit"}`。
3. 按 `outputRate` 播放返回的音频帧。转录示例为 `{"type":"transcript","data":"早上好"}`。收到 `done` 或 `interrupted` 再开始下一轮。重连需重新领票。详见[帧约定](../multimodal.md#websocket-帧约定)。

## 默认配置

`GET http://127.0.0.1:8787/v1/models`

无参数。返回 `200`。`catalog` 只列模型和连接均已启用的默认项，类别为 `image`、`text`、`speech`、`realtime`。`models` 给出图像参数范围。下例仅启用了图像默认配置。

```json
{
  "catalog":[{"kind":"image","alias":"illustrator","name":"插画","primary":true,"voices":[],"speed":false,"vision":false}],
  "models":[{
    "alias":"illustrator","name":"插画","primary":true,
    "aspectRatio":["1:1"],"resolution":[],"defaultCount":1,
    "min":1,"max":4,"maxReferences":4,"defaults":{"count":1,"aspectRatio":"1:1"}
  }]
}
```

## 用量

`GET http://127.0.0.1:8787/v1/usage`

无参数。返回 `200`，汇总北京时间当月所有本机 API 调用。Token 数是十进制字符串，未上报为 `null`。见[字段说明](../billing.md#本机-api-用量)。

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
| 409 | 同一幂等键是否提交了不同的请求体 |
| 422 | 默认模型和连接是否启用，音色、语速等是否受支持 |
| 429 | 并发已满，稍后再试 |
| 5xx | 查看错误消息和网关状态。结果不明时先核实调用记录，只有生图支持幂等重试 |
