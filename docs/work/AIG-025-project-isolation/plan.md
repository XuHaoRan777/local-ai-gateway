# 以项目令牌隔离本机调用和资源，单独解锁工作台 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：本单已确认，按同场顺序继续归档 AIG-026。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 默认直连、显式启停与工作台单独解锁 | `done` | AC-01 至 06、33，空库、存量、重启、配对与会话失败、桌面锁定 |
| T02 | 管理两个独立项目、凭据与工作台授权 | `done` | AC-07 至 16，签发竞态、失效、全管理路由、图片、能力测试与试转写 |
| T03 | 按项目使用素材、任务与识别结果 | `done` | AC-17 至 20、24、26、33，图文和定位、同键重放、下载、长录音取回及取消 |
| T04 | 领票、握手和撤销后按受理边界处理 | `done` | AC-12、13、21 至 27，两类实时路径、流、排队、断连、撤销前后及重启 |
| T05 | 隔离用量、验证记录与音色，交付接入说明 | `done` | AC-28 至 32，HTTP 与 SDK、旧目录、OpenAPI、同模型两项目及工作台对照 |
| T06 | 核对整套行为证据与真实渲染 | `done` | AC-01 至 33，完整机器门、升级与失败矩阵、人工项 |
| T07 | 最终代码审查 | `done` | 只读独立审查迁移、鉴权、握手、调用结算、受理竞态及相关测试 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01–T05 | passed | `python scripts/gate.py types lint unit build qa` | `312b87bba191bfe6` | 早期共享兼容回归，空库、迁移、旧 SDK、工作台、图像恢复、转写、用量和两类实时通过。后续改动以全量重验为准。QA 栈自动清理。 |
| T06 | failed | `python scripts/gate.py qa` | `4c9054c1e1a088d7`、`a1116112f5af3dca` | 首轮识别出 SDK 的 409 诊断包含额外字段，改为核对实际状态。第二轮项目套件全部通过，后续空库断言发现前置项目模型。将套件移至全量末尾，沿用原隔离栈、重启应用并复原专项继承，保留原断言。两轮栈、数据卷和镜像已清理。 |
| T06 | failed | `python scripts/gate.py` | `949867524fcc8006` | 工作流 187 项、类型、Lint、174 项单测和构建通过。共享兼容及项目用例跑至恢复共享后的别名断言。工作台图库也调用了 project-image，应保留该项，改用只由项目调用的 project-poll 核对隐藏。隔离栈自动清理。 |
| T06 | failed | `python scripts/gate.py types lint unit build qa` | `05cace151432cd00` | 桌面、旧身份、表单、管理路由、音色、素材、任务、握手及三种实时停用逐笔清算通过。撤销前等待模拟上游计数超时。长录音受理的 202 不保证文件已抵达上游，计数改从提交前开始，连同同步转写精确核对两次，失败栈已清理。 |
| T07 | failed | `3b301df..eaa00e9` | 独立 Subagent 两份只读审查 | 实时撤权不能以正常 1000 结束。图片表单凭据字段、草稿误贴和 SDK 重读凭据需修复。补旧身份同名资源、并发撤销和停用、换证和切换模式前等待、迟到样本及实时逐笔清算证据。 |
| T07 | failed | `eaa00e9..ef3cef7` | 独立 Subagent 两份只读补审 | 上轮问题均已修复。补审发现顶层字符串调用 Object.keys 会逐字符分配下标。改为仅检查对象字段名，字符串和数组仍检查凭据值并补测。 |
| T06 | failed | `python scripts/gate.py` | `4adc9303c99d5476` | workflow 187 项、types、unit 174 项、build 和 qa 通过。lint 指出长录音测试移位后剩下未使用的 file 导入，已移除。无断言及业务变化。 |
| T06 | failed | `python scripts/gate.py types lint qa` | `38dde6086b8b0166` | types、lint 通过。旧的详细识别回归连接 127.0.0.1:18787 时 ETIMEDOUT。此次 QA 与上一轮用同一镜像 `fb7171c8567b`。隔离栈自动清理，确认端口释放后完整重跑 qa，未改超时、重试策略或断言。 |
| T01–T06 | passed | `python scripts/gate.py qa`、`python scripts/gate.py --status` | `38dde6086b8b0166` | types、lint、qa 见复跑记录。workflow、unit、build 按相同输入沿用 `4adc9303c99d5476`。两轮通过的 QA 交叉核对 AC-01 至 33。隔离栈销毁，测试库、密钥和图片卷、本轮镜像均已清理。真实厂商 0 次，剩余 50。 |
| T01、T02 | passed | `qa` | `tests/fixtures/upgrade.mjs`、`tests/integration/routes.ts`、`projects.ts`、`project-fixture.ts` | AC-01 至 06、09、10、14 至 16、33。空库和 006 升 007 默认共享，旧表数据原样。来源、旧令牌、缺失状态、错误动作、过期、混用、重启和跨模式旧码均拒绝，并发兑换只有一次成功。逐条检查公共路由和管理、素材、能力测试、试转写等入口，身份优先于坏正文。 |
| T02、T04 | passed | `qa` | `tests/integration/projects.ts`、`project-boundaries.ts`、`project-fixture.ts` | AC-07 至 16、24、33。同名与旧 ID、无效名称、旧编辑快照、争抢签发、撤销与停用、刷新令牌、重复或混合头、正文和文件前后凭据字段、伪造归属均核对。慢上传、等模型或调用写锁、切换模式、旧会话失效、换证后原请求被拒绝，核对上游计数及素材、任务、调用行数。 |
| T03、T04 | passed | `qa` | `tests/integration/project-resources.ts`、`projects.ts` | AC-17 至 20、24 至 26、28、33。甲乙可以同键，项目内重放返回原 ID，异体冲突。跨项目原图、缩略图、下载、图生图、图文、定位、诊断、长录音取回与取消拒绝。撤销后已受理文本、流、定位、合成及两种转写按原请求完成。换证后同项目可取回。重启后排队图像首次外发、轮询续查、结果不明不重发、长录音消失。 |
| T04 | passed | `qa` | `tests/integration/project-live.ts`、`project-boundaries.ts`、`projects.ts` | AC-05、12、13、16、21 至 24、27、28。两种入口、三种会话、工作台与测试票、同源、跨项目、错路径、并发、过期、重放与受理等待。停用后对话、分轮、独立识别均报 CANCELLED 并以 1011 断开，每个请求一笔，已有用量分别 11、11、6。乙保持在线。撤销时 SDK 未收终稿也明确报错。 |
| T05 | passed | `qa`、`unit` | `tests/integration/projects.ts`、`project-boundaries.ts`、`project-live.ts`、`billing.ts`、`tests/unit/sdk.test.ts`、`openapi.test.ts` | AC-28 至 32。逐项目汇总对账、工作台与共享日志及筛选项可见性、同进程迟到样本不覆盖其他空间。自定义音色在目录过滤，合成、流、时间轴、实时拒绝，空列表不可用。Node 24 直连与 SDK、旧客户端、OpenAPI、重定向与取消均核对。模拟上游和计量记录未发现本机凭据。 |
| T06 | passed | `qa`，实看 Chrome，`4adc9303c99d5476` | `tests/e2e/projects.ts`、本单 `evidence/验收对照.md` | AC-03、05 至 08、12、13、15、25、32、33。桌面设置与锁定入口实看 `projects-{enable,locked,pair,revoked,disable}.png`。用量对照停用丙 403、恢复 200、撤销 403，乙保持 200。核对提示、草稿、刷新、重新解锁、原图下载和退出清理。 |
| T06 | passed | `package.ps1 gateway`、Compose 重建与健康检查 | `37f069b7084d` → `fb7171c8567b` | 首次替换包时文件占用，确认释放后用 `-SkipBuild` 导出同一镜像。活动调用数 0，仅重建 gateway。镜像与 latest 一致，状态 healthy，`127.0.0.1:8787/health` 返回 ok。原配置和卷保留，旧镜像已清理，未在个人网关启用隔离。 |
| T06 | passed | 同场人工验收 | AIG-025 与 AIG-026 分别确认 | 2026-12-22 用户确认「025、026 均通过，归档推送，继续下一批。」 |
| T07 | passed | `ef3cef7..5780754`、`5780754..8143b3b` | 独立 Subagent 窄范围补审 | 前两份独立审查指出的受理、结算、权限、草稿及 SDK 问题已在上一轮闭合。最终复核字符串和数组凭据拒绝、字段扫描开销、长录音与同步转写计数及清理无用导入，未发现新增实质风险。 |

## 交接

- 和讨论时不一样的：无。默认仍共享，已受理任务在停用或撤销后仍可能外发并计费。
- 需要你测的：与 AIG-026 同场看本单 `evidence/验收对照.md`，核对旧脚本改造提示、工作台解锁、甲乙创建与区分、停用和撤销提示与客户端结果。不用在个人网关启用隔离或付费试调。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-22 归档复核。交接后无回修或待同步修正。已复核 AIG-026 消费的守卫、迁移 007 和 SDK，授权、资源空间与失败语义未变。长期决定见 [ADR 0008](../../adr/0008-project-isolation.md)。用途覆盖由下一单同步，规划 26 至 28、30、31 仍保留。 本次仅同步文档，沿用最终代码指纹 `2693c92e86fd9149` 的应用门与输入未变的 workflow，未重部署。

- 最终复核 `--impact AIG-025`、`--downstream AIG-025` 只涉及 AIG-026 活动单元，消费路径齐备。已在其 plan 写明实际授权、归属、用途版本和验证样本的衔接。两单批准范围不变，无待合并回修。
- 按原单进程数据库执行锁，容器内用抽象 Unix 套接字取码。HTTP 在读正文前固定授权，WebSocket 升级复核。管理写入和业务提交在最后的提交点串行，停用、撤销、模式切换后旧授权对象永久失效。只有已受理调用能沿用原授权完成，实时连接另行断开。项目显示名是受理快照，归属使用稳定 ID。
- 测试仅用 `tests/compose.yaml` 的隔离网关、模拟上游和 Chrome。配对过期用该栈独有的测试预载推进时间，重启恢复；数据库锁只在当轮 QA 库内获取并回滚。桌面截图只保留空白取码表单和项目状态，不含令牌。

- 接手编排会话。上批归档提交 `0b19580`、`f0e1819`，无未同步修正。本批按[同场验收](../../howto/relay.md#同场验收)串行，规划 24 先交付独立的身份边界，规划 25 再消费。两单各自验证与审查。
- 独立预审发现 [入口守卫](../../../apps/api/src/common/access.guard.ts)依靠可构造的工作台头，[实时升级](../../../apps/api/src/modules/realtime/live.ts)单独处理。认证须覆盖这两处和原图、缩略图、流式合成及测试的独立请求。启用与重新解锁均须核对本人从容器取得的一次性码。共享模式恢复前提示仅在信任同机程序时使用。核对 [OWASP 逐请求授权](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html#validate-the-permissions-on-every-request)及[长连接会话失效](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html#session-management)。
- 不能把 `owner === 'local'` 当全部公共调用，也不能把新归属当工作台手选。逐处核对图文、定位、图像输出报告、流、长录音、实时复查、验证缓存与计量。复用[受理记录](../../../apps/api/src/modules/billing/billing.ts)区分请求是否已受理。用户选择已受理任务继续，包含排队图像首次发送，实时连接除外。停用不能用作紧急止付。
- 草案独立复核后明确模式切换作废旧码、只在签发时显示明文、项目音色按授权过滤后取首项。编辑快照与授权版本分开，改名不误断，停用再恢复也不放过旧票。HTTP 校验须识别重复原始头，并测试凭据缺失叠加坏 JSON、慢上传落库和等待锁期间授权变化。
- 维护 [HTTP](../../integration/README.md)、[实时协议](../../integration/realtime.md)、[SDK](../../integration/sdk.md)、[SDK 示例](../../../examples/sdk.ts)、[单文件直连示例](../../../examples/direct.ts)、[OpenAPI](../../../apps/web/public/openapi.json)、部署与用量说明。归档补 ADR 0008、ADR 索引及与 0004、0007 的适用范围，核对[产品边界](../../context/product.md)，保留规划 25 至 28、30、31 未交部分。
- 直连保留 Node.js 24 内置 API，核对所有 HTTP 分支和两条实时握手。参照 [Undici 的 WebSocketInit](https://github.com/nodejs/undici/blob/main/docs/docs/api/WebSocket.md#new-websocketurl-protocols)，在仓库 QA 实测项目头与子协议一起到达。浏览器工作台只凭会话绑定的短时票连接自己的路径，不传项目令牌。
- 外部调用已用 0，剩余 50。只用仓库隔离 QA 的模拟厂商和测试身份，绝不对个人实例发放、读取或变更凭据，不启用个人实例隔离。若确需已授权真实复验，先限定次数，按[项目协议第 14 节](../../../AGENTS.md#14-项目专属)逐批累计，不能挪用另一单额度。
- 按[验证指南](../../howto/verification.md)运行 `python scripts/gate.py`。每条鉴权和失败 AC 都关联到实际运行的仓库行为测试、命令与观察。隔离栈清理写入，不留令牌或样本。实看桌面渲染，登记人工项为 `blocked`。前向迁移只用既有 QA 设施，验证旧数据和重启，不手工操作个人库或卷。
- 全部门通过、[硬线独立审查](../../howto/final-review.md)完成后按[本机重部署](../../../deploy/deploy.md#本机重部署)自动打包、更新、验健康并清旧镜像。保留配置和既有模式，仅由服务按正常启动应用前向迁移。完成本地提交，工作树干净后交接。
- 本单交接后登记人工验收，按 `--impact AIG-025` 和 `--downstream AIG-025` 复核项目路径、权限、样本与未 Promote 改动，更新下游 plan，核对无重复执行后在项目主目录新开会话，原样发送 `执行 AIG-026，同场验收，按 docs/howto/relay.md「同场验收」。` 此后两单的验收、回修、归档交给 AIG-026。只在两单都归档、归档门通过且工作树干净后由批尾自动编排下一批。
