# 在多轮公共对话中按顺序引用图片素材 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`in_progress`
- 归档状态：`active`
- 当前任务：T01 至 T03 合并验证
- 阻塞：无
- 下一步：核对六门、独立审查失败路径与硬线，再部署并向 AIG-011 交棒。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | TXT-01 发现可用组合并按轮组装图片消息 | `in_progress` | AC-01、02、06、07，旧契约、目录、验证和两种上游请求测试 |
| T02 | 同空间原图预检、失败与计量 | `in_progress` | AC-03 至 08、10 至 13，混合引用、守卫、上限、上游计数、取消与用量差值 |
| T03 | 直连与 SDK 复现多轮追问 | `in_progress` | AC-01、09，OpenAPI、示例、隔离 QA 和真实条件记录 |
| T04 | 最终代码审查 | `in_progress` | 按审查指南独立复核失败路径实现、测试及命中硬线路径的差异 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01、T03 | failed | `python scripts/gate.py types lint unit` | `a00c93141c058d22` | SDK 示例需同时收窄操作名和状态，独立消费者同样报错。已补判断，随全量重验。 |
| T01 至 T03 | passed | `python scripts/gate.py workflow types lint unit build` | `94e2c4a35b39750c` | 工作流 187 项，单测 82 项，含独立 SDK 和直连消费者类型检查。后续改动重验受影响门。 |
| T01 至 T03 | passed | `python scripts/gate.py qa` | `94e2c4a35b39750c` | 首轮通过，隔离 QA `f2695cb64a62` 已清理。旧版助手、目录、文字、上传与生图回归通过。修复审查问题后另跑新版。 |
| T04 | failed | `git diff 16b73bd` 与新增文件 | 首轮实现 | 独立 Subagent 复现大拒绝正文截断丢失 Token、带部分正文的明确失败被误判成功、损坏 PNG 和 JPEG 仍能生成缩略图。已修复并增加用例，另补双默认与停用请求。 |
| T01 至 T03 | passed | `python scripts/gate.py types lint unit build` | `19e991a0ff23a082` | 82 项单测，覆盖 UTF-16 边界、非法块和角色、精确型号、协议与旧助手。workflow 输入未变，沿用上行记录。 |

## 交接

- 和讨论时不一样的：
- 需要你测的：

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- AIG-010 使用独立 `MultimodalCatalog`，旧视图仍只投影 chat 的 text 组。请求由 `textCapabilities` 核对精确型号、协议与开关。原图载入后，在同一受理事务内复查可见性、凭据版本和断连，受理后不因客户端取消重发或撤销。拒绝正文沿用 1 秒诊断期限，采集用量时上限同 JSON 响应 64 MiB，超出或未取得完整 JSON 的用量未知。

- 2026-12-21 编排基线为 `69e4c74`。上批归档门通过，活动数与待同步修正均为零。主目录 Node.js 24，已查 Docker 本机实例归属，QA 两端口未占用。执行前复核。经 gate.py 核对 workflow、types、lint、unit、build、qa，写库注明清理。硬线提交写明改动。影响实际运行时按第 14 节验证后重部署、查健康和清旧镜像。
- 只读核对默认项，别名与上游 ID 不同。现配第三方 Chat Completions，识图已开。依据[型号声明](https://developers.openai.com/api/docs/models/gpt-6.3-astra)、[视觉输入](https://developers.openai.com/api/docs/guides/images-vision)与[结构约束](https://developers.openai.com/api/docs/guides/structured-outputs)确定协议范围。实际站点的地区、留存、费用、参数支持与取消结算未获独立保证。不得推断中转保留或执行所有参数，取消也不保证免计费。只走已有配置，先隔离验证。不直接操作个人库和卷，业务回归只用隔离 QA。真实复验受限时列人工项。
- 2026-12-21 独立只读复核后明确文字链接不解析为图片，纯文字数组按序拼接。两单统一以受理点区分断连，终验失败保留可得用量。未发现需要扩大授权的冲突。
- 外呼累计已用 0，剩余 50。遵守第 14 节，真实调用前核对当前目标、样本授权与余额，限定本轮次数，失败、未知、重试和回修逐次按批记账，模拟不占额度。两单不共用额度，组合请求只计在 AIG-011。
- 旧能力与验证视图的 OpenAPI 已封闭且固定 vision 未适配。用新视图表达扩展组合，旧查询按原输入集投影。按[同场验收](../../howto/relay.md#同场验收)在本单交接、登记和提交后复核 impact、downstream 及实际契约，启动 AIG-011，交由该会话接管两单。两单分别确认，批尾按[批次指南](../../howto/multimodal-batches.md)继续。
