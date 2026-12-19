# Token 用量与调用日志

代码（归档时再生成）见 [调用记录](../../apps/api/src/modules/billing/billing.ts)、[用量查询](../../apps/api/src/modules/billing/reports.ts)、[控制器](../../apps/api/src/modules/billing/billing.controller.ts)、[用量页面](../../apps/web/src/features/billing/)、[共享契约](../../packages/contracts/billing.ts)和[迁移 003](../../apps/api/migrations/003.sql)。

## Token 用量

按北京时间的受理月份统计。受理时保存项目、厂商、连接和模型快照。按项目 ID、厂商或模型别名分组，项目令牌只能读取本项目当月汇总。工作台可按月份、项目、厂商、模型和状态筛选，通过调用 ID、请求 ID 或任务 ID 查询日志。日志只读，不记录提示词、回复、音频或密钥。

- 每次调用优先取厂商上报的总 Token。若缺少总数，只在同一次调用的输入和输出均有值时相加。三列分别汇总已知数据，保留零值，整列缺失显示「—」。总数不一定等于输入和输出两列之和。
- [生图](images.md#任务与幂等)按任务记录一次。对话和[工作台助手](conversations.md#对话与助手)按请求记录。[语音合成](conversations.md#语音合成)按请求记录，[实时语音](conversations.md#实时语音)按会话记录。图片张数、文本字符数和语音时长均不折算为 Token。
- 预览、连通性检查、素材上传、领取票据和查询用量不增加调用记录。重启后无法继续的活动调用记为中断，仍能恢复的生图任务沿用原记录。
- 旧预算为零、模型未定价或缺少用量都不会拦截调用。停用项目须停用或撤销对应的令牌。项目权限、模型启停、连接并发和会话时限继续生效。

## 没有的

网关不提供价格配置、金额估算、核账、预算预占或花费限制。用量统计不能代替厂商账单。实际扣费和限额由厂商侧管理，见[升级说明](../billing.md#升级说明)。

## 数据契约（归档时再生成）

| 入口 | 用途 |
| --- | --- |
| `GET /v1/usage` | 项目当月的 `owner`、`project`、`enabled`、`month` 和用量汇总，见 [OpenAPI](../../apps/web/public/openapi.json) |
| `GET /studio/billing` | 工作台筛选项、汇总、分组和每页 25 条的调用日志 |

汇总中的 `tokens`、`inputTokens` 和 `outputTokens` 为十进制整数字符串，无可用数据为 `null`。`reported` 是有总数或可由完整分项算出总数的调用次数。`calls` 为受理次数，`success`、`failed`、`active` 分别为成功、失败或中断、进行中。`blocked` 仅统计历史拦截，不计入 `calls`。

`calls` 保存归属和配置快照、调用与请求 ID、可选任务 ID、状态、时间和用量。新记录的 `units` 只写已知的 `input`、`output`、`total`，金额列留空。历史费用快照、`adjustments` 核账记录、`prices` 和 `budgets` 保留在原库，不参与用量查询和调用判断。删除模型仍会按既有外键删除对应的旧现价，调用快照和核账历史独立保留。

## 修订记录

接入工作流时建立基线。

- 2026-12-19 · 工作台和项目用量接口改为统计 Token。停用金额估算、价格配置、核账和预算拦截，保留历史调用。
