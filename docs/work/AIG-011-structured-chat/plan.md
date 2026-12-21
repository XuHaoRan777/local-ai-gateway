# 按指定 JSON 结构返回并终验文本和图文结果 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：本批已验收，归档检查与推送完成后启动顺序 09、10 的编排。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | TXT-02 文本与图文按能力请求原生输出约束 | `done` | AC-01 至 03、06、08、10 至 13，目录、预检与协议请求对照，越权零外发 |
| T02 | 对完整结果终验并核对失败、计量和样本 | `done` | AC-01、04 至 08，坏输出、拒答、截断、取消和过期样本测试 |
| T03 | 用直连和 SDK 对照双图结构结果，完成组合验收准备 | `done` | AC-09，OpenAPI、示例、隔离 QA 和真实条件记录 |
| T04 | 最终代码审查 | `done` | 按审查指南独立复核失败路径实现、测试及命中硬线路径的差异 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 至 T03 | passed | `python scripts/gate.py workflow types lint unit build` | `e85a0fc3ddb3d432` | 工作流 187 项，首轮单测 86 项，含 OpenAPI 与 SDK 复制检查。后续改动重跑受影响门。 |
| T04 | failed | `git diff 68ae0a9` 及新增文件 | 首轮实现 | 独立 Subagent 复现小数舍入导致整数、枚举或上界误通过，以及空工具列表误拒。另发现重名键覆盖，按 AC-04 保留原文、不可丢字段的要求一并拒绝。 |
| T01 至 T03 | passed | `python scripts/gate.py types lint unit build` | `04458f75b7907494` | 87 项单测通过，含精确数值、重名字段、空工具列表、嵌套与枚举、8 层、100 属性、32768 字节两侧边界。 |
| T01、T03 | failed | `python scripts/gate.py qa` | `0f6d0ded07d12c4e` | 首轮隔离栈 9f88cb7b11db 已清理。实际目录扩至 6 个对话验证组，OpenAPI 多模态验证条数上限仍为 12，图文目录校验失败。已改为 16 并增加满容量回归，旧视图仍为 11。 |
| T01 至 T03 | passed | `python scripts/gate.py types lint unit build` | `daa185a55d5edabf` | 88 项单测通过，覆盖全部操作与格式同时可用的目录。 |
| T01 至 T03 | passed | `python scripts/gate.py workflow`、`python scripts/gate.py qa`、`python scripts/gate.py --status` | `daa185a55d5edabf` | 工作流 187 项，六门全过。AC-01 至 13 机器部分通过。两协议原生参数、上下文及原图顺序正确，直连和独立 SDK 上传双图并取得同一嵌套结构。非法格式、组合受限、重复头、越权与跨空间素材均零外发、零计量。截断、206、Content-Range、拒答、空正文、结构不符与上游拒绝均只记一次并保留 13 Token 含输出零值，超时与断连无用量时为空。受理前取消回滚，受理后按实际成功或失败结算，取消、迟到和配置失效不覆盖。隔离栈 9c21507cd803 容器、卷、网络和标签已清理。 |
| T03 | passed | `deploy/package.ps1 gateway`、`docker image save`、Compose 重建、`GET /health`、只读目录 | `ffabee6bc928` | 两次替换受文件占用影响，按[已知问题](../../pitfalls.md#windows-导出镜像后替换文件报占用)解锁后原子替换，核实包长 1187062272 字节和清单 ID。全局在途 0，沿用原配置与卷，127.0.0.1:8787 healthy、健康 ok，chat 和 vision 各列三种格式，六组待验证。旧镜像 05c159a48b99 已清理，只留 latest。 |
| T03 | passed | [同场实测](#同场实测) | 本机非敏感样图 A、B | 2026-12-21 用户确认「010、011 都通过」。Agent 未调用真实厂商，人工调用次数未提供。 |
| T04 | passed | `8273a0d` | [审查范围](../../howto/final-review.md) | 独立 Subagent 审查失败路径实现与测试，补审数值精度、重复字段、空工具列表、部分响应计量和目录容量。内存复验通过，未发现遗留阻断。主会话核对差异及完整门记录。 |

## 交接

- 和讨论时不一样的：未改变批准范围。为防止同名字段覆盖前值，两种 JSON 输出均拒绝重名字段。
- 需要你测的：用真实默认模型核对文本 JSON 的城市和数量，以及双图嵌套结果中的颜色顺序和差异描述。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 交接后无回修。复核 AIG-010 归档后的共用小节，补入严格结构与失败计量，不改变原图预检、旧目录或文本行为。无活动下游、待同步修正或遗留测试栈，六门沿用最终代码指纹 `daa185a55d5edabf`。

- 2026-12-21 开工核对 AIG-010 的 `48b68d0`、`68ae0a9` 和八处依赖，工作树干净、文档校验通过。沿用多模态视图，旧视图只投影 chat 的 text 样本，字符串结构请求也走受理前复查。

- 2026-12-21 编排基线为 `69e4c74`。上批归档门通过，活动数与待同步修正均为零。主目录 Node.js 24，已查 Docker 本机实例归属，QA 两端口未占用。执行前复核。经 gate.py 核对 workflow、types、lint、unit、build、qa，写库注明清理。硬线提交写明改动。影响实际运行时按第 14 节验证后重部署、查健康和清旧镜像。
- 只读核对默认项，别名与上游 ID 不同。现配第三方 Chat Completions，识图已开。依据[型号声明](https://developers.openai.com/api/docs/models/gpt-6.3-astra)、[视觉输入](https://developers.openai.com/api/docs/guides/images-vision)与[结构约束](https://developers.openai.com/api/docs/guides/structured-outputs)确定协议范围。实际站点的地区、留存、费用、参数支持与取消结算未获独立保证。不得推断中转保留或执行所有参数，取消也不保证免计费。只走已有配置，先隔离验证。不直接操作个人库和卷，业务回归只用隔离 QA。真实复验受限时列人工项。
- 2026-12-21 独立只读复核后明确两种协议的完成判据、部分 HTTP 响应及混合拒答不能通过终验，不能复用普通文本缺结束标志即按 stop 处理的逻辑。两单统一以受理点区分断连，终验失败保留可得用量。未发现需要扩大授权的冲突。
- 外呼累计已用 0，剩余 50。遵守第 14 节，真实调用前核对当前目标、样本授权与余额，限定本轮次数，失败、未知、重试和回修逐次按批记账，模拟不占额度。两单不共用额度，组合请求只计在 AIG-011。
- 由本会话接手两单验收、回修与归档。归档前核对本批重叠小节，仅同步各自确认的行为。两单都归档、归档门通过、工作树干净且无后继时，按[批次指南](../../howto/multimodal-batches.md)自动新开下一批编排。第二阶段尚余 09、10。

### 同场实测

在项目根目录运行。已在本机准备两张非敏感 PNG 样图，不入库。A 是红底一个白圆，B 是蓝底两个白方块。脚本会把图片和提示发给已配置的默认模型，完整跑完共 6 次可能计费的对话。调用失败先查记录，避免直接重跑。

```powershell
$base = 'http://127.0.0.1:8787'
$a = '.local/reports/aig-011/a.png'
$b = '.local/reports/aig-011/b.png'

# AIG-010 每行两次对话。交换顺序后，追问中的第二张应从蓝底变为红底。
node examples/direct.ts $base vision $a $b
node examples/direct.ts $base vision $b $a

# AIG-011 每行一次对话。检查纯文本提取与按 B、A 顺序返回的嵌套结果。
node examples/direct.ts $base json
node examples/direct.ts $base compare $b $a
```

文本应返回单个对象，示例期待 `city` 为上海、`count` 为 2，字段含义由人工判断。双图应有两个 `images` 元素，按蓝、红顺序给出 `color`，`difference` 准确说明差异。可分别确认 AIG-010 和 AIG-011。
