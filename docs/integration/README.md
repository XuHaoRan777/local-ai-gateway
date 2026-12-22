# 本机 HTTP 接口

同一台电脑上的后端或脚本直接请求 `http://127.0.0.1:8787`。先在[工作台](http://127.0.0.1:8787/)的「设置」中启用模型，再核对[用途默认项](#按用途查默认模型)。

- 无需安装客户端。默认共享直连，省略 `Authorization`。启用[项目隔离](#项目隔离)后必须带项目令牌。两种模式都不要发送厂商密钥或请求字段 `model`。有正文的 POST 除素材上传和语音识别外使用 `Content-Type: application/json`。
- 新请求只使用对应用途的默认配置。该配置缺失或停用时返回 `422`。图像分文生图和图生图，升级后请在「设置 → 图像」单独指定图生图默认模型。已受理的图像任务继续按原配置执行。
- 默认各调用方共享本机图像任务、素材和用量。隔离时按项目分开。工作台作品独立。异步转写还需独立任务凭据才能读回或取消。其他端口的网页通过自己的后端调用。真实模型调用可能计费。

[文生图](#文生图) · [图生图](#图生图) · [输出条件和报告](#输出条件和报告) · [文本对话](#文本对话) · [文本流](#文本流) · [工具调用](#工具调用) · [音色查询](#音色查询) · [文字设计音色](#文字设计音色) · [合成参数](#合成参数与音频规格) · [语音合成](#语音合成) · [字级时间轴](#合成与字级时间轴) · [流式合成](#流式合成) · [语音识别](#语音识别) · [长录音任务](#长录音任务) · [独立实时识别](#独立实时识别) · [实时语音](#实时语音) · [默认配置](#默认配置) · [能力查询](#能力查询) · [最近验证](#最近验证) · [用量](#用量) · [健康检查](#健康检查) · [错误处理](#错误处理) · [OpenAPI](http://127.0.0.1:8787/openapi.json)

Node.js 24 可直接运行[独立 HTTP 和 WebSocket 示例](../../examples/direct.ts)，或使用[同版本 TypeScript SDK](sdk.md)。[接入步骤](sdk.md#取得相同版本)含只读发现、严格类型检查、故意失败的排错示例和升级方法。后续规划见[尚未开放](sdk.md#尚未开放)。

## 项目隔离

先让所有脚本支持按需添加认证头，再按[本机管理步骤](../../deploy/deploy.md#项目隔离与工作台解锁)启用隔离、创建项目和签发令牌。健康检查和公开页面无需凭据。所有 `/v1` 业务请求（含目录、下载、用量、领票和两条 WebSocket 握手）统一带唯一的 `Authorization: Bearer <项目令牌>`。仅从调用方的安全存储读取，固定本机网关地址，禁止跟随重定向。不要把凭据放在 URL、正文、日志或截图中。浏览器页面请通过本机后端接入。

- 项目逐项继承全局默认，管理员可在「设置 → 项目管理 → 用途默认项」更改。名称相同也不能互相访问。普通合成和实时领票只用目录中可确认的系统音色，允许省略音色时取可见的第一项。手填、自定义 ID 或无可用音色会被拒绝。本项目的[文字设计音色](#文字设计音色)通过专用入口使用。
- 项目内两个图像入口共用幂等键范围。恢复时用原项目当前令牌、原键和原请求体。异步转写另带原 `X-Transcription-Key`，沿用 600 秒过期和网关重启失效规则。其他项目拿到任务 ID 或任务凭据也无法读取。
- 停用和撤销会立即拒绝新请求，关闭实时连接并作废未用票据。恢复项目只恢复未撤销的令牌。重发令牌后仍可取回原项目可用的资源。遇到 403 先检查身份和当前模式，不要自动去掉认证重发。
- **已受理的调用仍可能外发并计费**，包含排队中的图像和长录音。图像可跨重启继续，结果未知时先核实。切换模式不迁移旧数据，只有共享模式能继续使用原本机空间。旧版凭据不可用。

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

## 输出条件和报告

先查 `GET /v1/models?view=images`。在 `image_generate` 或 `image_edit` 的 callable 项找到 `limits.output`。两路均可传 `"output":{}` 只检查成品，省略整个字段则沿用原任务。保存幂等键时也要保存原始条件，恢复时不要按新目录改写。

- `native` 逐项列出原生的精确组合，包括省略某项的情况。只从**同一项**取 `background`（auto、transparent）和 `outputFormat`（png、webp、jpeg）。例如若有 `{"background":"transparent","outputFormat":"png"}`，把整个对象传给 `output`。未声明时不发送，强行指定返回 422。
- `local.solid` 非 null 时可传 `{"background":"solid","color":"#204060","outputFormat":"png"}`。颜色仅纯色必填。网关按 `from` 请求一次透明图，合格后在本机按 sRGB 底色合成 PNG。纯色只能交付 PNG，编码可以省略。
- 图生图还可在上述对象内加布尔值 `preserveSize` 或 `preserveAlpha`。按第一张参考图经方向校正后的完整像素核对。保留 Alpha 要求基准有该通道，隐含保留尺寸，禁止显式关闭尺寸保护或指定纯色。JPEG 不能搭配透明或保留 Alpha。这些本机检查不会发给厂商，可能在计费后发现不合格。
- 首次提交可用 `X-Verify-Capability: 1`。带 output 的请求只更新 images 视图中 `conditions.output` 组，未验或过期为 null。完整交付才通过。验证不记录提示词、素材 ID 和地址。

`GET /v1/jobs/{jobId}?view=output` 返回[原任务](#查询任务)及 `output` 和 `reports`。未请求报告的任务为 null 和空数组。唯一精确的视图值才生效。以下是一条合格报告。

```json
{"index":1,"assetId":"55555555-5555-4555-8555-555555555555","format":"png","width":640,"height":480,"hasAlpha":true,"transparentRatio":0.22,"semiTransparentRatio":0.03,"source":"native","violations":[]}
```

`index` 按模板返回路径、数组顺序从 0 编号，最多 8 项。整条路径没命中不占位。不要用 `results` 的下标反查失败位置。原生图保留原文件，方向已计入报告宽高。合成图标为 `composite`。比例分母是全部像素，透明背景要求同时有全透明和可见像素。未要求透明时不据此判质量。

失败项只给可知的实测值，没有下载 ID。`format`、`transparency`、`size`、`alpha` 表示条件不符，`invalid` 表示图片无效，`missing` 是缺项，`download`、`storage`、`composition` 分别表示下载、保存、合成失败。混合批可成功交付部分图片，检查 `error` 和所有 `violations`，只[下载](#读取原图)合格的素材。已受理任务按一次调用结算，失败时仍可能有用量。保留请求 ID 和任务 ID，结果不明时先核实。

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
| `messages` | 必填，1 至 64 条。每条含 `role` 和非空 `content`，每条文字合计最多 48000 个 UTF-16 码元，全请求合计最多 96000 个 |
| `messages[].role` | `system` 只能放首条，其余为 `user` 或 `assistant`，末条必须是 `user`。[工具调用](#工具调用)另允许回填结果。多轮对话自行带上历史 |
| `temperature` | 可选，0 至 2 |
| `max_tokens` | 可选，1 至 16384 的整数 |
| `stream` | 省略或传 `false` 收整段，传 `true` 读取[文本流](#文本流) |
| `response_format` | 省略或传 `{"type":"text"}` 返回普通文本，也可请求 [JSON 对象或严格结构](#结构化输出) |

未声明工具时，整段返回 `200`。读取 `choices[0].message.content` 获取正文。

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

## 文本流

`GET http://127.0.0.1:8787/v1/models?view=conversation`

在 `operations` 按名称找 `chat_stream`，跳过未知项。这个视图保留[多模态目录](#多轮图文)的操作与样本。仅默认 Chat Completions 或 Responses 且上游 ID 精确为 `gpt-6.3-astra` 时可调用。兼容中转的实际支持需单独验证。查询不会外发。工作台和旧目录不增加此模式。

向上面的[对话入口](#文本对话)提交 `{"messages":[{"role":"user","content":"用三句话描写清晨"}],"stream":true}`。可用原有多轮字符串和纯文字块，长度沿用 `chat`。只可省略格式或指定 `text`。图片、工具、JSON 格式与流叠加返回 `400 INVALID`，默认配置不可用返回 `422 UNAVAILABLE`。流式请求的 `max_tokens` 在 Chat Completions 映射为 [max_completion_tokens](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)，在 Responses 映射为 `max_output_tokens`。兼容中转可能忽略上限，不要用它保证最高花费。可直接运行[直连或 SDK 示例](sdk.md#文本流)。

收到非空白正文才返回 `200 text/event-stream`，记录响应头 `X-Request-Id`。连续解码 UTF-8，按空行分隔事件，解析每行 `data:` 后的 JSON。顺序拼接所有 `delta.text`，保留空白。网络分片可能切开汉字或合并多条事件。

```text
data: {"type":"delta","text":"天亮了。"}

data: {"type":"done","finish_reason":"stop","usage":{"total_tokens":23}}

```

- 只有 `done` 且 `finish_reason: "stop"` 表示完整。`length` 表示输出被截断。二者均按有效普通正文记一次成功，但显式验证只在前者通过。后者记 `failed / INCOMPLETE`。在同一目录按 `chat_stream` 查样本，`conditions` 为空对象。
- 首段前失败读取 HTTP 错误 JSON。首段后可能以 `{"type":"error","code":"INCOMPLETE","message":"上游文本流未完整结束","requestId":"…","retryable":false,"usage":{}}` 结束。非法输出为 `FORMAT`，上游事件超过 4 MiB 或全流超过 64 MiB 为 `LIMIT`，超时或连接故障为 `TRANSPORT`。错误、取消或缺终态的 EOF 都要按未完成处理。不要自动重试。
- 需要区分外发进度时，给本次流式 POST 加一个 `X-Error-Details: 1`。只有错误终态增加 [diagnostic](#请求追踪与重试)，原有用量和 ID 保留。普通非流式对话不读该选择头。二进制音频流首段后出错只会中断，丢弃已收字节，按首段的请求 ID 核对。
- 不再读取时主动关闭连接，网关中止上游传输，不能保证厂商停算费用。受理前拒绝或已发现的取消不计量。已受理的异常和终态前取消按请求 ID 记一次失败，取消不覆盖验证。只在终态返回一次已知累计用量，连续快照不相加，未知字段省略，全未知为 `{}`。

## 工具调用

先查 `GET /v1/models?view=conversation`，按名称找 `chat_tools`。此视图共 10 项操作、最多 18 组验证，保留 `chat_stream` 和旧样本。只有默认 Chat Completions 且上游 ID 为 `gpt-6.3-astra` 才开放。兼容中转仍可能拒绝参数。用[直连或 SDK 示例](sdk.md#工具调用)复验。

向[文本对话](#文本对话)提交非空的 `tools`，只允许纯文字、整段和 `text` 格式。这里声明一个函数并指定调用它。

```json
{
  "messages":[{"role":"user","content":"查询样本 A"}],
  "tools":[{"type":"function","function":{
    "name":"read_sample","description":"查询测试值","strict":true,
    "parameters":{"type":"object","additionalProperties":false,"required":["slot"],
      "properties":{"slot":{"type":"string","enum":["A","B"]}}}
  }}],
  "tool_choice":{"type":"function","function":{"name":"read_sample"}}
}
```

- 每次重带最多 16 个定义，紧凑 UTF-8 合计最多 65536 字节。名称唯一，1 至 64 位 ASCII 字母、数字、下划线或连字符。描述可省略。`parameters` 沿用[严格对象子集](#结构化输出)，每次按当前定义检查整段历史。工具请求的 `max_tokens` 原生映射为 `max_completion_tokens`。
- `tool_choice` 只约束新回复。省略等同 `auto`，`none` 禁止调用，`required` 至少调用一次，指定函数时只接受该函数。只有自动或禁用时可以仅返回正文和 `stop`。
- 收到 `finish_reason: "tool_calls"` 时保留完整的 `choices[0].message`。它可能同时带正文，也可能是 `content: null` 或空字符串。每组最多 16 项，按原顺序返回，每项的 `function.arguments` 是通过终验的 JSON 对象字符串。示例中为演示拒绝，在原消息后追加下面两项，保留原定义并改选 `none` 即可续答。

```json
[
  {"role":"assistant","content":null,"tool_calls":[{"id":"call_A","type":"function","function":{"name":"read_sample","arguments":"{\"slot\":\"A\"}"}}]},
  {"role":"tool","tool_call_id":"call_A","content":"{\"status\":\"declined\"}"}
]
```

调用 ID 只关联结果。它由 1 至 128 位 ASCII 字母、数字、下划线或连字符组成，在本次完整历史中不得重用。调用组紧接用户消息或上一完整结果组。每组结果必须一次带齐，紧随调用，允许乱序，逐 ID 对应一条非空字符串。末条只能为用户消息或刚填齐的最后一条结果。64 条、单条 48000 和合计 96000 个 UTF-16 码元的限制包含结果与参数原文。返回调用和伴随正文合计也受单条上限约束。

**网关和 SDK 都不执行工具。** 调用方须独立核对权限、参数的业务含义和可回传范围。拒绝只是一条普通结果，也可以直接停止。每轮都会按当前默认项重新选模，确认历史与结果允许发给该目标再续答。不要凭 ID、工具名或模型正文授权操作。模型可能把乱序的结果说反，建议在非敏感结果里同时写明业务对象，并按调用方保存的 ID 对照表核实。

定义、选择、参数、结果匹配或组合错误返回 `400 INVALID`，默认配置不可用返回 `422 UNAVAILABLE`。本机拒绝不计量、不外发。上游截断、部分响应或未完成返回 `502 INCOMPLETE`，拒答、非法调用或任一项参数终验失败返回 `502 FORMAT`，整组与正文一起丢弃。每次受理独立计量一次，保留已知 Token。断开只停止等待，结果不明先核账，不自动重发。标记[最近验证](#最近验证)后，只有合规调用能使 `chat_tools` 通过，合法纯正文和主动取消不改结论，受理后失败记失败。按空条件 `{}` 独立查询。

## 多轮图文

`GET http://127.0.0.1:8787/v1/models?view=multimodal`

只提供一次精确的视图名。返回 `200`，顶层与[最近验证](#最近验证)相同。查 `operations` 中的 `vision`，确认 `status: "callable"` 且 `limits.responseFormats` 包含需要的格式（跳过未知格式）。`chat` 描述纯文字。两者按操作和输出格式分别记录显式验证，普通文字与旧视图共用样本，旧视图仍返回空条件。新视图中 `conditions.format` 为 `text`、`json_object` 或 `json_schema`，含图样本有结论时另列 `imageCount`。

当前只为 Chat Completions 和 Responses 的精确上游 ID `gpt-6.3-astra` 标注型号支持。默认项还须启用且开启识图。中转、账号能否成功和实际理解效果需另验。先通过 `POST /v1/assets` 上传两张图片，或使用本机 API 生图任务的结果 ID。把下面示例中的 UUID 换成真实值，发到同一[对话接口](#文本对话)。[直连与 SDK 示例](sdk.md#双图追问)会自动上传并带回上轮回答。

```json
{"messages":[
  {"role":"user","content":[
    {"type":"image_asset","assetId":"11111111-1111-4111-8111-111111111111"},
    {"type":"text","text":"和下一张比较"},
    {"type":"image_asset","assetId":"22222222-2222-4222-8222-222222222222"}
  ]},
  {"role":"assistant","content":"第一张是红色，第二张是蓝色。"},
  {"role":"user","content":"第二张比第一张多了什么？"}
]}
```

- 仅 `user` 可传非空数组。文字块须有非空白文字，纯文字数组无分隔拼接。文字中的链接不会被抓取。图片块只收素材 ID，不接收路径、URL 或内联数据。每轮按原顺序发送原图，追问也要重新携带，可能重复计费。
- 全部轮次合计最多 4 张（`maxImages`），重复照计。静态 PNG、JPEG、WebP（`formats`），单张最多 12 MiB、3200 万像素（`maxBytes`、`maxPixels`），合计最多 24 MiB（`maxTotalBytes`）。字节按原图计算。任一无效或超限返回 400。未知、不可见、已清理或其他空间素材返回 404，记录存在但文件缺失返回 410。组合不可用返回 422。均不外发、不计量。
- 新块请求受理前已观察到断开会取消受理。受理后停止等待仍可能产生费用，不自动重试，取消不覆盖验证。上游拒绝、传输异常或无有效正文返回 502。失败仍记录已取得的有效 Token，缺失不作零值。

## 结构化输出

在同一个[文本对话](#文本对话)入口传 `response_format`。先查[用途目录](#按用途查默认模型)，按是否含图选择 `vision` 或 `structured`，只使用该可调用项列出的格式。两种 JSON 格式仅开放给 Chat Completions、Responses 的精确上游 ID `gpt-6.3-astra`。图片还需开启识图并通过素材预检。[直连和 SDK 示例](sdk.md#结构化输出)可直接运行。

- `{"type":"json_object"}` 要求正文整体可解析为一个 JSON 对象。网关在系统指令末尾补充输出 JSON 对象的要求，不保证字段、类型和语义。
- `json_schema` 还会逐层检查结构。以下示例提取一个字符串和一个整数。名称只能用 1 至 64 个 ASCII 字母、数字、下划线或连字符。必须传 `strict: true`。

```json
{
  "messages":[{"role":"user","content":"用 city 和 count 两个字段提取：上海有两座桥。"}],
  "response_format":{
    "type":"json_schema",
    "json_schema":{
      "name":"city_bridges","strict":true,
      "schema":{
        "type":"object","additionalProperties":false,"required":["city","count"],
        "properties":{"city":{"type":"string"},"count":{"type":"integer","minimum":0}}
      }
    }
  }
}
```

每层须有单一 `type`。根为 `object`，根计一层，最多 8 层，所有对象合计最多 100 个属性。仅计算 `schema` 紧凑序列化后的 UTF-8 字节，最多 32768 字节。仅支持下表关键字，拒绝引用、额外关键字与矛盾约束。

| 类型 | 约束 |
| --- | --- |
| `object` | 必须有 `properties`、恰好列出全部属性且不重复的 `required` 和 `additionalProperties: false` |
| `array` | `items` 必须是单个子结构。可设非负整数 `minItems`、`maxItems` |
| `string`、`boolean`、`number`、`integer` | 可设非空、同类型、无重复的 `enum`。数值可设同类型的 `minimum`、`maximum`，与枚举须有交集。数值和数组界限均含端点，下限不得超过上限 |

网关按[厂商协议](https://developers.openai.com/api/docs/guides/structured-outputs)发送一次原生约束。Chat Completions 用 `response_format`，Responses 用 `text.format`，后者将名称、结构及严格标记与类型放在同一层。兼容中转是否执行参数需另验。网关独立核对完整响应、正常完成信号及正文，拒绝混入拒答、工具输出、多份结果和重复字段名。成功时 `choices[0].message.content` 仍是原始字符串，调用方可用 `JSON.parse` 解析。终验只检查格式，图片次序和描述仍需核实。

- 格式无效返回 `400 INVALID`，组合不可用返回 `422 UNAVAILABLE`。受理前已观察到断连会放弃受理。均不外发、不计量、不改验证。
- 上游拒绝或传输异常见 `502 REJECTED`、`502 TRANSPORT`。部分响应、截断或缺少正常完成信号见 `502 INCOMPLETE`，拒答或终验不合格见 `502 FORMAT`。按 `requestId` 核对调用。无提取、自动修复、降级或收费重试。
- 受理后取消只停止等待，按实际结果记一次调用。失败仍保留已报的有效 Token，未知值保持缺失。验证只在显式标记且没有取消时更新，按操作和格式保留结论，不存名称、结构、正文或素材 ID。

## 音色查询

`GET http://127.0.0.1:8787/v1/voices`

无需参数。返回 `200`，只列可调用的默认模型。某用途无可用默认项时没有对应条目，都不可用时返回空数组。查询和本地筛选不领票、不调用厂商、不计量。以下仅节选两项。

```json
{
  "voices": [
    {
      "alias": "reader",
      "kind": "speech",
      "id": "Eldric Sage",
      "name": "沧明子",
      "languages": [
        "普通话",
        "英语",
        "法语",
        "德语",
        "俄语",
        "意大利语",
        "西班牙语",
        "葡萄牙语",
        "日语",
        "韩语"
      ],
      "styles": [
        "沉稳",
        "睿智"
      ],
      "limits": {
        "maxInputLength": 600,
        "speed": null,
        "speech": {
          "formats": [
            {
              "format": null,
              "sampleRates": []
            },
            {
              "format": "wav",
              "sampleRates": []
            }
          ]
        }
      },
      "limitsSource": "model"
    },
    {
      "alias": "radio",
      "kind": "realtime",
      "id": "alloy",
      "name": "alloy",
      "languages": [],
      "styles": [],
      "limits": {
        "realtime": {
          "format": "pcm_s16le",
          "channels": 1,
          "modes": [
            "manual",
            "auto"
          ],
          "interrupt": true,
          "transcript": "output"
        },
        "inputRate": 24000,
        "outputRate": 24000
      },
      "limitsSource": "model"
    }
  ]
}
```

用 `alias + kind + id` 区分条目。同组第一项为省略 `voice` 时的默认音色。只在对应入口传原样的 `id`，保留大小写和内部空格，勿传显示名、别名或 `model`。即使同名或同 ID，也要分别在目标清单里找到。实时音色只能用来[领票](#实时语音)，例如 `{"voice":"alloy","mode":"manual"}`，输入与输出采样率见本条的 `inputRate` 和 `outputRate`。

例如，在本机 Node.js 里找能用普通话、风格沉稳、能整段输出 WAV 的音色。仅运行查询和筛选没有费用，确认后执行 POST 会向当前默认厂商发送文本并可能计费。

```js
const base = 'http://127.0.0.1:8787'
const { voices } = await (await fetch(base + '/v1/voices')).json()
const choice = voices.find(v => v.kind === 'speech' &&
  v.languages.includes('普通话') && v.styles.includes('沉稳') &&
  v.limits.speech.formats.some(f => f.format === 'wav'))
if (!choice) throw new Error('没有匹配音色，请调整条件')
const body = JSON.stringify({ input: '早上好', voice: choice.id, format: 'wav' })
const response = await fetch(base + '/v1/audio/speech', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
if (!response.ok) throw new Error((await response.json()).message)
const wav = await response.arrayBuffer()
```

- `languages` 和 `styles` 的空数组表示缺资料，不能命中指定条件。标签来自百炼的 [Qwen-Audio](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list)、[非实时 Qwen3 TTS](https://help.aliyun.com/zh/model-studio/qwen-tts-voice-list)和 [Omni](https://help.aliyun.com/zh/model-studio/omni-voice-list) 清单，按具体型号和地区取值。标签用于查找，不会自动设置语言或指令。
- `limitsSource: "model"` 表示仅有模型依据，`"voice"` 表示已与音色限制取交集。合成先核对 `maxInputLength` 和 `speed`（为 `null` 时省略），再按 `speech` 或 `speech_stream` 选同一行格式和采样率。`format: null` 代表省略格式，空采样率列表代表不能传采样率。缺少流式、音调、音量或指令长度字段时不可使用对应选项。例如上面的沧明子不能传语速、采样率或指令，也不能请求流式。
- 请求时重新按当前默认模型校验。无默认项返回 422，音色不在清单返回 `422 VOICE`，不支持的参数返回 422，输入不合法返回 400。配置可能变化，请重新查询和确认，避免自动改用首项或重发。

## 文字设计音色

`GET http://127.0.0.1:8787/v1/voice-designs`

只查本地，返回 `200`。`targets` 列出本空间 `speech` 选中的可设计目标，要求百炼北京独立业务空间、Qwen TTS 和 `qwen-audio-3.1-tts-plus`。没有可用目标时为空数组，已有记录仍在 `designs` 中。共享调用者共用一个空间，工作台和每个隔离项目分别独立。跨空间访问单条记录返回 `404`。

```json
{"targets":[{"alias":"reader","limits":{"prompt":{"min":1,"max":500},"previewText":{"min":15,"max":200},"maxInputLength":4000,"format":"wav","sampleRate":24000}}],"designs":[]}
```

### 创建和预览

`POST http://127.0.0.1:8787/v1/voice-designs`

**先确认发送对象、数据留存和费用。** 百炼北京会保存音色描述和试听文本，创建免费，另行试听和正式合成按厂商标准计费。创建含预览占一次项目受理，后续每次合成各占一次。查询、刷新和删除不占推理次数。网关不保留这些文字和音频。

调用方用 `crypto.randomUUID()` 生成 UUID v4 并在发送前保存。描述 1 至 500 个 Unicode 码点，试听文本 15 至 200 个码点，均可用中文或英文，不能全为空白。只传下列三项，不传模型、录音、文件、链接字段或厂商 ID。

```json
{"id":"3d484dc5-9d51-4b84-a175-301c39b13bed","prompt":"虚构的成年讲解员，温和清晰，语速自然。","previewText":"清晨的微风轻轻吹过树梢，远处传来了清脆的鸟鸣。"}
```

成功返回 `200`。预览仅这次可取，按 Base64 解码为 24 kHz WAV。下例用单个静音样本演示编码。预览可播放仍需另查审核结果。

```json
{
  "design":{"id":"3d484dc5-9d51-4b84-a175-301c39b13bed","alias":"reader","createdAt":"2026-12-22T03:10:00.000Z","checkedAt":null,"status":"pending","available":false,"remoteDeletion":"not_requested"},
  "preview":{"base64":"UklGRiYAAABXQVZFZm10IBAAAAABAAEAwF0AAIC7AAACABAAZGF0YQIAAAAAAA==","format":"wav","sampleRate":24000}
}
```

同空间同 ID 只受理一次，重复提交返回 `409`，即使原音色已停用也不复用。断开、收不到回执或预览损坏时**用原 ID 查详情**，可能已有待审核或待清理的音色。不要换 ID 自动重建。项目限额拦截见[项目限额](#项目限额)。

### 核对与审核

`GET http://127.0.0.1:8787/v1/voice-designs/{id}`

把 `{id}` 替换为创建时的 UUID。返回 `200` 和本地最近状态。`checkedAt` 为上次核实时间，尚未核实时为 `null`。仅详情附创建的 `originalRequestId` 和已有[诊断](#请求追踪与重试)，本次查询另有 `X-Request-Id`。诊断缺失不能推断可重试。

```json
{"id":"3d484dc5-9d51-4b84-a175-301c39b13bed","alias":"reader","createdAt":"2026-12-22T03:10:00.000Z","checkedAt":null,"status":"pending","available":false,"remoteDeletion":"not_requested","originalRequestId":"a04a6bb6-4f15-4497-8eeb-7038ff4e91f0","diagnostic":null}
```

`POST http://127.0.0.1:8787/v1/voice-designs/{id}/refresh`

无正文，不传 `Content-Type`。每次只向原目标核对这条音色，返回 `200` 时查看 `status`。`creating` 创建中，`pending` 审核中，`ready` 已通过，`rejected` 未通过，`unavailable` 已过期或不存在，`failed` 创建失败，`unknown` 结果不明，`deleted` 本地已停用。网关不会定时刷新或推算有效期。

```json
{"id":"3d484dc5-9d51-4b84-a175-301c39b13bed","alias":"reader","createdAt":"2026-12-22T03:10:00.000Z","checkedAt":"2026-12-22T03:12:00.000Z","status":"ready","available":true,"remoteDeletion":"not_requested"}
```

### 按 ID 试听或合成

`POST http://127.0.0.1:8787/v1/voice-designs/{id}/speech`

仅 `available: true` 可用。只收非空白 `input`，最多 4000 个 Unicode 码点。每次都发起一次正式整段合成。不可用时不会改用其他音色。不能将设计 ID 填到普通合成、流式、对齐或实时入口的 `voice`。

```json
{"input":"欢迎来到今天的自然课堂。"}
```

成功返回 `200`，响应头如下。

```http
Content-Type: audio/wav
```

另见[音频规格头](#合成参数与音频规格)。响应体为整段 WAV。目标不匹配或不可用返回 `422`，状态不允许或受理时配置变化返回 `409`。取消会中止传输，已受理的调用仍可能计费。

### 停用和删除

`DELETE http://127.0.0.1:8787/v1/voice-designs/{id}`

无正文。**本地停用不可逆**，在途请求仍可能完成。先停用，再尝试删除原厂商资源。`200` 只表示已取得处理结果，另查 `remoteDeletion`。

```json
{"id":"3d484dc5-9d51-4b84-a175-301c39b13bed","alias":"reader","createdAt":"2026-12-22T03:10:00.000Z","checkedAt":"2026-12-22T03:13:00.000Z","status":"deleted","available":false,"remoteDeletion":"deleted"}
```

- `not_requested` 尚未申请，`pending` 正在处理，`deleted` 已确认厂商删除。
- `not_sent` 未发送或 `failed` 明确失败，原目标和容量恢复后可再明确提交一次删除。
- `unknown` 结果不明，可用原 ID 主动刷新。只有确认资源仍存在，才转为 `failed` 并允许显式再删。查无结果不能证明已删。网关不会自动补发。

见[直连和 SDK 示例](sdk.md#文字设计音色示例)。

## 合成参数与音频规格

`GET http://127.0.0.1:8787/v1/models?view=speech`

该视图只含 `operations` 与 `verification`。按操作找 `speech`（整段）或 `speech_stream`（流），只有 `status: "callable"` 可用。两者都一次提交全文。按 `voices[].voice` 选择 ID，省略时使用首项。每项只列该音色的组合和范围。语言、风格资料另查[音色查询](#音色查询)，不要把资料当作合成参数。

- 在 `formats` 内按同一行取 `format`、`sampleRates`（Hz）、`sampleRateRequired` 和可能的 `source`。未列出的格式不支持，空采样率列表须省略采样率，格式为 `null` 代表省略。缺省看 `defaults`，`provider` 由厂商决定。语速、音调为倍数，音量为整数档位，文本和指令长度按 Unicode 码点。范围含端点，缺少或为 null 的控制项不可用。
- 仅精确的千问 3.1 Plus 四个系统音色开放 `languages` 中的 `language`（`zh` 或 `en` 语言提示）和 `emotions` 中的 `emotion`（`happy` 或 `sad` 朗读预设）。二者都可省略。预设生成开心或悲伤的朗读指令，与 `instructions` 互斥，同传返回 400。提示和指令不保证口音或情绪强度。
- 这些音色还可请求 `format: "pcm"`，此时必填 `sampleRate`。例如向任一合成入口提交 `{"input":"早上好","voice":"xunanchuan_v3.1","language":"zh","emotion":"happy","format":"pcm","sampleRate":24000}`。网关向厂商请求同采样率 WAV，仅输出有效样本。响应为 `application/octet-stream`，单声道有符号小端 PCM16，不能直接当 WAV 播放。
- 读取 `X-Audio-Format`、`X-Audio-Codec`、`X-Audio-Sample-Rate`、`X-Audio-Channels` 和 `X-Audio-Source`。来源 `native` 为厂商格式，`wrapped` 为本地加 WAV 头，`unwrapped` 为本地解封装。整段另有 `X-Audio-Duration-Ms`。MP3 按完整 Layer III 帧的样本总数计算，包含可能的编码延迟与填充。流开始时不报总长。裸 PCM 正常结束后按总字节数 ÷ 2 ÷ 采样率得到秒数，网络分块可能拆开样本。
- 带[验证头](#最近验证)且使用语言、情绪或 PCM 的二进制调用只更新本视图的对应操作和请求格式组，省略格式单列。验证条件里的 `instructions` 布尔值指是否传入自由指令，不保留原文。其余二进制验证仍查旧组。受理后失败也更新该组，主动取消不覆盖。配置变更使原样本过期，重启清空。
- 公共接口不接受工作台试听标识。预检拒绝与受理事务提交前已观察到的断开不外发、不计量。受理后即使取消也可能计费，每次合成记一次 speech 调用，保留已知累计 Token。下载仅匿名 HTTPS，不跟随重定向。传输失败可重读一次下载，不重新合成。

## 语音合成

`POST http://127.0.0.1:8787/v1/audio/speech`

```json
{"input":"早上好"}
```

不传 `alignment` 时返回二进制。显式请求[字级时间轴](#合成与字级时间轴)时，成功返回 `200 application/json`。下例只演示响应结构，用 16 个静音样本表示 1 ms。

```json
{"audio":{"base64":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","format":"pcm","codec":"pcm_s16le","sampleRate":16000,"channels":1,"source":"unwrapped"},"durationMs":1,"alignment":{"source":"provider","granularity":"character","characters":[{"text":"一","startMs":0,"endMs":1}]}}
```

- `input` 必填，非空文本。按 `catalog` 中 `speech.capabilities.maxInputLength` 限制，经典千问合成型号最多 600 个字符，其他型号网关上限 4000。超过网关上限返回 400，在网关范围内超过型号限制返回 `422 INPUT_LENGTH`，不会自动拆分。
- 二进制合成可省略 `voice`，默认使用[默认配置](#默认配置)中 `speech.voices` 的首项。请求[字级时间轴](#合成与字级时间轴)时须从对齐目录显式选择音色、格式和采样率。
- `speed` 可选，仅当该配置的 `speed` 为 `true` 时可传，范围 0.5 至 2。
- 二进制合成按[合成参数与音频规格](#合成参数与音频规格)中同一行选择格式和采样率。普通 MP3、WAV 也可查[音色查询](#音色查询)的 `limits.speech.formats`。旧列表分别枚举选项，不保证任意配对可用。仅在对应能力为真时传 `volume`（整数 0 至 100）、`pitch`（0.5 至 2）或 `instructions`（非空朗读指令，最多 4096 字符）。
- 只有完整的响应可以保存。取消、断线或超时后厂商可能已经受理，保留响应头 `X-Request-Id` 在工作台用量中核对，请勿自动重发。

省略选项时按当前默认配置处理。OpenAI Speech 默认请求 MP3，MiniMax T2A 请求 32000 Hz MP3，Gemini TTS 和经典千问输出 WAV。已匹配的 Qwen-Audio 3.0、3.1 由上游决定未传的选项。以下示例仅用于支持对应组合的合成配置。

```json
{"input":"早上好","format":"wav","sampleRate":16000}
```

```json
{"input":"早上好","format":"mp3","sampleRate":24000}
```

二进制合成成功返回 `200`。根据响应头决定文件扩展名，`audio/mpeg` 保存为 MP3，`audio/wav` 保存为 WAV，`application/octet-stream` 按响应头标明的采样率读取裸 PCM。网关不重采样。已知不支持的选项在调用前返回 `422`，没有可用默认项返回 `422 UNAVAILABLE`，不会换模型。音频损坏、格式或指定采样率不符返回 `502 FORMAT`，缺少正常结束信号返回 `502 INCOMPLETE`。失败时读取 JSON，不要把错误响应保存成音频。

对于 `qwen-audio-3.1-tts-plus` 的整段二进制 WAV，网关在收到合成完成信号、确认下载完整且命中已知的单声道 PCM16 长度占位值时，按实际字节数填写 RIFF 和 data 长度。已有完整 WAV 保留原始字节。这项处理不适用于上传的录音。

```http
HTTP/1.1 200 OK
Content-Type: audio/mpeg

<MP3 二进制数据>
```

## 合成与字级时间轴

`GET http://127.0.0.1:8787/v1/models?view=alignment`

查 `operations` 中状态为 `callable` 的 `speech_alignment`，选同一个 `voices[]` 下的 `voice`、`granularities`、`formats[].format` 和该行的 `sampleRates`。来源 `provider` 代表厂商字级片段。仅千问 3.1 Plus 的龙安灵心、许南川、龙安欢、龙安风悦开放。其余控制项沿用[合成参数](#合成参数与音频规格)。只读查询不发起合成。

向[整段合成](#语音合成)提交以下请求。每次都必须指定音色、格式、采样率和粒度。流式和工作台入口、音频上传或 URL 参数、非法或缺失字段返回 400。无可用默认项或不支持的组合（如 MP3）返回 422。

```json
{"input":"一，二。三，四。","voice":"xunanchuan_v3.1","format":"pcm","sampleRate":24000,"speed":1.2,"language":"zh","emotion":"happy","alignment":{"granularity":"character"}}
```

- 一次 [SSE 合成](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api)取得字级时间和同次 WAV，无额外下载。完整收尾后一次返回 JSON。解码 `audio.base64` 得到单声道小端 PCM16 的 WAV（`native`，未定长流收齐后填写长度）或无损取出的裸 PCM（`unwrapped`）。首样本为 0，包含首尾静音，`durationMs` 按实际样本计算，可能有小数。
- 按顺序读取 `alignment.characters[]` 的 `text` 和毫秒区间 `[startMs, endMs)`。厂商可能合并标点、规范化文本或返回整词，勿用数组下标定位原文。片段可有间隔。时间轴缺失、冲突、重叠、越界或音频不合格返回 `502 FORMAT`，缺少正常结束返回 `502 INCOMPLETE`。音频上限 32 MiB，SSE 合计 64 MiB、单事件及字级列表各 4 MiB，超限返回 `502 LIMIT`。失败不交付部分音频，不自动重发。
- 将音频和时间轴一起使用。实测相同参数的两次合成总时长相差 400 ms，同一份标注不能跨次复用。原生区间可能包含停顿，也可能漏掉轻音或尾音。用于逐字高亮或剪辑前，请试听首尾与停顿处。
- [显式验证](#最近验证)只更新本视图的对应请求格式，结论附音色、采样率与粒度。取消不覆盖，配置变化和迟到规则同其他操作。受理后断开停止传输，厂商仍可能计费。按 `speech` 记一次，保留已知累计 Token，凭请求 ID 查询。本机日志不保存声音、原文和时间轴。

## 流式合成

`POST http://127.0.0.1:8787/v1/audio/speech/stream`

```json
{"input":"早上好"}
```

提交一段完整文本，参数沿用[语音合成](#语音合成)，接受省略格式、指定 `mp3` 或按[合成参数与音频规格](#合成参数与音频规格)显式选择 `pcm`，不支持流式 WAV。要求 `capabilities.streaming` 为真，当前支持 OpenAI Speech 和已匹配的 Qwen-Audio 3.0、3.1。网关校验首个完整音频帧或 PCM 样本后返回 `200`，按收到的顺序边读边播。首帧前出现错误时读取 JSON。开始返回音频后出错会中断传输，丢弃未完成的结果。客户端关闭连接会取消上游传输。

```http
HTTP/1.1 200 OK
Content-Type: audio/mpeg

<连续 MP3 音频>
```

## 语音识别

`POST http://127.0.0.1:8787/v1/audio/transcriptions`

使用 `multipart/form-data`，基础转写只上传一个 `file` 字段，支持 MP3 或 WAV，最多 12 MiB。使用 `transcription` 的独立默认模型，录音发送给所选厂商。不要附带模型、密钥或自定义字段。

用阿里百炼时，在「设置 → 语音识别」选择「阿里百炼 · 文件转写」并设为文件默认模型。已用 OpenAI Transcription 填写相同业务空间原生地址、型号及标准 Bearer 认证的配置无需重存。工作台可直接选用已启用的模型，实时字幕另设默认项。

[百炼 Qwen-Audio-ASR](https://help.aliyun.com/zh/model-studio/qwen-audio-asr-http-api) 的 `qwen-audio-3.1-asr-flash` 在本机支持可确定时长且不超过 5 分钟的基础转写，仍限 12 MiB。网关将录音内联在单次请求中发送给厂商，无需公网文件地址。增强选项、异步任务和超时长录音在转发前返回 `422 UNAVAILABLE`。

```powershell
curl.exe --noproxy "*" -F "file=@speech.wav" http://127.0.0.1:8787/v1/audio/transcriptions
```

返回 `200`，`text` 为识别结果。调用历史只记元数据，不存录音和识别文本。

```json
{"text":"早上好"}
```

### 增强文件转写

`GET http://127.0.0.1:8787/v1/models?view=transcription`

只读返回 `operations` 和 `verification`。查找 `transcription_detailed`，仅在 `callable` 时按同一项的 `limits` 选组合。无默认为 `unconfigured`，停用为 `disabled`，多默认或未匹配为 `unsupported`。兼容站点能否执行须另验。目录不外发，提交时复核默认配置，不切模、不追加请求。

在同一个 POST 中附加唯一的文本字段 `options`，值为非空 JSON 对象。例如默认项是 `gpt-transcribe` 且录音获准外发时，可发一次中文识别。以下 PowerShell 示例使用 Node.js 24，实际请求可能收费。

```powershell
node --input-type=module -e 'import { readFile } from "node:fs/promises"; const data = new FormData(); data.set("file", new Blob([await readFile("speech.wav")]), "voice"); data.set("options", JSON.stringify({language:"zh",keywords:["取景","Codexu"],punctuation:true})); const r = await fetch("http://127.0.0.1:8787/v1/audio/transcriptions",{method:"POST",body:data,redirect:"error"}); const result = await r.json(); console.log(r.status,r.headers.get("x-request-id"),result.outcome ?? result.code);'
```

| 精确上游型号 | 可用组合 |
| --- | --- |
| `gpt-transcribe` | `language` 省略或 `auto` 不发语言，`zh` 或 `en` 通过 `languages[]` 提示。可加 `keywords`，按顺序逐个发 `keywords[]`。仅显式指定中英文时可传 `punctuation:true`，用同语言 `prompt` 提示恢复标点。返回 json。 |
| `whisper-1` | 可选相同的语言，用 `language` 单值提示。仅语言时取 json。要时间可传 `timestamps` 为 `segment`、`word` 或 `both`，按原生粒度取 verbose_json。分段可加 `subtitle:"srt"`。 |
| `gpt-4o-transcribe-diarize` | 必须显式传 `diarization:true`，仅自动语言和分段，可加字幕。用 diarized_json 与自动分块，无参考声音。说话人标签只在本次录音内有意义。 |

- 热词限 1 至 32 个互异、非空白的单行字符串，每个最多 64 个 Unicode 码点，禁止尖括号及控制字符。热词和标点只是提示。关闭标点不支持。字幕或分人省略粒度时取分段，和仅词级冲突返回 400。未知字段、重名键、重复或截断表单也返回 400。合法选项超出当前组合或录音无法可靠计时却要求时间时返回 422，不外发、不计量。
- 增强成功返回 `text`、`outcome` 和 `applied`。有文字为 `recognized`。无文字且样本可证实静音为 `silence`，其余空文为 `unrecognized`，包括没有解码判定音量的 MP3。`applied` 列出语言及字段、热词数量及字段、标点提示方式和实际请求的时间、分人、字幕选项。仅上游提供时有 `detectedLanguages`，与请求的语言提示分开。
- 时间输出以录音起点为零，`durationMs` 由实际样本或完整 MP3 帧计算，含编码延迟和填充。按需返回 `segments`、`words`，每项为 `text` 与毫秒区间 `[startMs,endMs)`。分人段另带 `speaker`。`subtitle` 为按原始分段生成的 SRT，保留间隔和说话人。自然分段未必是完整语句。缺请求标注、越界、文本错配、错误与正文混入或部分响应整单失败。协议检查无法证明识别准确。
- 仅显式标记验证的增强请求在新视图按 MP3、WAV 分组记录，工作台和基础样本独立。受理一次最多转发一次。取消会中止本机传输，厂商可能已处理和计费。失败仍计已知 Token，未知不填零。网关不留同步录音、热词、文字或字幕，外发前核实服务商、费用及留存。参见[文件协议](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create/)和[退役公告](https://developers.openai.com/api/docs/deprecations/)，两种时间标注型号计划于 2027-02-26 关闭。后续需重新核实替代型号的分段、词和分人能力。

### 配置和试转写

1. 打开「设置 → 语音识别 → 新增语音识别模型」。以兼容服务为例，协议选 `OpenAI Transcription`，请求地址填完整路径，如 `https://speech.example.com/v1/audio/transcriptions`，上游模型 ID 示例为 `gpt-transcribe`。将示例域名和 ID 换成服务商实际提供的值，凭据只填在工作台的「API Key」栏。启用并保存。首次新增可能已勾选「设为默认」，仅做私下测试时请先取消勾选。
2. 在模型行点击「试转写」，选择一份有权发送的录音。选择、试听和关闭窗口都不会发起新调用。确认文件、完整地址和上游模型后点击「确认发送并试转写」。网关按内容检查格式，用 `voice.mp3` 或 `voice.wav`、指定上游模型和 `response_format=json` 发出一次请求。模型行的「试用」只切回日常工作台。
3. 关闭窗口可看 MP3 和 WAV 各自的最近结论、来源、时间和失败类别。字符串 `text` 表示响应符合协议，空串表示没有识别出文字。模拟结果只验证流程，识别质量须对照原录音。配置或密钥变化后重验，重启后结论清空。日常识别、主动取消、未受理的请求和[公共显式验证](#最近验证)均不覆盖工作台结论。
4. 需开放给本机调用方时，将已启用的模型设为默认。在[能力查询](#能力查询)中确认 `transcription` 为 `callable`，再执行上面的 curl 命令。两类入口各按一次受理记一次调用，可能产生费用。工作台可在「历史 → 语音识别」核对调用，公共调用查[用量](#用量)。只统计厂商上报的 Token。取消不能撤回厂商已收到的录音，也不能保证免计费。

| 现象 | 处理 |
| --- | --- |
| 400 或 413 | 只上传一份有效的 MP3 或 WAV，检查字段名、文件是否截断和 12 MiB 上限。改扩展名不会转换格式。 |
| 422 `UNAVAILABLE` | 没有可用的默认模型，核对默认标记、模型及连接启用状态。网关不会自动改选其他模型。 |
| 试转写提示目标失效（409） | 关闭窗口，刷新后核对地址和模型，重新选文件确认。旧目标不会自动重发。 |
| 502 `REJECTED` 或 `FORMAT` | 按提示检查地址、模型权限和密钥，确认上游成功时返回 JSON 且 `text` 为字符串。 |
| 502 `TRANSPORT` | 连接中断、超时或上游服务异常。先查调用记录和厂商账单，再决定是否重试。 |

没有真实厂商时，开发者可按[隔离 QA](../howto/verification.md#隔离-qa)运行 `python scripts/gate.py qa`。测试栈会配置模拟协议、检查缺默认时零外发，再分别验证工作台和公共调用，无需个人密钥。

## 长录音任务

`GET http://127.0.0.1:8787/v1/models?view=transcription_jobs`

在 `operations` 查 `transcription_job`。仅 `callable` 时可用，`alias` 为当前默认项。状态、适配、型号声明和增强组合沿用[增强文件转写](#增强文件转写)。`limits` 另列本入口的 `maxBytes: 24000000`、`retentionSeconds: 600`、连接的 `timeoutSeconds`、`maxUpstreamCalls: 1` 和 `cancel: "local"`。超时按实际传输计，排队另耗时。同步入口仍限 12 MiB。

`POST http://127.0.0.1:8787/v1/audio/transcription-jobs`

调用方在上传前为每个任务生成 32 个安全随机字节，以规范无填充 base64url 编码。Node.js 可用 `randomBytes(32).toString('base64url')`。三个入口均通过唯一的 `X-Transcription-Key` 请求头传递这 43 个字符。凭据持有人能读取和取消该任务。保存在调用方受保护的空间，勿用请求 ID、别名、文件名推导，勿写进地址、命令行、正文或日志。

用 multipart 提交一份 MP3 或 WAV（字段示意 `file=@speech.wav`）。只传文件时，三种型号都请求 json 文字，分人型号加自动分块，不请求说话人。可加与同步完全相同的 `options` 文本字段。禁止指定模型、工作台目标或空间。首次受理即返回 `202`。见[可运行示例](sdk.md#长录音示例)。

```json
{"requestId":"22222222-2222-4222-8222-222222222222","status":"running"}
```

- 受理后断开不影响任务。**丢应答时仅用原凭据查询**。在任务有效期内，重复提交相同字节及等价选项只返回原任务当前摘要，即使已换默认或容量已满。忽略字段顺序、隐含默认值和验证标记，区分基础与增强、热词内容和顺序。不同输入返回 409。换凭据或在过期、重启后重新上传可能重复收费。
- 首次受理前检查文件、默认、配置、凭据和连接并发。上传窗口独立于任务，最多同时读取 8 份表单，30 秒未读完断开连接。受理中的任务与正在处理的任务合计最多 8 个，连同尚未过期的终态最多 64 个。满额时拒绝新任务，返回 `429 BUSY`。结果 JSON 最多 1 MiB，超限记 `failed` 和 `LIMIT`。每次受理仅记一笔转写，失败或取消保留已知 Token。查询、重放和取消不另计。
- 首次提交带 `X-Verify-Capability: 1` 才按最终结论更新本视图 `verification`，分组看 `conditions.format`（mp3、wav）和 `mode`（basic、detailed）。增强结论只记录实际选项条件和热词数量。取消、未受理和过期配置的迟到响应不回填。

### 查询和取消

`GET http://127.0.0.1:8787/v1/audio/transcription-jobs`

无正文，返回 `200`。响应体的 `requestId` 始终指向原受理请求，每次 HTTP 另有自己的 `X-Request-Id`。处理中只有 ID 和 `running`。成功的 `result` 沿用同步结构，失败为 `failed` 和脱敏的 `error.code`、`error.message`。所有终态含 UTC 失效时间 `expiresAt`。

```json
{"requestId":"22222222-2222-4222-8222-222222222222","status":"succeeded","expiresAt":"2026-12-21T08:40:00.000Z","result":{"text":"早上好"}}
```

`POST http://127.0.0.1:8787/v1/audio/transcription-jobs/cancel`

无正文，返回 `200` 和当前摘要。排队时生效就不再发送，传输中尝试本机中止，不能保证厂商停止处理或退款。完成先于取消时返回原状态。重复取消不改变终态。

```json
{"requestId":"33333333-3333-4333-8333-333333333333","status":"cancelled"}
```

结果仅在进程内从终态起保留 600 秒，读取和重放不续期。凭据格式无效返回 400，未知、过期和重启前的凭据统一返回 404。网关不保存录音或选项原文，不恢复未完成任务。重启时活动调用按中断清算。真实外发前核实厂商留存和费用。

## 独立实时识别

先查 `GET http://127.0.0.1:8787/v1/models?view=realtime_asr`，仅当 `realtime_asr` 为 `callable` 时继续。核对别名和费用提示。语音送往百炼，可能按时长收费，留存由厂商决定。打断无法撤销已发录音。

`POST http://127.0.0.1:8787/v1/realtime/transcription-sessions`

```json
{"mode":"manual"}
```

成功返回 `201`。仅可传 mode，省略为 manual，也可用 auto。显式验证用 `X-Verify-Capability: 1`，两种模式独立记录。

```json
{"ticket": "0000000000000000000000000000000000000000000000000000000000000000", "path": "/v1/realtime/transcription", "expiresIn": 30, "inputRate": 16000, "format": "pcm_s16le", "channels": 1}
```

用同源主机和返回路径连接[独立识别通道](realtime.md#独立实时识别)，不接受对话票。领票不产生模型调用。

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

需要按轮转录时先查 `GET /v1/models?view=realtime_transcripts`。仅当 `operations` 中的 `realtime_transcript` 为 `callable` 时才可使用。查看 `limits.directions`、音色 `voices`、采样率、断句模式、时限和 `notice`。仅适用于北京或新加坡百炼业务空间的 Qwen Omni Realtime 精确型号 `qwen3.8-omni-flash-realtime`。不支持时领票返回 422。

在原领票请求中传 `{"transcription":"both"}` 选双向，`input` 只看本人字幕，`output` 只看模型字幕。三种方式均进行语音对话、生成回复音频。本人或双向会把输入语音交给百炼同一连接内的语音识别模型，可能额外收费，留存由厂商决定。仅查看目录、选择方向或领票不会连接厂商。方向随票据响应和 ready 返回，未指定则维持原协议。验证结果见新目录的 `verification`，按方向分组。

接下来按[实时语音 WebSocket 接入](realtime.md)建立连接、发送音频帧并接收回复。

## 按用途查默认模型

启用隔离时，每项多一个 `projectMode`。共享直连省略该字段。项目令牌只能读取自己的结果，不能查看候选或修改设置。

| projectMode | 如何解释 source |
| --- | --- |
| `inherit` | 采用全局同用途的最终选择。若 `source=inherited`，即跟随全局基础项，跳过本项目的基础项。 |
| `assign` | `assigned`，管理员直接指定，优先于全局的未选、停用或指定。模型和连接仍须可用。 |
| `off` | `off`，本项目单独停用该用途。删除已指定模型也进入此状态，同名重建不会恢复。 |

例如甲停用 `chat` 后，`vision`、`structured`、`chat_stream`、`chat_tools` 和 `image_detect` 仍可能分别可用。逐项检查 `status` 和 `reason`，再按原接口调用。恢复继承会立即采用当前全局选择。改绑不影响已受理的图像和长录音任务，恢复任务请保留原键。

`GET http://127.0.0.1:8787/v1/models?view=purposes`

返回 `200` 和 `purposes[]`，每个用途一项。单个精确的 `view` 才生效。下面的命令只读本机配置，不领票、不创建任务、不外发。

```powershell
(Invoke-RestMethod 'http://127.0.0.1:8787/v1/models?view=purposes').purposes |
  Format-Table purpose, base, source, status, reason, alias
```

| 基础默认 `base` | 请求对应的 `purpose` |
| --- | --- |
| `chat` | 普通整段文字用基础项。文本流用 `chat_stream`，工具对话用 `chat_tools`。整段任一轮有图片（包括图文 JSON）用 `vision`，无图 JSON 用 `structured`。定位单用 `image_detect` |
| `speech` | 整段二进制用基础项，流式用 `speech_stream`，同次字级对齐用 `speech_alignment` |
| `transcription` | 只传文件用基础项，同步带增强选项用 `transcription_detailed`。长录音无论是否带增强选项都用 `transcription_job` |
| `realtime` | 显式请求分轮转录用 `realtime_transcript`，其他对话用基础项 |
| `image_generate`、`image_edit`、`realtime_asr` | 文生图、图生图、独立实时识别各自独立 |

`source` 为基础默认 `default`、跟随基础项 `inherited`、独立指定 `assigned` 或单独停用 `off`。升级后专项均跟随。只有 `status=callable` 且 `reason=selected` 才有 `alias`、`verification` 和适用的 `limits`、`voices`。其他状态为 `unconfigured`、`disabled`、`unsupported`，原因分别可见缺省 `missing`、主动停用 `off`、模型或连接停用 `model_disabled` / `connection_disabled`、重复默认 `conflict` 或能力不符 `unsupported`。配置只在桌面设置修改。

按选定用途核对全部输入、音色、格式和验证条件。纯文本 JSON 的验证沿用 `operation=chat` 和相应格式。旧文本视图仅在同一别名承接时列 JSON，旧音色查询只在同一别名承接流式时列流式限制。专用操作的别名可能不在基础目录。请求仍按原协议提交，不能指定用途、模型或项目。查询不会锁定后续调用，受理前目标变化返回 409。受理后按原任务、票据和幂等规则处理，不会因专项失效而改投基础项。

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

## 能力查询

`GET http://127.0.0.1:8787/v1/models?view=capabilities`

返回 `200`。单个 `view=capabilities` 附加 `operations`，单个 `view=verification` 另附[最近验证](#最近验证)。这两个视图只描述原输入集，图文请用单个 [view=multimodal](#多轮图文)，文本流查 [view=conversation](#文本流)。省略、未知或重复时返回[旧视图](#默认配置)。所有目录查询和健康检查均不联系厂商、不领票、不创建任务、不计量。以下示例沿用上面的图像配置，另有停用的文本默认项。

```json
{
  "catalog":[{"kind":"image","alias":"illustrator","name":"插画","primary":true,"editPrimary":true,"voices":[],"speed":false,"vision":false}],
  "models":[{
    "alias":"illustrator","name":"插画","primary":true,"editPrimary":true,
    "aspectRatio":["1:1"],"resolution":[],"defaultCount":1,
    "min":1,"max":4,"maxReferences":4,"defaults":{"count":1,"aspectRatio":"1:1"}
  }],
  "operations":[
    {"operation":"chat","providerSupport":null,"adapted":true,"status":"disabled"},
    {"operation":"vision","providerSupport":null,"adapted":false,"status":"disabled"},
    {"operation":"image_generate","providerSupport":null,"adapted":true,"status":"callable","alias":"illustrator"},
    {"operation":"image_edit","providerSupport":null,"adapted":true,"status":"callable","alias":"illustrator","limits":{"formats":["png","jpeg","webp"],"maxBytes":12582912,"maxPixels":32000000,"maxTotalBytes":25165824}},
    {"operation":"speech","providerSupport":null,"adapted":true,"status":"unconfigured"},
    {"operation":"speech_stream","providerSupport":null,"adapted":true,"status":"unconfigured"},
    {"operation":"transcription","providerSupport":null,"adapted":true,"status":"unconfigured"},
    {"operation":"realtime","providerSupport":null,"adapted":true,"status":"unconfigured"}
  ]
}
```

1. 按 `operation` 查找，不依赖顺序。厂商型号声明 `providerSupport` 取支持、明确不支持或未知（`true/false/null`）。`adapted` 说明网关是否开放该种公共输入。本视图只描述本机预检，查样本请用下方验证视图。
2. 先看 `status`。无默认为 `unconfigured`，模型或连接停用为 `disabled`。默认启用后，入口未适配或没有合法组合为 `unsupported`。仅 `callable` 允许尝试至少一种组合。未列出的能力、组合不可选。缺少扩展视图时不据旧字段推断。
3. 按 `alias` 在同一响应的 `catalog` 找到参数，图像再查 `models`。别名仅作关联，不随请求提交。新请求按当时的默认配置复核。配置改变后重新读取，生图重试仍按[原键和原请求体](#两路共用参数)恢复。

| 操作 | 如何选择与排错 |
| --- | --- |
| `chat` | [文本对话](#文本对话)按 `maxMessages`、`maxMessageLength`、`maxTotalLength` 检查条数、单条与合计长度（UTF-16 码元），`max_tokens` 不超过 `maxOutputTokens`。超限返回 400。`contextTokens: null` 表示厂商上下文未知。 |
| `vision` | 旧视图固定为未适配，图片能力请查[多轮图文](#多轮图文)。传 `{"messages":[{"role":"user","content":[{"type":"image_url"}]}]}` 返回 400。 |
| `image_generate`、`image_edit` | 分别按别名取比例、分辨率、数量和默认值。文生图带参考图、图生图超过 `maxReferences` 均返回 400。参考图按 `formats`、单张 `maxBytes`、`maxPixels` 和合计 `maxTotalBytes` 检查。 |
| `speech`、`speech_stream` | 分开查 `limits.formats`，按下例选一行。型号上限见 `catalog` 的 `capabilities`。发请求前按[音色查询](#音色查询)核对该 ID 的有效范围。仅有对应范围时传音量、音调和指令，流式传 WAV 返回 422。 |
| `transcription` | 按 `formats` 和 `maxBytes` 上传[录音](#语音识别)。改扩展名不能转换格式，损坏或非 MP3/WAV 返回 400，超限返回 413。 |
| `realtime` | 按 `voices`、`modes` [领票](#实时语音)，错误音色返回 422。按 `inputRate/outputRate`、`format` 和 `channels` 收发音频。`interrupt` 表示可打断，`transcript: "output"` 仅转录模型回复。 |

例如某个可调用的整段合成项有以下 `limits`。省略格式时选 `format: null` 行，可以提交 `{"input":"早上好","sampleRate":16000}`。请求中显式传 `null` 返回 400。指定 WAV 或 MP3 时只查对应行，`sampleRates` 为空必须省略采样率。不能从首项猜默认。

```json
{
  "formats":[
    {"format":null,"sampleRates":[8000,12000,16000,22050,24000,44100,48000]},
    {"format":"mp3","sampleRates":[8000,12000,16000,22050,24000,44100,48000]},
    {"format":"wav","sampleRates":[8000,12000,16000,22050,24000,44100,48000]}
  ],
  "volume":{"min":0,"max":100},"pitch":{"min":0.5,"max":2},"maxInstructionsLength":4096
}
```

## 最近验证

`GET http://127.0.0.1:8787/v1/models?view=verification`

返回 `200`。先在同一份响应的 `operations` 找到 `callable` 操作及其别名。只有这些操作出现在 `verification`，没有条目时请先查默认配置和入口支持情况。下例中模拟文生图通过，图生图缺图。

```json
{
  "catalog":[{"kind":"image","alias":"illustrator","name":"插画","primary":true,"editPrimary":true,"voices":[],"speed":false,"vision":false}],
  "models":[{
    "alias":"illustrator","name":"插画","primary":true,"editPrimary":true,
    "aspectRatio":["1:1"],"resolution":[],"defaultCount":1,
    "min":1,"max":4,"maxReferences":4,"defaults":{"count":1,"aspectRatio":"1:1"}
  }],
  "operations":[
    {"operation":"chat","providerSupport":null,"adapted":true,"status":"disabled"},
    {"operation":"vision","providerSupport":null,"adapted":false,"status":"disabled"},
    {"operation":"image_generate","providerSupport":null,"adapted":true,"status":"callable","alias":"illustrator"},
    {"operation":"image_edit","providerSupport":null,"adapted":true,"status":"callable","alias":"illustrator","limits":{"formats":["png","jpeg","webp"],"maxBytes":12582912,"maxPixels":32000000,"maxTotalBytes":25165824}},
    {"operation":"speech","providerSupport":null,"adapted":true,"status":"unconfigured"},
    {"operation":"speech_stream","providerSupport":null,"adapted":true,"status":"unconfigured"},
    {"operation":"transcription","providerSupport":null,"adapted":true,"status":"unconfigured"},
    {"operation":"realtime","providerSupport":null,"adapted":true,"status":"unconfigured"}
  ],
  "verification":[
    {"operation":"image_generate","status":"verified","conditions":{"count":1,"referenceCount":0},"checkedAt":"2026-12-21T01:02:03.000Z","source":"mock"},
    {"operation":"image_edit","status":"failed","conditions":{"count":2,"referenceCount":1},"checkedAt":"2026-12-21T01:03:04.000Z","source":"mock","code":"INCOMPLETE"}
  ]
}
```

要验证某次调用，在[文本对话](#文本对话)、文生图、图生图、[目标定位](#目标定位与坐标)、整段或流式合成、录音转写、长录音任务提交、实时领票的 POST 上加一次 `X-Verify-Capability: 1`。重复或其他值返回 `400 INVALID`。请求体和返回不变，**仍会按正常调用产生费用**。例如确认文本可调用后，在 PowerShell 中执行一次，再读取该操作的结果。

```powershell
$base = 'http://127.0.0.1:8787/v1'
$body = '{"messages":[{"role":"user","content":"用一句话描写清晨"}]}'
Invoke-RestMethod "$base/chat/completions" -Method Post -Headers @{'X-Verify-Capability'='1'} -ContentType 'application/json; charset=utf-8' -Body $body
(Invoke-RestMethod "$base/models?view=verification").verification | Where-Object operation -eq chat
```

- `unverified` 表示当前进程没有该组结论，重启或删除重建后从这里开始。`stale` 表示配置、默认项或密钥改变，改回也不会恢复旧结论。停用时隐藏。
- `verified` 和 `failed` 都给出 UTC 完成时间 `checkedAt`、条件 `conditions` 及来源 `source`。隔离模拟为 `mock`，走配置的上游为 `upstream`。一次通过不能证明账号持续可用、其他参数可用或输出质量。失败时结合操作与 `code` 排查，例如 `REJECTED` 检查上游拒绝，`FORMAT` 检查响应格式，`TRANSPORT` 检查超时或传输中断，`INCOMPLETE` 检查缺图或未完整结束。先核对用量，勿自动重试。
- 按操作找样本。整段和流式合成再按请求的 `format` 区分，省略为 `null`。音色和请求采样率（省略为 `null`）描述最近样本。流须正常结束。使用[语言、情绪或 PCM](#合成参数与音频规格)的二进制调用查 `view=speech`。请求[字级时间轴](#合成与字级时间轴)时只查 `view=alignment`。转写按文件实际格式分组，返回空字符串也算协议通过。整段普通文本因长度结束但有有效正文仍通过。[文本流](#文本流)须正常 stop，查 `view=conversation`。[结构化输出](#结构化输出)须完整且通过终验，查 `view=purposes` 的 `structured` 或 `vision`。
- 图像记录请求张数和参考图数。仅首次提交可标记，幂等恢复不会补记。等任务结束再查，缺图即使任务成功也记验证失败。实时见[会话结束规则](realtime.md#结束与重连)。
- 同一空间共享结论，隔离模式下不同项目彼此独立。组内按受理顺序保留最近一次有确定结果的样本，不能用来追踪某个请求。普通调用、工作台、未受理、本机校验失败、主动取消和待核实均不覆盖。验证结果不影响选模和操作限制。

## 用量

`GET http://127.0.0.1:8787/v1/usage`

无参数。返回 `200`，按北京时间汇总当月用量。共享时仅统计本机 API 空间，隔离时仅统计当前令牌所属项目。各计数和缺失值的含义见[用量字段](../specs/billing.md#用量字段)。

```json
{
  "month":"2026-12","calls":2,"active":0,"success":2,"failed":0,"blocked":0,
  "reported":1,"inputTokens":"100","outputTokens":"20","tokens":"120"
}
```

### 增强用量

`GET http://127.0.0.1:8787/v1/usage?view=metrics`

返回同一空间的当月汇总。只接受一次 `view=metrics`，重复或附加参数返回 400，缺少有效身份时仍返回 403。没有项目选择、厂商、配置、请求 ID 或明细。实际费用不可核实，请查厂商账单。

- `calls` 等于成功、失败与活动之和。失败含取消、中断。成功率为成功数除以已结束的受理数，尚未结束过返回 null。`failures` 和 `blocks` 分列失败与拦截的原因码和次数，不能确认的归 `unknown`。
- `reported`、`inputReported`、`outputReported` 分别表示总、输入、输出 Token 的有效样本数。其他指标的 `samples` 是本项有效样本数，缺失或不适用不计，已知零计入。无样本的 `value` 为 null。
- `upstreamCalls` 统计实际发起的推理或实时建连，`polls` 与 `downloads` 统计对厂商的轮询和下载，含重读。均按尝试求和，含失败。未发出的限额拦截为零。输入、输出图片按实际送入和交付张数求和，音频按实际输入和输出毫秒求和，流式中断保留可确认的已传部分。
- 五项耗时均为逐调用的平均毫秒，拦截不参与。总耗时从受理到本机终态，排队只计首次外发前的网关队列等待，首文与首音从受理到首次可交付。生图从提交到网关首次观测结果可取，含轮询等待，排除结果下载与保存。

```json
{
  "month": "2026-12",
  "calls": 2,
  "active": 0,
  "success": 2,
  "failed": 0,
  "blocked": 0,
  "reported": 1,
  "inputTokens": "100",
  "outputTokens": "20",
  "tokens": "120",
  "inputReported": 1,
  "outputReported": 1,
  "successRate": 1,
  "failures": {},
  "blocks": {},
  "metrics": {
    "upstreamCalls": {"value": 2, "samples": 2},
    "polls": {"value": 0, "samples": 2},
    "downloads": {"value": 0, "samples": 2},
    "inputImages": {"value": null, "samples": 0},
    "outputImages": {"value": null, "samples": 0},
    "inputAudioMs": {"value": null, "samples": 0},
    "outputAudioMs": {"value": null, "samples": 0},
    "totalMs": {"value": 1200, "samples": 2},
    "queueMs": {"value": 0, "samples": 2},
    "firstTextMs": {"value": 860, "samples": 2},
    "firstAudioMs": {"value": null, "samples": 0},
    "imageGenerationMs": {"value": null, "samples": 0}
  }
}
```

### 项目限额

隔离项目的所有用途共用[每月受理次数与并发上限](../howto/usage.md#管理项目限额)。两项默认不限。受理一次就计一次，失败、取消或结果未知也保留次数。排队和跨月未结束的任务占并发。只读、领票、上传、轮询、下载、恢复已受理任务和会话内多轮不另计。用量中的 `active` 只包括本月受理的在途调用。查项目当前并发时还要看更早受理的调用。

新请求触顶会在首段或音频发送前返回 HTTP 429。错误体保留本次 `requestId`，诊断为 `selection`、`not_sent`，直接重试和重复计费风险均为 `false`。按错误码处理，两项同时触顶先报月限。

| 错误码 | 恢复条件 |
| --- | --- |
| `PROJECT_MONTHLY_LIMIT` | 等到北京时间下个自然月，或请管理员调高或解除月限。结束在途不会退还次数 |
| `PROJECT_CONCURRENCY_LIMIT` | 等待在途调用在网关结束，或请管理员调高或解除并发限制。月次数也须有余量 |

任一上限为 0 时，等待无法恢复调用。须请管理员调高或解除该限制，两项都有余量后再提交。

每个被限额拒绝的请求只增加当月 `blocked`，不生成任务、不计 `calls` 和 Token，不覆盖验证样本。同一请求体可在恢复后使用原图像幂等键或长录音凭据提交。已有任务仍可用原键和原输入恢复。实时连接在升级后检查，按[实时错误](realtime.md#结束与重连)处理。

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
| 403 | 共享时是否误带认证、隔离时是否缺少或重复项目令牌、项目或票据是否失效、是否跨源 |
| 404、410 | 图像任务号、素材 ID、文件是否存在。异步转写查不到时，核对凭据、时效和网关是否重启，勿自动重提 |
| 409 | 生图或转写是否同键异体，设计音色 ID 是否已受理或状态不允许，受理前是否切换了配置 |
| 422 | 重新查[能力](#能力查询)。`UNAVAILABLE` 检查默认项和连接，`VOICE` 核对音色 ID，`STREAM`、`FORMAT`、`OPTIONS` 检查合成方式、格式和同一行的采样率，`SPEED`、`INPUT_LENGTH` 核对语速与长度 |
| 429 | `BUSY` 表示连接、转写任务或待连接票据容量不足。两种[项目限额](#项目限额)错误须先等对应条件恢复 |
| 5xx | 查看错误消息和网关状态。结果不明时先核实调用记录，异步转写仅用原凭据查询，生图可按原幂等键恢复 |

## 请求追踪与重试

先保存网关返回的 `X-Request-Id`。每次 HTTP 往返都有新 ID，出错时与 JSON 的 `requestId` 一致。不要自填诊断或请求 ID。模型调用 POST（含任务提交、实时领票）出错时读下表四个响应头。成功查询单个任务时，若任务失败、待核实、取消或部分交付，有记录的网关会用相同的头描述原任务。

| 响应头 | 事件中的 `diagnostic` 字段 | 含义 |
| --- | --- | --- |
| `X-Failure-Stage` | `stage` | `validation` 输入校验、`selection` 选模与能力复核、`upstream` 厂商请求与传输、`polling` 图像轮询、`result` 解析或交付、`gateway` 网关自身 |
| `X-Upstream-State` | `upstreamState` | `not_sent` 确定未向推理服务发出、`possible` 可能受理、`rejected` 原请求明确被拒、`received` 已收结果但可能未通过终验 |
| `X-Retryable` | `retryable` | 是否可以稍后直接重试同一请求。错误体沿用原值，异常任务终态和会话错误为 false |
| `X-Duplicate-Charge-Risk` | `duplicateChargeRisk` | 再发起推理可能重复计费。只有 `not_sent` 为 false，明确拒绝也建议先核对账单 |

布尔头为小写 `true` 或 `false`，事件中为 JSON 布尔值。缺项、重复或矛盾时按风险未知处理。HTTP 408、5xx、无 Token、取消、断线都不能证明厂商没受理。比如本机不支持格式会报 `FORMAT` 且未发出，收到音频后解码失败也会报 `FORMAT`，此时可能已经计费。网关不自动重发推理。按受理月份在「用量 → 调用日志」用请求、调用或图像任务 ID 查询。除项目限额拦截按判定月留痕，未受理的预检失败没有调用记录。

- 图像提交和同键同体恢复的成功响应，以及普通或 `view=output` 单任务查询，若能关联调用，`X-Original-Request-Id` 均指向首次受理。提交遇 503 后先查任务。轮询遇 503 只说明查询失败，不能据此新建任务。只有任务号时进度为 `possible`。重启前已经保存成图或逐张报告时，恢复查询再失败也保留 `received`。部分成功先用已交付的图并核对缺图提示。
- 长录音以响应体 `requestId` 指向首次受理。仅用原 `X-Transcription-Key` 查询，重放和取消只返回摘要。查询或取消本身失败不附原任务诊断。过期或重启后查不到时也不要自动重传。
- 文本流及两种[实时领票](realtime.md#建立连接)可选单个 `X-Error-Details: 1`，其他值或重复头均返回 400。默认事件不变。选择后只有 `error` 事件增加例如 `"diagnostic":{"stage":"upstream","upstreamState":"possible","retryable":false,"duplicateChargeRisk":true}`。没有收到事件时保留已知的请求 ID。

## 目标定位与坐标

先查 [定位目录](http://127.0.0.1:8787/v1/models?view=detection)。仅当 `image_detect` 为 `callable` 且 `limits.sources` 包含 `vision_estimate`，才可向该定位默认项发送估算。别名见 `alias`。`providerSupport: null` 表示没有检测型号声明，`detector` 返回 422，不改投。原图来自同空间的上传或合格生图结果，读取报告不会自动定位。

`POST http://127.0.0.1:8787/v1/images/detections`

```json
{
  "assetId": "11111111-1111-4111-8111-111111111111",
  "source": "vision_estimate",
  "mode": "target",
  "target": "红色方块",
  "keypoints": [
    "中心"
  ]
}
```

成功返回 `200`。以下数值仅演示坐标含义。

```json
{
  "width": 800,
  "height": 500,
  "orientation": 2,
  "coordinateSystem": "pixel",
  "source": "vision_estimate",
  "crop": {
    "x": 0,
    "y": 0,
    "width": 800,
    "height": 500
  },
  "inputWidth": 800,
  "inputHeight": 500,
  "objects": [
    {
      "id": "1",
      "label": "红色方块",
      "bbox": {
        "x": 80,
        "y": 40,
        "width": 120,
        "height": 120
      },
      "keypoints": [
        {
          "name": "中心",
          "x": 140,
          "y": 100
        }
      ]
    }
  ],
  "usage": {
    "total_tokens": 420
  }
}
```

- `subject` 找主体且禁传 `target`，`target` 模式必须指定目标，两者最多一个结果。`multiple` 可选目标，最多 32 个结果。目标非空，最多 256 个 UTF-16 码元。可给 1 至 32 个不重复、非空的点名（各最多 64 码元），如鼻尖、左肩、右手食指尖。未检出点缺席，未检出对象返回 `objects: []`。ID 只在本次结果中唯一。没有置信度或精度保证。
- 一张静态 PNG、JPEG 或 WebP，至多 12 MiB、3200 万像素。先按原文件 `orientation`（缺省 1）转正，再取可选整数像素 `crop`，省略取全图。长边超过 1600 时等比缩小。只发送处理后的图和定位要求。返回的点和框已分别按两轴的实际输入尺寸逆缩放并加裁剪偏移，左上原点，向右、下增加。框可贴到右、下边界，点必须严格位于裁剪框右、下边界以内。浏览器按 EXIF 显示的原图直接用返回值，若显示尺寸变化再乘显示宽高与 `width,height` 的比值。不要再转向或加偏移。
- 400 检查字段、裁剪和文件，404 不可见，410 文件缺失，409 目标变化，422 组合不可用。上游拒绝、超时、拒答、截断或坐标不合规按错误码处理，不用空数组兜底。受理后断开仅停止等待，可能计费。验证头仅用于此 POST，按操作与 `conditions.source` 分组，外层 `source` 区分模拟和上游。协议通过不评判定位精度。
