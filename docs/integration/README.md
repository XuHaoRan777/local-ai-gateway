# 用取景网关接入本机项目

> 使用我的 AI 网关（`F:\project\codexu-ai-gateway`）接入生图、对话、语音。

给接入方实际仓库路径。先完成后端接线和[只读自检](#只读自检)，获得授权后再运行需要模型的示例。生成、合成或连接实时会话会把相应输入发给你配置的厂商，可能产生费用。

## 准备项目后端

1. 在本机[工作台](http://127.0.0.1:8787/)的「设置」下选择图像、文本、语音合成或实时语音，[配置并启用对应模型](../multimodal.md#接入厂商)。每类可设一个默认模型。厂商密钥只由网关保管。
2. 在同一台电脑的后端或脚本里直接请求 `http://127.0.0.1:8787/v1`，不发送 `Authorization`。旧调用方需移除此请求头，否则会收到 403。所有调用方共享本机 API 空间，可以通过 ID 访问同一批任务和素材。工作台作品和旧项目数据保持隔离。每个新图像请求都应生成随机幂等键。
3. 浏览器保留同源限制。其他端口的网页通过自己的后端调用，后端自行检查用户和资源归属。不要转发任意路径、伪造工作台请求头、开放跨域或对外转发网关端口。能访问端口的本机进程都可使用已启用的模型。请在厂商侧限制额度。
4. 将 [gateway.ts](../../apps/web/public/gateway.ts) 复制到 **Node.js 24 服务端**，也可[从本机下载](http://127.0.0.1:8787/gateway.ts)。无需安装包、数据库或网关源码。下列 `.mts` 文件和它放在同一目录，用 `node` 直接执行。

默认调用 `createGateway()`。端口改变时使用 `createGateway({ baseURL, timeoutMs })`，根地址不含 `/v1`。运行自检可用 `node .\check.mts`。

## 只读自检

保存为 `check.mts`。只调用 `GET /health`、`GET /v1/models` 和 `GET /v1/usage`。不上传、不提交、不领票、不连接厂商，不增加调用记录。

```ts
// check.mts
import { createGateway, GatewayError } from './gateway.ts';

const baseURL = process.argv[2] ?? 'http://127.0.0.1:8787';
try {
  const health = await fetch(baseURL + '/health', {
    redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  if (!health.ok || !(await health.json() as { ok: boolean }).ok) throw new Error();
  const ai = createGateway({ baseURL, timeoutMs: 5000 });
  const { catalog } = await ai.models();
  const u = await ai.usage();
  for (const kind of ['image', 'text', 'speech', 'realtime']) {
    const rows = catalog.filter(m => m.kind === kind);
    const defaults = rows.filter(m => m.primary);
    const selected = defaults.length === 1 ? defaults[0] : rows.length === 1 ? rows[0] : undefined;
    if (!rows.length) console.log(kind, '无可用模型，请检查模型是否已启用');
    else if (!selected) console.log(kind, '请指定别名', rows.map(m => m.alias));
    else console.log(kind, '可选用', selected.alias);
  }
  console.log(u.month, '总 Token', u.tokens ?? '未上报', '输入', u.inputTokens ?? '未上报',
    '输出', u.outputTokens ?? '未上报', '有总量的调用', u.reported, '/', u.calls);
} catch (e) {
  process.exitCode = 1;
  if (!(e instanceof GatewayError)) console.error('服务不可达或健康检查失败，请检查地址和数据库');
  else if (e.status === 403) console.error('请确认启用了本机部署且请求来源正确');
  else console.error(e.code, e.status, e.requestId);
}
```

健康检查只说明网关和数据库可达。目录列出所有已启用且连接可用的模型。用量仅含本机 API 北京时间当月数据。Token 汇总使用十进制整数字符串，未上报为 `null`。自检无法确认厂商是否可用。旧版 `usage()` 的金额字段已移除，请更新本地 SDK 和读取代码，详见[升级说明](../billing.md#升级说明)。

## 选模与错误

- 每个新调用省略 `model` 时，SDK 重新读取 `catalog`，按 `kind` 选唯一 `primary`。没有默认且仅一项时用该项。零项报 `NO_MODEL`，多个无默认或默认冲突报 `MODEL_REQUIRED`，仅列同类可见别名。两者都不会提交或领票。
- 显式传入 `model` 时只用这个稳定别名。可从 `(await ai.models()).catalog` 选择。SDK 向服务端发送的请求始终带别名。别名错误、停用或用途不符时不会换模型。
- HTTP 失败捕获 `GatewayError`，读取 `status`、`code`、`message`、`requestId` 和 `retryable`。本地选模失败没有 HTTP 状态。`NETWORK` 表示连接或响应读取失败，`TIMEOUT` 表示超时，默认 120 秒。`timeoutMs` 限制 HTTP 和一键生图的总等待，不改变已连接的语音会话时限。不要记录完整请求、握手头、票据或调用正文。

| 情况 | 处理 |
| --- | --- |
| 400、413、422 | 检查参数、大小、模型用途、音色和语速能力 |
| 403 | 检查本机部署、请求来源和多余的 Authorization 请求头 |
| 404、410 | 检查本机 API 任务或素材 ID，410 表示文件缺失 |
| 409 | 比对幂等键和原请求体，或按错误码核对模型配置变化 |
| 429、502、网络中断或超时 | 即使 `retryable` 为真也不自动重发。先核实实际结果和账单。只有生图提供幂等恢复 |

## 生图与参考图编辑

以下各段按顺序放入一个 `run.mts`，只保留需要的能力和初始化段。示例会在当前目录保存结果及恢复记录，使用项目私有目录，避免入库。真实调用获准后再运行 `node .\run.mts`。

```ts
// run.mts
import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createGateway, GatewayError } from './gateway.ts';

const ai = createGateway({ baseURL: process.argv[2] });
async function save(name: string, file: { mime: string; bytes: Uint8Array }) {
  const ext = file.mime === 'audio/mpeg' ? 'mp3' : file.mime.split('/')[1];
  await writeFile(name + '.' + ext, file.bytes, { flag: 'wx' });
}
```

`POST /v1/images/generations` 最小正文为 `{"model":"illustrator","prompt":"山间的晨雾"}`，202 返回 `jobId`。`generate` 将提交与 `GET /v1/jobs/{jobId}` 合并。`queued`、`submitting`、`running` 时只查进度，三个终态都返回任务。`succeeded` 仍可能缺图，检查 `error` 和所有 `results`。`failed` 和 `needs_review` 先核对原因，后者可能已计费。

```ts
// run.mts
const job = await ai.images.generate({ prompt: '山间的晨雾' });
console.log(job.jobId, job.status, job.error);
for (const id of job.results) {
  const original = await ai.images.download(id);
  await save(id, original);
  await save(id + '-thumb', await ai.images.download(id, { thumbnail: true }));
}
```

`GET /v1/assets/{assetId}/content` 返回 PNG、JPEG 或 WebP，`/thumb` 返回 WebP。两者加 `?download=1` 会收到附件文件名。编辑可直接按顺序引用本机 API 已有 ID。外部参考图用 `POST /v1/assets` 的 multipart `file` 上传，201 返回 `assetId` 和 `mime`。仅静态 PNG、JPEG、WebP，单张最多 12 MiB、3200 万像素，合计最多 8 张、24 MiB，重复引用也计入。未被任务引用的上传满七天后可能清理。

下面用刚才下载的图演示上传。检查 `models` 中同别名的 `maxReferences`、`min`、`max`、`aspectRatio` 和 `resolution`。选项使用列表里的标签，省略时用模型默认值。示例先固定原别名、素材顺序、请求体和键，落盘后再提交。

```ts
// run.mts
if (job.status === 'succeeded' && job.results.length) {
  const model = job.params.model;
  const cap = (await ai.models()).models.find(m => m.alias === model);
  if (!cap?.maxReferences) throw new Error('请显式选择支持编辑的图像模型');
  const ref = await ai.images.download(job.results[0]);
  const { assetId } = await ai.images.upload(new Blob([ref.bytes], { type: ref.mime }));
  const input = {
    model, prompt: '保留构图，改为黄昏', referenceAssetIds: [assetId],
    aspectRatio: cap.aspectRatio[0], resolution: cap.resolution[0], count: cap.min,
  };
  const idempotencyKey = randomUUID();
  const record = idempotencyKey + '.json';
  await writeFile(record, JSON.stringify({ input, idempotencyKey }), { flag: 'wx', mode: 0o600 });
  console.log('恢复记录', record);
  try {
    const { jobId } = await ai.images.submit(input, { idempotencyKey });
    console.log('编辑任务', jobId, (await ai.images.getJob(jobId)).status);
  } catch (e) {
    if (!(e instanceof GatewayError)) throw e;
    console.error(e.code, e.requestId, e.jobId);
    process.exitCode = 1;
  }
}
```

### 中断后恢复

已有任务号时用 `ai.images.getJob(jobId)` 继续查，轮询中断时从 `GatewayError.jobId` 取。`generate` 和 `submit` 都可传 `{ idempotencyKey }`，未传时 SDK 自动生成。若提交响应丢失，错误会带 `model` 和 `idempotencyKey`。要防进程退出，请像编辑示例一样在提交前持久保存显式别名、完整请求体和键。

**仅在提交结果不明且没有任务号时**，可以在同一项目执行下面独立的 `recover.mts`，参数为原记录文件，例如 `node .\recover.mts http://127.0.0.1:8787 .\原记录.json`。同键同体返回已有任务，只记一次调用。若上次未受理，这次会真正提交。不能重选默认、重新上传、改用任务返回的补全参数或重跑整个生成示例。同键异体返回 409。主动新建任务才换键。

```ts
// recover.mts
import { readFileSync } from 'node:fs';
import { createGateway } from './gateway.ts';
const ai = createGateway({ baseURL: process.argv[2] });
const { input, idempotencyKey } = JSON.parse(readFileSync(process.argv[3], 'utf8'));
if (!input?.model || !idempotencyKey) throw new Error('原请求记录不完整');
const { jobId } = await ai.images.submit(input, { idempotencyKey });
console.log('恢复任务', jobId, (await ai.images.getJob(jobId)).status);
```

## 多轮对话与语音合成

`POST /v1/chat/completions` 传 `model` 和 `messages`，至少一条用户消息。上下文由项目维护，限 1 至 64 条，每条最多 48000 字符，合计最多 96000。系统消息只能在首位，最后一条必须来自用户。可传 `temperature`（0–2）、`max_tokens`（1–16384）、`stream: false`。200 返回 `choices` 和已知的 `usage`，缺失计量不能当零。SDK 的 `text` 取首条回复。

```ts
// run.mts
const first = await ai.chat.send({ messages: [{ role: 'user', content: '描写清晨' }] });
const next = await ai.chat.send({
  model: first.model,
  messages: [
    { role: 'system', content: '用简短中文回答' },
    { role: 'user', content: '描写清晨' },
    first.choices[0].message,
    { role: 'user', content: '浓缩成一句话' },
  ],
  temperature: 0.5, max_tokens: 128,
});
console.log('已知总用量', next.usage.total_tokens ?? '未知');
```

`POST /v1/audio/speech` 传 `model`、非空 `input`（最多 4000 字符），200 直接返回 MP3 或 WAV。`voice` 省略时用 `catalog` 对应模型的 `voices[0]`，只有 `speed` 为真才可传 0.5–2 倍语速。不要把音频当 JSON。

```ts
// run.mts
const speech = await ai.speech.create({ input: '早上好' });
await save('voice-' + randomUUID(), speech);
```

## 实时语音

`POST /v1/realtime/sessions` 传 `model` 和可选 `voice`，201 返回一次性票据、路径和音频参数。从 `GET /v1/models` 的 `catalog` 取对应实时模型的 `voices`，省略 `voice` 时使用首项。按原样传入 ID，保留大小写和空格，例如千问实时音色「清欢」传 `Liora Mira`。仅领取票据不计入调用次数。SDK 按[帧协议](../multimodal.md#websocket-帧约定)连接同主机 `/v1/realtime`，按顺序提供 `gateway.v1`、`ticket.<票据>` 两个子协议。不把票据放入 URL。

选模或 HTTP 领票失败时 `connect` 的 Promise 拒绝。**返回 WebSocket 只代表创建了套接字，必须等到 `ready` 才能发言。** 无效、已用、超过 30 秒的票据握手返回 403，调用方收到连接错误和关闭事件，未必能取得 HTTP 状态。撤权或配置变化也会断开，不自动重连。

以下示例发送两段半秒静音演示时序。真实使用时替换成按 `inputRate` 采集的单声道 PCM16 小端字节，无 WAV 头，每帧非空、偶数字节且最多一秒，每轮 0.1–60 秒。按 `outputRate` 顺序播放返回的同格式数据。实际厂商可能不回答静音。`interrupted` 时停止当前播放，`done` 或 `interrupted` 后才可开始下一轮。

```ts
// run.mts
let turns = 0, bytes = 0, transcript = '', inputRate = 0, outputRate = 0;
await ai.realtime.connect({
  onAudio(pcm) {
    bytes += pcm.byteLength; // 交给采样率为 outputRate 的播放器
  },
  onEvent(event, socket) {
    if (event.type === 'error') {
      console.error('实时会话失败', event.code, event.message);
      process.exitCode = 1;
      return;
    }
    if (event.type === 'close') {
      console.log('已关闭', turns, '轮', bytes, '字节', outputRate, 'Hz');
      return;
    }
    if (event.type === 'transcript') {
      transcript += event.data;
      return;
    }
    if (event.type === 'ready') {
      inputRate = event.inputRate;
      outputRate = event.outputRate;
    } else {
      console.log(event.type, '转录字符数', transcript.length);
      transcript = '';
      if (event.type === 'interrupted' || ++turns === 2) {
        socket.close();
        return;
      }
    }
    socket.send(JSON.stringify({ type: 'start' }));
    socket.send(new Uint8Array(inputRate));
    socket.send(JSON.stringify({ type: 'commit' }));
  },
});
```

## 原始 HTTP 与旧客户端

[OpenAPI 3.1](../../apps/web/public/openapi.json) 列出健康检查和全部本机 API 的 HTTP 请求、成功响应、限制及错误示例。JSON 请求带 `Content-Type: application/json`，上传让客户端生成 multipart 边界。图像幂等键使用 `Idempotency-Key` 请求头，限 1–128 个无空格可打印 ASCII 字符。

简写入口 `gateway(base)` 支持 `models()`、`usage()`、`text(model, prompt)`、`speech(model, input, voice?)` 和 `live(model, onEvent, onAudio, voice?)`。这个入口沿用原生 `fetch` 的等待策略。迁移到 `createGateway` 时，若对话或合成通常超过 120 秒，请相应设置 `timeoutMs`，避免请求已计费但客户端提前停止等待。

旧图像 [client.ts](../../apps/web/public/client.ts) 和 [client.ps1](../../apps/web/public/client.ps1) 下载路径不变。PowerShell 可用 `.\client.ps1 -Model 'my-image-model' -Prompt '山间的晨雾'`，编辑追加 `-Image 'C:\images\input.png'`，运行会提交请求。
