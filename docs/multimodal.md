# codexu-ai-gateway · 取景 AI 工作台与本机 API

在侧栏「设置」下分别管理图像、文本、语音合成和实时语音。每类可设一个默认模型。上游 ID、音色列表和域名以自己的厂商控制台为准。首次安装不会创建示例模型、密钥或历史。

## 接入厂商

1. 生图从「设置 → 图像 → 新增图像模型」进入，使用基础配置和 HTTP 模板，或[粘贴旧版配置](templates.md#在一个窗口配置生图)。对话和语音选择对应的二级菜单后点新增，先选协议再填完整接口地址、上游模型 ID 和 API Key。密钥只填原值，认证按协议自动处理。
2. 需要固定工作台模型别名时，在首次保存前展开「高级设置」填写稳定别名，留空按上游 ID 自动生成。已有别名不能修改。这里也能调整超时、并发和清除密钥。在模型表格中可直接启停、设为默认、试用、编辑、复制和删除，复制只带非敏感配置，副本默认停用。
3. 「校验并预览」在本机组装样例。保存后点「试用」进入对应工作台，输入内容再调用。「测试生图」会在确认后提交真实请求，可能产生费用。
4. 编辑已有模型时，API Key 留空沿用原值。旧免认证模型留空仍保持免认证，启用认证需重填密钥。更换站点或移出旧版基础路径后仍可沿用原密钥。跨站时页面会显示新站点，请核对域名，下一次调用会把原密钥发往该站点。过去共用密钥的模型可直接使用，编辑其中一个时会为它单独保存配置，其他模型保持原样。模型有未完成的图像任务时需等任务结束再修改。

| 厂商 | 图像 | 文本 | 合成 | 实时语音 |
| --- | --- | --- | --- | --- |
| OpenAI | Images 生成和编辑 | Responses、Chat Completions | OpenAI Speech | OpenAI Realtime |
| Google Gemini | Nano Banana | Gemini Text | Gemini TTS | Gemini Live |
| 阿里云百炼 | Qwen Image | 兼容 Chat Completions | Qwen TTS | Qwen Omni Realtime |
| 火山方舟 | Seedream | 豆包等兼容 Chat Completions 的模型 | — | — |
| DeepSeek | — | Chat Completions | — | — |
| 智谱 GLM | — | Chat Completions | — | — |
| MiniMax 中国站 | — | — | T2A | — |
| Anthropic | — | Messages | — | — |

「—」表示当前没有专用预设。自定义中转仍可指定完整 URL、认证头和受支持协议。地址包含完整 HTTPS 路径，实时协议由服务端切换为 WSS。实时语音使用标准认证，不支持自定义握手头。

- [OpenAI 文本](https://developers.openai.com/api/docs/guides/text)、[语音合成](https://developers.openai.com/api/docs/guides/text-to-speech)、[实时会话](https://developers.openai.com/api/docs/guides/realtime-conversations)。Speech 使用独立的 /v1/audio/speech 协议，限仍提供该接口的服务及模型。Realtime 采用 GA 事件，不能把实时模型 ID 直接用于 Speech。
- [Gemini 图像](https://ai.google.dev/gemini-api/docs/image-generation)、[文本](https://ai.google.dev/gemini-api/docs/text-generation)、[合成](https://ai.google.dev/gemini-api/docs/speech-generation)、[Live WebSocket](https://ai.google.dev/gemini-api/docs/live-api/get-started-websocket)。前三者使用 generateContent，Live 使用 BidiGenerateContent。认证选 x-goog-api-key，服务端对 Live 单独处理握手。Nano Banana 是图像系列，模型 ID 例如 gemini-2.5-flash-image 或 gemini-3.1-flash-image。不同版本尺寸选项有差异，第一次建议自动比例、自动分辨率。Gemini 模型 ID 直接填名称，省略 models/ 前缀。
- 百炼的北京通用域名仅用于兼容现有模型。新业务空间和部分实时模型需要把请求地址中的域名改为控制台的专属域名，如 https://你的业务空间ID.cn-beijing.maas.aliyuncs.com 。注意 API Key 所属地域。[文本](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope)、[图像](https://help.aliyun.com/zh/model-studio/qwen-image-api)、[参考图](https://help.aliyun.com/zh/model-studio/qwen-image-edit-api)、[Qwen TTS](https://help.aliyun.com/zh/model-studio/qwen-tts-api)、[Omni 实时](https://help.aliyun.com/zh/model-studio/omni-realtime-websocket-access)。Qwen Image 预设面向同步接口，可传 1–3 张参考图。Qwen TTS 取回临时地址对应的音频，下载只走 HTTPS，不向下载域名携带认证头。
- **百炼语音合成**在「设置 → 语音合成」选择「Qwen TTS」，粘贴业务空间域名或完整地址，选择或输入上游模型 ID。页面保留工作空间域名，按型号切换接口路径。展开「默认音色」直接选中文名，工作台合成时可临时切换。「校验并预览」只组装本地请求，不验证厂商账号权限。
  - `qwen-audio-3.1-tts-plus`、`qwen-audio-3.1-tts-flash` 和 3.0 对应型号使用 [Qwen-Audio-TTS 接口](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api)。3.1 Plus 可选龙安灵心、许南川、龙安欢、龙安风悦。3.1 Flash 在新加坡工作空间隐藏北京限定音色。参见[系统音色列表](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list)。
  - `qwen3-tts-flash` 等已识别的旧版型号使用 [Qwen-TTS 接口](https://help.aliyun.com/zh/model-studio/qwen-tts-api)和[对应音色](https://help.aliyun.com/zh/model-studio/qwen-tts-voice-list)。已保存的自定义音色跟随原型号。切换型号时检查默认音色。未识别的已有中转配置保留地址和已存音色。
- **百炼实时语音**在「设置 → 实时语音」选择「Qwen Omni Realtime」，粘贴工作空间域名、HTTPS 地址或 WSS 地址，选择上游模型 ID 和中文默认音色。连接时自动使用 `/api-ws/v1/realtime`，以模型栏为准生成一次 `model` 参数。工作台可在连接前临时换音色，已连接时需先断开。
  - [Omni 实时对话](https://help.aliyun.com/zh/model-studio/omni-realtime-websocket-access)的 3.8 Flash 要用工作空间专属域名，页面会提示替换百炼通用域名。3.5 Plus、Flash 和它们的 2026-03-15 快照可继续使用原域名。3.8 和 3.5 默认「甜甜」，3 代 Flash 的 2025-09-15 快照默认「芊悦」。
  - 音色按[官方 Omni 音色表](https://help.aliyun.com/zh/model-studio/omni-voice-list)匹配。3.8 实时对话的「龙安灵心」与 3.1 Plus 合成版使用不同 ID。已有自定义音色随原型号保留。实时合成和同声传译模型不在此对话列表中。
- **千问音色管理**适用于语音合成和实时语音。工作台与本机 API 共用[随版本更新的本地音色表](../packages/contracts/qwen-audio.ts)。不会自动查询厂商账号或写回原配置。脚本从 `GET /v1/models` 返回的 `catalog[].voices` 取完整 ID，省略 `voice` 时用第一项。音色名可包含空格，例如 `Ono Anna` 是一个 ID。能否实际使用还受业务空间地域、模型权限和厂商下线安排影响。
- [火山方舟](https://console.volcengine.com/ark/region%3Acn-beijing/docs/base-url-and-authentication) 使用北京数据面，按实际服务填写模型或推理接入点 ID。[Seedream](https://console.volcengine.com/ark/region%3Acn-beijing/docs/image-generation-api) 预设支持内联参考图。另有 [DeepSeek](https://api-docs.deepseek.com/guides/multi_round_chat/)、[智谱](https://docs.bigmodel.cn/cn/guide/start/quick-start) 和 [MiniMax T2A](https://platform.minimaxi.com/document/T2A%20V2) 的独立路径。MiniMax 预设使用 Bearer 和非流式十六进制 MP3，未覆盖要求额外 GroupId 的旧接口。

## 使用与隐私

「历史 → 图像」保留图像任务与作品，其他历史仅显示工作台的调用时间、模型、状态和用量。文本会话、音频预览和实时语音不进入项目数据库或图片卷。浏览器刷新即清空，下载后请自行保管。文本回复可直接复制。所有实际请求都会将相应输入提交到自己配置的厂商。本地不保存录音并不能保证厂商不留存数据。

文本页使用独立的系统指令，API 只传入调用方的消息。设置中的图像助手系统提示词只对图像页辅助操作生效。多轮会话逐次发送全部上下文，长对话应定期新建会话。

语音合成支持一次性输入 1–4000 个字符。实际长度受厂商限制。页面可调整模型允许的音色。Qwen TTS 通过中文下拉框指定默认音色，其他协议沿用音色列表第一项。OpenAI Speech、MiniMax 另支持 0.5–2 倍语速。回复为 MP3 或 WAV，Gemini 裸 PCM 在后端加上 WAV 头。

实时语音分为连接和发言两步。连接时已建立厂商会话，可能开始计费。点击「开始说话」才请求麦克风权限并开始传输。点击「结束发言」释放麦克风并接收流式回复。按轮次连续对话，手动分句，不提供自动抢话或全双工回声消除保证。断开、页面隐藏或切换模块会关闭连接。连接最多 10 分钟，闲置约 90 秒断开。单次发言 0.1–60 秒。建议佩戴耳机。

## 本机 API

同一台电脑上的脚本或后端可直接调用 `/v1`，无需令牌。四类请求都使用工作台设置的对应默认模型，请求体不接受 `model`。没有启用的默认模型时返回 422，不会切换到其他模型。不同端口的网页请通过自己的后端调用。新模型独立计并发，旧版共用配置的模型在分开保存前仍共享并发名额。实时会话期间占用一个名额。请设置与账号用量匹配的并发上限。不要把厂商密钥交给浏览器或写入版本库。

| 地址 | 返回 |
| --- | --- |
| GET /v1/models | catalog 只含各类已启用的默认配置，models 提供默认图像模型的参数范围 |
| POST /v1/chat/completions | 非流式文本，返回 choices[0].message.content 与已知用量。当前不支持 SSE、工具调用或项目侧多模态消息 |
| POST /v1/audio/speech | 二进制 MP3 或 WAV，以 Content-Type 为准 |
| POST /v1/realtime/sessions | 30 秒一次性票据、相对路径和音频格式。取得票据不会连接厂商 |
| WS /v1/realtime | 使用上面票据建立双向音频会话 |
| POST /v1/images/generations | 保留原图像异步任务接口 |

三个新增 POST 直接处理请求，不复用图像任务队列，不会自动重试。网络结果不明时请核实账单后再调用。只有图像任务接口支持 Idempotency-Key。HTTP 错误沿用 code、message、requestId、retryable。

### Node 24 调用示例

参照[本机调用指南](integration/README.md)完成只读自检、生图、对话和语音。SDK 默认入口为 `createGateway()`。

### WebSocket 帧约定

本机后端先 POST 到 /v1/realtime/sessions，正文为 `{}`，可附加默认模型支持的 `voice`。用返回的 path 在网关同主机建立 WebSocket，子协议依次提供 `gateway.v1`、`ticket.<票据>`。不把票据或厂商密钥放入 URL。不要记录票据或握手子协议。

1. 等待 `{"type":"ready","inputRate":16000,"outputRate":24000}`。以实际返回为准。OpenAI 预设输入 24 kHz，Gemini 和千问输入 16 kHz。
2. 发送 JSON 文本帧 `{"type":"start"}`，持续发送二进制帧。每帧为不带 WAV 头的 PCM16 小端单声道，推荐每 40 毫秒一帧，单帧不超过 1 秒。
3. 发送 `{"type":"commit"}`。按顺序播放返回的二进制 PCM 帧，输出采样率以 ready 的 outputRate 为准。文本帧 transcript 的 data 为增量转录。收到 done 或 interrupted 后才开始下一轮。遇到 error 读取 message 和可选 code，随后关闭连接。
4. 使用完毕发送 `{"type":"close"}` 或主动关闭套接字。每次重连需重新申请票据。已连接的会话每 3 秒复核模型配置，模型删除、停用或配置变化时结束会话。

接口细节见 [OpenAPI](../apps/web/public/openapi.json)，独立样例的实际测试见 [tests/integration/modalities.ts](../tests/integration/modalities.ts)。

## 复验结果

调用用量见 [Token 统计](billing.md)。参见 [网关部署说明](../deploy/deploy.md)。按[验收步骤](acceptance.md#复验)运行 `python scripts/gate.py qa`，会在本地模拟环境中同时验证图像、文本和语音。

支持范围见上表。测试项包含 Chat Completions 的区域路径、Responses、Messages、Gemini 文本、千问和 Seedream 参考图、四种音频返回形式、三种实时协议两轮对话、票据防重放、移除模型后断连、Chrome 模拟麦克风、播放及下载、手机视口与图像链路回归。未对真实厂商发出调用，未测试物理麦克风、实际音质、真实费用、厂商时延、真实区域可用性或账号限制。
