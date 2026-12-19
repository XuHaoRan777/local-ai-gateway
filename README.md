# codexu-ai-gateway · 取景本地 AI 网关

工作台包含图像、文本、语音合成和实时语音四类模型调用。使用本机现有的 PostgreSQL，网关独立打包。模型均在页面配置，按用途独立选择默认模型。

**[本机调用指南与统一 TypeScript SDK](docs/integration/README.md)** · **[Token 用量与调用日志](docs/billing.md)** · **[厂商预设、实时语音帧协议与接入示例](docs/multimodal.md)**

- 图像支持 OpenAI、Gemini Nano Banana、千问图像、豆包 Seedream 和通用 HTTP 模板。
- 文本支持多轮对话，可以复制回复。
- 合成语音可试听和下载。实时语音按轮发言，通过 WebSocket 实时收发 PCM，浏览器隐藏页面或离开语音模块会结束会话。
- 本机后端和脚本直接调用 `/v1`，只使用每类已启用的默认配置，工作台可手选同类任一已启用模型。所有调用方共享一个 API 空间，工作台作品和历史独立。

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

1. 在「设置 → 图像 → 新增图像模型」的「基础配置」填模型快照（上游模型 ID）和 API Key，到「HTTP 模板」核对完整生成地址和参数。也可以先[粘贴旧版 HTTP 参数模板](docs/templates.md#在一个窗口配置生图)，检查目标站点后再填密钥。
2. 在「设置」下选择「文本」「语音合成」或「实时语音」，新增模型并选择协议，核对完整请求地址，填上游模型 ID 和 API Key。四类模型各用一张表，可在行内启停、设为默认、试用、编辑、复制和删除。别名自动生成，也可在首次保存前到「高级设置」指定，保存后锁定。编辑时密钥留空沿用，跨站改址时注意核对提示中的密钥去向。Qwen TTS 和 Qwen Omni Realtime 可直接粘贴百炼工作空间域名，按上游模型 ID 自动匹配接口，用中文名称下拉选择音色。详见[接入厂商](docs/multimodal.md#接入厂商)。
3. 「校验并预览」用示例参数在本地组装请求。「测连通」向生图模型的生成地址发送无凭据 HEAD，HTTP 401、404、405 等也能说明对端可达。「测试生图」确认后会提交真实请求，可能扣费。在图像页任务记录查看结果。密钥不会显示在列表、预览或客户端示例里。
4. 图像工作台左侧创作，右侧预览。参考图可拖入、粘贴或上传，点击缩略图可排序、替换或删除。选好尺寸、分辨率和数量，写提示词后点击「创建生图任务」或按 Ctrl / Cmd + Enter。「优化提示词」调用默认文本助手并回填，可撤销。更多操作在旁边的「…」中，只向助手发送明确选择的图片。优化和采用建议后仍需手动生成。点击结果放大，双击切换原始大小和适应窗口，放大后可拖动查看。点「作品详情」复用参数或删除作品，点「任务记录」切换任务。草稿保存在当前浏览器 localStorage，正式任务及结果由服务恢复。
5. 「历史 → 图像」按模型或提示词筛选已加载作品，底部加载更多。点击作品原地查看大图、参考图、提示词、生成参数和整次任务的消耗。点击图片可放大，支持滚轮缩放、拖动和双击切换原始大小与适应窗口。详情和大图均可用左右按钮或方向键按当前筛选顺序跨任务翻图，遇到更早记录自动加载。按 Esc 逐层返回，保留筛选和工作台草稿。弹窗内可复制提示词和下载原图。文本、语音合成和实时语音历史可点记录行或「详情」查看模型、耗时、状态、错误码、调用与请求 ID 及 Token 用量。没有上报的用量显示「—」。对话正文、朗读文本和音频不保存。
6. 在「用量」按厂商或模型查看已上报的输入、输出和总 Token。`GET /v1/usage` 仅返回本机 API 的本月汇总。旧版金额字段及预算拦截已停用，请阅读[升级说明](docs/billing.md#升级说明)，在厂商侧设置限额。
7. 「任务记录」能按状态过滤。待核实表示上游可能已经计费，先按模型、时间向供应商查单。服务不会自动重提。部分成功的任务保留已下载作品并提示缺少的数量。

停止和重启请使用 [本机运行命令](deploy/deploy.md#本机运行)。不要删除保存主密钥和图片的卷。

## 本机直接调用

```powershell
curl.exe --noproxy "*" http://127.0.0.1:8787/v1/models
```

本机脚本和后端无需令牌，旧客户端应移除 `Authorization` 请求头并更新 [gateway.ts](apps/web/public/gateway.ts)。升级后请从四类请求中删去 `model`，否则返回 400。未启用对应默认配置会返回 422。使用 `createGateway()` 可连接默认地址。不同端口的网页仍需走自己的后端。请先按[调用指南](docs/integration/README.md)做只读自检。真实调用可能计费。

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
| [apps/api/src](apps/api/src) | `main.ts` 负责启动，`app.module.ts` 注册控制器。`modules/` 按厂商凭据、模型、图像、文本、语音合成、实时语音、用量统计划分。鉴权、错误和网络访问在 `common/`，数据库连接与初始化在 `database/` |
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

详见 [模板参考](docs/templates.md) 和 [迁移与验收](docs/acceptance.md)。仅在直接复用厂商调用核心时，保留 `packages/ai-core` 和 `packages/contracts` 的相对位置，安装 `zod` 4，从 [统一入口](packages/ai-core/src/index.ts) 导入所需函数。核心无须 NestJS、PostgreSQL 或工作台运行环境。[脱离 Nest 的示例](examples/core.ts) 注入 HTTP、凭据和文件读取。单元测试实际调用该示例。

生产网络仅支持可解析为公网 IPv4 的 HTTPS 域名和标准端口。禁用重定向，在建立连接时绑定经过校验的地址。图片下载不携带厂商认证。上传和下载单张上限 12 MiB、3200 万像素，静态 PNG / JPEG / WebP，每次最多 8 张，参考图合计最多 24 MiB。JSON 响应最多 64 MiB。为检查图像及响应结构，当前在限额内缓冲后写入临时文件并原子改名。辅助上传最多 4 张，整个 JSON 请求需小于 24.5 MB。未被任务引用的上传文件满 7 天后定时清理，长期草稿可能需要重新选图。删除图库作品会移除相应文件，仍有持久任务引用时保留。任务审计和幂等记录仍保留在数据库。

后台使用 PostgreSQL 会话级 advisory lock 限制单执行器，原子更新任务后发请求。不得横向复制应用。模型并发上限可设为 1–6，全局在途生图任务最多 8，提交、轮询、下载、解码另有限额。提交前固定模型和请求配置快照。重启继续排队任务和有上游 ID 的轮询。已进入提交且结果不明的任务标为待核实。仅查询和结果下载遇到网络故障会有限重试。

## 本地卷、备份与恢复

外部 PostgreSQL 保存配置、调用记录、任务和资产索引。`codexu-ai-gateway_images` 保存图片，`codexu-ai-gateway_keys` 保存密钥。请同时备份网关专用库和这两个卷，见 [备份与恢复](deploy/deploy.md#备份与恢复)。
