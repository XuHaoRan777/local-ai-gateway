# <img src="apps/web/public/gateway.svg" width="36" alt=""> Local AI Gateway

**在工作台配好模型和密钥，让同一台电脑上的脚本和应用共用一个 API。**

你可以在浏览器里对话、生图、试听音色，也可以让脚本直接调用 `http://127.0.0.1:8787`。例如，同一个对话接口可以把纯文本发给日常对话模型，把带图消息发给视觉模型。换模型时，在工作台改默认项即可。

[快速开始](#快速开始) · [第一次调用](#第一次调用) · [HTTP 接口](docs/integration/README.md) · [TypeScript SDK](docs/integration/sdk.md) · [部署与备份](deploy/deploy.md)

| 工作台 · 筛选音色、试听和下载音频 | 用量 · 核对调用、资源消耗和耗时 |
| --- | --- |
| ![语音合成工作台按普通话、沉稳和 WAV 筛选音色，并展示试听播放器](docs/assets/voice-preview.png) | ![用量概览展示 Token、请求状态、图片数量、音频时长与平均耗时](docs/assets/billing-overview.png) |

*截图来自隔离测试环境，包含模拟调用和故意触发的失败用例。*

> [!IMPORTANT]
> **网关在本机运行，模型推理由外部厂商完成。** 请求内容会发给所选厂商，可能产生费用。仅在可信的个人电脑上使用。能访问本机端口的程序也能发起调用和构造管理请求，请勿将端口转发到局域网或公网。

## 能做什么

| 任务 | 工作台与本机 API | 接入示例 |
| --- | --- | --- |
| 图像创作 | 分别指定文生图和图生图模型，上传参考图，按任务取回结果。工作台可复用历史参数 | [文生图](docs/integration/README.md#文生图) · [图生图](docs/integration/README.md#图生图) · [任务恢复](docs/integration/README.md#查询任务) |
| 文本与图文理解 | 工作台支持多轮对话和提示词助手。API 还支持图文输入、文本流、严格 JSON 和工具调用 | [多轮图文](docs/integration/README.md#多轮图文) · [结构化输出](docs/integration/README.md#结构化输出) · [工具调用](docs/integration/README.md#工具调用) |
| 语音合成 | 按型号选择音色和参数，试听、下载整段音频。支持的模型还可用文字设计音色 | [合成语音](docs/integration/README.md#语音合成) · [设计音色](docs/integration/README.md#文字设计音色) |
| 实时对话 | 通过麦克风与模型交谈，手动或自动断句，打断回复后继续说话 | [领票](docs/integration/README.md#实时语音) · [WebSocket 协议](docs/integration/realtime.md) |
| 录音转写 | 提交一个 MP3 或 WAV 文件，同步取回全文，无需配置实时对话模型 | [文件转写](docs/integration/README.md#语音识别) |

内置 OpenAI、Google Gemini、阿里云百炼、火山方舟等[厂商预设](docs/howto/providers.md#厂商预设)，生图还可使用[自定义 HTTP 模板](docs/howto/image-templates.md)。具体能力取决于协议、型号和账号权限。

## 快速开始

准备 Windows、PowerShell、Docker Desktop（Linux 容器模式）和 **PostgreSQL 18**。Compose 只启动网关，数据库需自行准备。以下命令从仓库根目录执行。

### 1. 准备数据库

首次安装使用一个空的专用数据库，确保登录账号能在 `public` 下建表和读写。按[数据库连接说明](deploy/deploy.md#准备连接)准备账号，再复制配置模板。已有配置会保留。

```powershell
if (-not (Test-Path -LiteralPath .\deploy\.env)) {
    Copy-Item -LiteralPath .\deploy\.env.example -Destination .\deploy\.env
}
```

在 `deploy/.env` 核对 `PGHOST`、`PGPORT`、`PGDATABASE`，填写 `PGUSER` 和 `PGPASSWORD`。从容器连接 Windows 宿主机时使用 `host.docker.internal` 和数据库对宿主机开放的端口。厂商 API Key 稍后在工作台填写。

### 2. 启动网关

下面使用宿主机转发连接数据库。旧版 Compose 项目请先按[旧部署改名](deploy/deploy.md#旧部署改名)处理图片卷和主密钥卷。使用[数据库容器直连](deploy/deploy.md#本机数据库直连)时，还需检查新专网并加载第三份 Compose 文件。

```powershell
.\deploy\package.ps1 gateway
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.local.yml up -d --wait
curl.exe --noproxy "*" http://127.0.0.1:8787/health
```

返回 `{"ok":true}` 表示网关和数据库已连通。健康检查不会调用模型。打开 [Local AI Gateway 工作台](http://127.0.0.1:8787/) 即可使用。若修改过 `STUDIO_PORT`，下文地址也要换成实际端口。

### 3. 配置第一个模型

1. 进入「设置 → 文本」，新增一个文本模型。按[厂商接入指南](docs/howto/providers.md#接入厂商)选择协议，填写完整接口地址、上游模型 ID 和 API Key。
2. 点击「校验并预览」，保存后启用，再设为默认。点击「试用」可在工作台手动发一条消息。
3. 只有特定任务需要不同模型时，再展开「用途默认项」。例如让识图使用视觉模型，普通对话仍用原模型。

工作台可以手选模型。本机 API 按用途选模，未配置、停用或组合不支持时会返回错误，不会自动改投其他厂商。

想先试生图？在「设置 → 图像」[分别设置文生图和图生图默认项](docs/howto/image-templates.md#设置两种默认模型)。回到[图像工作台](docs/specs/images.md#创作与图库)，输入提示词，按需拖入参考图，再点击「创建生图任务」。之后可以在「历史 → 图像」下载原图或复用参数。

## 第一次调用

先用 PowerShell 看看每个用途会选哪个模型。这一步只读本机配置，无需打开工作台，也不会产生推理费用。

```powershell
$base = 'http://127.0.0.1:8787'
(Invoke-RestMethod "$base/v1/models?view=purposes").purposes |
    Format-Table purpose, status, alias, reason
```

找到 `chat` 行。`callable` 表示本机检查通过，`alias` 是选中的模型。若显示 `unconfigured`，请先设置默认文本模型。

**下面会发起一次真实的文本请求，可能计费。** 在同一个 PowerShell 窗口运行。请求里省略 `model`，不要附带 `Authorization`、`X-Studio-Session` 或厂商密钥。

```powershell
$body = '{"messages":[{"role":"user","content":"用一句话描写清晨"}]}'
$request = @{
    Method      = 'Post'
    Uri         = "$base/v1/chat/completions"
    ContentType = 'application/json; charset=utf-8'
    Body        = [Text.Encoding]::UTF8.GetBytes($body)
}
$reply = Invoke-RestMethod @request
$reply.choices[0].message.content
```

其他端口的网页通过自己的后端调用。Node.js 24 可直接参考 [HTTP 与 WebSocket 示例](examples/direct.ts)，也可使用与网关同一提交的 [TypeScript SDK](docs/integration/sdk.md) 和 [SDK 示例](examples/sdk.ts)。完整请求与响应见 [OpenAPI](apps/web/public/openapi.json)。

## 用量、隐私与恢复

- **谁能看到什么？** 本机应用共用 API 的素材、任务、幂等键、设计音色和用量。工作台的作品和历史独立。「用量」汇总两个入口，`/v1/usage` 只返回 API 当月汇总。
- **哪些内容会留下？** 图像任务保存提示词、参数和作品。文本与语音的调用历史保留模型、状态、耗时和用量，不保存对话正文、朗读文本、录音或转写全文。需要留存的文本和音频请及时保存。厂商侧的留存规则另行核对。
- **出错后能重试吗？** 用 `requestId` 在「用量 → 调用日志」查询。生图任务显示「待核实」时，上游可能已受理，先核对原任务和厂商账单。脚本为新任务生成唯一的 `Idempotency-Key`，恢复时沿用原键和原请求体。详见[错误处理与重试](docs/integration/README.md#请求追踪与重试)。
- **怎样控制费用？** [用量概览](docs/howto/usage.md)可按用途、厂商和模型分组。未上报的 Token 显示为「—」。实际费用以厂商账单为准，金额上限请在厂商侧设置。
- **怎样备份？** 一起备份 PostgreSQL 专用库、图片卷和主密钥卷。新部署的卷名为 `local-ai-gateway_images` 和 `local-ai-gateway_keys`。请保留改名前的旧卷。详见[备份与恢复](deploy/deploy.md#备份与恢复)。

## 开发与验证

[React 工作台](apps/web/src)与 [NestJS / Fastify 服务](apps/api/src)同源部署。厂商请求组装和响应解析在 [ai-core](packages/ai-core/src)，参数校验与共享类型在 [contracts](packages/contracts)。只需复用协议转换时，可参考[独立调用核心示例](examples/core.ts)。

按[开发环境说明](docs/context/dev-environment.md#环境)准备 Node.js 24、pnpm、Python 和 Chrome。完整回归使用隔离的数据库和模拟厂商，无需个人模型密钥。

```powershell
git config --local core.hooksPath scripts/hooks
pnpm install --frozen-lockfile
python scripts/validate_docs.py
python scripts/gate.py
```

[文档索引](docs/index.md) · [回归与复验](docs/howto/verification.md) · [现行规格](docs/specs/README.md) · [开发进度](docs/backlog.md) · [贡献约定](AGENTS.md)
