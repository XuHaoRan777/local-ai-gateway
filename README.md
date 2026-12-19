# codexu-ai-gateway · 取景本地 AI 网关

工作台包含图像、文本、语音合成和实时语音四类模型调用。使用本机现有的 PostgreSQL，网关独立打包。模型均在页面配置，按用途独立选择默认模型。

**[价格、调用日志与项目预算](docs/billing.md)** · **[厂商预设、实时语音帧协议与接入示例](docs/multimodal.md)** · [统一 TypeScript 客户端](apps/web/public/gateway.ts)

- 图像支持 OpenAI、Gemini Nano Banana、千问图像、豆包 Seedream 和通用 HTTP 模板。
- 文本支持独立多轮请求，按需将回复转为图像提示词或朗读文本。
- 合成语音可试听和下载。实时语音按轮发言，通过 WebSocket 实时收发 PCM，浏览器隐藏页面或离开语音模块会结束会话。
- 旧项目令牌默认保留图像权限。访问新模块前到「设置 → 项目接入」勾选相应权限。

在 Windows 的 Docker Desktop（Linux 容器）中运行。应用同源提供 React 工作台、NestJS / Fastify 管理接口与项目 API。PostgreSQL 保存配置、任务和资产索引，图片在本机 Docker 命名卷内。模型推理由用户选择的商业服务完成。无需配置 AI 环境变量。

## 启动和日常使用

详见 [部署、更新、备份与恢复](deploy/deploy.md)。单一服务 `gateway` 同时提供工作台和 API。本机使用 Docker Desktop 和已有的 PostgreSQL 18。镜像只需打包一次，Compose 不会启动数据库。

1. 使用已创建的专用库 `codexu_ai_gateway`。首次启动时，登录账号需要能在该库的 `public` 模式中建表。
2. 将 [环境变量模板](deploy/.env.example) 复制为唯一的 `deploy/.env`。按本机默认配置，只需填 `PGUSER` 和 `PGPASSWORD`。厂商、模型、API Key 和价格仍在工作台配置。
3. 从项目根目录执行下列命令。已有最新本机镜像时可跳过打包。

```powershell
Set-Location F:\project\codexu-ai-gateway
.\deploy\package.ps1 gateway
Set-Location deploy
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --wait
docker compose -f docker-compose.yml -f docker-compose.local.yml ps
curl.exe --noproxy "*" http://127.0.0.1:8787/health
```

打开 [取景工作台](http://127.0.0.1:8787/)。首次安装没有模型、作品和访问令牌。端口可在 `deploy/.env` 里更改。仅在可信的个人电脑上使用。工作台依靠本机端口及同源检查，本机原生进程可以构造管理请求。不要将管理页面反向代理到公网。

### 工作台

1. 在「设置 → 连接」选择厂商预设，填显示名称、地址、认证类型和密钥。建议使用根地址，例如 OpenAI 的 https://api.openai.com 配 Bearer，Gemini 的 https://generativelanguage.googleapis.com 配 x-goog-api-key，Anthropic 的 https://api.anthropic.com 配 x-api-key。中转商按其文档填写。仅使用可信域名。编辑密钥留空保留，替换则重新输入，清除时先取消启用。连接仍有未完成任务时暂时不能修改。
2. 在「模型」选择连接和协议，输入厂商实际提供的模型 ID。显示名称和别名可自动填充，建议固定一个对项目有意义的 ASCII 别名。别名在编辑时锁定。按需添加所需能力，文本模型也可用作图像助手。视觉能力需按实际模型开启。不同模型可能只接受部分尺寸和张数，请在高级配置中收窄选项。
3. 「校验并预览」用示例参数在本地组装请求。连接列表「测连通」会对服务地址发送无凭据 HEAD，HTTP 401、404、405 等也能说明对端可达。「测试」会在确认后用固定文本真实调用，可能扣费。生图测试结果可在图像页任务记录查看。密钥不会显示在列表、预览或客户端示例里。
4. 在图像页拖入、粘贴或选择图片，点击参考图可排序、替换或删除。Ctrl / Cmd + Enter 提交。使用助手时只会发送明确选择的图，临时识图文件仅在本次请求使用。获取建议会调用辅助服务，采用建议后仍需主动生成。画布双击可以在原图和适应间切换，放大后拖动查看。点作品详情可复用和删除。图库可按模型或提示词筛选已加载作品，底部加载更多。草稿保存在当前浏览器 localStorage，正式任务及结果由服务恢复。
5. 在「用量 → 模型价格」录入人民币单价，在「项目预算」为个人工作台和各项目设置月上限。价格和上限默认留空。未定价的调用不计为免费。有预算的项目会拦截未定价模型。厂商实际扣款受计价规则和真实用量影响，建议同时设置厂商侧限额。项目可用 `GET /v1/usage` 读取自己的本月余额。
6. 「任务记录」能按状态过滤。待核实表示上游可能已经计费，先按模型、时间向供应商查单。服务不会自动重提。部分成功的任务保留已下载作品并提示缺少的数量。

停止和重启请使用 [本机运行命令](deploy/deploy.md#本机运行)。不要删除保存主密钥和图片的卷。

## 外部项目

在「设置 → 项目接入」签发独立的 Bearer 令牌，明文只显示一次。每个令牌就是一个项目。停用后可再启用，撤销会永久失去该令牌对旧资产的访问能力。令牌只保存在调用方后端。工作台只展示个人图像任务，项目任务通过 API 获取。GET /v1/models 同时提供全能力 catalog 和原图像 models。文本与合成语音直接返回结果，实时会话通过一次性票据连接，三者不写入图库。

[OpenAPI 3.1](http://127.0.0.1:8787/openapi.json) · [PowerShell 客户端](apps/web/public/client.ps1) · [TypeScript 客户端](apps/web/public/client.ts)

```powershell
# 示例按提示安全输入项目令牌。替换为已启用的真实别名。提交会调用厂商。
.\apps\web\public\client.ps1 -Model 'my-image-model' -Prompt '山间的晨雾'
# 编辑时追加 -Image 'C:\images\input.png'
```

脚本列出可用模型、按需上传、提交、轮询并按真实 MIME 保存到当前目录。仅查看模型时可以执行下面的只读命令。

```powershell
$projectToken = Read-Host 'Project token' -AsSecureString
$headers = @{ Authorization = 'Bearer ' + [Net.NetworkCredential]::new('', $projectToken).Password }
Invoke-RestMethod 'http://127.0.0.1:8787/v1/models' -Headers $headers
```

项目 API 使用 `/v1` 前缀。模型列表中的比例和分辨率为提交值，省略时取默认。上传使用 multipart 的 file 字段。创建返回 202 和 jobId。无图可省略 operation，存在 referenceAssetIds 时推断为 edit。提示词默认原样提交。

```json
{"model":"my-image-model","operation":"generate","prompt":"山间的晨雾","count":1}
```

每次逻辑提交生成唯一 Idempotency-Key 并记录请求体。若应答中断，在同一项目使用同一键和完全相同的请求体重试，保留原有资产 ID。不同请求复用同一键返回 409。主动再次生成使用新键。不要为重试重新运行整份示例脚本，它会创建新提交。失败响应包含 code、message、requestId 和 retryable。GET /v1/jobs/{jobId} 返回 params、results、elapsed（秒）、usage 和 error。轮询至 succeeded、failed 或 needs_review，再读取已有 results。POST /v1/assets 和 GET /v1/assets/{assetId}/content 使用同一项目身份。

## 开发工作流

从 [文档入口](docs/index.md) 查看项目资料，从 [工作单元索引](docs/backlog.md) 确认当前进度。开发约定见 [AGENTS.md](AGENTS.md)，单元前缀为 `AIG`。首次检出请按[开发环境说明](docs/context/dev-environment.md#环境)安装依赖并启用本仓库的 Git 钩子。

```powershell
python scripts/validate_docs.py
python scripts/gate.py --status
```

执行全量验证使用 `python scripts/gate.py`。本地测试会使用独立的模拟厂商与测试数据库，无需填写个人数据库密码或厂商密钥。

## 代码结构

| 目录 | 维护内容 |
| --- | --- |
| [apps/api/src](apps/api/src) | `main.ts` 负责启动，`app.module.ts` 注册控制器。`modules/` 按厂商连接、模型、项目、图像、文本、语音合成、实时语音、计费划分。鉴权、错误和网络访问在 `common/`，数据库连接与初始化在 `database/` |
| [apps/api/migrations](apps/api/migrations) | 按版本执行的 PostgreSQL 迁移 |
| [apps/web/src](apps/web/src) | `App.tsx` 组织页面，`features/` 按工作台功能划分。共享请求、组件、状态逻辑、导航和样式分别在 `api/`、`components/`、`hooks/`、`layouts/` 和 `styles/` |
| [apps/web/public](apps/web/public) | 浏览器录音脚本、OpenAPI 文件与可下载的客户端 |
| [packages/ai-core](packages/ai-core/src/index.ts) | 四类模型的请求构造、响应解析和实时事件转换 |
| [packages/contracts](packages/contracts) | 前后端共用的类型、参数校验、模型与厂商预设 |
| [deploy](deploy/deploy.md) | 镜像打包、Compose、唯一的环境变量模板、备份和恢复 |
| [docs](docs/index.md) | 正式规格、工作单元、操作指南和现有接入文档 |
| [scripts](scripts/workflow.conf) | 工作流配置、文档校验、提交钩子和测试入口 |
| [tests](docs/acceptance.md#复验) | `unit/` 单元测试、`integration/` 接口和客户端、`e2e/` 浏览器、`fixtures/` 模拟厂商 |

构建产物分别写入 `apps/api/dist` 和 `apps/web/dist`。测试截图与下载样本写入 `.local/reports`，可在测试结束后移除。

## 配置协议与边界

详见 [模板参考](docs/templates.md) 和 [迁移与验收](docs/acceptance.md)。独立集成时保留 `packages/ai-core` 和 `packages/contracts` 的相对位置，安装 `zod` 4，从 [统一入口](packages/ai-core/src/index.ts) 导入所需函数。核心无须 NestJS、PostgreSQL 或工作台运行环境。[脱离 Nest 的示例](examples/core.ts) 注入 HTTP、凭据和文件读取。单元测试实际调用该示例。

生产网络仅支持可解析为公网 IPv4 的 HTTPS 域名和标准端口。禁用重定向，在建立连接时绑定经过校验的地址。图片下载不携带厂商认证。上传和下载单张上限 12 MiB、3200 万像素，静态 PNG / JPEG / WebP，每次最多 8 张，参考图合计最多 24 MiB。JSON 响应最多 64 MiB。为检查图像及响应结构，当前在限额内缓冲后写入临时文件并原子改名。辅助上传最多 4 张，整个 JSON 请求需小于 24.5 MB。未被任务引用的上传文件满 7 天后定时清理，长期草稿可能需要重新选图。删除图库作品会移除相应文件，仍有持久任务引用时保留。任务审计和幂等记录仍保留在数据库。

后台使用 PostgreSQL 会话级 advisory lock 限制单执行器，原子更新任务后发请求。不得横向复制应用。连接并发为 1–6，全局在途生图任务最多 8，提交、轮询、下载、解码另有限额。提交前固定模型和连接快照。重启继续排队任务和有上游 ID 的轮询。已进入提交且结果不明的任务标为待核实。仅查询和结果下载遇到网络故障会有限重试。

## 本地卷、备份与恢复

外部 PostgreSQL 保存配置、账本、任务和资产索引。`codexu-ai-gateway_images` 保存图片，`codexu-ai-gateway_keys` 保存密钥。请同时备份网关专用库和这两个卷，见 [备份与恢复](deploy/deploy.md#备份与恢复)。
