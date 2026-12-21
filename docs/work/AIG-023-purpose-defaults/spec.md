# 在设置中按用途指定全局默认模型并查明选模原因

> ID：`AIG-023`
>
> 状态：`approved`

## 目标

交付[规划 23 · SYS-02](../../context/multimodal.md#第五阶段--多项目与音色扩展)的全局部分。用户在桌面设置中指定各用途的默认模型，调用方可在发起请求前知道会选谁、依据和组合限制。老配置升级后继续选原模型。

## 非目标

- 项目身份、继承与覆盖留给规划 24、25。此处只配置全机共享的公共调用，不更改工作台手选、助手、旧数据归属、访问范围、服务与计费。
- 不新增推理能力、转发链、探测或降级。分割、遮罩编辑、独立对齐等未接入项不提供默认入口。工作台批量测试由规划 29 交付。

## 验收标准

- AC-01（`用户要求`）：设置中按用途看到配置、实际选项和原因。能让同一模型兼任多项，也能把其中一项单独改给另一模型。原有文本、文生图、图生图、合成、文件转写、实时对话和独立实时识别默认项原样保留。升级、刷新、重启、复制和切换任一项均不误改其他独立项。
- AC-02（`AI 定`）：按下表从现有合法请求判定唯一用途。新增用途初始明确显示跟随哪一项，可单独指定、停用或改回跟随。改基础默认前能看出哪些用途会随之变动。停用模型或连接保留绑定，删除指定模型使绑定停用，同名重建不复用。指定项失效不改走基础项。
- AC-03（`用户要求`）：图文加 JSON 一次选定识图模型，同时校验图片、协议和输出结构。定位、工具、音色与格式、时间轴、增强或异步转写、实时方向也在各自同一目标上检查全部条件。即使其他模型单独满足部分条件也不拆单、改参、转投或重发。核对真实发送目标、请求 ID 和用量记录相符。
- AC-04（`AI 定`）：新只读目录和桌面设置按同一配置解释来源、可用性和限制。未设、显式停用、连接或模型停用、重复默认和不支持可区分。新用途视图的不可用项不暴露身份，原视图保留各自可见性。所有公共项不暴露内部地址、厂商模型 ID、目标引用或凭据。目录和用途设置操作不解密密钥、不外发、不领票、不创建任务、计量或验证样本。
- AC-05（`用户要求`）：旧请求无需新字段、模型名或密钥。原目录、专用视图、音色查询和验证响应通过既有严格契约。未设专用项时旧结果不变。分开指定后旧视图按实际操作展示，不能把别处的 JSON、流式音色或验证结论挂到旧别名。直连和同版本 SDK 能查完整用途并以相同输入得到相同选模结果。
- AC-06（`AI 定`）：非法输入及互斥组合沿用原 400、超限沿用原 413 等状态。缺唯一可用默认目标和原已如此分类的组合返回 `422 UNAVAILABLE`，保留已有 `422 VOICE`、`STREAM`、`FORMAT`、`OPTIONS` 等具体错误。受理前选定的用途映射、模型、配置或凭据已变化时拒绝过期请求（409），不向新旧站点发送。上述拒绝均无上游、任务、票据、计量或验证写入，按既有诊断区分输入和选模。
- AC-07（`用户要求`）：提交后新请求按新配置。已受理的在途调用、图像任务与长录音仍用原受理依据，原键同体恢复不重选、不重复计量，异体冲突。实时票据握手与已有会话按原规则复核有效目标及版本，失效拒连或断开，不迁往新模型。工作台已选目标和已开始的对话不被公共用途重定向。
- AC-08（`AI 定`）：验证按实际用途、别名和已有条件分组。仅提交成功的有效变更使受影响组过期，改回或旧请求迟到不恢复。验证头、未标记、主动取消、失败、同值保存、回滚、停用、删除、重启和共享连接拆分保持现行规则。覆盖同一模型兼任和专用切走再切回。
- AC-09（`AI 定`）：未启用本机服务、非法 Host、跨源或跨站的查询及写入分别拒绝。新入口携带 Authorization 拒绝。均不改配置、不外发。
- AC-10（`AI 定`）：缺少工作台同源标记或专用头均不可读取管理信息或写默认项。公共路径无写入口，公共推理自报 `model` 仍拒绝，自报项目、别名、用途或工作台标记均不能改变归属和选模。
- AC-11（`AI 定`）：新写入口拒绝未知用途、错误模式、越类模型、无效或不支持的指定目标及过期编辑。并发修改同一旧快照不得静默覆盖，失败不留下半次切换，不改变样本、模型配置或密钥。
- AC-12（`AI 定`）：更换默认后跨空间读取或引用素材、按 ID 查其他空间任务仍拒绝，不泄露原请求关联。同一幂等键在不同空间各自独立，不能恢复其他空间的任务。失败和取消沿用原计量、脱敏及重复计费风险提示。
- AC-13（`AI 定`）：无效长录音凭据不可查询或取消任务，跨用途、过期和重复票据分别拒绝握手，不外发、不新增调用、不暴露原结果。

## 验收方式

`A 人工验收`。Agent 用仓库行为测试逐项验证拒绝、竞态、兼容、真实渲染与计量。用户在设置中核对独立切换、跟随、停用及组合选模说明，与工作台能力测试同场分别确认。

## 结构与契约

| 原有基础默认 | 可独立指定的用途 | 选择条件 |
| --- | --- | --- |
| `chat` | `vision`、`structured`、`chat_stream`、`chat_tools`、`image_detect` | 定位独立。对话先拒绝非法组合，流和工具各走专项。整段任一轮含图片走 vision（含 JSON），无图 JSON 走 structured，其余走 chat |
| `speech` | `speech_stream`、`speech_alignment` | 流式、同次字级对齐分别命中，整段二进制走基础项 |
| `transcription` | `transcription_detailed`、`transcription_job` | 长任务含基础和增强都走任务项，同步传增强选项走详细项 |
| `realtime` | `realtime_transcript` | 显式请求分轮转录走专项，其余走基础项 |
| `image_generate`、`image_edit`、`realtime_asr` | 无 | 按已有各自路径选取，互不继承 |

- 共享用途枚举见上表（`AI 定`）。基础项沿用 `models.cfg.primary` 和 `editPrimary` 及原保存入口。前向迁移 `006` 新建 `purpose_defaults`，仅含专用 `purpose text` 主键（约束为表内十个专用值）、可空 `alias text` 外键指向 `models.alias`，删除置空。无行跟随表中基础项，空值停用，有值仅取该别名。无旧数据回填、其他索引或环境键。对应 AC-01、02、07、11。
- 按用途查询（`AI 定`）使用 `GET /v1/models?view=purposes` 和 SDK `purposes()` 返回 `purposes[]`，每项含 `purpose`、`base`、`source`（`default`、`inherited`、`assigned`、`off`）、原四态 `status`、`reason`（选中、缺省、主动关闭、模型或连接停用、冲突、能力不符）。仅可调用项给 `alias` 和适用的 `limits`、`voices`、`verification`，复用已开放参数、格式、音色与验证条件。单一精确视图名生效。HTTP、OpenAPI、共享类型、SDK、直连及可运行示例同步。对应 AC-02 至 05、08 至 10。
- 兼容旧客户端（`AI 定`）时，旧目录不加字段。`chat` 的 `responseFormats` 仅列当前别名实际承接的格式，跨别名的纯文本 JSON 查 `structured`。`vision` 自行声明可用格式。旧音色项仅在同一目标实际可用时带流限制，独立流式、对齐和增强实时的音色按各自目录查询。不扩大基础目录的可见范围，旧未适配或不可用条目不因新绑定额外暴露专用模型。推理入参、错误体和验证头不变。对应 AC-03 至 08、12、13。
- 工作台设置（`AI 定`）在 `GET /studio/settings` 增加 `purposeDefaults[]`，含用途解析、配置的别名、可选目标和不透明的编辑快照 `revision`。`PUT /studio/purpose-defaults` 单项提交 `purpose`、`mode`（`inherit`、`assign`、`off`）、仅指定时的 `alias` 和 `revision`，返回更新后该项。按原设置守卫和配置锁校验，快照过期 409，非法输入 400，目标不可用 422。无新增认证、外部回调或计费字段。对应 AC-01、02、04、06 至 11。

## 涉及的当前事实

- Promote `specs/gateway.md#连接与模型` ← `context/multimodal.md#SYS-02`
- Promote `specs/gateway.md#外部项目接入` ← `context/multimodal.md#SYS-02`
- Promote `specs/gateway.md#数据契约归档时再生成` ← `context/multimodal.md#SYS-02`
- Promote `specs/conversations.md#对话与助手` ← `context/multimodal.md#SYS-02`
- Promote `specs/conversations.md#语音合成` ← `context/multimodal.md#SYS-02`
- Promote `specs/conversations.md#语音识别` ← `context/multimodal.md#SYS-02`
- Promote `specs/conversations.md#同步增强转写` ← `context/multimodal.md#SYS-02`
- Promote `specs/conversations.md#长录音任务` ← `context/multimodal.md#SYS-02`
- Promote `specs/conversations.md#实时语音` ← `context/multimodal.md#SYS-02`

只读核对[运行边界](../../specs/gateway.md#运行边界)、[项目权限](../../specs/gateway.md#项目权限)、[密钥](../../specs/gateway.md#密钥与保存)、[图像幂等](../../specs/images.md#任务与幂等)、[定位](../../specs/images.md#目标定位与坐标)、[独立识别](../../specs/conversations.md#独立实时识别)与[用量](../../specs/billing.md#token-用量)。

## 依赖

- AIG-005：`packages/contracts/operations.ts`、`apps/api/src/modules/models/operations.ts`
- AIG-006：`apps/api/src/modules/models/verification.ts`
- AIG-009：`packages/sdk/index.ts`、`examples/sdk.ts`

## 批准记录

- 批准依据：2026-12-21 [用户分批指令](../../howto/multimodal-batches.md#用户授权)「007、008 已完成，剩下的 26 项也按这个方式分批自动串行开发，能一起验收的就一起验收，涉及重大决策再问我。」本批按项目协议第 14 节记录，`AI 定` 仅限规划范围内的实现和验收细节，两单同场、分别确认。
- 批准时间：`2026-12-22`
- 特殊授权：沿用[项目协议第 14 节](../../../AGENTS.md#14-项目专属)，无额外授权。
- 归档产物：无
- 接力探针（2026-12-22）：本批本地提交和自动开会话已有授权。样例经 `git hook run commit-msg` 通过，`--env-keys` 缺失 0 项。已核实 Codex 本地项目 `F:\project\codexu-ai-gateway` 可在主目录新开会话，沿用 `master` 串行执行。改为用户手动的项目为无。
