# 以项目令牌隔离本机调用和资源，单独解锁工作台 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`approved`
- 归档状态：`active`
- 当前任务：无
- 阻塞：无
- 下一步：核对上游提交和工作树，从 T01 开始。交接后由本会话启动 AIG-026，同场验收。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 默认直连、显式启停与工作台单独解锁 | `pending` | AC-01 至 06、33，空库、存量、重启、配对与会话失败、桌面锁定 |
| T02 | 管理两个独立项目、凭据与工作台授权 | `pending` | AC-07 至 16，签发竞态、失效、全管理路由、图片、能力测试与试转写 |
| T03 | 按项目使用素材、任务与识别结果 | `pending` | AC-17 至 20、24、26、33，图文和定位、同键重放、下载、长录音取回及取消 |
| T04 | 领票、握手和撤销后按受理边界处理 | `pending` | AC-12、13、21 至 27，两类实时路径、流、排队、断连、撤销前后及重启 |
| T05 | 隔离用量、验证记录与音色，交付接入说明 | `pending` | AC-28 至 32，HTTP 与 SDK、旧目录、OpenAPI、同模型两项目及工作台对照 |
| T06 | 核对整套行为证据与真实渲染 | `pending` | AC-01 至 33，完整机器门、升级与失败矩阵、人工项 |
| T07 | 最终代码审查 | `pending` | 只读独立审查迁移、鉴权、握手、调用结算、受理竞态及相关测试 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |

## 交接

- 和讨论时不一样的：
- 需要你测的：

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 接手编排会话。上批归档提交 `0b19580`、`f0e1819`，无未同步修正。本批按[同场验收](../../howto/relay.md#同场验收)串行，规划 24 先交付独立的身份边界，规划 25 再消费。两单各自验证与审查。
- 独立预审发现 [入口守卫](../../../apps/api/src/common/access.guard.ts)依靠可构造的工作台头，[实时升级](../../../apps/api/src/modules/realtime/live.ts)单独处理。认证须覆盖这两处和原图、缩略图、流式合成及测试的独立请求。启用与重新解锁均须核对本人从容器取得的一次性码。共享模式恢复前提示仅在信任同机程序时使用。核对 [OWASP 逐请求授权](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html#validate-the-permissions-on-every-request)及[长连接会话失效](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html#session-management)。
- 不能把 `owner === 'local'` 当全部公共调用，也不能把新归属当工作台手选。逐处核对图文、定位、图像输出报告、流、长录音、实时复查、验证缓存与计量。复用[受理记录](../../../apps/api/src/modules/billing/billing.ts)区分请求是否已受理。用户选择已受理任务继续，包含排队图像首次发送，实时连接除外。停用不能用作紧急止付。
- 草案独立复核后明确模式切换作废旧码、只在签发时显示明文、项目音色按授权过滤后取首项。编辑快照与授权版本分开，改名不误断，停用再恢复也不放过旧票。HTTP 校验须识别重复原始头，并测试凭据缺失叠加坏 JSON、慢上传落库和等待锁期间授权变化。
- 维护 [HTTP](../../integration/README.md)、[实时协议](../../integration/realtime.md)、[SDK](../../integration/sdk.md)、[SDK 示例](../../../examples/sdk.ts)、[单文件直连示例](../../../examples/direct.ts)、[OpenAPI](../../../apps/web/public/openapi.json)、部署与用量说明。归档补 ADR 0008、ADR 索引及与 0004、0007 的适用范围，核对[产品边界](../../context/product.md)，保留规划 25 至 28、30、31 未交部分。
- 直连保留 Node.js 24 内置 API，核对所有 HTTP 分支和两条实时握手。参照 [Undici 的 WebSocketInit](https://github.com/nodejs/undici/blob/main/docs/docs/api/WebSocket.md#new-websocketurl-protocols)，在仓库 QA 实测项目头与子协议一起到达。浏览器工作台只凭会话绑定的短时票连接自己的路径，不传项目令牌。
- 外部调用已用 0，剩余 50。预计本单使用 0 次。只用仓库隔离 QA 的模拟厂商和测试身份，绝不对个人实例发放、读取或变更凭据，不启用个人实例隔离。若确需已授权真实复验，先限定次数，按[项目协议第 14 节](../../../AGENTS.md#14-项目专属)逐批累计，不能挪用另一单额度。
- 按[验证指南](../../howto/verification.md)运行 `python scripts/gate.py`。每条鉴权和失败 AC 都关联到实际运行的仓库行为测试、命令与观察。隔离栈清理写入，不留令牌或样本。实看桌面渲染，登记人工项为 `blocked`。前向迁移只用既有 QA 设施，验证旧数据和重启，不手工操作个人库或卷。
- 全部门通过、[硬线独立审查](../../howto/final-review.md)完成后按[本机重部署](../../../deploy/deploy.md#本机重部署)自动打包、更新、验健康并清旧镜像。保留配置和既有模式，仅由服务按正常启动应用前向迁移。完成本地提交，工作树干净后交接。
- 本单交接后登记人工验收，按 `--impact AIG-025` 和 `--downstream AIG-025` 复核项目路径、权限、样本与未 Promote 改动，更新下游 plan，核对无重复执行后在项目主目录新开会话，原样发送 `执行 AIG-026，同场验收，按 docs/howto/relay.md「同场验收」。` 此后两单的验收、回修、归档交给 AIG-026。只在两单都归档、归档门通过且工作树干净后由批尾自动编排下一批。
