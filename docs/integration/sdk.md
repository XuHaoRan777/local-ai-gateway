# Node.js 24 接入与升级

网关须已启动，调用程序无需打开工作台或配置厂商密钥。只读检查不要求有默认模型。实际调用前，请先在网关配置对应用途的默认项。默认共享本机空间，调用可能收费。

## 可选项目令牌

共享模式用 `createGateway(baseUrl)`。启用[项目隔离](README.md#项目隔离)后改用 `createGateway(baseUrl, { projectToken })`，参数从调用方安全存储读入。SDK 只向指定的回环网关发送该令牌，涵盖 HTTP、下载、实时对话与独立识别握手。使用领票的同一客户端建连。凭据失效后先核实原因，换令牌时新建同项目客户端。图像恢复仍需原幂等键和输入，异步转写另需原任务凭据。

两份示例在动作和所有参数之后加 `--project`，用调用方的凭据管理器将令牌单独送入标准输入，随后关闭输入。先用 `purposes` 只读检查，再决定是否做付费调用。不要把令牌写进命令行、脚本、网关配置、URL 或错误报告。未传该标志时保持共享直连。


## 限额与恢复

两份示例的 `usage --project` 动作与 SDK 的 `usage()` 都可只读核对本项目当月的 `calls`、`active` 和 `blocked`。跨月的在途仍占并发，管理员可在[项目管理](../howto/usage.md#管理项目限额)查看。切换令牌不重置限额。

用 `(await gateway.usageMetrics()).data` 读取[增强用量](README.md#增强用量)，类型为 `UsageMetrics`。两份示例均支持 `metrics` 动作，例如 `node examples/sdk.ts http://127.0.0.1:8787 metrics`。隔离时追加 `--project` 并按下文从标准输入提供项目令牌。

从 `GatewayError.details.code` 判断[限额类型](README.md#项目限额)。`PROJECT_MONTHLY_LIMIT` 等北京时间下月或调整月限，`PROJECT_CONCURRENCY_LIMIT` 等在途结束或调整并发。上限为 0 时须请管理员调高或解除。两项都有余量后再申请，不直接重试。HTTP 为 429，实时为升级后的 `realtime` 错误，恢复后须重新领票。按 `requestId` 核对拦截，在实时连接上它对应领票的 `xRequestId`。可从 SDK 导入类型 `ProjectLimitCode`。

## 合成控制示例

按下方步骤准备好文件与依赖后运行。每条命令都先查[音色与输出组合](README.md#合成参数与音频规格)或[字级时间轴](README.md#合成与字级时间轴)，再以许南川、中文提示、开心预设和 24000 Hz 提交一次合成，可能计费。无对应组合则停止。示例输出请求 ID、来源、样本数与时长，流式另报首块字节数，对齐另列文本片段与起止毫秒。

```powershell
node examples/direct.ts $base pcm
node examples/sdk.ts $base pcm-stream
node examples/direct.ts $base alignment
node examples/sdk.ts $base alignment
```

两份示例均支持 `pcm`、`pcm-stream` 和 `alignment`。比对真实请求时请分别核对解码和采样率，同文再次合成的语速与字节可能不同。二进制调用的 `data` 为 Buffer 或异步字节流，`audio` 提供 format、codec、sampleRate、channels、source 和整段的 durationMs。中途报错要丢弃已收片段。对齐调用的 `data` 为 JSON 对象，包含 audio、durationMs 和 alignment。

## 取得相同版本

使用网关构建时的 Git 提交。在构建目录用 `git rev-parse HEAD` 记录提交号，同时保存锁文件和部署记录。按该提交从干净检出复制下列文件，保持相对路径。OpenAPI 版本、镜像标签和健康检查都无法证明 Git 提交相同。来源不明时先核实构建记录。

| 用法 | 复制内容 | 依赖 |
| --- | --- | --- |
| [HTTP 和 WebSocket 直连示例](../../examples/direct.ts) | 只需 `examples/direct.ts` | Node.js 24 内置 API |
| [TypeScript SDK](../../packages/sdk/index.ts) | `packages/sdk/*.ts` 全部文件，类型检查还需同级 [packages/contracts](../../packages/contracts/) 下所有 `.ts` 文件 | 运行用 ws 8，类型检查用 TypeScript 5.9、@types/node 24、@types/ws 8、Zod 4 |
| [SDK 示例](../../examples/sdk.ts) | 在上一行基础上加 `examples/sdk.ts` | 同上 |

在独立的空目录建立 ESM 项目。下面的 PowerShell 假设已按表复制文件。仅直连时可跳过依赖安装和 SDK 命令。Node 直接运行源码，保留导入路径中的 `.ts`。无须打包、路径别名、服务端模块或网关环境文件。

```powershell
npm init -y
npm pkg set type=module
$base = 'http://127.0.0.1:8787'
node examples/direct.ts $base discover
npm install ws@8
npm install -D typescript@5.9 @types/node@24 @types/ws@8 zod@4
npx tsc --strict --noEmit --target es2023 --module nodenext --allowImportingTsExtensions examples/sdk.ts examples/direct.ts
node examples/sdk.ts $base discover
node examples/sdk.ts $base invalid
```

`invalid` 故意传空消息，预期非零退出并显示 `http 400 INVALID` 和请求 ID。若有默认项，可将最后一个参数改为 `chat` 发一次对话，或 `live` 发送半秒静音并等一轮回复。直连也支持这三个动作。静音仅演示帧格式，真实厂商可能不回应。示例使用 30 秒超时，图文、文本流和 JSON 示例会打印回答，对齐示例还会打印字级片段与起止时间。SDK 另支持 `stream`、首段后 `cancel` 和 `image <幂等键>`。这些动作都会实际提交业务请求。

升级时整体替换 SDK、公共类型和所用示例，核对新版本[公开契约](../../apps/web/public/openapi.json)和依赖，重新严格检查并先运行 `discover`。图像任务保留原 ID、幂等键与输入，先查询再决定是否恢复。异步转写仅用原任务凭据查询，网关重启后失效。只支持同提交网关与 Node.js 24。仓库不发布客户端包，网关没有 SDK 下载入口。旧客户端需移除旧版认证、手动选模和旧的自动重试逻辑。

## 调用

用 `(await gateway.purposes()).data.purposes` 查询[实际用途和限制](README.md#按用途查默认模型)。可运行 `node examples/sdk.ts http://127.0.0.1:8787 purposes` 查看全部选择，不向厂商发请求。旧的 `models()` 只列基础目录，不能据此推断专用模型。图文 JSON 查看 `vision`，无图 JSON 查看 `structured`。调用照原方法传入完整请求，网关在受理时复核目标。

隔离时对每个项目分别创建客户端。两个示例的 `purposes --project` 都从标准输入读取令牌，末列为 `projectMode`。例如 `vision chat inherited callable selected camera inherit` 表示该项目继承全局识图，当前跟随全局普通文本的 `camera`。按用途检查后再发请求，无需回传别名。

```ts
const client = createGateway(baseUrl, { projectToken });
const { purposes } = (await client.purposes()).data;
const chat = purposes.find(item => item.purpose === 'chat');
if (chat?.status === 'callable') {
  const reply = await client.chat({ messages: [{ role: 'user', content: '早上好' }] });
  console.log(reply.data.model);
}
```

在项目根目录的 TS 文件按以下方式导入。只传显式的 HTTP 回环地址，可带端口。SDK 将 `localhost` 固定到 IPv4 回环，拒绝账号、路径、查询参数和重定向。请核实端口归属，本机其他程序也能监听端口。

```ts
import { createGateway, GatewayError } from './packages/sdk/index.ts';

const api = createGateway('http://127.0.0.1:8787');
const signal = AbortSignal.timeout(30000);
try {
  const { data } = await api.capabilities({ signal });
  const chat = data.operations.find(op => op.operation === 'chat');
  if (chat?.status === 'callable') {
    const reply = await api.chat({ messages: [{ role: 'user', content: '早上好' }] }, { signal });
    console.log(reply.status, reply.xRequestId, reply.data.choices[0].finish_reason);
  }
} catch (error) {
  if (!(error instanceof GatewayError)) throw error;
  const { status, code, requestId, xRequestId } = error.details;
  console.error(error.kind, status, code, requestId ?? xRequestId);
}
```

HTTP 方法均返回 `{ status, contentType, xRequestId?, originalRequestId?, diagnostic?, data }`，`data` 是原 JSON、二进制 Buffer 或流式迭代器。参数按 [HTTP 指南](README.md)填写。最后可传 `{ signal }`，支持[最近验证](README.md#最近验证)的 POST 可再加 `verify: true`，只在该请求附带一次标记。默认关闭。客户端不探测、不轮询、不改选模型、不重试。

| SDK 方法 | 行为与判断 |
| --- | --- |
| `health()`、`models()`、`capabilities()`、`verification()`、`multimodal()`、`conversation()`、`voices()`、`usage()`、`usageMetrics()` | 只读。按[操作](README.md#能力查询)看适配及默认状态。按操作和格式读验证条件、时间和来源。合成与实时分别选音，保留原始 ID 的大小写和空格。 |
| `detection()`、`detect(body)` | 查询可选来源，显式提交一张公共素材 ID [定位目标和命名关键点](README.md#目标定位与坐标)。只有 POST 支持验证。 |
| `chatTools(body)` | [声明函数和回填结果](#工具调用)，只用整段纯文字。调用与正文可能同时出现。 |
| `chat(body)`、`transcribe(file)` | 用户自带文字与图片上下文。识别传 Node 的 `File`，字段名为 `file`。空转写仍可成功。 |
| `transcriptionJobsCatalog()`、`createTranscriptionKey()` | 查[异步目录](README.md#长录音任务)。后者在本机同步生成独立的随机凭据字符串，无网络请求。 |
| `submitTranscription(file, key, options?, callOptions?)` | 返回 `TranscriptionJobSummary`。省略选项即基础文字，可传与同步相同的增强选项。验证用第四参数 `{verify:true}`。 |
| `getTranscription(key)`、`cancelTranscription(key)` | 查询返回 `TranscriptionJob`，成功取 `data.result`。取消只返回摘要。两者可传第二参数 `{signal}`。停止等待不会撤销已受理任务。 |
| `transcriptionCatalog()`、`transcribeDetailed(file, options, callOptions?)` | 从 `TranscriptionCatalog` 读取[增强组合](README.md#增强文件转写)。传非空 `TranscriptionOptions`，从 `data` 取 `DetailedTranscription`。可选第三参数 `{signal,verify:true}`。按实际文件格式独立验证，断开会尝试中止传输，可能已计费。 |
| `speech(body)`、`speechStream(body)` | 整段按响应类型使用。整段和流均可通过 `speechCatalog()` 选择 PCM，返回值的 `audio` 含实际规格。流式支持 MP3 或 PCM，用 `for await (const part of audio.data)` 顺序消费，正常读完后才保存成品。无需继续时调用 `audio.cancel()` 或退出循环。 |
| `voiceDesigns()`、`createVoiceDesign(body)`、`voiceDesign(id)`、`refreshVoiceDesign(id)`、`designSpeech(id, {input})`、`deleteVoiceDesign(id)` | [文字设计音色](#文字设计音色示例)限创建空间使用。查详情和主动查厂商分开。均可在最后传 `{signal}`，无验证标记或自动轮询。 |
| `alignmentCatalog()`、`speechAligned(body)` | 按[字级时间轴](README.md#合成与字级时间轴)从 `AlignmentCatalog` 选音色与组合。传 `SpeechAlignedInput`，含 `alignment: { granularity: 'character' }`。从 `data` 取 `AlignedSpeech`，用 `Buffer.from(data.audio.base64, 'base64')` 解码，逐项核对 `data.alignment.characters` 与 `data.durationMs`。两份 `alignment` 示例各合成一次。普通方法拒绝对齐。 |
| `upload(file)`、`generate(body, options)`、`edit(body, options)` | 上传图片用 `File`，图生图按顺序传 `referenceAssetIds`。提交前持久保存请求体和 `options.idempotencyKey`。受理不明时由调用方显式同入口同键同体恢复，保留可选字段的有无。同键异体返回 409。 |
| `images()`、`output(jobId)` | 读两种用途的输出组合和验证组，按原序号查实测值与不合格原因。两种提交方法都接受 `output`，可在选项中传 `verify: true`。 |
| `job(jobId)`、`content(assetId)`、`thumb(assetId)` | 按 UUID 查询一次或读取原图、缩略图。轮询和等待期限由业务决定。成功仍查 `error` 和作品数。失败检查原因，`needs_review` 先核实厂商记录与账单。停止等待不会撤销已受理任务。 |
| `ticket(body)`、`connect(ticket.data, receive, options)` | 领票与连接分开。30 秒内传回同一客户端取得的原对象，不复制或拼 URL。同步回调 `receive(event, send)` 从 `ready` 开始，按[帧约定](realtime.md#websocket-帧约定)用 `send('start')`、`send(pcmBytes)`、`send('commit')`。按输出采样率播放 `audio.data`，遇打断清空队列。可发 `interrupt` 或 `close`。每轮 `done` 后仍可继续，连接正常结束才返回 1000。 |

## 失败与取消

按[请求追踪与重试](README.md#请求追踪与重试)解释 `CallDiagnostic`。HTTP 失败读 `GatewayError.details.diagnostic`，任务查询成功也要读响应元数据里的 `diagnostic` 和任务状态。当前 HTTP ID 取 `xRequestId`，图像任务的原 ID 来自响应头，转写任务的原 ID 来自 `data.requestId`，均可通过 `originalRequestId` 核对。二者可能不同。会话断开时 `originalRequestId` 保留已知的领票 ID，错误帧的 `requestId` 单独保留。

`chatStream`、`ticket`、`transcriptTicket`、`asrTicket` 的第二参数可传 `{ errorDetails: true }`，默认关闭。扩展只影响错误事件，遇到缺失、非法或重复的诊断时，不能推断阶段或免费重试。实时连接收到 `ready` 后，若错误帧又声称 `not_sent`，SDK 会报告协议错误并保留领票 ID。运行上面的 `invalid` 示例即可在不调用厂商的情况下看到 `validation`、`not_sent` 和两个 false。只记录请求 ID 和固定分类，保管好任务凭据。

- `GatewayError.kind` 为 `invalid` 时检查本地参数、票据对象和地址。`http` 表示收到失败状态，含流首段前错误和握手拒绝，按[状态表](README.md#错误处理)排查。`details` 只保留实际获得的 `status`、`code`、`message`、`requestId`、`retryable` 和响应头 `xRequestId` 等字段。
- `transport` 表示未获得有效响应或连接异常，`protocol` 表示响应类型、解析、帧或回调异常。`stream` 表示收到响应后读取失败，丢弃不完整数据。`cancelled` 表示信号取消或到期，或主动取消流后继续读取。取消前可能已经受理，按[计量口径](../specs/billing.md#token-用量)核对。
- `realtime` 表示收到了会话错误事件，保留事件的诊断字段和关闭码 `closeCode`。握手 403、升级后 1011 与正常 1000 分开处理。握手成功仍需等 `ready`。停用或撤销导致的强制断连会报告 `CANCELLED` 和关闭码 1011，不能据此推断已收到完整终稿。不要记录转写任务凭据、票据、子协议、完整异常详情、正文、音频或厂商凭据。不会自动重连或重放录音。

## 尚未开放

图像定位仅支持视觉估算，未开放专业检测、分割和遮罩编辑。音频时间轴支持同次合成和指定型号的文件转写，未开放既有音频独立对齐或录音复刻音色。项目可单独设置用途默认项、月次数和并发，未开放金额预算扣减。后续以[现行能力](../specs/gateway.md#外部项目接入)和实际目录为准。

## 文字设计音色示例

先按[同版本准备步骤](#取得相同版本)复制示例。两份脚本均支持以下全部动作。共享模式示范的每一步只执行一次，按结果决定是否执行下一步。隔离时[传项目令牌](#可选项目令牌)，每一步均使用同一项目。

1. 运行 `node examples/direct.ts $base designs`。`voiceDesigns()` 返回目标和本地记录，`targets` 为空时先检查本空间的合成用途。确认要把脚本内虚构的成人音色描述和试听短句交给百炼北京保存。创建免费并计一次受理，另行合成按量计费。
2. 用 PowerShell 执行 `$id = [guid]::NewGuid().ToString()`，保存 `$id`。运行 `node examples/sdk.ts $base design-create $id`。`createVoiceDesign({id,prompt,previewText})` 返回 `data.design` 和仅本次可取的 `data.preview`。使用 `Buffer.from(data.preview.base64, 'base64')` 取得 WAV。示例只显示字节数。
3. 运行 `node examples/direct.ts $base design-get $id`。`voiceDesign(id)` 只查本地。创建遇到 `409`、超时、断开或预览损坏时也用这一步核对原 ID。查看 `originalRequestId`、`diagnostic` 和本次 `xRequestId`，不要自动重建。
4. 运行 `node examples/sdk.ts $base design-refresh $id`，`refreshVoiceDesign(id)` 向原目标主动查一次。只有 `ready` 且 `available` 为真时才执行下一步。审核中可稍后手动刷新，审核未通过或结果不明时不合成。
5. 如需试听，运行 `node examples/direct.ts $base design-speech $id`。`designSpeech(id, {input})` 返回整段 WAV 的 `data` 和 `audio` 规格。此调用可能计费。脚本不写入音频文件。
6. 如需删除，先核对 ID。运行 `node examples/sdk.ts $base design-delete $id` 会通过 `deleteVoiceDesign(id)` **永久停用本地音色**并尝试删除原厂商资源。核对 `data.status` 与 `data.remoteDeletion`，按[两侧结果](README.md#停用和删除)处理。可再次执行第 3 步确认本地记录。

单独验证失败处理可执行 `node examples/sdk.ts $base design-get ([guid]::NewGuid().ToString())`。查询从未创建的随机 ID 预期得到 `404` 和本次请求 ID，不触发外呼。

## 长录音示例

以下两行任选其一。使用已获准外发的 MP3 或 WAV，最多 24,000,000 字节。每次运行会生成新凭据和一次计费意图。示例先查可用性，提交一次基础转写，然后每半秒用原凭据读状态，打印原请求 ID、终态和文字长度或错误码。末尾加 `cancel` 可显式测试取消，厂商仍可能处理和计费。

```powershell
node examples/direct.ts http://127.0.0.1:8787 transcription-job speech.wav
node examples/sdk.ts http://127.0.0.1:8787 transcription-job speech.wav
```

示例只在运行期间持有凭据。接入时请在上传前安全保管凭据，丢应答后调用 `getTranscription`，不要再次 POST。SDK 不自动轮询或重试。终态保留十分钟，重启即失效，查不到不代表没有计费。详情见[查询和取消](README.md#查询和取消)。

## 文件转写示例

准备一份获准发送的非敏感录音。两条命令各发一次，任选其一。示例先查增强目录。有分段能力时请求 SRT，分人型号同时请求说话人，其余可用型号用自动语言。示例只输出请求 ID、识别结论、分段数与字幕长度。正文见 `data.text`，时间和标签见 `data.segments`，字幕见 `data.subtitle`。请按[型号限制与退役时间](README.md#增强文件转写)核对服务可用性。

```powershell
node examples/direct.ts $base transcribe speech.wav
node examples/sdk.ts $base transcribe speech.wav
```

## 文本流

在仓库根目录或按上文复制的独立目录运行。每个动作任选一种方式，每行先查 `conversation` 目录，匹配到可用的 `chat_stream` 后提交一次可能计费的纯文本请求。看控制台的请求 ID、逐段正文和终态。截断示例请求最多 64 个输出 Token。厂商可能先耗尽推理额度、提前结束，兼容中转也可能忽略上限。只有 `length` 表示截断。若收到 `stop`，无需反复付费重试。取消示例在首段后主动退出，若上游已结束，按已结束的结果计量。

```powershell
$base = 'http://127.0.0.1:8787'
node examples/direct.ts $base text-stream
node examples/sdk.ts $base text-stream
node examples/direct.ts $base text-length
node examples/sdk.ts $base text-length
node examples/direct.ts $base text-cancel
node examples/sdk.ts $base text-cancel
```

`chat(body)` 只收整段，`stream` 省略或为 `false`。`chatStream(body, { signal, verify })` 自行设置 `stream: true`，不要在 body 里传开关。输入和迭代结果类型分别是 `ChatStreamInput` 和 `ChatStreamEvent`。可在首次读取前调用返回对象的 `cancel()`，也可以退出循环。等待响应头时用 `signal` 取消。按[文本流契约](README.md#文本流)处理未完成和计量。

```ts
const res = await api.chatStream({ messages: [{ role: 'user', content: '写两句春天的诗' }] }, { signal });
console.log(res.xRequestId);
for await (const event of res.data) {
  if (event.type === 'delta') process.stdout.write(event.text);
  else console.log(event.finish_reason, event.usage);
}
```

首段前错误为 `GatewayError('http')`，流中错误或缺终态为 `stream`，非法事件为 `protocol`，主动取消后读取为 `cancelled`。错误终态的 `details` 保留 `requestId`、响应头 `xRequestId` 和 `usage`。只记录排错所需的 ID 和分类，不记录完整正文。

## 工具调用

在网关项目根目录或按上文复制的目录运行，下面两行任选一行。只用合成样本，先查 `conversation()` 的 `chat_tools`，再提交最多三次可能计费的请求。两种示例均不执行外部操作。默认不写验证样本。

```powershell
$base = 'http://127.0.0.1:8787'
node examples/sdk.ts $base tools
node examples/direct.ts $base tools
```

1. 第一轮要求调用。模型可能只发一个调用或不附正文。示例拒绝第一项，其余返回固定测试值 42，按逆序回填。示例在结果中附上非敏感的样本名 `slot`，便于模型辨认。实际关联仍以 `tool_call_id` 为准。控制台只显示每项的处理状态，省略参数和回填内容。
2. 第二轮带完整历史追问 B，指定 `read_sample`。核对新调用使用新 ID。
3. 最后一轮带齐本组结果，选择 `none`。检查 `stop` 后的总结是否区分拒绝和已返回的值。实测中转曾把乱序回传的拒绝项说反。业务状态以调用方记录为准。每轮都有独立请求 ID 和已知用量。若中转不支持、超时或输出非法，按 ID 核对，避免重复提交。实测中转在要求只调用、不带说明时曾因正文标记缺少或格式无效返回 `502 FORMAT`，不要把这样的失败视为可执行调用。

`chatTools(body, { signal, verify })` 使用 `ChatToolsInput` 和 `ChatToolsResult`，另导出 `ToolDefinition`、`ToolChoice`、`ToolCall`。先看 `choice.finish_reason`，为 `tool_calls` 时按 [HTTP 规则](README.md#工具调用)处理 `choice.message.tool_calls`，此时正文可能为 `null` 或空字符串。工具字段传给 `chat` 或 `chatStream`、缺少工具清单或混入图片、流、JSON 格式时，SDK 在发送前报 `invalid`。网关负责完整历史和参数终验。实际接入时，调用方应按业务权限单独批准每一项，仅回传允许发给当前默认目标的数据。

## 双图追问

先确认允许把这两张非敏感样图的原文件和文字发给已配置的厂商。下面两行任选一行，每行先查[图文能力](README.md#多轮图文)，上传两份原图，再发两次可能计费的对话。控制台打印两轮回答。若要交换图片顺序，调换文件参数再执行一次。SDK 使用 `multimodal()`、`upload(file)` 和 `chat({ messages })`。需要更新验证时，在对应的 chat 调用选项里显式加 `verify: true`。

```powershell
node examples/direct.ts $base vision red.png blue.png
node examples/sdk.ts $base vision red.png blue.png
```

## 结构化输出

每组任选一种接入方式。每行先查询对应操作的 `limits.responseFormats`，再发一次可能计费的对话，打印原始 JSON 字符串。请只上传允许发送给已配置厂商的非敏感图片。

```powershell
$base = 'http://127.0.0.1:8787'
# 文本提取，检查 city 和 count 的含义。json_object 只保证对象。
node examples/direct.ts $base json
node examples/sdk.ts $base json

# 双图比较，按顺序上传两份图片，检查 images 数组中两项的 color 和 difference。
node examples/direct.ts $base compare red.png blue.png
node examples/sdk.ts $base compare red.png blue.png
```

SDK 的 `chat({ messages, response_format })` 沿用相同响应类型，另导出 `ResponseFormat`、`ObjectSchema`、`OutputSchema`。用 `JSON.parse(data.choices[0].message.content)` 解析成功正文。查 `purposes()` 时用 `structured` 或 `vision` 和格式一起筛选。子集、限制、失败分类和已受理用量见 [HTTP 契约](README.md#结构化输出)。

## 图像输出报告

下面两条命令共用同一幂等键和请求体。第一条实际提交文生图并验证，第二条恢复同一任务。它们均查询目录、报告并读取合格原图到内存。首次运行前确认对应默认项可用。脚本按固定条件提交，目录变化也不会改写原请求。停止等待不取消任务。

```powershell
$key = [guid]::NewGuid().ToString()
node examples/direct.ts http://127.0.0.1:8787 output $key
node examples/sdk.ts http://127.0.0.1:8787 output $key
```

另取**新键**，两条命令末尾均加同一参考素材 UUID，可改为图生图并核对尺寸。生产调用保留键、请求体和返回的任务号。已有任务号时直接用 `gateway.output(jobId, { signal })`。看[组合与报告含义](README.md#输出条件和报告)，勿因缺图自动重提。

## 定位示例

用同一空间的 `upload` 返回值或任务的合格结果 ID。以下命令各会向文本默认项发送一次请求。末尾可选目标名称，省略时找主体。成功时打印等比显示到 400 像素宽的框和中心点，未检出时打印「未检出」。错误按请求 ID 查记录，不自动重试。

```powershell
node examples/direct.ts $base detect $assetId 红色方块
node examples/sdk.ts $base detect $assetId 红色方块
```

## 实时对话转录示例

先读[费用说明](README.md#实时语音)和[分轮事件](realtime.md#分轮转录)。只用允许发给百炼的非敏感语音，准备 0.1 至 60 秒的 16 kHz 单声道 PCM16LE 文件，无 WAV 头。任选一条命令。每条命令都会建立一次对话，提交录音后打断，再把同一文件作为下一轮主动提交，可能产生两轮费用。示例仅打印轮号、方向、处理方式、文字长度和音频字节数。失败时按错误码与请求 ID 核对，不自动重试。

```powershell
node examples/direct.ts $base captions ./sample.pcm both
node examples/sdk.ts $base captions ./sample.pcm both
```

末尾换成 `input` 或 `output` 可单看本人或模型。调用 `gateway.transcriptCatalog()` 查可用方向，`gateway.transcriptTicket({ transcription: 'both' }, { verify: true })` 仅在需要验证时传 verify，把返回的 data 原样交给同一客户端的 `connectTranscript(data, (event, send) => { ... }, { signal })`。回调收到 ready 才可 send，收到 done 后发送 close，正常关闭返回 1000。失败从 GatewayError.details 读取 code、requestId 和 closeCode。基础的 `ticket` 和 `connect` 保留原行为，两类方法不能混用。

## 独立实时识别示例

先核对[目标、费用和停止限制](realtime.md#独立实时识别)。示例发送同一段有权外发的 16 kHz 单声道裸 PCM16LE 两次，首次提交即打断，第二次等待终稿，可能两次计费。样本长 0.1 至 30 秒。示例仅输出事件和文字长度。

```powershell
node examples/direct.ts http://127.0.0.1:8787 asr sample.pcm
node examples/sdk.ts http://127.0.0.1:8787 asr sample.pcm
```

同版本 SDK 用 `asrCatalog()` 查询，`asrTicket({ mode: 'manual' }, { verify: true })` 可显式验证。用同一实例的 `connectAsr(ticket.data, (event, send) => { ... })` 接收字幕，发送控制名或 PCM 字节。等待正常关闭后再读取验证。不要把独立识别票交给对话方法。
