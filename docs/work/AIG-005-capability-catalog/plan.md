# 只读查询公共能力并按相同规则校验调用 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：已归档。验证执行、时间和失效按规划顺序 03 另行评审。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 同一配置分别读取原目录和扩展视图，核对默认项、只读和可见范围 | `done` | AC-01、02、06 至 13，旧响应 Schema、两种请求的对应值、上游计数、逐项拒绝与脱敏断言 |
| T02 | 从目录选择文本、视觉与两类图像输入，核对可选组合和提交结果 | `done` | AC-02、03、05、14，正常文本、视觉拒绝、两类图像兼任与分离、停用换模和幂等恢复 |
| T03 | 从目录选择音频参数，验证整段、流式、文件上传及实时领票边界 | `done` | AC-02、04、05、14，验证省略格式但指定采样率，以及显式格式、受限、缺省与停用，核对上游和调用数 |
| T04 | 让调用方仅按公共文档完成发现、选择和错误定位 | `done` | AC-01、05、14，OpenAPI 与指南两套响应示例、类型与公开请求回归 |
| T05 | 最终代码审查 | `done` | 全部 AC、契约与硬线差异，独立只读审查 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01、T02、T03、T04 | passed | `python scripts/gate.py` | `9ec28e9165623b69` | workflow 187 项、types、lint、unit 73 项、build、qa 六门全过。修正构建前类型检查发现的视觉操作联合类型和旧 Schema 否定断言的类型收窄。隔离栈 `35cbe3dfa888` 的容器、卷、网络和镜像已清理。 |
| T01、T04 | passed | `python scripts/gate.py` | [旧契约](../../../tests/fixtures/models-v4.json)、[来源](../../../tests/integration/routes.ts)、[关闭部署和示例](../../../tests/unit/openapi.test.ts) | AC-01、02、06 至 14。冻结旧 Schema 与四个引用，旧查询、未知和重复值严格校验，扩展只多八项操作，工作台助手仍可选。Host、异端口 Origin、站点标记和 Authorization 分别 403，关闭部署两种请求被守卫拒绝。伪造工作台身份无效，停用身份、连接和凭据均不返回。两组 OpenAPI 和指南示例一致。 |
| T01、T02、T03 | passed | `python scripts/gate.py` | [公共请求](../../../tests/integration/public-api.ts) | AC-01 至 07、13、14。129 次刷新后可领票。缺默认、停用、视觉传图、参数越界和错误音色等拒绝前后比对模拟上游、任务、调用记录与用量。文本默认允许纯文本，图像兼任与分离按各自参数受理，切换后按原键恢复。合成比对省略、WAV、MP3 三行及 16/24 kHz，流式拒绝 WAV，识别按文件内容和大小校验，实时票据与目录音色、模式及音频参数一致。无真实厂商调用。 |
| T05 | failed | `4aea86f` | OpenAPI Operation | 独立 Subagent 核对全部 AC、旧契约、三处硬线、预检及计量，发现 Schema 允许无别名的 unsupported 项声明厂商支持，与运行时和共享类型不一致。 |
| T04、T05 | passed | `python scripts/gate.py types lint unit build qa` | `47e1ed8a90292a44` | 增加无别名时只能为 null 的约束和两个布尔反例。五门通过，workflow 输入未变沿用上轮。隔离栈 `e4f6debc83cd` 已清理容器、卷、网络及镜像。 |
| T04 | passed | `.\package.ps1 gateway`、Compose 重建、`GET /health` | `d6a77bfeedbf` | 已导出本机包，活动调用为 0 时重建。镜像与 latest 一致，容器 healthy，127.0.0.1:8787 返回 ok=true，清理旧版 de32bb118176 和审查前的 a917e7bb1ff4。 |
| T05 | passed | `7efa077` | OpenAPI、契约单测 | 独立 Subagent 补审。Ajv2020 对照确认无别名时仅接受 null，未改变带别名的合法声明、停用与缺省约束及两种示例。初审问题已解决，AC-01 至 14 通过。 |

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- [原目录](../../../apps/api/src/modules/models/models.service.ts)只查启用项。扩展视图区分缺默认与停用时，不能对外列出停用模型。读取、选模和预检共用规则。目录只描述读取时刻，提交时继续复核，已受理任务和票据遵守原行为。
- 查[能力描述](../../../packages/contracts/catalog.ts)和[公开输入](../../../packages/contracts/index.ts)。`vision` 是旧配置标记，助手可用不等于公开对话可传图。语音流式与整段格式分别核对，图像请求按默认用途分别校验。未交付的验证状态和字段留给后续评审。
- 测试使用[公开请求](../../../tests/integration/public-api.ts)、[权限回归](../../../tests/integration/routes.ts)、[关闭本机部署回归](../../../tests/unit/openapi.test.ts)与[模拟厂商](../../../tests/fixtures/mock.mjs)。预检拒绝同时证明未到厂商且无计量变化。
- [现有契约校验](../../../tests/unit/public-contract.ts)会加载当前组件。兼容测试须固定改动前的响应 Schema 和全部间接引用的组件，单独校验无参数、未知、重复查询。扩展查询独立断言操作项及原字段，不只校验新版联合 Schema。
- 走[隔离 QA](../../howto/verification.md#隔离-qa)，按 `python scripts/gate.py types lint unit build qa` 取证，审查前用 `python scripts/gate.py --status` 核对全门并补跑缺项，记录测试数据清理。触及硬线路径的提交写明硬线改动。

- AIG-004 已归档，未确认额外采样率禁配，保留原合法组合。复用精确匹配的千问合成与实时型号表。经典千问未开放公共 MP3 流不推定厂商不支持其他流式输出。其余无依据的型号声明与上下文保持未知。
- [上传入口](../../../apps/api/src/main.ts)和[实时票据](../../../apps/api/src/modules/realtime/live.ts)仅引用与目录共享的大小上限和 PCM 格式常量，数值及授权不变。图像参数仍经原 normalize 处理，幂等恢复顺序不变。
- 对账 FIX-02、SYS-01 的静态部分，已同步网关规格、接入指南、规划与 Backlog。无依赖本单元的活动单元。对话与语音规格中的旧字段枚举仍成立，组合限制统一由网关规格说明。无新增验证存储、验证结论或公开识图正例。
