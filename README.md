# 取景 · 本地 AI 网关

工作台包含图像、文本、语音合成和实时语音四类模型调用。使用现有目录、端口和卷即可升级。模型均在页面配置，按用途独立选择默认模型。

**[价格、调用日志与项目预算](docs/billing.md)** · **[厂商预设、实时语音帧协议与接入示例](docs/multimodal.md)** · [统一 TypeScript 客户端](apps/web/public/gateway.ts)

- 图像支持 OpenAI、Gemini Nano Banana、千问图像、豆包 Seedream 和通用 HTTP 模板。
- 文本支持独立多轮请求，按需将回复转为图像提示词或朗读文本。
- 合成语音可试听和下载。实时语音按轮发言，通过 WebSocket 实时收发 PCM，浏览器隐藏页面或离开语音模块会结束会话。
- 旧项目令牌默认保留图像权限。访问新模块前到「设置 → 项目接入」勾选相应权限。

在 Windows 的 Docker Desktop（Linux 容器）中运行。应用同源提供 React 工作台、NestJS / Fastify 管理接口与项目 API。PostgreSQL 保存配置、任务和资产索引，图片在本机 Docker 命名卷内。模型推理由用户选择的商业服务完成。无需配置 AI 环境变量。

## 启动和日常使用

```powershell
Set-Location F:\project\codexu-ai-gateway
docker compose up -d --build
docker compose ps
curl.exe --noproxy "*" http://127.0.0.1:8787/health
```

打开 [取景工作台](http://127.0.0.1:8787/)。首次安装没有模型、作品和访问令牌。默认项目名为 ai-image-gateway，数据库未映射宿主机端口。更换本机端口可在当前 PowerShell 设置 `$env:STUDIO_PORT='8788'` 后重新启动，并同步调整调用地址。只在可信的个人电脑上使用，避免反向代理或共享端口。同源检查用于拦截跨站网页，本机原生进程可以构造管理请求。请勿让不可信程序在同机运行。

1. 在「设置 → 连接」选择厂商预设，填显示名称、地址、认证类型和密钥。建议使用根地址，例如 OpenAI 的 https://api.openai.com 配 Bearer，Gemini 的 https://generativelanguage.googleapis.com 配 x-goog-api-key，Anthropic 的 https://api.anthropic.com 配 x-api-key。中转商按其文档填写。仅使用可信域名。编辑密钥留空保留，替换则重新输入，清除时先取消启用。连接仍有未完成任务时暂时不能修改。
2. 在「模型」选择连接和协议，输入厂商实际提供的模型 ID。显示名称和别名可自动填充，建议固定一个对项目有意义的 ASCII 别名。别名在编辑时锁定。按需添加所需能力，文本模型也可用作图像助手。视觉能力需按实际模型开启。不同模型可能只接受部分尺寸和张数，请在高级配置中收窄选项。
3. 「校验并预览」用示例参数在本地组装请求。连接列表「测连通」会对服务地址发送无凭据 HEAD，HTTP 401、404、405 等也能说明对端可达。「测试」会在确认后用固定文本真实调用，可能扣费。生图测试结果可在图像页任务记录查看。密钥不会显示在列表、预览或客户端示例里。
4. 在图像页拖入、粘贴或选择图片，点击参考图可排序、替换或删除。Ctrl / Cmd + Enter 提交。使用助手时只会发送明确选择的图，临时识图文件仅在本次请求使用。获取建议会调用辅助服务，采用建议后仍需主动生成。画布双击可以在原图和适应间切换，放大后拖动查看。点作品详情可复用和删除。图库可按模型或提示词筛选已加载作品，底部加载更多。草稿保存在当前浏览器 localStorage，正式任务及结果由服务恢复。
5. 在「用量 → 模型价格」录入人民币单价，在「项目预算」为个人工作台和各项目设置月上限。价格和上限默认留空。未定价的调用不计为免费。有预算的项目会拦截未定价模型。厂商实际扣款受计价规则和真实用量影响，建议同时设置厂商侧限额。项目可用 `GET /v1/usage` 读取自己的本月余额。
6. 「任务记录」能按状态过滤。待核实表示上游可能已经计费，先按模型、时间向供应商查单。服务不会自动重提。部分成功的任务保留已下载作品并提示缺少的数量。

普通停止用 `docker compose stop`，恢复用 `docker compose start`。升级前做冷备份，再执行 `docker compose up -d --build`。在任务空闲时操作。通过 `docker compose logs --tail 60 app db` 排查启动异常。不要使用删除卷的命令。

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

## 配置协议与边界

详见 [模板参考](docs/templates.md) 和 [迁移与验收](docs/acceptance.md)。公共请求、文本和音频协议位于 packages/model-core，图像协议位于 packages/image-core，类型、校验与预设位于 packages/contracts。独立集成时复制需要的模块与其依赖并安装 zod 4。[脱离 Nest 的示例](examples/core.ts) 注入 HTTP、凭据和文件读取。单元测试实际调用该示例。

生产网络仅支持可解析为公网 IPv4 的 HTTPS 域名和标准端口。禁用重定向，在建立连接时绑定经过校验的地址。图片下载不携带厂商认证。上传和下载单张上限 12 MiB、3200 万像素，静态 PNG / JPEG / WebP，每次最多 8 张，参考图合计最多 24 MiB。JSON 响应最多 64 MiB。为检查图像及响应结构，当前在限额内缓冲后写入临时文件并原子改名。辅助上传最多 4 张，整个 JSON 请求需小于 24.5 MB。未被任务引用的上传文件满 7 天后定时清理，长期草稿可能需要重新选图。删除图库作品会移除相应文件，仍有持久任务引用时保留。任务审计和幂等记录仍保留在数据库。

后台使用 PostgreSQL 会话级 advisory lock 限制单执行器，原子更新任务后发请求。不得横向复制应用。连接并发为 1–6，全局在途生图任务最多 8，提交、轮询、下载、解码另有限额。提交前固定模型和连接快照。重启继续排队任务和有上游 ID 的轮询。已进入提交且结果不明的任务标为待核实。仅查询和结果下载遇到网络故障会有限重试。

## 本地卷、备份与恢复

| Docker 卷 | 挂载位置 | 用途 |
| --- | --- | --- |
| ai-image-gateway_pg | /var/lib/postgresql/data | PostgreSQL 17 物理数据与迁移记录 |
| ai-image-gateway_bootstrap | /bootstrap | 首次随机生成的数据库密码 |
| ai-image-gateway_images | /images | original、result、thumb、tmp |
| ai-image-gateway_keys | /keys | 独立随机主密钥 master，权限 0600 |

第三方密钥用 AES-256-GCM 加密后入库并绑定连接 ID。项目令牌存摘要。首次启动写入密钥指纹，丢失或不匹配会停止启动。须从同一部署备份恢复 keys 卷。缺少主密钥时无法解密历史凭据，禁止通过删除指纹绕过保护。

先停止外部提交，等队列空闲。选择两个不同的受保护空目录，其中一个位于独立密钥介质。备份脚本短暂停止应用和数据库，按原运行状态启动。归档本身未加密，请使用加密磁盘，并保留同批次标识。脚本用 PostgreSQL 17 镜像打包 Linux 文件，避免 Windows 改写权限。

```powershell
# 将目录替换为本机已经创建的专用空目录
.\backup.ps1 Backup 'D:\Backups\studio-01' 'E:\Keys\studio-01'
# 恢复只允许全新项目，不覆盖已有卷。使用同一 PostgreSQL 大版本与架构
.\backup.ps1 Restore 'D:\Backups\studio-01' 'E:\Keys\studio-01' -Project studio-restored
docker compose -p studio-restored up -d db
docker compose -p studio-restored exec db psql -U studio -c "select status,count(*) from jobs where ended is null group by status"
```

仅恢复可信归档。启动恢复出的应用前，确认旧实例已停止且没有可能重复计费的排队任务，再执行 `docker compose -p studio-restored up -d --build`。此后管理和备份时沿用相同项目名。应用健康、凭据可解密、历史文件能打开后再恢复调用方流量。不要混用不同批次的 pg、bootstrap、images 和 keys。旧项目数据库与该格式不兼容。
