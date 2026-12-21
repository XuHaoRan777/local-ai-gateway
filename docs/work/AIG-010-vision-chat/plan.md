# 在多轮公共对话中按顺序引用图片素材 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：已同步图文行为，结构化输出由 AIG-011 接续归档。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | TXT-01 发现可用组合并按轮组装图片消息 | `done` | AC-01、02、06、07，旧契约、目录、验证和两种上游请求测试 |
| T02 | 同空间原图预检、失败与计量 | `done` | AC-03 至 08、10 至 13，混合引用、守卫、上限、上游计数、取消与用量差值 |
| T03 | 直连与 SDK 复现多轮追问 | `done` | AC-01、09，OpenAPI、示例、隔离 QA 和真实条件记录 |
| T04 | 最终代码审查 | `done` | 按审查指南独立复核失败路径实现、测试及命中硬线路径的差异 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01、T03 | failed | `python scripts/gate.py types lint unit` | `a00c93141c058d22` | SDK 示例需同时收窄操作名和状态，独立消费者同样报错。已补判断，随全量重验。 |
| T01 至 T03 | passed | `python scripts/gate.py workflow types lint unit build` | `94e2c4a35b39750c` | 工作流 187 项，单测 82 项，含独立 SDK 和直连消费者类型检查。后续改动重验受影响门。 |
| T01 至 T03 | passed | `python scripts/gate.py qa` | `94e2c4a35b39750c` | 首轮通过，隔离 QA `f2695cb64a62` 已清理。旧版助手、目录、文字、上传与生图回归通过。修复审查问题后另跑新版。 |
| T04 | failed | `git diff 16b73bd` 与新增文件 | 首轮实现 | 独立 Subagent 复现大拒绝正文截断丢失 Token、带部分正文的明确失败被误判成功、损坏 PNG 和 JPEG 仍能生成缩略图。已修复并增加用例，另补双默认与停用请求。 |
| T01 至 T03 | passed | `python scripts/gate.py types lint unit build` | `19e991a0ff23a082` | 82 项单测，覆盖 UTF-16 边界、非法块和角色、精确型号、协议与旧助手。workflow 输入未变，沿用首轮记录。 |
| T01 至 T03 | passed | `python scripts/gate.py qa`、`python scripts/gate.py --status` | `19e991a0ff23a082` | AC-01 至 13 机器部分通过。Chat Completions 与 Responses 逐轮核对 4 次引用的原图字节，纯文字拼接和旧目录兼容，直连与 SDK 各发两轮。跨空间、隐藏、缺失、损坏、超限、默认项冲突、停用及来源拦截均零调用。阻塞写入后断连回滚，受理后取消只计一次且不改验证。拒绝及空输出保留 13 Token 和输出零值，未知用量为空。隔离项目 `66286eba10ef` 容器、卷、网络及标签已清理。 |
| T03 | passed | `deploy/package.ps1 gateway`、Compose 重建、`GET /health`、`GET /v1/models?view=multimodal` | `05c159a48b99` | 在途 0，保留原有配置和卷，回环端口 8787，容器 healthy，健康 ok。只读目录 chat 和 vision 均 callable，格式 text。旧镜像 `7b9818d83a14` 已删除，仅留 latest。未用个人实例做业务回归。 |
| T03 | passed | 同场人工验收 | [双图追问](../../integration/sdk.md#双图追问) | 2026-12-21 用户确认「010、011 都通过」。Agent 未调用真实厂商，人工调用次数未提供。 |
| T04 | passed | `48b68d0` | [最终审查](../../howto/final-review.md) | 独立 Subagent 复核硬线、失败路径实现和测试。内存复验大错误正文用量、部分正文失败、PNG CRC 和 JPEG 结束标记，未见遗留问题。主会话复核差异和最终机器门。 |

## 交接

- 和讨论时不一样的：无。
- 需要你测的：用两张可区分的非敏感图片交换顺序并跨轮追问，核对真实默认模型的回答是否始终对应正确图片。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 交接后无回修。复核 AIG-011 八处消费路径，图文顺序、素材与受理边界不变，验证按格式拆分。最终代码指纹 `daa185a55d5edabf` 六门通过，覆盖图文回归，隔离栈已清理。

- 2026-12-21 交接核对 `--impact AIG-010` 和 `--downstream AIG-010`。AIG-011 八处消费路径都存在，未发现待同步修正或回修。两单共享对话、外部接入和契约小节，尚未 Promote。AIG-011 继续按格式扩展 `TextSample`、`verification` 的 text 分组和 OpenAPI 上限，纯字符串结构请求也需覆盖受理前检查。普通文本可按长度结束，结构模式须另核对完整 HTTP 及协议终态，不能沿用缺少结束标记即按 stop 返回的规则。批准范围无变化。

- AIG-010 使用独立 `MultimodalCatalog`，旧视图仍只投影 chat 的 text 组。请求由 `textCapabilities` 核对精确型号、协议与开关。原图载入后，在同一受理事务内复查可见性、凭据版本和断连，受理后不因客户端取消重发或撤销。拒绝正文沿用 1 秒诊断期限，采集用量时上限同 JSON 响应 64 MiB，超出或未取得完整 JSON 的用量未知。

- 2026-12-21 编排基线为 `69e4c74`。上批归档门通过，活动数与待同步修正均为零。主目录 Node.js 24，已查 Docker 本机实例归属，QA 两端口未占用。执行前复核。经 gate.py 核对 workflow、types、lint、unit、build、qa，写库注明清理。硬线提交写明改动。影响实际运行时按第 14 节验证后重部署、查健康和清旧镜像。
- 只读核对默认项，别名与上游 ID 不同。现配第三方 Chat Completions，识图已开。依据[型号声明](https://developers.openai.com/api/docs/models/gpt-6.3-astra)、[视觉输入](https://developers.openai.com/api/docs/guides/images-vision)与[结构约束](https://developers.openai.com/api/docs/guides/structured-outputs)确定协议范围。实际站点的地区、留存、费用、参数支持与取消结算未获独立保证。不得推断中转保留或执行所有参数，取消也不保证免计费。只走已有配置，先隔离验证。不直接操作个人库和卷，业务回归只用隔离 QA。真实复验受限时列人工项。
- 2026-12-21 独立只读复核后明确文字链接不解析为图片，纯文字数组按序拼接。两单统一以受理点区分断连，终验失败保留可得用量。未发现需要扩大授权的冲突。
- 外呼累计已用 0，剩余 50。遵守第 14 节，真实调用前核对当前目标、样本授权与余额，限定本轮次数，失败、未知、重试和回修逐次按批记账，模拟不占额度。两单不共用额度，组合请求只计在 AIG-011。
- 旧能力与验证视图的 OpenAPI 已封闭且固定 vision 未适配。用新视图表达扩展组合，旧查询按原输入集投影。按[同场验收](../../howto/relay.md#同场验收)在本单交接、登记和提交后复核 impact、downstream 及实际契约，启动 AIG-011，交由该会话接管两单。两单分别确认，批尾按[批次指南](../../howto/multimodal-batches.md)继续。
