# 在多轮公共对话中按顺序引用图片素材

> ID：`AIG-010`
>
> 状态：`approved`

## 目标

交付[规划 07 · TXT-01](../../context/multimodal.md#第二阶段--文本与多模态理解)。同机调用方可用公共接口按原顺序提交多轮文字与已上传或生成的图片，并在调用前查询当前默认模型可用的组合。

## 非目标

- 不改工作台对话、助手、素材生命周期和访问范围，不接受远程 URL、文件路径或内联图片输入。不增加图像生成、会话持久化、结构化输出、流或工具。

## 验收标准

- AC-01（`用户要求`）：原字符串请求、响应与选模兼容。单图、多图对比和跨轮追问均可用。图在前、图在后、交错、重复和末轮仅文字均按轮次、角色和块原序发出，不丢图、不移到末轮。调用方每次携带上下文。
- AC-02（`AI 定`）：只扩展公共 user 消息。非空数组可含文字或图片，纯文字数组按块原序无分隔拼接为该轮文本，非视觉型号也可使用。原角色、系统首位、末条用户、条数、输出和温度限制不变，文本块按单条合计及全请求累计 UTF-16 码元。空白文字、空数组、非法角色或块、非 UUID、额外字段、指定 model、开启流或用 URL、路径、内联数据作为图片源返回 400。普通文字中可含链接，不取回链接内容。
- AC-03（`用户要求`）：仅解析 local 同空间可用上传和生成原图。即便附带工作台标记也不能引用 studio 或旧空间素材，任一越权引用与未知 ID 同为 404，不暴露存在性。自报归属无效。
- AC-04（`AI 定`）：工作台对话拒绝新块，助手沿用原图片与专用系统指令，公共对话不继承助手指令。非法或重复验证头拒绝。
- AC-05（`用户要求`）：已清理、隐藏或删除不可用素材，原图缺失、损坏、格式不符、非静态、尺寸或数量和总量超限均在发送前失败。UUID 大小写等价，重复引用按次数累计。任何一张失败都不得发送部分内容。不可见或不存在返回 404，记录存在但缺文件返回 410，损坏或超出图片限制返回 400。
- AC-06（`AI 定`）：本批仅对 Chat Completions 和 Responses 的精确上游 ID gpt-6.3-astra 且默认配置开启识图时开放图片输入。新目录与实际预检共用同一规则。无默认、停用、冲突、未知型号、未适配协议或未开启识图均拒绝图片请求，不改纯文本可用性。型号声明与本机可发起、真实中转结果分开。不得凭别名、助手开关或兼容协议推断厂商能力。
- AC-07（`AI 定`）：新视图一次只读取得能力、组合限制与最近验证。原三种目录请求按旧 OpenAPI 通过，旧视图只描述原输入集。显式标记的含图调用仅更新 vision 组，和 chat 分开。沿用受理顺序、变更失效、取消不覆盖、重启清空。查询不读凭据、不外发、不计量。
- AC-08（`用户要求`）：上述拒绝均零上游请求、零受理计量且不改验证。正常请求只向所选连接发送一次，不交出素材 ID、路径和归属。上游拒绝、错误正文、空输出、超时、取消和响应未知分别验证请求 ID、错误、外发次数、受理及已知 Token，不重试、不换模。新块请求受理前已观察到断连则不外发、不计量。受理后客户端停止等待不撤销上游，按实际终态只记一次，不更新已取消的验证。解析失败前保留上游已报有效 Token（含空正文）。日志、错误和验证记录不含原文、图片、素材 ID 或密钥。
- AC-09（`AI 定`）：直连与同版本 SDK 均有可运行的上传、目录与多轮图文示例，类型、OpenAPI、接入文档、实际请求、响应和错误一致。隔离 QA 检查发往模拟上游的每轮内容与字节次序，回归旧助手、原目录和旧调用。
- AC-10（`AI 定`）：图文请求携带业务 Authorization 返回 403，不受理、不外发。
- AC-11（`AI 定`）：跨源 Origin（含同机异端口）返回 403，不受理、不外发。
- AC-12（`AI 定`）：跨站 Fetch Metadata 返回 403，不受理、不外发。
- AC-13（`AI 定`）：非法 Host 返回 403，不受理、不外发。

## 验收方式

`A 人工验收`

仓库行为测试覆盖所有失败、权限边界与调用计量。用户在同场核对真实默认配置下两张可区分的非敏感图片交换顺序、跨轮追问的语义和对应关系。真实条件受限时单列缺口。

## 结构与契约

- `POST /v1/chat/completions` 的 `messages[].content` 保留字符串，user 另可传有序数组，元素为 `{type:"text",text}` 或 `{type:"image_asset",assetId}`。响应不变。共享输入与 SDK `chat` 同步。AC-01 至 05、09。
- `GET /v1/models?view=multimodal` 唯一精确值显式选择，SDK `multimodal()`。同 verification 视图的四个顶层字段，独立共享类型。新版 `operations` 开放 vision 适配，可调用的 chat、vision 在原文本限制上列 `responseFormats` 字符串列表（本单仅 text，未知值不可选），vision 另列 整次请求 `maxImages` 4、`formats` png/jpeg/webp、`maxBytes` 12 MiB、`maxPixels` 3200 万、`maxTotalBytes` 24 MiB。数字按字节或像素。AC-05 至 07、09。
- 新视图 `verification` 对可调用 chat、vision 按操作和输出格式分组，`conditions.format` 为 text，vision 有结论时另含 `imageCount`。纯文本沿用原样本，新视图投影格式，旧视图不变。AC-07、08。
- 复用 400 INVALID、404 NOT_FOUND、410 MISSING、422 UNAVAILABLE、502 FORMAT 及现有错误与用量结构。无新增表、迁移、密钥或配置键。AC-02 至 08。

## 涉及的当前事实

- Promote `specs/conversations.md#对话与助手` ← `context/multimodal.md#TXT-01`
- Promote `specs/conversations.md#没有的`
- Promote `specs/conversations.md#数据契约归档时再生成`
- Promote `specs/gateway.md#外部项目接入`
- Promote `specs/gateway.md#数据契约归档时再生成`

只读参照[项目权限](../../specs/gateway.md#项目权限)、[运行边界](../../specs/gateway.md#运行边界)、[存储与删除](../../specs/images.md#存储与删除)、[用量](../../specs/billing.md#token-用量)。

## 依赖

- AIG-005：packages/contracts/operations.ts、apps/api/src/modules/models/operations.ts
- AIG-006：apps/api/src/modules/models/verification.ts
- AIG-009：packages/sdk/index.ts、packages/sdk/types.ts、examples/direct.ts、examples/sdk.ts

## 批准记录

- 批准依据：2026-12-21 用户原话「007、008 已完成，剩下的 26 项也按这个方式分批自动串行开发，能一起验收的就一起验收，涉及重大决策再问我。」按[分批授权](../../howto/multimodal-batches.md)确定本批契约与验收细节，未增加额外建议项。
- 批准时间：`2026-12-21`
- 特殊授权：无。沿用项目协议第 14 节限额，不包含推送、直接操作个人库卷、改配置或另接服务。
- 归档产物：无
- 接力探针（2026-12-21）：主目录 master 本地提交已授权，git hook run commit-msg 样例退出 0，--env-keys 缺 0 键，Codex 本地项目主目录可自动新开会话，本次编排即由上批启动。改为用户手动：无。
