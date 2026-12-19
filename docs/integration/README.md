# 用取景网关接入本机项目

> 使用我的 AI 网关（`F:\project\codexu-ai-gateway`）接入生图、对话、语音。

给接入方实际仓库路径。先完成后端接线和[只读自检](#只读自检)，获得授权后再运行需要模型的示例。生成、合成或连接实时会话会把相应输入发给你配置的厂商，可能产生费用。

## 准备项目后端

1. 在本机[工作台](http://127.0.0.1:8787/)的「设置 → 项目接入」签发独立令牌，按需勾选图像 `image`、文本 `text`、语音合成 `speech`、实时语音 `realtime`。明文只显示一次，由项目负责人存入后端的密钥存储。缺失时请负责人提供或重新签发，接入代码不得代取。撤销后新令牌不能访问旧项目资产。旧令牌默认只有图像权限。
2. 启用[连接与模型](../multimodal.md#接入厂商)，每类可设置一个默认模型。在「用量」核对[模型价格与项目预算](../billing.md)。厂商凭据只由网关保管。项目后端使用自己的令牌调用网关，负责用户鉴权、资源归属检查、上下文和任务记录。浏览器只和项目后端交换所需内容及音频，不能持有项目令牌、票据或厂商密钥。不要转发任意网关路径、伪造工作台请求头或放开跨域。
3. 将 [gateway.ts](../../apps/web/public/gateway.ts) 复制到 **Node.js 24 服务端**，也可在「项目接入 → 统一 TypeScript SDK」下载 [同一文件](http://127.0.0.1:8787/gateway.ts)。无需安装包、数据库或网关源码。下面的 `.mts` 文件和它放在同一目录，用 `node` 直接执行。网关默认根地址是 `http://127.0.0.1:8787`，端口改变时一起调整。不要把 `/v1` 拼进根地址。

正式集成从自己的安全存储取 `token`，一次 `createGateway({ token, baseURL, timeoutMs })` 即可复用。示例为便于单独运行，从标准输入读取一次项目令牌。可在 PowerShell 定义以下函数，令牌不会进入命令行参数或文件。

```powershell
function Invoke-ProjectExample([string]$File, [string]$Record) {
    $secureInput = Read-Host '项目令牌' -AsSecureString
    [Net.NetworkCredential]::new('', $secureInput).Password | node $File http://127.0.0.1:8787 $Record
}
Invoke-ProjectExample .\check.mts
```

## 只读自检

保存为 `check.mts`。只调用 `GET /health`、`GET /v1/models` 和 `GET /v1/usage`。不上传、不提交、不领票、不连接厂商，不增加调用或费用记录。

```ts
// check.mts
import { readFileSync } from 'node:fs';
import { createGateway, GatewayError } from './gateway.ts';

const baseURL = process.argv[2] ?? 'http://127.0.0.1:8787';
const [token] = (process.stdin.isTTY ? '' : readFileSync(0, 'utf8')).trim().split(/\r?\n/);
try {
  const health = await fetch(baseURL + '/health', {
    redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  if (!health.ok || !(await health.json() as { ok: boolean }).ok) throw new Error();
  if (!token) {
    console.log('请从工作台「设置 → 项目接入」获取项目令牌');
  } else {
    const ai = createGateway({ token, baseURL, timeoutMs: 5000 });
    const { catalog } = await ai.models();
    const u = await ai.usage();
    for (const kind of ['image', 'text', 'speech', 'realtime']) {
      const rows = catalog.filter(m => m.kind === kind);
      const defaults = rows.filter(m => m.primary);
      const selected = defaults.length === 1 ? defaults[0] : rows.length === 1 ? rows[0] : undefined;
      if (!rows.length) console.log(kind, '无可用模型，请检查授权、模型与连接是否启用');
      else if (!selected) console.log(kind, '请指定别名', rows.map(m => m.alias));
      else console.log(kind, '可选用', selected.alias);
    }
    console.log(u.month, u.currency, '上限', u.amount, '已入账', u.cost, '预占', u.held, '可用', u.available);
    if (u.amount === null) console.log('未设月上限');
    else if (Number(u.amount) === 0) console.log('预算为零，已暂停');
    else if (u.uncovered > 0) console.log('有未预占的未知费用，已定价模型需先核账');
    else if (Number(u.available) <= 0) console.log('无正余额，请核对本次预占');
  }
} catch (e) {
  process.exitCode = 1;
  if (!(e instanceof GatewayError)) console.error('服务不可达或健康检查失败，请检查地址和数据库');
  else if (e.status === 401) console.error('认证失败，请检查项目令牌是否有效且已启用');
  else console.error(e.code, e.status, e.requestId);
}
```

健康检查只说明网关和数据库可达。目录只含令牌可见且已启用的模型，空目录无法说明具体哪项配置被隐藏。用量仅含本项目上海时区当月数据，金额为十进制字符串。自检看不到本次价格和最终预占，不能保证预算准入或厂商可用。

## 选模与错误

- 每个新调用省略 `model` 时，SDK 重新读取 `catalog`，按 `kind` 选唯一 `primary`。没有默认且仅一项时用该项。零项报 `NO_MODEL`，多个无默认或默认冲突报 `MODEL_REQUIRED`，仅列同类可见别名。两者都不会提交或领票。
- 显式传入 `model` 时只用这个稳定别名。可从 `(await ai.models()).catalog` 选择。SDK 向服务端发送的请求始终带别名。别名错误、停用或用途不符时不会换模型。
- HTTP 失败捕获 `GatewayError`，读取 `status`、`code`、`message`、`requestId` 和 `retryable`。本地选模失败没有 HTTP 状态。`NETWORK` 表示连接或响应读取失败，`TIMEOUT` 表示超时，默认 120 秒。`timeoutMs` 限制 HTTP 和一键生图的总等待，不改变已连接的语音会话时限。不要记录完整请求、握手头、票据、令牌或调用正文。

| 情况 | 处理 |
| --- | --- |
| 400、413、422 | 检查参数、大小、模型用途、音色和语速能力 |
| 401、403 | 检查项目身份、能力授权和请求来源。项目令牌不能进入管理接口 |
| 402 | 零上限或余额不足为 `BUDGET_EXCEEDED`。正上限下先检查价格 `PRICE_REQUIRED`，再查未预占的未知费用 `COST_UNKNOWN`，最后检查余额。拦截不发往厂商 |
| 404、410 | 检查本项目任务或素材 ID，410 表示文件缺失 |
| 409 | 比对幂等键和原请求体，或按错误码核对模型配置变化 |
| 429、502、网络中断或超时 | 即使 `retryable` 为真也不自动重发。先核实实际结果和账单。只有生图提供幂等恢复 |

## 生图与参考图编辑

以下各段按顺序放入一个 `run.mts`，只保留需要的能力和初始化段。示例会在当前目录保存结果及恢复记录，使用项目私有目录，避免入库。真实调用获准后再运行 `Invoke-ProjectExample .\run.mts`。

```ts
// run.mts
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createGateway, GatewayError } from './gateway.ts';

const [token] = (process.stdin.isTTY ? '' : readFileSync(0, 'utf8')).trim().split(/\r?\n/);
const ai = createGateway({ token, baseURL: process.argv[2] });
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

`GET /v1/assets/{assetId}/content` 返回 PNG、JPEG 或 WebP，`/thumb` 返回 WebP。两者加 `?download=1` 会收到附件文件名。编辑可直接按顺序引用本项目已有 ID。外部参考图用 `POST /v1/assets` 的 multipart `file` 上传，201 返回 `assetId` 和 `mime`。仅静态 PNG、JPEG、WebP，单张最多 12 MiB、3200 万像素，合计最多 8 张、24 MiB，重复引用也计入。未被任务引用的上传满七天后可能清理。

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

**仅在提交结果不明且没有任务号时**，可以在同一项目执行下面独立的 `recover.mts`，参数为原记录文件，例如 `Invoke-ProjectExample .\recover.mts .\原记录.json`。同键同体返回已有任务，只占一笔预算。若上次未受理，这次会真正提交。不能重选默认、重新上传、改用任务返回的补全参数或重跑整个生成示例。同键异体返回 409。主动新建任务才换键。

```ts
// recover.mts
import { readFileSync } from 'node:fs';
import { createGateway } from './gateway.ts';
const [token] = (process.stdin.isTTY ? '' : readFileSync(0, 'utf8')).trim().split(/\r?\n/);
const ai = createGateway({ token, baseURL: process.argv[2] });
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

`POST /v1/realtime/sessions` 传 `model` 和可选 `voice`，201 返回一次性票据、路径和音频参数。领票不预占。SDK 按[帧协议](../multimodal.md#websocket-帧约定)连接同主机 `/v1/realtime`，按顺序提供 `gateway.v1`、`ticket.<票据>` 两个子协议。不把票据放入 URL，不用长期令牌替代。

选模或 HTTP 领票失败时 `connect` 的 Promise 拒绝。**返回 WebSocket 只代表创建了套接字，必须等到 `ready` 才能发言。** 无效、已用、超过 30 秒的票据握手返回 403，调用方收到连接错误和关闭事件，未必能取得 HTTP 状态。连接时预算不足会收到含预算错误码的 `error`，随后关闭。撤权或配置变化也会断开，不自动重连。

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

[OpenAPI 3.1](../../apps/web/public/openapi.json) 列出健康检查和全部项目 HTTP 请求、成功响应、限制及错误示例。除健康检查外，发送 `Authorization: Bearer <项目令牌>`。JSON 请求带 `Content-Type: application/json`，上传让客户端生成 multipart 边界。图像幂等键使用 `Idempotency-Key` 请求头，限 1–128 个无空格可打印 ASCII 字符。

原 `gateway(token, base)` 仍支持 `models()`、`usage()`、`text(model, prompt)`、`speech(model, input, voice?)` 和 `live(model, onEvent, onAudio, voice?)`。这个入口沿用原生 `fetch` 的等待策略。迁移到 `createGateway` 时，若对话或合成通常超过 120 秒，请相应设置 `timeoutMs`，避免请求已计费但客户端提前停止等待。

旧图像 [client.ts](../../apps/web/public/client.ts) 和 [client.ps1](../../apps/web/public/client.ps1) 下载路径不变。PowerShell 可用 `.\client.ps1 -Model 'my-image-model' -Prompt '山间的晨雾'`，编辑追加 `-Image 'C:\images\input.png'`，运行会提交请求。
