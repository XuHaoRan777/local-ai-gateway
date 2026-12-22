# 移除项目隔离，统一为本机共享直连

> ID：`AIG-031`
>
> 状态：`approved`

## 目标

本机各应用通过同一网关地址直接调用，全局配置一次即可使用。工作台直接管理模型、密钥和总用量。
删除项目、令牌、独立选模、项目限额和分项目统计的整条链路。开发阶段不保留历史兼容。

## 非目标

- 不对外开放端口，不增加用户体系、共享密码、调用方标签或替代性配额。不改厂商鉴权、模型可用性检查及技术性资源上限。
- 不合并工作台与本机 API 的素材、任务、历史和音色。不同本机应用共用 API 资源，无法相互隔离。能访问端口的本机程序可能产生费用，也能构造管理请求，只适用于可信本机环境。
- 不清库、不丢弃个人数据、不重写旧迁移，不转移旧项目资源。不开发金额预算、音色复刻或其他多模态能力。

## 验收标准

- AC-01（`用户要求`）：工作台打开即可使用。移除隔离开关、容器取码、解锁与退出、项目管理、令牌、项目默认项及限额页面。无启动探测或隐藏配对流程。
- AC-02（`用户要求`）：项目管理与配对接口、进程通信、打包入口、项目鉴权、路由覆盖、月次数和并发占用逻辑一并删除。重启后仍只有共享直连，业务运行不查询项目表。
- AC-03（`用户要求`）：HTTP 和同版本 SDK 仅需本机地址。目录、能力测试和实际调用沿用全局模型、用途默认项与显式选模规则。文本、图像、整段合成、文件转写和实时对话可用，无项目配置前置条件。
- AC-04（`用户要求`）：工作台汇总工作台和本机 API 的用量，保留用途、厂商、模型、耗时、诊断和调用明细。去掉项目分组、筛选、候选和展示字段，两种用量视图与分页同步移除项目限额专用的拦截统计。公共用量只含共享 API 范围，工作台历史仍只含工作台记录。
- AC-05（`用户要求`）：精简共享类型、OpenAPI、SDK、示例、部署及接入说明，删除专属代码与测试依赖，不提供旧模式、旧项目凭据、旧客户端或历史分类的兼容逻辑。
- AC-06（`AI 定`）：已删管理路径无法获取模式、取证、写设置或分配权限。伪造项目、角色和归属不能改变入口、选模或用量范围。无非法变更或外发。
- AC-07（`AI 定`）：本机部署未启用时工作台和 API 均不能访问业务、领票或连接，健康检查沿用原例外。HTTP 拒绝非本机主机名、跨源和跨站访问，工作台缺少同源标记或管理头不能管理或调用。原图、缩略图仅沿用既有读图例外。拒绝均不外发。
- AC-08（`AI 定`）：业务 HTTP、领票及握手拒绝附带认证头或工作台会话。误贴在查询、正文、表单或幂等键中的本机凭据不能转发、记录或回显。厂商密钥留在服务端，网关地址约束继续有效。
- AC-09（`AI 定`）：实时握手拒绝错误主机、跨源、工作台缺少来源、错误路径或协议以及缺失、伪造、过期和重放的票据。拒绝均不连厂商、不计推理。
- AC-10（`AI 定`）：两端按原共享流程领取并使用短期一次性对话票据，归属由票据确定。切换默认模型后切回或停用工作台目标后恢复，旧票和在途会话均报 `CONFIG_CHANGED` 并关闭，不新增厂商连接或计量。正常打断后可继续，结束释放资源，同次调用不重复结算。
- AC-11（`AI 定`）：通过另一入口的 ID 或幂等键不能读取、重放、修改、取消或删除对方的素材、任务和设计音色，不能冒用对方验证样本。越界不暴露原请求或触发厂商请求，原项目数据不公开。
- AC-12（`AI 定`）：未配置、已停用或失效的全局目标按既有规则拒绝，不能绕过验证、改投其他厂商或误扣调用。正常请求的幂等、用量和失败诊断仍可核对。
- AC-13（`AI 定`）：工作台用量汇总、筛选候选、分页和明细仅查询 `studio` 与 `local`。不得通过已删参数、请求 ID 或翻页查出其他归属的记录。保留真实连接容量不足等技术性 `BUSY` 错误。

## 验收方式

`A 人工验收`

由 Agent 用仓库内行为测试覆盖权限和失败路径，验证真实渲染并独立审查。用户核对工作台与本机接入体验，与语音减负同场验收、分别确认。

## 结构与契约

| 范围 | 变化 | 依据 |
| --- | --- | --- |
| 管理入口 | 删除 `GET/POST/DELETE /studio/access`、`GET/POST /studio/projects`、`PUT /studio/projects/:id` | AC-01、02、06 |
| 项目操作 | 删除 `/studio/projects/:id` 下 `POST/DELETE /token`、`GET/PUT /purpose-defaults` 和 `GET/PUT /limits`，连同签发、状态、版本、月次数与并发字段 | AC-01、02、06 |
| 本机身份 | 删除启用、解锁、停用动作和模式、配对码、管理会话类型、`studio-access` 命令与套接字。移除项目 Bearer 和 `X-Studio-Session` 认证，保留共享入口拒绝夹带凭据的校验、工作台来源与 `X-Studio` 检查 | AC-01、02、06 至 08 |
| 模型与客户端 | `GET /v1/models?view=purposes` 及共享类型删除 `projectMode`、项目默认项读写类型。保留全局用途规则。SDK 只保留 `createGateway(baseUrl)`，删除 `projectToken` 选项、鉴权透传及 OpenAPI 的项目安全方案 | AC-03、05、08、12 |
| 用量与明细 | `GET /studio/billing` 删除 `projectId` 过滤、`group=project`、`projects` 候选和明细的 `projectId`、`projectName`、`space`。保留 `GET /v1/usage`，限定各自的查询范围 | AC-04、13 |
| 项目拦截 | 两端用量、共享类型、OpenAPI、SDK 删除 `blocked` 计数、`blocks` 原因和明细或筛选的 `blocked` 状态。删除 `ProjectLimitCode`、`PROJECT_MONTHLY_LIMIT` 和 `PROJECT_CONCURRENCY_LIMIT` 及专用错误处理 | AC-02、04、05、13 |
| 实时 | 保留 `POST /v1/realtime/sessions` 与 `POST /studio/realtime/sessions`，均按共享流程使用 `/v1/realtime` 握手。移除隔离专用 `/studio/realtime` 握手分支及项目凭据绑定，保留票据与来源校验 | AC-08 至 10 |
| 数据与部署 | 无新增或改动的表、列、索引、约束、配置键和外部服务。保留 `LOCAL_STUDIO` 部署检查和回环端口绑定。既有迁移保留，`project_access`、`projects`、`project_purpose_defaults` 退出业务读写。沿用调用记录必填列 `calls.project` 的共享来源值，不以它授权或分组 | AC-02、04、07、11、13 |

## 涉及的当前事实

- Promote `specs/gateway.md#运行边界`
- Promote `specs/gateway.md#项目权限` ← `context/multimodal.md#SYS-03`
- Promote `specs/gateway.md#工作台导航`
- Promote `specs/gateway.md#连接与模型` ← `context/multimodal.md#SYS-02`
- Promote `specs/gateway.md#工作台能力测试`
- Promote `specs/gateway.md#外部项目接入` ← `context/multimodal.md#DEV-01`
- Promote `specs/gateway.md#数据契约归档时再生成`
- Promote `specs/billing.md#token-用量` ← `context/multimodal.md#SYS-03`、`context/multimodal.md#SYS-05`
- Promote `specs/billing.md#数据契约归档时再生成`
- Promote `specs/conversations.md#对话与助手`
- Promote `specs/conversations.md#语音合成`
- Promote `specs/conversations.md#文字设计音色` ← `context/multimodal.md#AUD-04`
- Promote `specs/conversations.md#语音识别`
- Promote `specs/conversations.md#实时语音`
- Promote `specs/conversations.md#工作台历史`
- Promote `specs/conversations.md#数据契约归档时再生成`
- Promote `specs/images.md#任务与幂等`
- Promote `specs/images.md#存储与删除`
- Promote `specs/images.md#数据契约归档时再生成`

仅同步上述小节内的项目、选模、权限、计量和归属差异。归档时同步规格索引、产品基线与接入说明，标记[项目隔离决定](../../adr/0008-project-isolation.md)已被取代。

## 依赖

- AIG-030：packages/contracts/purposes.ts

## 批准记录

- 批准依据：用户要求“可以把这个项目隔离删了”“该删的就删掉吧，也不要考虑什么历史包袱之类的”，核对本机共享范围、管理接口和 SDK 变更、无历史兼容及同场验收安排后明确回复“批准”。
- 批准时间：`2026-12-22`
- 特殊授权：用户批准在当前项目另开会话直接实施，与语音减负同场验收。仅使用模拟厂商，不使用多模态规划的外呼额度。
- 归档产物：无
- 接力探针（2026-12-22）：本地提交已授权，提交钩子与配置键检查通过。可在本项目主目录创建新会话。语音减负已交接，仅新开本单。
