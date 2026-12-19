# 运行边界、项目与模型

代码（归档时再生成）见 [API 启动](../../apps/api/src/main.ts)、[权限守卫](../../apps/api/src/common/access.guard.ts)、[数据库初始化](../../apps/api/src/database/db.ts)、[连接](../../apps/api/src/modules/providers/)、[模型](../../apps/api/src/modules/models/)、[项目](../../apps/api/src/modules/projects/)、[设置页](../../apps/web/src/features/settings/) 和 [TypeScript SDK](../../apps/web/public/gateway.ts)。

## 运行边界

- 本机 Compose 将工作台与 API 映射到回环地址。服务仅接受本机 Host，带 Origin 时要求同源，拒绝跨站请求。`GET /health` 检查数据库连通性。
- 只有启用本机工作台时才能访问 `/studio/`。管理请求要求同源标记与 `X-Studio: 1`，原图和缩略图的同源 GET 可免自定义头。携带项目令牌访问管理入口会被拒绝。本机原生程序能构造这些请求，管理页面不面向公网。
- 连接和任务元数据保存在专用 PostgreSQL 库，图片及主密钥分卷存储。启动时核对数据库标记、主密钥指纹和迁移版本。已有库缺少对应主密钥时拒绝启动。进程使用数据库会话锁保证只有一个任务执行器。
- 生产上游请求使用 HTTPS，实时语音通过 WSS 连接。服务限制目标地址、端口与解析结果，禁用重定向，素材下载不携带厂商凭据。测试模式只允许隔离模拟厂商。

## 项目权限

每个项目令牌对应一个项目 ID。签发时仅返回一次明文，后续只保存摘要。停用可以恢复，撤销后原项目令牌失效。同名新项目使用独立身份。个人工作台使用独立的 `studio` 归属。

`/v1/` 的 HTTP 请求要求有效的 Bearer 令牌。令牌可分配 `image`、`text`、`speech`、`realtime`。未指定能力的新令牌及旧版升级令牌仅有图像权限。令牌失效返回 401，超出能力范围返回 403。其他项目的任务和素材不可读取。实时连接另用[一次性票据](conversations.md#实时语音)。

## 连接与模型

1. 工作台选择厂商、认证方式和服务地址。连接可供多个模型使用，厂商密钥加密保存，设置页仅返回掩码。编辑时不填密钥表示保留。已有密钥的连接更换地址必须替换或清除密钥。
2. 模型具有稳定别名、上游 ID、协议、连接和启用状态。每类能力可分别指定默认模型。目录只列同时启用连接和模型且符合调用方权限的项。预览在本地组装样例并遮盖认证内容。连通性检查只发无凭据的 HEAD，实际模型测试会提交请求。
3. 连接的并发名额由各能力共用。仍有未结束图像任务的连接不能直接修改或删除，仍有任务的模型不能删除。更换上游后的价格失效规则见[定价](billing.md#定价)。
4. [调用核心](../../packages/ai-core/src/index.ts) 负责请求组装和结果转换，使用[共享契约](../../packages/contracts/)。网络、凭据、数据库、限流和文件访问由宿主提供。[独立集成示例](../../examples/core.ts)展示同步图像请求。

## 外部项目接入

- [接入指南](../integration/README.md)面向提供本仓库路径的本机项目。Node.js 24 后端可单独复制 `gateway.ts`，用 `createGateway` 访问四种能力、授权目录和本项目当月用量。令牌由项目提供，浏览器不接触令牌和实时票据。原 `gateway(token, base)` 和两个图像客户端仍可用。
- 只读自检依次查询健康状态、目录和用量，不领票或调用模型。目录为空时不能推断隐藏的配置，当前余额也不保证[预算准入](billing.md#预算与预占)。
- 仅 SDK 允许省略 `model`。每次新调用按最新 `catalog` 的能力类别选唯一默认，没有默认时仅允许唯一候选。无候选报 `NO_MODEL`，选择不明确报 `MODEL_REQUIRED` 并只列同类可见别名。显式指定时直接使用原别名。服务端仍要求别名，没有自动换模或重复提交。
- `images.generate` 在总时限内查询到[任务终态](images.md#任务与幂等)，保留部分结果和缺图信息。提交结果不明时 `GatewayError` 带已选别名和幂等键，轮询失败时还带任务号。已知任务号时继续查，未知时仅能用同项目、原键和原请求体恢复。
- `GatewayError` 保留网关错误码、消息、状态、请求 ID 和可重试标记。连接或响应读取失败报 `NETWORK`，超时报 `TIMEOUT`。`createGateway` 默认 120 秒，可通过 `timeoutMs` 调整。原 `gateway` 保持原生 `fetch` 等待策略。实时通道的选模、领票失败会拒绝 Promise，套接字创建后通过事件反馈握手和会话结果。等待 `ready` 后再发言，时限按[实时语音](conversations.md#实时语音)执行。

## 没有的

没有本地模型推理、独立用户登录、面向公网的管理服务或集群任务调度。厂商、模型和 API Key 均在页面管理。

## 数据契约（归档时再生成）

| 入口 | 用途 |
| --- | --- |
| `GET /health` | 服务和数据库健康检查，免项目令牌 |
| `GET /gateway.ts`、`GET /client.ts`、`GET /client.ps1`、`GET /openapi.json` | 统一 SDK、两个原图像客户端与项目 HTTP 契约 |
| `GET /v1/models`、`GET /studio/models` | `catalog` 提供各能力目录，`models` 保留图像模型列表，工作台另有 `helpers` |
| `GET /studio/settings` | 连接、模型、项目列表 |
| `POST /studio/connections`、`POST /studio/connect` | 新建或编辑连接、检查连通性 |
| `POST /studio/preview`、`POST /studio/models`、`PUT /studio/models` | 本地预览、新建和修改模型 |
| `POST /studio/tokens` | 签发或更新项目令牌 |
| `DELETE /studio/connections/:id`、`DELETE /studio/models/:alias`、`DELETE /studio/tokens/:id` | 删除连接、删除模型、撤销令牌 |

[迁移](../../apps/api/migrations/) 中的 `connections` 保存连接配置和密文，`models` 按别名关联连接，`tokens` 保存摘要、启用状态和能力数组。错误对象含 `code`、`message`、`requestId` 和 `retryable`。[OpenAPI 3.1](../../apps/web/public/openapi.json) 覆盖健康检查与 10 个项目 HTTP 接口，包含[图像和素材](images.md#数据契约归档时再生成)、[文本与语音](conversations.md#数据契约归档时再生成)和[本项目用量](billing.md#数据契约归档时再生成)。WebSocket 另见[帧协议](../multimodal.md#websocket-帧约定)。

## 修订记录

接入工作流时建立基线。

- 2026-12-19 · AIG-001 提供单文件统一 SDK、按能力自动选模、只读自检和图像恢复示例，补齐公开 HTTP 契约。
