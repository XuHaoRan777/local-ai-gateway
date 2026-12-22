# 按项目继承、指定或停用各用途的默认模型 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`blocked`
- 归档状态：`active`
- 当前任务：无。
- 阻塞：等待用户人工验收 AIG-026。
- 下一步：本会话接手 AIG-025 和 AIG-026 的同场验收。两单分别确认，确认哪个就同步并归档哪个。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 按项目和用途编辑、保存与恢复继承 | `done` | AC-01 至 04、13 至 19，迁移、工作台渲染、切换项目、权限及并发失败 |
| T02 | 项目读取实际选择与限制 | `done` | AC-05、08、12 至 18、23，旧目录、各视图、音色、验证和工作台对照 |
| T03 | 对话和图像走本项目目标 | `done` | AC-06、07、11、20、21，双项目同键、跨空间拒绝、重启、回滚及上游计数 |
| T04 | 合成、文件、长录音与实时走本项目目标 | `done` | AC-08 至 11、16、17、21、22，音色与增强组合、票据、实时复核与已受理任务 |
| T05 | 直连与 SDK 两项目组合复验，核对计量与兼容 | `done` | AC-01 至 24，契约、示例、全量机器门、真实渲染、所有越权行为、人工项 |
| T06 | 最终代码审查 | `done` | 独立审查迁移、项目权限、选模、失效、计量和测试，核对与上游实际交付差异 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01–T04 | passed | `python scripts/gate.py types lint` | `a5cf572a6b019749` | 接入迁移、工作台契约、票据与受理后通过。 |
| T05 | failed | `python scripts/gate.py types lint unit build` | `7217788bea0da72b` | lint、174 项单测与构建通过。改用当前编译目标支持的 Promise 写法、可写热词数组和收窄前校验，保留原断言。 |
| T05 | passed | `python scripts/gate.py` | `2ccf7454c2740238` | 首轮六门通过，工作流 187 项、单测 174 项，隔离栈已清理。运行期间补审修改了应用与项目测试，最终以新指纹复验。 |
| T06 | failed | `53c2ff9..b239e7d` | 独立 Subagent 两份只读审查 | 旧视图中未适配的识图仍受全局模型状态影响。已调整为项目实际目标并保留未适配。修正不同项目样本比较、全局切换早于 local 对照、别名误中键名的问题。补一次性码、停用后新旧快照、同模型越权、图文 JSON 拒绝及图像约束差异。 |
| T05 | passed | `python scripts/gate.py types lint unit build` | `4e3726578892395b` | 类型、lint、175 项单测、构建通过。含全局未选、模型或连接停用、默认冲突、旧识图视图不可扩大声明。 |
| T06 | passed | `b239e7d..6c9c598` | 独立 Subagent 只读补审 | 已核对两份审查提出的修复、补测及界面切换，未发现新增实质风险。 |
| T05 | passed | `python scripts/gate.py types lint unit build` | `2693c92e86fd9149` | 类型、lint、175 项单测、构建通过。实看首轮截图发现弹窗继承页头筛选器的 26% 上限，普通文本选择框仅约 40px。已局部覆盖样式，在 1440×900 桌面增加项目名与用途选择宽度断言。 |
| T05 | failed | `python scripts/gate.py qa` | `4e3726578892395b` | `public-api.ts` 工作台能力用例通过后，SDK HTTP 请求报 `Gateway transport`，未到项目桌面用例。隔离栈已清理，核对端口释放后按最终提交完整复跑，不改变超时或重试策略。 |
| T05 | passed | `python scripts/gate.py qa`、`python scripts/gate.py --status` | `4d2e881`，`2693c92e86fd9149` | 完整 QA 677.7 秒通过。六门有效，workflow 声明输入未变，沿用首轮 187 项。下列 QA 行均为本轮。升级夹具事务回滚，测试容器、网络、卷及镜像标签已清理。模拟厂商，真实外呼 0 次，余 50。 |
| T01 | passed | `python scripts/gate.py qa` | [升级](../../../tests/fixtures/upgrade.mjs)、[Chrome](../../../tests/e2e/projects.ts) | AC-01、02、13、24。007 至 008 旧项目、历史及全局项保留，覆盖表为空。实看 1440×900 四图，名称与 ID 完整，17 项，甲普通文本指定、停用、恢复时可调用数为 16、15、16。乙保持继承，甲迟到读写不污染乙的草稿和提示，设置不发模型请求。 |
| T01、T02 | passed | `python scripts/gate.py qa` | [编辑及目录](../../../tests/integration/project-defaults.ts)、[项目身份](../../../tests/integration/projects.ts) | AC-01 至 05、13 至 19。共享无新增字段。隔离后匿名、令牌混用或重复、一次性码、会话、编辑版本、任务凭据、票据及伪造身份不能替代项目令牌。项目不能读写管理项，跨源、未解锁、过期、退出均拒绝。输入错误 400、项目不存在 404、错项目或用途、混用全局版本、旧版本 409、无效目标 422。并发仅一笔成功，停用前后快照均不能写，恢复保留绑定。 |
| T02 | passed | `python scripts/gate.py qa` | [目录和样本](../../../tests/integration/project-defaults.ts)、[工作台](../../../tests/integration/capability-tests.ts) | AC-02 至 05、08、11、12、23、24。全局专用项停用时项目可独立指定，删模重建仍停用。所有扩展视图、基础目录、双图像、可见音色、SDK 和 OpenAPI 逐项核对。不可用项隐藏目标和样本。共用别名时甲乙结论分离，改绑、迟到完成、无关全局角色变化及手选和能力确认对照通过。 |
| T03 | passed | `python scripts/gate.py qa` | [实际调用](../../../tests/integration/project-calls.ts)、[资源](../../../tests/integration/project-resources.ts) | AC-06、07、11、14、20、21、23。甲乙普通文本分别为 route-chat 和 project-chat。甲图文 JSON 走识图，停用后 422，文本 JSON、流、工具回填和定位分别核对。图像参考数与 PNG 限制随目标。两项目同键各自受理，同项目异体 409，原键恢复原请求。相同或不同目标均拒绝跨项目原图、缩略图、图生图、图文、定位、任务输出和诊断。 |
| T04 | passed | `python scripts/gate.py qa` | [音频及三类实时绑定](../../../tests/integration/project-calls.ts)、[握手](../../../tests/integration/project-live.ts) | AC-08 至 10、14 至 17、21、22。合成、流、字级时间轴与文件、同步增强、增强长录音按各自别名计量，可见首音与无可用音色均核对。改绑后长录音重放保留原请求，他项目取回与取消均 404。错令牌、路径、工作台票、重放和改后切回均拒绝，甲连接失效，乙与工作台继续。 |
| T03、T04、T05 | passed | `python scripts/gate.py qa` | [受理竞态](../../../tests/integration/project-boundaries.ts)、[重启与对账](../../../tests/integration/projects.ts)、[项目示例](../../../tests/integration/project-live.ts) | AC-07、09 至 17、20 至 24。阻塞写入时首次覆盖后恢复、全局专用链往返、图像用途切回均 409，副作用快照不变。停用、撤销、换证和模式切换复核了目录、领票、会话、上传、重放和在途调用。重启后排队任务按原快照执行，未知状态不重发，项目用量与实际模型对账。直连及 SDK 的用途、对话和识别示例均运行，未输出令牌。 |
| T05 | passed | 在 deploy 下运行 `.\package.ps1 gateway`、[Compose 重建与健康检查](../../../deploy/deploy.md#本机重部署) | `0115430a98bc` | 核对本机配置与端口、活动调用 0，原配置与卷重建 gateway。运行镜像与 QA、latest 一致，127.0.0.1:8787 健康返回 `{"ok":true}`。旧镜像 `fb7171c8567b` 无容器引用，已删除并复核仅留 latest。未改变个人网关模式。 |
| T05 | blocked | 同场人工验收 | 本单 `evidence/验收对照.md` | AC-01 至 04、24，待用户核对甲乙切换、指定、单独停用和恢复继承，AIG-025 单独确认。 |
| T06 | passed | `6c9c598..4d2e881` | 弹窗与浏览器用例补审 | 独立 Subagent 核对宽度覆盖范围，原身份校验、项目切换与迟到读写用例均保留，无新增实质问题。 |

## 交接

- 和讨论时不一样的：无。17 项各自生效，单独停用普通文本后，图文、JSON、流和工具仍可能可用。
- 需要你测的：看本单 `evidence/验收对照.md`，核对甲指定、切到乙、甲单独停用与恢复继承的四张图和客户端结果。无需改个人网关或付费试调。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 接手时 `git status --short` 为空。已核对上游提交至 `53c2ff9`、五个消费路径、上游无回修及单元的正式规格基线。复核 `--impact AIG-026` 与 `--downstream AIG-026`，无其他下游，AIG-025 同场验收边界不变。两个单元各自确认，尚未 Promote。
- 版本按项目同用途、实际继承的全局专用项与基础角色、所用模型配置分开维护。单进程执行锁下提交后换代，核对模型角色与配置时只忽略不相关的默认标记。样本沿用原空间分组，独立指定的项目组不因同名全局角色变化而过期。工作台手选、测试和公共调用仍分开。项目设置读写只查模型配置和是否有密钥，不加载密文。

- 已按 `--impact AIG-025`、`--downstream AIG-025` 复核。上游 `eaa00e9`、`ef3cef7`、`5780754`、`8143b3b` 暂未 Promote，未改本单批准范围。[迁移 007](../../../apps/api/migrations/007.sql) 的 `projects.id` 是 UUID。资源、计量和样本用 `project:<uuid>`，同名、改名和换令牌不换归属。`projects.revision` 保护项目编辑，[Grant](../../../apps/api/src/modules/projects/grants.ts) 保护在途授权，二者都不能替代用途版本。管理端按经校验的路由项目读写，公共请求从服务端授权取项目。提交时仍由 `authorizedTransaction` 复核授权。图像先核对身份和原幂等键，再决定是否选取新目标。
- [目录](../../../apps/api/src/modules/models/purpose-settings.ts)依靠 `projectOwner()` 过滤公共音色。工作台编辑项目时身份仍是 `studio`，候选要按目标项目用 `systemVoices` 判定。保留[验证样本](../../../apps/api/src/modules/models/verification.ts)的归属与工作台目标绑定，改用途只影响相关样本和票据。[SDK](../../../packages/sdk/index.ts) 的可选 `projectToken` 已覆盖 HTTP 与两类握手。[隔离测试](../../../tests/integration/projects.ts)在同一 QA 栈末尾恢复共享，保留已停用的测试项目至栈清理。后续样本勿假设空库。上游人工对照已放在 `docs/work/AIG-025-project-isolation/evidence/验收对照.md`，请随本单一起交接。
- 接手 AIG-025 时先看提交、消费路径、未 Promote 的权限和回修、[全局用途选择](../../specs/gateway.md#外部项目接入)及工作树。由本会话接管两个 plan。上游实际差异在此记录，改变批准范围按项目协议处理。
- 独立预审指出现有[用途版本](../../../apps/api/src/modules/models/purpose-routing.ts)只覆盖全局十个专用项。[模型目录](../../../apps/api/src/modules/models/models.service.ts)还有基础默认、独立识别、双图像和音色分支。全部对照[现有回归](../../../tests/integration/purposes.ts)和实际受理，不能只核对某个视图。
- 继承按同一用途解析。全局「停用该用途默认」只影响继承者，项目独立指定不绕过模型、连接或项目停用。用途路由变更不影响工作台手选和全局测试。核对两项目同别名、同键、首次覆盖和切回时选模、编辑快照、票据与样本的有效范围。
- 复核后统一音色口径。隔离项目原首项为无授权自定义音色时，按项目实际可见清单首项选默认，允许显式选同清单其他系统音。无可见项的目标不可用。与上游一起检查直连、SDK 和工作台候选。
- 同步 [HTTP](../../integration/README.md)、[OpenAPI](../../../apps/web/public/openapi.json)、[SDK](../../integration/sdk.md)、[实时协议](../../integration/realtime.md)、[直连示例](../../../examples/direct.ts)和 [SDK 示例](../../../examples/sdk.ts)。验收用同一组隔离项目展示不同结果、匿名受限以及同键互不干扰。限额和分组对账由规划 26、27 完成。
- 外部调用已用 0，剩余 50。预计本单使用 0 次。只用仓库隔离 QA 的模拟厂商和测试身份，绝不对个人实例发放、读取或变更凭据，不启用个人实例隔离。若确需已授权真实复验，先限定次数，按[项目协议第 14 节](../../../AGENTS.md#14-项目专属)逐批累计，不能挪用另一单额度。
- 按[验证指南](../../howto/verification.md)运行 `python scripts/gate.py`。每条鉴权和失败 AC 都关联到实际运行的仓库行为测试、命令与观察。隔离栈清理写入，不留令牌或样本。实看桌面渲染，登记人工项为 `blocked`。前向迁移只用既有 QA 设施，验证旧数据和重启，不手工操作个人库或卷。
- 全部门通过、[硬线独立审查](../../howto/final-review.md)完成后按[本机重部署](../../../deploy/deploy.md#本机重部署)自动打包、更新、验健康并清旧镜像。保留配置和既有模式，仅由服务按正常启动应用前向迁移。完成本地提交，工作树干净后交接。
- 按[同场验收](../../howto/relay.md#同场验收)一次汇报两单的两行交接，各自登记人工项、反馈、确认与归档。确认哪个就归档哪个，共享目标只同步已确认变化，不回写归档单元。两单都归档并通过 `--archive-gate` 后，核对工作树、待办和已有会话，按[自动衔接](../../howto/multimodal-batches.md#自动衔接)仅启动一个主目录编排会话。
