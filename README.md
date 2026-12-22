# codexu-ai-gateway · 取景本地 AI 网关

工作台包含图像、文本、语音合成、实时语音和语音识别五类模型调用。使用本机现有的 PostgreSQL，网关独立打包。模型均在页面配置，按用途独立选择默认模型。

**[本机 HTTP 接口与请求示例](docs/integration/README.md)** · **[实时语音 WebSocket](docs/integration/realtime.md)** · **[Node.js 24 TypeScript SDK](docs/integration/sdk.md)** · **[接入厂商](docs/howto/providers.md)** · **[Token 用量与调用日志](docs/howto/usage.md)**

- 图像支持 OpenAI、Gemini Nano Banana、千问图像、豆包 Seedream 和通用 HTTP 模板。
- 文本支持多轮对话，可以复制回复。
- 合成语音可试听和下载，支持流式输出的模型可边合成边播。实时语音通过 WebSocket 收发 PCM，默认按轮发言，可选自动断句和打断。隐藏页面或离开实时语音工作台会结束会话。语音识别可上传 MP3 或 WAV 转写文字。
- 本机后端和脚本直接调用 `/v1`，只使用每类已启用的默认配置，工作台可手选同类任一已启用模型。默认共享 API 空间，也可[按项目隔离并单独解锁工作台](deploy/deploy.md#项目隔离与工作台解锁)，工作台作品和历史独立。

在 Windows 的 Docker Desktop（Linux 容器）中运行。应用同源提供 React 工作台、NestJS / Fastify 管理接口与本机 API。PostgreSQL 保存配置、任务和资产索引，图片在本机 Docker 命名卷内。模型推理由用户选择的商业服务完成。无需配置 AI 环境变量。

## 启动和日常使用

详见 [部署、更新、备份与恢复](deploy/deploy.md)。单一服务 `gateway` 同时提供工作台和 API。本机使用 Docker Desktop 和已有的 PostgreSQL 18。镜像只需打包一次，Compose 不会启动数据库。

1. 使用已创建的专用库 `codexu_ai_gateway`。首次启动时，登录账号需要能在该库的 `public` 模式中建表。
2. 将 [环境变量模板](deploy/.env.example) 复制为唯一的 `deploy/.env`。按本机默认配置，只需填 `PGUSER` 和 `PGPASSWORD`。厂商、模型和 API Key 在工作台配置。
3. 从项目根目录执行下列命令。已有最新本机镜像时可跳过打包。

```powershell
Set-Location F:\project\codexu-ai-gateway
.\deploy\package.ps1 gateway
Set-Location deploy
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --wait
docker compose -f docker-compose.yml -f docker-compose.local.yml ps
curl.exe --noproxy "*" http://127.0.0.1:8787/health
```

打开 [取景工作台](http://127.0.0.1:8787/)。首次安装没有模型和作品。端口可在 `deploy/.env` 里更改。仅在可信的个人电脑上使用。工作台依靠本机端口及同源检查，本机原生进程可以构造管理请求。不要对外转发端口。任何能连接端口的进程都可以调用模型并产生费用。

### 工作台

1. 在「设置」里[接入厂商](docs/howto/providers.md#接入厂商)，启用需要的模型并按类别设为默认。千问语音可直接用[百炼工作空间域名](docs/howto/providers.md#阿里云百炼)配置。
2. 生图可套用预设、[导入旧版 HTTP 参数模板](docs/howto/image-templates.md#导入旧模板)或[用厂商文档生成草稿](docs/howto/image-templates.md#从厂商文档生成草稿)。在图像设置中分别选择文生图和图生图默认模型。「测试生图」会提交真实请求，可能产生费用。
3. [图像工作台](docs/specs/images.md#创作与图库)左侧写提示词、添加参考图、选择模型和参数，点击「创建生图任务」或按 Ctrl / Cmd + Enter。参考图可拖入、粘贴或上传，点击缩略图可排序、替换或移除。「优化提示词」调用默认文本助手并回填，可撤销。更多操作在旁边的「…」中，只向助手发送明确选择的图片。优化和采用建议后仍需手动生成。右侧只看当前任务，改草稿不会改变预览。新标签页没有当前任务时画布留空，同一标签页刷新会恢复选择。
4. 「历史 → 图像」可按模型或提示词筛选已加载作品，底部加载更多。点击作品原地查看大图、参考图、提示词、生成参数和整次任务的消耗。点图放大后可滚轮缩放、拖动和双击切换原始大小与适应窗口。详情和大图均可用左右按钮或方向键按当前筛选顺序跨任务翻图，遇到更早记录自动加载。按 Esc 逐层返回，保留筛选和工作台草稿。作品详情可复制提示词、下载原图、复用参数或确认删除。文本、语音合成、实时语音和语音识别历史可点记录行或「详情」查看模型、耗时、状态、错误码、调用与请求 ID 及 Token 用量。没有上报的用量显示「—」。对话正文、朗读文本、本次指令、识别文本和音频不保存。
5. 在「用量」[查看消耗和调用日志](docs/howto/usage.md)。旧版预算已停用，升级前请看[升级说明](docs/howto/usage.md#升级说明)，在厂商侧设置限额。
6. 到「历史 → 图像 → 任务记录」按状态查找任务，没出图的任务也在这里。点击摘要查看详情，选「在工作台打开」切换预览并保留草稿。明确失败的任务可在工作台手动重试。待核实表示上游可能已经计费，先按模型、时间向供应商查单。服务不会自动重提。部分成功的任务保留已下载作品并提示缺少的数量。

停止和重启请使用 [本机运行命令](deploy/deploy.md#本机运行)。不要删除保存主密钥和图片的卷。

## 本机直接调用

```powershell
curl.exe --noproxy "*" http://127.0.0.1:8787/v1/models
```

本机后端或脚本直接请求 `http://127.0.0.1:8787`。请求地址、参数和返回示例见[本机 HTTP 接口](docs/integration/README.md)。共享时省略 `Authorization`，启用[项目隔离](docs/integration/README.md#项目隔离)后所有 `/v1` 业务请求和实时握手均须带项目令牌。请求不指定 `model`，每个用途使用已启用的默认配置。其他端口的网页通过自己的后端调用。真实调用可能计费。

**图像接口升级**。`POST /v1/images/generations` 只接受文生图。带参考图的请求请改用 [`POST /v1/images/edits`](docs/integration/README.md#图生图)。原图像默认模型继续用于文生图，首次图生图前请[设置对应默认模型](docs/howto/image-templates.md#设置两种默认模型)。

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
| [apps/api/src](apps/api/src) | `main.ts` 负责启动，`app.module.ts` 注册控制器。`modules/` 按厂商凭据、模型、图像、文本、合成与识别、实时语音、用量统计划分。鉴权、错误和网络访问在 `common/`，数据库连接与初始化在 `database/` |
| [apps/api/migrations](apps/api/migrations) | 按版本执行的 PostgreSQL 迁移 |
| [apps/web/src](apps/web/src) | `App.tsx` 组织页面，`features/` 按工作台功能划分。共享请求、组件、状态逻辑、导航和样式分别在 `api/`、`components/`、`hooks/`、`layouts/` 和 `styles/` |
| [apps/web/public](apps/web/public) | 浏览器录音脚本与 OpenAPI 文件 |
| [packages/ai-core](packages/ai-core/src/index.ts) | 五类模型的请求构造、响应解析和实时事件转换 |
| [packages/contracts](packages/contracts) | 前后端共用的类型、参数校验、模型与厂商预设 |
| [deploy](deploy/deploy.md) | 镜像打包、Compose、唯一的环境变量模板、备份和恢复 |
| [docs](docs/index.md) | 正式规格、工作单元、操作指南和现有接入文档 |
| [scripts](scripts/workflow.conf) | 工作流配置、文档校验、提交钩子和测试入口 |
| [tests](docs/howto/verification.md#复验) | `unit/` 单元测试、`integration/` HTTP 与 WebSocket 接口、`e2e/` 浏览器、`fixtures/` 模拟厂商 |

构建产物分别写入 `apps/api/dist` 和 `apps/web/dist`。测试截图与下载样本写入 `.local/reports`，可在测试结束后移除。

## 配置协议与边界

详见 [生图模板参考](docs/howto/image-templates.md#请求地址与原生模板)和[旧项目迁移与验收记录](docs/context/migration.md)。仅在直接复用厂商调用核心时，保留 `packages/ai-core` 和 `packages/contracts` 的相对位置，安装 `zod` 4，从 [统一入口](packages/ai-core/src/index.ts) 导入所需函数。核心无须 NestJS、PostgreSQL 或工作台运行环境。[脱离 Nest 的示例](examples/core.ts) 注入 HTTP、凭据和文件读取。单元测试实际调用该示例。

生产网络仅支持可解析为公网 IPv4 的 HTTPS 域名和标准端口。禁用重定向，在建立连接时绑定经过校验的地址。图片下载不携带厂商认证。上传和下载单张上限 12 MiB、3200 万像素，静态 PNG / JPEG / WebP，每次最多 8 张，参考图合计最多 24 MiB。JSON 响应最多 64 MiB。为检查图像及响应结构，当前在限额内缓冲后写入临时文件并原子改名。辅助上传最多 4 张，整个 JSON 请求需小于 24.5 MB。未被任务引用的上传文件满 7 天后定时清理，长期草稿可能需要重新选图。删除图库作品会移除相应文件，仍有持久任务引用时保留。任务审计和幂等记录仍保留在数据库。

后台使用 PostgreSQL 会话级 advisory lock 限制单执行器，原子更新任务后发请求。不得横向复制应用。模型并发上限可设为 1–6，全局在途生图任务最多 8，提交、轮询、下载、解码另有限额。提交前固定模型和请求配置快照。重启继续排队任务和有上游 ID 的轮询。已进入提交且结果不明的任务标为待核实。仅查询和结果下载遇到网络故障会有限重试。

## 本地卷、备份与恢复

外部 PostgreSQL 保存配置、调用记录、任务和资产索引。`codexu-ai-gateway_images` 保存图片，`codexu-ai-gateway_keys` 保存密钥。请同时备份网关专用库和这两个卷，见 [备份与恢复](deploy/deploy.md#备份与恢复)。
