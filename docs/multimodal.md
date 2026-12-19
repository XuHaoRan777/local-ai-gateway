# codexu-ai-gateway · 取景 AI 工作台与项目接入

一个连接可以挂载不同用途的模型。每个模型选择一个协议、一个稳定别名、一个上游模型 ID。四类能力分别设置默认模型。新增模型或轮换密钥后立即生效。上游 ID、音色列表和域名以账号控制台为准。预设只是请求规则，首次安装不会创建示例模型、密钥或历史。

## 接入厂商

在设置的「连接」中新建，先选厂商预设，检查自动填入的服务地址和认证方式，输入 API Key。进入「模型」新建模型，选择连接和协议，核对路径、上游 ID、默认参数和音色。校验预览不发请求。「试用」进入对应工作台，可自行输入内容再调用。图像的「测试」会在确认后直接发起一次真实生图。

| 连接 | 图像 | 文本 | 合成 | 实时语音 |
| --- | --- | --- | --- | --- |
| OpenAI | Images 生成和编辑 | Responses、Chat Completions | OpenAI Speech | OpenAI Realtime |
| Google Gemini | Nano Banana | Gemini Text | Gemini TTS | Gemini Live |
| 阿里云百炼 | Qwen Image | 兼容 Chat Completions | Qwen TTS | Qwen Omni Realtime |
| 火山方舟 | Seedream | 豆包等兼容 Chat Completions 的模型 | — | — |
| DeepSeek | — | Chat Completions | — | — |
| 智谱 GLM | — | Chat Completions | — | — |
| MiniMax 中国站 | — | — | T2A | — |
| Anthropic | — | Messages | — | — |

「—」表示当前没有专用预设。自定义中转仍可指定完整 URL、认证头和受支持协议。连接地址统一填写 HTTPS，实时协议由服务端切换为 WSS。实时协议使用标准认证，不支持自定义握手头。连接与路径只拼接一次，如果填写了完整 URL，路径留空。一个地址挂多个协议时建议填写根域名。

- [OpenAI 文本](https://developers.openai.com/api/docs/guides/text)、[语音合成](https://developers.openai.com/api/docs/guides/text-to-speech)、[实时会话](https://developers.openai.com/api/docs/guides/realtime-conversations)。Speech 使用独立的 /v1/audio/speech 协议，限仍提供该接口的服务及模型。Realtime 采用 GA 事件，不能把实时模型 ID 直接用于 Speech。
- [Gemini 图像](https://ai.google.dev/gemini-api/docs/image-generation)、[文本](https://ai.google.dev/gemini-api/docs/text-generation)、[合成](https://ai.google.dev/gemini-api/docs/speech-generation)、[Live WebSocket](https://ai.google.dev/gemini-api/docs/live-api/get-started-websocket)。前三者使用 generateContent，Live 使用 BidiGenerateContent。认证选 x-goog-api-key，服务端对 Live 单独处理握手。Nano Banana 是图像系列，模型 ID 例如 gemini-2.5-flash-image 或 gemini-3.1-flash-image。不同版本尺寸选项有差异，第一次建议自动比例、自动分辨率。Gemini 模型 ID 直接填名称，省略 models/ 前缀。
- 百炼的北京通用域名仅用于兼容现有模型。新业务空间和部分实时模型需要把连接域名改为控制台的专属域名，如 https://你的业务空间ID.cn-beijing.maas.aliyuncs.com 。注意 API Key 所属地域。[文本](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope)、[图像](https://help.aliyun.com/zh/model-studio/qwen-image-api)、[参考图](https://help.aliyun.com/zh/model-studio/qwen-image-edit-api)、[Qwen TTS](https://help.aliyun.com/zh/model-studio/qwen-tts-api)、[Omni 实时](https://help.aliyun.com/zh/model-studio/omni-realtime-websocket-access)。Qwen Image 预设面向同步接口，可传 1–3 张参考图。Qwen TTS 取回临时地址对应的音频，下载只走 HTTPS，不向下载域名携带认证头。
- [火山方舟](https://console.volcengine.com/ark/region%3Acn-beijing/docs/base-url-and-authentication) 使用北京数据面，按实际服务填写模型或推理接入点 ID。[Seedream](https://console.volcengine.com/ark/region%3Acn-beijing/docs/image-generation-api) 预设支持内联参考图。另有 [DeepSeek](https://api-docs.deepseek.com/guides/multi_round_chat/)、[智谱](https://docs.bigmodel.cn/cn/guide/start/quick-start) 和 [MiniMax T2A](https://platform.minimaxi.com/document/T2A%20V2) 的独立路径。MiniMax 预设使用 Bearer 和非流式十六进制 MP3，未覆盖要求额外 GroupId 的旧接口。

## 使用与隐私

图像任务和图库继续持久化。文本会话、音频预览和实时语音不进入项目数据库或图片卷。浏览器刷新即清空，下载后请自行保管。点击文本回复的「转为提示词」或「转语音」只填入编辑区，随后手动提交。转为图像提示词后按图像草稿方式保存在浏览器。所有实际请求都会将相应输入提交到自己配置的厂商。本地不保存录音并不能保证厂商不留存数据。

文本页使用独立的系统指令，API 只传入调用方的消息。设置中的图像助手系统提示词只对图像页辅助操作生效。多轮会话逐次发送全部上下文，长对话应定期新建会话。

语音合成支持一次性输入 1–4000 个字符。实际长度受厂商限制。页面可调整模型允许的音色，设置中音色列表第一项为默认。OpenAI Speech、MiniMax 另支持 0.5–2 倍语速。回复为 MP3 或 WAV，Gemini 裸 PCM 在后端加上 WAV 头。

实时语音分为连接和发言两步。连接时已建立厂商会话，可能开始计费。点击「开始说话」才请求麦克风权限并开始传输。点击「结束发言」释放麦克风并接收流式回复。按轮次连续对话，手动分句，不提供自动抢话或全双工回声消除保证。断开、页面隐藏或切换模块会关闭连接。连接最多 10 分钟，闲置约 90 秒断开。单次发言 0.1–60 秒。建议佩戴耳机。

## 项目 API

在「设置 → 项目接入」签发或编辑项目令牌，分别授予 image、text、speech、realtime。**旧令牌升级后仍仅有 image 权限。** 不同能力共享连接的并发预算，实时会话期间占用一个名额。请设置与账号用量匹配的并发上限。不要把项目令牌交给浏览器或写入版本库。

| 地址 | 返回 |
| --- | --- |
| GET /v1/models | catalog 是当前令牌可用的全能力目录，models 仍是原图像模型列表 |
| POST /v1/chat/completions | 非流式文本，返回 choices[0].message.content 与已知用量。当前不支持 SSE、工具调用或项目侧多模态消息 |
| POST /v1/audio/speech | 二进制 MP3 或 WAV，以 Content-Type 为准 |
| POST /v1/realtime/sessions | 30 秒一次性票据、相对路径和音频格式。取得票据不会连接厂商 |
| WS /v1/realtime | 使用上面票据建立双向音频会话 |
| POST /v1/images/generations | 保留原图像异步任务接口 |

三个新增 POST 直接处理请求，不复用图像任务队列，不会自动重试。网络结果不明时请核实账单后再调用。只有图像任务接口支持 Idempotency-Key。HTTP 错误沿用 code、message、requestId、retryable。

### Node 24 调用示例

[完整客户端](../apps/web/public/gateway.ts) 支持全部新增能力。示例中的 token 来自项目后端的安全存储，模型别名需替换为自己的配置。下面每次生成和连接均可能计费。

```ts
import { gateway } from './apps/web/public/gateway.ts'
import { writeFile } from 'node:fs/promises'

const ai = gateway(token)
console.log(await ai.models())
const text = await ai.text('my-text', '写一段 30 字以内的中文开场白')
const audio = await ai.speech('my-speech', text)
await writeFile(audio.mime === 'audio/wav' ? 'voice.wav' : 'voice.mp3', audio.bytes)
```

### WebSocket 帧约定

项目后端先带 Bearer 令牌 POST 到 /v1/realtime/sessions，正文形如 `{"model":"my-live"}`，可以附加模型允许的 voice。用返回的 path 在网关同主机建立 WebSocket，子协议依次提供 `gateway.v1`、`ticket.<票据>`。不把长期令牌或厂商密钥放入 URL。不要记录票据或握手子协议。

1. 等待 `{"type":"ready","inputRate":16000,"outputRate":24000}`。以实际返回为准。OpenAI 预设输入 24 kHz，Gemini 和千问输入 16 kHz。
2. 发送 JSON 文本帧 `{"type":"start"}`，持续发送二进制帧。每帧为不带 WAV 头的 PCM16 小端单声道，推荐每 40 毫秒一帧，单帧不超过 1 秒。
3. 发送 `{"type":"commit"}`。按顺序播放返回的二进制 PCM 帧，输出 24 kHz。文本帧 transcript 的 data 为增量转录。收到 done 或 interrupted 后才开始下一轮。遇到 error 读取 message，关闭连接。
4. 使用完毕主动关闭。每次重连需重新申请票据。已连接的会话每 3 秒复核权限和模型配置，令牌撤销或权限缩减时结束会话。

接口细节见 [OpenAPI](../apps/web/public/openapi.json)，独立样例的实际测试见 [tests/integration/modalities.ts](../tests/integration/modalities.ts)。

## 复验结果

多模态权限由迁移 002 增加，迁移 003 加入用量与费用。参见 [网关部署说明](../deploy/deploy.md)。测试栈依旧使用本地 mock，启动前先按 [原验收步骤](acceptance.md) 构建，执行 pnpm integration 和 pnpm browser 会同时验证图像和多模态。

支持范围见上表。测试项包含 Chat Completions 的区域路径、Responses、Messages、Gemini 文本、千问和 Seedream 参考图、四种音频返回形式、三种实时协议两轮对话、票据防重放、权限收回、Chrome 模拟麦克风、播放及下载、手机视口与图像链路回归。未对真实厂商发出调用，未测试物理麦克风、实际音质、真实费用、厂商时延、真实区域可用性或账号限制。
