# 通过 HTTP 或可选 TypeScript SDK 独立接入本机网关 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：本单已通过验收和独立审查。归档门通过后按分批指南自动开新会话编排 07、08。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 独立导入、查询本机能力并辨认失败 | `done` | AC-01、02、07、09 至 17。对照现有公共契约，验证外部调用方无私有依赖、只读零外呼、本机目标限制和各项拒绝路径。 |
| T02 | 提交与恢复两种图像任务，上传和下载素材 | `done` | AC-04、05、07、09、15 至 21。隔离 QA 对照任务、键冲突、部分结果、待核实、停止等待、跨空间原图与缩略图读取、素材引用、任务查询、二进制及用量。 |
| T03 | 从文本、转写到整段及流式音频 | `done` | AC-02、03、05、07、17。实测首段时机、主动取消、途中断流、类型和音色、失败不重试、验证标记及计量。 |
| T04 | 领票、连接和结束实时语音 | `done` | AC-06、07、09 至 13、16、17、22 至 28。用本机 WebSocket 验证帧顺序、打断、关闭、握手拒绝、升级后失效与日志脱敏。 |
| T05 | 交付可运行的 SDK 和直连示例及升级说明 | `done` | AC-01、02、07、08。按文档从独立消费目录运行同版本示例，严格检查类型和 HTTP 对照，证明旧下载路径保持 404。按规划共用边界汇总 01 至 06 的契约兼容、用量、示例与测试对应关系、真实复验及剩余限制。 |
| T06 | 最终代码审查 | `done` | B 方式，取得完整机器门结果及全部 AC 证据后由未参与实现的上下文审查最终差异并记录复验。 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01、T02、T03、T04、T05 | passed | `python scripts/gate.py types unit` | `840e0f8826c02d7b` | AC-01、05、07、09、14。独立目录复制公开包后以 NodeNext 严格检查两份示例。本机双接收方实测地址、路径、票据归属、HTTP 和 WS 307 均未转发。未发、等头、流超时、主动取消和退出读循环均释放连接。未启用本机时逐路拒绝，GET 健康例外。补完 QA 用例后重跑全门。 |
| T01 至 T05 | passed | `python scripts/gate.py` 中的 workflow、types、lint、unit、build | `acc033e12e2efce2` | 工作流 187 项、单测 80 项。含独立目录严格检查、Node 24 本机受控连接、OpenAPI 与 HTTP 示例对照，QA 单列。 |
| T01、T05 | passed | `python scripts/gate.py` 中的 qa | `acc033e12e2efce2` · [直接调用](../../../tests/integration/public-api.ts)、[SDK](../../../tests/integration/sdk.ts)、[来源](../../../tests/integration/routes.ts) | AC-01、02、07、08、10 至 17。独立 Node 24 目录两个示例均可发现、400 INVALID、对话和实时，模拟对话各一次上游和 120 Token，实时各一次和 11 Token。15 个 HTTP 响应对照 OpenAPI。无默认、参数错、组合错、超限及指定模型被拒绝，查询和拒绝前后样本、任务、上游与计量不变。非法 Host、异端口 Origin、站点标记和 Authorization 均拒绝。Chrome 工作台及旧下载三路 404 通过。 |
| T02 | passed | 同次 qa | [图像对照](../../../tests/integration/sdk.ts) | AC-04、05、07、09、15 至 21。上传、文生图、停止等待后同键取回原任务，一次上游与计量，改变 operation 得 409。两张参考图按序，编辑恢复一次计量，缺图、失败、待核实分开，原图与缩略图逐字节核对。工作台原图、缩略图、引用和任务查询分别 404，附工作台头仍无法读取。 |
| T03 | passed | 同次 qa | [音频对照](../../../tests/integration/sdk.ts)、[音色回归](../../../tests/integration/voices.ts) | AC-02、03、05、07、17。实际文件转写，WAV、MP3 和原始音色，显式验证与默认不验证。首 417 字节时上游仍在等放行，取消不覆盖样本、首段前 502 和中途断流分别可辨，四次合成四次上游、三次失败。 |
| T04 | passed | 同次 qa | [SDK](../../../tests/integration/sdk.ts)、[握手](../../../tests/integration/modalities.ts)、[过期及换密钥](../../../tests/integration/public-api.ts) | AC-06、07、09 至 13、16、17、22 至 27。有效票据配非法来源、Host、认证头、站点标记、错协议或顺序均 403。无效、过期、重放和工作台缺 Origin 各 403。切默认后旧票据未就绪、CONFIG_CHANGED 关联领票请求并 1011，无新调用。仅换密钥亦失效。按 ready 采样率传 PCM，打断后第二轮完成，1000 关闭，计一次、11 Token。 |
| T04、T05 | passed | `python scripts/gate.py` 全部门通过 | `acc033e12e2efce2` · [票据验证](../../../tests/integration/verification.ts) | AC-28。握手伪造工作台头或验证头不改归属和意图，公共会话计入本机、工作台会话不计入，直接断开和空闲超时不覆盖验证。QA 栈 `632612484922` 已随脚本清理容器、网络、卷及镜像。 |
| T06 | failed | `edb77be` · 独立 Subagent 只读审查 | [最终审查](../../howto/final-review.md) | 对照 AC-01 至 28、完整差异和机器门。AC-05 首次读取前或等待后续分段时退出迭代不能及时释放连接，其他项未见阻塞。 |
| T03 | failed | `python scripts/gate.py unit` | `72541d34216f639c` | 无调用方超时的真实回环 HTTP 连接上复现，未调用 next 即 return 后服务端 1.5 秒内未收到关闭。 |
| T03 | passed | `python scripts/gate.py types lint unit build` | `56fdb219fdc937bb` | 先取消请求再结束生成器。未开始读取和下一次读取挂起两种时机都观察到连接关闭，挂起读取报告 cancelled。 |
| T01 至 T05 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/gate.py --status` | `56fdb219fdc937bb` | 修复后五门全过，workflow 输入未变沿用 `acc033e12e2efce2`。再次验证全部 SDK、直连、工作台及计量场景，QA 栈 `5005a81c2206` 的容器、网络、卷和镜像已清理，18787、19090 无监听。 |
| T06 | passed | `edb77be..ea4287f` | 独立 Subagent 补审 | 原审查者复核 AC-05 修复、两种退出时机、单测及 QA 证据，确认连接释放且无新增问题。合并首轮全量审查，AC-01 至 28 通过。 |

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

### 第一阶段交接

| 规划 | 公共契约、兼容与用量 | 示例与验证 | 真实复验及限制 |
| --- | --- | --- | --- |
| 01 | 只修千问 Plus 特定 WAV 占位长度，合成仍按请求计一次。 | [合成参数](../../integration/README.md#语音合成)、[下载及 Chrome 解码](../../../tests/integration/public-api.ts) | [原配置](../../context/multimodal.md#第一阶段--已接入能力与公共契约)默认、WAV 16/24 kHz、MP3 24 kHz 通过，不能外推。 |
| 02、03 | 保持默认目录，显式扩展能力、验证视图。只读不外发，验证复用一次调用，配置变更失效。 | [按条件查询](../../integration/README.md#最近验证)、[旧目录契约](../../../tests/unit/public-contract.ts)、[验证时序](../../../tests/integration/verification.ts) | 隔离结果为 mock，不能当账号可用性。 |
| 04 | 设置试转写按文件格式独立结论，按请求计量。公共 multipart 保持原样。 | [上传示例](../../integration/README.md#语音识别)、[隔离回归](../../../tests/integration/transcription-check.ts) | 本机缺已配置识别服务，真实转写未验。 |
| 05 | 只读音色单独查询，合成与实时分用途传原始 ID，试听按合成计。 | [音色查询](../../integration/README.md#音色查询)、[试听和选音](../../../tests/integration/voices.ts) | 既有千问 Plus 整段试听取得完整 WAV，未覆盖全部型号与音色。 |
| 06 | 沿用全部公开路由、错误与用量语义，网关不分发 SDK。 | [运行步骤](../../integration/sdk.md)、[HTTP 和 WS](../../../examples/direct.ts)、[SDK](../../../examples/sdk.ts)、[组合回归](../../../tests/integration/sdk.ts) | 只支持同提交 Node 24 调用方。仅隔离 QA，无真实外呼，累计已用 0 次，剩余 50 次。 |

### 实现依据

- 归档对账核实 `edb77be`、`ea4287f`。无交付后回修、未同步修正或依赖本单的活动单元。既有工作台、路由、认证、存储与计量不变，SDK 未被网关运行代码引用，无需重部署。后续新增公共能力须随单元更新 SDK 和直连示例。

- 保留 `packages/contracts` 的类型引用，避免另抄目录、用量和输入定义。本地导入按 Node 24 可直接擦除的 TS 写，运行只依赖 ws。HTTP 直连 IPv4 回环，不读代理、不跟随跳转。会话冻结并绑定到领票的客户端，握手拒绝仍能从 ws 取得原始 HTTP 状态。

- [规划 06](../../context/multimodal.md#第一阶段--已接入能力与公共契约)承接 DEV-01。SDK 随仓库交付，支持 Node.js 24 和同一版本网关。直接接入保留，旧下载地址继续由[浏览器回归](../../../tests/e2e/empty.ts)检查。无需为版本声明增加网络接口，文档标明匹配办法与升级步骤。
- 按[接入指南](../../integration/README.md)、[实时指南](../../integration/realtime.md)、[契约校验](../../../tests/unit/public-contract.ts)和[公开接口回归](../../../tests/integration/public-api.ts)组织示例与测试。优先复用现有公开类型。核对独立消费时的 TypeScript 解析和实际运行，防止只在网关仓库别名下可用。
- 开单独立复核确认，仓库内分发无需恢复旧下载入口。同版本按构建来源提交核对。工作台原图、缩略图、引用与任务查询分开取证。用[实时回归](../../../tests/integration/modalities.ts)区分升级前 403 和升级后错误关闭，避免把握手成功当作模型可用。
- 按[回归与复验](../../howto/verification.md)经 `python scripts/gate.py` 取得完整机器门结果，客户端变化包含 qa。隔离写库注明清理。仅在影响本机网关实际运行时按[项目协议第 14 节](../../../AGENTS.md#14-项目专属)重部署。外部 API 初始已用 0 次，剩余 50 次。优先用隔离模拟，所有真实复验按项目授权逐批计数。
- 本单是独立 B 单元。完成独立审查、Promote、归档提交与 `--archive-gate` 后，按[多模态自动衔接](../../howto/multimodal-batches.md#自动衔接)在同一项目主目录自动新开下一批编排会话，优先规划 07、08 同场验收。先确认无重复后继，发送指南中的原文并确认已启动。用户已授权后续批次，不必再问是否继续。
