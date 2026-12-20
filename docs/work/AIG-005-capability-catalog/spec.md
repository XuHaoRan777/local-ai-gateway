# 只读查询公共能力并按相同规则校验调用

> ID：`AIG-005`
>
> 状态：`approved`

## 目标

落实[第一阶段 FIX-02 与 SYS-01 的静态部分](../../context/multimodal.md#第一阶段--已接入能力与公共契约)。本机调用方一次只读查询就能判断当前默认配置允许发起哪些操作、能选择什么参数。用同一配置下的实际请求核对目录。

## 非目标

- 不新增推理能力、模型类别、默认项或身份机制，不开放选模。视觉输入在公共对话正式支持前仍不可调用。
- 计划顺序 03 单独交付验证执行、最近结果、条件、时间及失效规则。本单文档明确未提供验证证据，调用方按未验证处理，不能将可发起请求显示为厂商已验证。
- 不重建 SDK、增加测试面板或公开工作台私有配置。

## 验收标准

- AC-01（`用户要求`）：无参数 `GET /v1/models` 仍通过改动前的严格响应校验，保留 `catalog`、`models`、默认标记、音色 ID、图像参数及已有字段语义。扩展查询一次取得相同两组数据和操作限制。未选择扩展视图的查询沿用旧响应。工作台的别名目录与助手选择保持可用。
- AC-02（`用户要求`）：分别呈现有依据的厂商支持情况、公共路径适配情况与当前配置可调用性。无依据的厂商能力标为未知。区分未配置、停用、不支持与可发起。即使旧字段 `vision: true`，也能看出公共对话目前不能提交图片。无相应组合的入口不得推断为可用。
- AC-03（`用户要求`）：可查询文本和图像的输入与输出限制。文本区分网关长度和厂商上下文。文生图与图生图分别解析默认项与参数，兼任时能对应到同一别名。改默认后新请求重新判定，原图像幂等恢复仍先于选模。
- AC-04（`用户要求`）：区分整段与流式合成，可查音色及参数范围。按省略格式、显式 WAV、显式 MP3 分别列可选采样率，不能取首项猜默认或把两张列表任意配对。文件识别可查格式和大小，实时语音可查音色、编码、声道、采样率、断句、打断和转录方向。
- AC-05（`用户要求`）：在相同配置下，目录允许的合法样例能通过公共入口的能力校验。已知不支持的格式、音色、输入类型和参数组合在联系上游前失败，原因可定位，无新调用或任务。缺可用默认时同样不外发。保留现有 400、422 分工与错误结构。
- AC-06（`用户要求`）：旧查询、扩展查询和健康检查均不发起厂商请求，不生成票据、任务、测试记录或调用计量。刷新不会将任何能力转为已验证。
- AC-07（`用户要求`）：公共响应不含非默认项、停用项的身份、助手配置、站点、模板、认证头、密钥、掩码或密钥版本。
- AC-08（`用户要求`）：业务请求携带 `Authorization` 时仍返回 403，不能读取扩展目录或凭此选模。
- AC-09（`用户要求`）：非法 Host 读取目录返回 `403 FORBIDDEN`。
- AC-10（`用户要求`）：携带不同源 Origin 读取目录返回 `403 FORBIDDEN`，包括同主机不同端口。
- AC-11（`用户要求`）：携带不允许的 Fetch Metadata 站点标记读取目录返回 `403 FORBIDDEN`。
- AC-12（`用户要求`）：关闭本机部署时，新旧目录查询均返回 `403 FORBIDDEN`。
- AC-13（`用户要求`）：公共路径中自报工作台身份的请求头或查询参数均不能扩大可见范围。
- AC-14（`用户要求`）：同步 OpenAPI、共享类型、HTTP 示例和错误处理。六类能力均有不可用或受限样例，已开放类别另有可调用样例。视觉正例留在 TXT-01，届时同步更新组合测试。不得拿工作台识图作公共路径正例。

## 验收方式

`B Agent 验收`

只验本机目录和网关预检行为。用隔离 QA 的模拟上游记录、公共请求、用量差值和旧响应 Schema 作证，不能得出真实厂商或账号已验证的结论。

## 结构与契约

旧响应封闭，直接加字段会破坏按旧版 OpenAPI 校验的客户端，因此由调用方显式选择扩展视图。

- `GET /v1/models` 增加可选查询 `view=capabilities`。仅在 `view` 唯一且精确匹配时，给原响应顶层附加 `operations` 数组。省略、未知或重复时均返回旧视图。`/studio/models` 不增加字段。AC-01、06 至 14。
- `packages/contracts` 增加扩展响应与操作条目的共享类型。每项含 `operation`、`providerSupport`、`adapted`、`status`，可选 `alias`、`limits`。有可见默认项时用 `alias` 关联旧目录，否则省略。AC-01 至 04、07、14。
- `operation` 取 `chat`、`vision`、`image_generate`、`image_edit`、`speech`、`speech_stream`、`transcription`、`realtime`。各一项，仅用于发现，不能作为新请求参数。视觉检查文本默认，流式检查合成默认。未列出的新能力或组合不对外承诺。AC-02 至 05。
- `providerSupport` 为 `true`、`false` 或 `null`，仅采用有依据的型号声明，未知或无可见配置时为 `null`。`adapted` 为布尔值，说明网关是否已开放该种公共输入。`status` 先区分无默认 `unconfigured`、模型或连接停用 `disabled`。默认启用后，入口未适配或无合法组合为 `unsupported`，至少一个合法组合可发起为 `callable`。单个组合失败不推翻整项。AC-02、05、06。
- `limits` 只在可发起时提供。按别名复用现有 `catalog` 和 `models` 的音色、参数、默认值与采样率。文本补 `maxMessages`、`maxMessageLength`、`maxTotalLength`、`maxOutputTokens`、`contextTokens`，未知上下文为 `null`。图生图与识别补 `formats`、`maxBytes`，图生图另有 `maxPixels`、`maxTotalBytes`。AC-03、04。
- 合成 `limits.formats[]` 每项含 `format` 和可指定的 `sampleRates`。目录中的 `format` 取 `mp3`、`wav` 或 `null`，其中 `null` 表示请求省略此字段，不允许在合成请求里传空值。采样率为空数组表示不可指定。按支持情况补 `volume`、`pitch` 的 `min`、`max` 及 `maxInstructionsLength`。AC-04、05。
- 实时语音 `limits` 补 `format`（`pcm_s16le`）、`channels`（1）、`modes`（`manual`、`auto`）、`interrupt`（布尔值）和 `transcript`（`output`，仅模型回复）。AC-04、05。
- 无新增数据库结构、部署配置键、验证存储和业务错误码。AC-01、05、06。

## 涉及的当前事实

- Promote `specs/gateway.md#外部项目接入` ← `context/multimodal.md#FIX-02`、`context/multimodal.md#SYS-01`
- Promote `specs/gateway.md#数据契约归档时再生成` ← `context/multimodal.md#SYS-01`

只读参考 [运行边界](../../specs/gateway.md#运行边界)、[项目权限](../../specs/gateway.md#项目权限)、[连接与模型](../../specs/gateway.md#连接与模型)、[对话与语音](../../specs/conversations.md)、[图像幂等](../../specs/images.md#任务与幂等)和[用量](../../specs/billing.md#token-用量)。

## 依赖

- AIG-004：packages/contracts/catalog.ts、packages/ai-core/src/speech/index.ts

## 批准记录

- 批准依据：用户原话「批准 AIG-004 和 AIG-005，提交编排材料，给我 AIG-004 的开工提示词。」
- 批准时间：`2026-12-20`
- 特殊授权：无。拟涉及硬线路径 `apps/api/src/modules/models/models.service.ts` 的目录查询与预检一致性，不改变授权范围。
- 归档产物：无
