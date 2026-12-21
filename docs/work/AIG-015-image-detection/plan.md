# 在原图上还原目标框与命名关键点 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`in_progress`
- 归档状态：`active`
- 当前任务：无
- 阻塞：待人工验收。专业检测未接入，真实估算只用非敏感合成样本。
- 下一步：与 AIG-014 同场验收，在本会话分别确认、回修和归档。
- 真实调用：AIG-015 第一批限 3 次，实际已用 3，剩余 47。每批先核余量并限次，含失败、未知、轮询、下载及重连，跨会话与回修累计。只用已配置链路和非敏感样本，隔离模拟不计。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 按目录选来源并安全引用原图 | `done` | AC-01、02、05 至 07。两协议预检、素材清理竞态、授权与零外发行为测试 |
| T02 | 还原框和点，区分空结果与失败 | `done` | AC-01 至 09。标注夹具、两协议模拟请求、方向缩放裁剪、拒答及异常、断连计量和隔离样本 |
| T03 | 用直连和 SDK 在原图复位 | `done` | AC-03、04、09、10。新旧 OpenAPI、成品 ID 组合回归、叠图与真实标注对照 |
| T04 | 最终代码审查 | `done` | 全部 AC。按硬线对最终差异独立审查，未触硬线按 A 记录免审依据 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T02 | failed | `python scripts/gate.py workflow types lint unit build` | `90b3e6232aa980c9` | 工作流 187、类型、lint 和构建通过。四角标注图含 Alpha，测试按固定三通道索引，读错右上角。 |
| T02 | passed | `python scripts/gate.py unit` | `3b0ba3077d816d6b` | 按实际通道定位后 104 项通过。八种方向四角和宽高、非零偏移、横纵长边与原比例、触边框和点逐坐标误差 ≤ 0.000001 像素，拒绝舍入前越界。 |
| T04 | failed | `8ea9ea9..4147eeb` | 独立 Subagent | 点恰落右或下边界、嵌套拒答和截断与完成信号冲突、超长代理对和标签回显请求均需加严。 |
| T01–T03 | passed | `python scripts/gate.py types lint unit` | `5b3528ab90b11529` | 106 项通过。复核 UTF-16 码元、点的半开区间、响应各层状态、标签回显指令、请求封装、数据和凭据。同步补两协议回归，最终结果见下。 |
| T01–T03 | passed | `python scripts/gate.py workflow types lint unit build` | `3a8f4190cde69b65` | `3f74383` 的五门通过。187 项工作流，106 项单测。 |
| T01–T03 | passed | `python scripts/gate.py qa` | `e46aec840f445377` | 首轮 431.5 秒，项目 9b8edfde3941 已清理。审查修复后重建隔离栈重跑全量 QA。 |
| T01–T03 | passed | `python scripts/gate.py qa`、`python scripts/gate.py --status` | `3a8f4190cde69b65` | 六门全绿。最终 QA 436.2 秒，项目 3753db379e6a 的容器、卷、网络与临时镜像已清理。两协议对照访问与空间、清理竞态、配置与密钥版本、断开和取消、迟到样本、异常用量及旧视图。仓库外运行两示例核对命中、未检出和 FORMAT。 |
| T03 | passed | Chrome、SDK、HTTP 和 OpenAPI | `.local/reports/detection-mirror.png` | 模拟成品 EXIF 5，原 200×320，报告与定位 320×200。同一合格 ID，Chrome 原图逐边核色，蓝框 (40,20,80,80)，中心 (80,60)，读取成品未触发定位。 |
| T03 | passed | `package.ps1 gateway`、Compose 重建、`GET /health` | `1ffddeb46899` | 活动数 0，容器 healthy，回环 8787 返回 true，与 latest ID 一致。旧镜像 c233b0f7a8d9 无引用已删除，仅留当前版。重建后两份 AIG-014 报告仍可查，进程内旧验证样本已清空。 |
| T03 | passed | 同版本 SDK detection、upload、detect，verify，按请求 ID 查用量 | `.local/reports/AIG-015/review.html` | 本机别名 gpt-6.2-astra，三次 upstream verified，各一条 chat 成功调用，合计 14794 Tokens。两张图为合成样本，公共上传按原规则保留，不操作个人库卷。 |
| T03 | passed | 第一批，人工标注对照 | `annotations.json`、`metrics.json`、Chrome 叠图 | f16e6f97 两个红方块 4942 Tokens，4125e80f 裁剪骨架 5014，2c925f6b 紫色五角星 4838。3 命中、0 漏检、0 误检，3 框 IoU 均为 1。方块中心、双腕、双膝、双踝误差均为 0，头部中心 (440,116) 估为 (440,115)，偏 1 像素。负例返回空数组。无真人精度结论。 |
| T03 | blocked | 人工检查叠图与未检出 | 下方交接 | 待用户单独确认 AIG-015。 |
| T04 | passed | `4147eeb..3f74383` | 独立 Subagent 补审 | 四项反例均已拒绝，触边框及两协议空数组仍通过。旧对话未改终验语义。OpenAPI maxLength 按码点计，超出 UTF-16 上限以字段说明与服务端检查为准。 |

## 交接

- 和讨论时不一样的：无。仅提供视觉估算，专业检测返回 422。真实结果只代表两张合成标注图。
- 需要你测的：打开 `.local/reports/AIG-015/review.html` 切换标注和估算，核对两个红方块、裁剪后的人体示意图与 7 个命名点、紫色五角星的空结果，以及镜像成品叠图。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 `--impact AIG-015 --downstream AIG-015` 无后继，AIG-014 共享四个小节，分别确认后再同步。真实样本按非敏感人工标注图预先给定框及点。IoU 降序一对一匹配，达到 0.50 记样本命中，同名点按原图欧氏距离比较，仅用于描述样本。第一批限 3 次，两个红色方块、示意骨架、紫色五角星负例各一次。请求前核对定位目录。无轮询、下载和重试。

- 2026-12-21 上游 AIG-014 交接 `8ea9ea9`，依赖及提交齐，初始工作树干净。定位沿用图文原图复核，按独立像素步骤先转正后裁剪，以 1600 像素为长边上限等比缩小并去元数据。上游用左右上下边便于按原始十进制值核界，输出转换为 x、y、宽、高。单次调用不下载远程图片、不重试。定位目录仅扩展 conversation。

- 2026-12-21 编排基线 `e2627a5`。本机只读 `GET /v1/models?view=conversation` 识图默认可发起 json_schema，复用现有精确型号 gpt-6.3-astra 与 Chat Completions 或 Responses 适配。[视觉限制](https://developers.openai.com/api/docs/guides/images-vision)与[结构化输出](https://developers.openai.com/api/docs/guides/structured-outputs)不保证识别精度。专业服务未核实，在规划保留缺口。准备非敏感几何标注和示意骨架，不用私人照片。
- 未从公共别名推断实际中转地区、[留存](https://developers.openai.com/api/docs/guides/your-data)、价格或远端取消保证。只发到当前选定上游，不改配置，不跨厂商自动串联。真实复验前复核配置适用性及外呼最坏次数，无法限次就列缺口。
- IMG-01 的同步结构化结果沿用整段受理规则，避免改写生图任务状态。分别记录模型识别误差和送模到原图的转换误差。
- 独立只读复核后明确仅定位 POST 可写验证，样本来源与定位来源分离。隔离组合验收加非方形镜像成品，避免重复转向。
- 使用 `python scripts/gate.py` 核对全量，写库注明隔离清理，触硬线提交写明改动。按第 14 节完成影响运行的本机重部署和健康核对，人工证据列 blocked，登记 Backlog。共享规格仅 Promote 已确认部分。
- 按[同场验收](../../howto/relay.md#同场验收)一次汇报两单，分别记确认和归档。两单均归档、归档门通过且工作树干净后，核对无后继，按[分批指南](../../howto/multimodal-batches.md#自动衔接)自动新开下一批编排。第三阶段组合收尾留给顺序 14。
