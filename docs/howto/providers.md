# 工作台模型配置与试用

## 接入厂商

1. 在「设置」中选择图像、文本、语音合成、实时语音或语音识别，点击新增。图像模型按[生图 HTTP 模板](image-templates.md)配置。其他类别先选协议，再填完整接口地址、上游模型 ID 和 API Key。密钥栏只填原值。
2. 如需固定工作台使用的模型别名，首次保存前在「高级设置」填写。留空会自动生成，保存后不能更改。这里也可调整超时和并发上限。请按厂商账号额度设置并发，实时会话会占用一个名额。
3. 点击「校验并预览」在本机检查样例。保存后在模型表格中启用，按需设为默认。点击「试用」进入工作台。**提交实际请求可能产生费用。** [本机 HTTP 接口](../integration/README.md)使用对应用途的默认模型，图像需要[分别设置文生图和图生图默认项](image-templates.md#设置两种默认模型)。
4. 修改已有模型时，留空 API Key 会沿用原值。跨站改址请先核对提示中的新域名，后续请求会把原密钥发往该站点。旧免认证模型要启用认证时请重填密钥。若图像任务尚未结束，等任务完成后再编辑。

表格中还可复制、停用或删除模型。复制后需为副本单独配置凭据并启用。旧版共用凭据与并发名额的处理见[密钥与保存](../specs/gateway.md#密钥与保存)。

## 厂商预设

按自己的厂商控制台核对模型 ID、域名、可用音色和地域权限。

| 厂商 | 图像 | 文本 | 合成 | 实时语音 | 识别 |
| --- | --- | --- | --- | --- | --- |
| OpenAI | Images 生成和编辑 | Responses、Chat Completions | OpenAI Speech | OpenAI Realtime | OpenAI Transcription |
| Google Gemini | Nano Banana | Gemini Text | Gemini TTS | Gemini Live | — |
| 阿里云百炼 | Qwen Image | 兼容 Chat Completions | Qwen TTS | Qwen Omni Realtime | — |
| 火山方舟 | Seedream | 豆包等兼容 Chat Completions 的模型 | — | — | — |
| DeepSeek | — | Chat Completions | — | — | — |
| 智谱 GLM | — | Chat Completions | — | — | — |
| MiniMax 中国站 | — | — | T2A | — | — |
| Anthropic | — | Messages | — | — | — |

「—」表示当前没有专用预设。自定义中转可指定完整 URL、认证头和受支持协议。请先核对[网络访问限制](../specs/gateway.md#运行边界)，内网地址、自签名证书或依赖重定向的接口可能无法使用。地址包含完整 HTTPS 路径，实时协议由服务端切换为 WSS。实时语音使用标准认证，不支持自定义握手头。

### OpenAI 和 Gemini

- [录音转写](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create) 在「设置 → 语音识别」选择 OpenAI Transcription，使用支持 multipart 文件上传和 JSON 文本响应的模型，地址以 `/v1/audio/transcriptions` 结尾。单独设置识别默认模型。选取文件只会在浏览器内预览，点击「开始识别」才会把录音发送给配置的厂商。
- [OpenAI 文本](https://developers.openai.com/api/docs/guides/text)、[语音合成](https://developers.openai.com/api/docs/guides/text-to-speech)、[实时会话](https://developers.openai.com/api/docs/guides/realtime-conversations)。Speech 使用独立的 /v1/audio/speech 协议，限仍提供该接口的服务及模型。Realtime 采用 GA 事件，不能把实时模型 ID 直接用于 Speech。
- [Gemini 图像](https://ai.google.dev/gemini-api/docs/image-generation)、[文本](https://ai.google.dev/gemini-api/docs/text-generation)、[合成](https://ai.google.dev/gemini-api/docs/speech-generation)、[Live WebSocket](https://ai.google.dev/gemini-api/docs/live-api/get-started-websocket)。前三者使用 generateContent，Live 使用 BidiGenerateContent。认证选 x-goog-api-key，服务端对 Live 单独处理握手。Nano Banana 是图像系列，模型 ID 例如 gemini-2.5-flash-image 或 gemini-3.1-flash-image。不同版本尺寸选项有差异，第一次建议自动比例、自动分辨率。Gemini 模型 ID 直接填名称，省略 models/ 前缀。

### 阿里云百炼

百炼的北京通用域名仅用于兼容现有模型。新业务空间和部分实时模型需要把请求地址中的域名改为控制台的专属域名，如 https://你的业务空间ID.cn-beijing.maas.aliyuncs.com 。注意 API Key 所属地域。[文本](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope)、[图像](https://help.aliyun.com/zh/model-studio/qwen-image-api)、[参考图](https://help.aliyun.com/zh/model-studio/qwen-image-edit-api)、[Qwen TTS](https://help.aliyun.com/zh/model-studio/qwen-tts-api)、[Omni 实时](https://help.aliyun.com/zh/model-studio/omni-realtime-websocket-access)。Qwen Image 预设面向同步接口，可传 1–3 张参考图。Qwen TTS 的整段二进制合成取回临时地址对应的音频，下载只走 HTTPS，不向下载域名携带认证头。流式合成与[同次字级对齐](../specs/conversations.md#语音合成)从 SSE 读取音频，无额外下载。

- **百炼语音合成**在「设置 → 语音合成」选择「Qwen TTS」，粘贴业务空间域名或完整地址，选择或输入上游模型 ID。页面保留工作空间域名，按型号切换接口路径。展开「默认音色」直接选中文名，工作台合成时可临时切换。「校验并预览」只组装本地请求，不验证厂商账号权限。
  - `qwen-audio-3.1-tts-plus`、`qwen-audio-3.1-tts-flash` 和 3.0 对应型号使用 [Qwen-Audio-TTS 接口](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api)。3.1 Plus 可选龙安灵心、许南川、龙安欢、龙安风悦。3.1 Flash 在新加坡工作空间隐藏北京限定音色。参见[系统音色列表](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list)。
  - `qwen3-tts-flash` 等已识别的旧版型号使用 [Qwen-TTS 接口](https://help.aliyun.com/zh/model-studio/qwen-tts-api)和[对应音色](https://help.aliyun.com/zh/model-studio/qwen-tts-voice-list)。已保存的自定义音色跟随原型号。切换型号时检查默认音色。未识别的已有中转配置保留地址和已存音色。
- **百炼实时语音**在「设置 → 实时语音」选择「Qwen Omni Realtime」，粘贴工作空间域名、HTTPS 地址或 WSS 地址，选择上游模型 ID 和中文默认音色。[连接路径与参数](../specs/conversations.md#实时语音)由网关按型号生成。工作台可在连接前临时换音色，已连接时需先断开。
  - [Omni 实时对话](https://help.aliyun.com/zh/model-studio/omni-realtime-websocket-access)的 3.8 Flash 要用工作空间专属域名，页面会提示替换百炼通用域名。3.5 Plus、Flash 和它们的 2026-03-15 快照可继续使用原域名。3.8 和 3.5 默认「甜甜」，3 代 Flash 的 2025-09-15 快照默认「芊悦」。
  - 音色按[官方 Omni 音色表](https://help.aliyun.com/zh/model-studio/omni-voice-list)匹配。3.8 实时对话的「龙安灵心」与 3.1 Plus 合成版使用不同 ID。已有自定义音色随原型号保留。实时合成和同声传译模型不在此对话列表中。
- **千问音色管理**适用于语音合成和实时语音。工作台与本机 API 共用[随版本更新的本地音色表](../../packages/contracts/qwen-audio.ts)。不会自动查询厂商账号或写回原配置。脚本从[默认配置](../integration/README.md#默认配置)的 `catalog[].voices` 取完整 ID。音色名可包含空格，例如 `Ono Anna` 是一个 ID。能否实际使用还受业务空间地域、模型权限和厂商下线安排影响。

### 其他厂商

[火山方舟](https://console.volcengine.com/ark/region%3Acn-beijing/docs/base-url-and-authentication) 使用北京数据面，按实际服务填写模型或推理接入点 ID。[Seedream](https://console.volcengine.com/ark/region%3Acn-beijing/docs/image-generation-api) 预设支持内联参考图。另有 [DeepSeek](https://api-docs.deepseek.com/guides/multi_round_chat/)、[智谱](https://docs.bigmodel.cn/cn/guide/start/quick-start) 和 [MiniMax T2A](https://platform.minimaxi.com/document/T2A%20V2) 的独立路径。MiniMax 预设使用 Bearer 和非流式十六进制 MP3，未覆盖要求额外 GroupId 的旧接口。

## 试用与隐私

- 在**文本**页设置系统指令。图像提示词助手有独立的指令，本机 API 只使用调用方提交的消息。多轮对话会逐次发送上下文，长对话可新建会话。需要保留回复时先复制。
- 试用**语音合成**时，选择音色，输入要朗读的文本，试听后下载。OpenAI Speech 和 MiniMax 可调整语速。输入长度、语速范围和输出格式见[语音合成规格](../specs/conversations.md#语音合成)，具体型号可能有更严的限制。
- 试用**实时语音**时建议佩戴耳机。连接厂商后可能开始计费。点「开始说话」授权麦克风，点「结束发言」释放麦克风并等待回复。逐轮发言，不支持自动抢话。请勿依赖全双工回声消除。断开、切换模块或隐藏页面都会结束会话。脚本接入见[实时语音 WebSocket](../integration/realtime.md)。

刷新前请保存所需的文本和音频。[图像历史](../specs/images.md#创作与图库)保留作品，[文本与语音历史](../specs/conversations.md#工作台历史)只供查阅调用记录。实际请求的输入会发给所选厂商，厂商侧的数据保留方式需另行核对。
