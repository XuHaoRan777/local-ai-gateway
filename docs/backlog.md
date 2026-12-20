# codexu-ai-gateway 工作单元索引

规则见 [`AGENTS.md`](../AGENTS.md) 第 3、6、10 节。本页跟踪能力现状、当前工作和验收队列。修正模式的改动不在这里，在 [`testlog.md`](testlog.md)。

## 上线所需能力

能力现状以对应 `specs/` 小节为依据。部分交付保留现行链接和剩余规划的条目位置，队列只写目标和前置，不复制完整规则。归档和修正收尾按实际影响核对。

| 能力 | 现状 `有\|部分\|无` | 依据 / 缺口 |
| --- | --- | --- |
| 本机工作台与统一 API | 有 | [本机访问范围](specs/gateway.md#运行边界)、[工作台导航](specs/gateway.md#工作台导航)和[本机调用说明](integration/README.md) |
| 本机 HTTP 直连、默认模型调用与只读自检 | 有 | [本机接入](specs/gateway.md#外部项目接入) |
| 按模型配置地址、模板与凭据，复用独立调用核心 | 有 | [模型配置](specs/gateway.md#连接与模型)和[文档生成草稿](specs/gateway.md#生图配置与验证) |
| 文生图与图生图独立默认和调用入口、任务恢复与图像历史 | 有 | [创作与图库](specs/images.md#创作与图库)和[任务恢复](specs/images.md#任务与幂等) |
| 文本、提示词助手、语音合成、实时语音与历史 | 有 | [文本与语音](specs/conversations.md)和[调用历史](specs/conversations.md#工作台历史) |
| 按厂商和模型查看 Token 用量与调用日志 | 有 | [Token 用量](specs/billing.md#token-用量) |
| 本机打包、备份与恢复 | 有 | [部署说明](../deploy/deploy.md)与[验收记录](context/migration.md#本机验收) |

上述能力依据接入工作流前的实现与测试登记，未追填历史工作单元。真实厂商连通性和 Token 上报情况取决于具体接口及账号配置，详见[验证边界](context/dev-environment.md#验证边界)。

## 当前工作

由 `python scripts/validate_docs.py --sync-backlog` 按各 `plan.md` 生成，不手改；只列 `归档状态：active` 的单元，个数上限由校验器检查。

| ID | 工作单元 | 状态 | 依赖 | 下一步 |
| --- | --- | --- | --- | --- |
| AIG-003 | [取景桌面前端整体重做](work/AIG-003-desktop-redesign/spec.md) | `in_progress` | 无 | 等待用户对 AIG-003 进行整体验收 |

## 待开单元（未批准，按建议顺序）

当前没有已排期的新增需求。编号在开单时分配。每项对应的当前事实见 [`specs/`](specs/README.md)。

| 顺序 | 目标 | 前置 | 类型 |
| --- | --- | --- | --- |

## 待人工验收

方式 A 交接里「需要你测的」那一行登记在这里；用户一句确认即归档对应单元，不设集中验收单元。并行组的单元在集成单元合并后才登记（[`howto/parallel.md`](howto/parallel.md)）。

| 单元 / 任务 | 需要你测的 | 交接位置 |
| --- | --- | --- |
| AIG-003 | 图像首屏与纯文字参数手感、工作台和历史的分工，以及其余页面的视觉一致性。 | [交接](work/AIG-003-desktop-redesign/plan.md#交接) |

## 已归档

| ID | 工作单元 | 归档日期 | 提交 |
| --- | --- | --- | --- |
| AIG-001 | [外部项目接入指南与统一 TypeScript SDK](work/AIG-001-project-integration/spec.md) | 2026-12-19 | `1427b1d`、`35e7525` |
| AIG-002 | [分别配置和调用文生图与图生图](work/AIG-002-image-defaults/spec.md) | 2026-12-20 | `95ee01d`、`9252439`，回修至 `1802f84`（[回修记录](work/AIG-002-image-defaults/plan.md#回修)） |
