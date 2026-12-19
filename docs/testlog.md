# codexu-ai-gateway 修正记录

修正模式的缓冲（[`AGENTS.md`](../AGENTS.md) 第 3 节）：只存上次"收一下"以来、已归档功能上的改动，一条一行；活动单元的回修记在该单元 `plan.md`「回修」，不在这里。`python scripts/validate_docs.py` 报 `testlog-debt` 时该收了，收尾步骤见 [`howto/fix-promote.md`](howto/fix-promote.md)；历史查 `git log --grep 'Mode: fix'` 和各 spec 的修订记录，不在这里。

每行记录日期、场景、改动、验证、specs、审查。specs 填 `无` 或 `待同步` 加目标和关联来源，多个目标用全角分号分开。示例见 [记录格式](howto/fix-promote.md#记录格式)。审查填 `无` 或 `待审查`（命中硬线）。

| 日期 | 场景 | 改动 | 验证 | specs | 审查 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-19 | 四类外部请求 | 图像、文本、语音合成和实时语音领票只认本类已启用的默认配置，目录只返回可调用的默认项。请求体带 `model` 返回 400，默认项不可用返回 422。工作台仍可指定同类已启用模型。生图按原请求恢复任务，实时票据绑定领票时的配置。 | `python scripts/gate.py` 全量通过，隔离 QA 验证无默认、停用、拒绝指定模型、切换默认后的幂等恢复与旧票据拒绝，测试栈和卷已清理 | 待同步 `specs/gateway.md#项目权限`；`specs/gateway.md#连接与模型`；`specs/gateway.md#数据契约归档时再生成`；`specs/images.md#任务与幂等`；`specs/images.md#数据契约归档时再生成`；`specs/conversations.md#对话与助手`；`specs/conversations.md#语音合成`；`specs/conversations.md#实时语音`；`specs/conversations.md#数据契约归档时再生成` | 待审查 |
| 2026-12-19 | 外部客户端 | 统一 SDK、简写入口及两个生图客户端移除模型入参和自动选模，更新 OpenAPI、接入与恢复示例。 | 同次全量验证，检查 SDK 不预查目录，隔离 QA 执行指南、TypeScript 与 PowerShell 客户端并核对 OpenAPI | 待同步 `specs/gateway.md#外部项目接入` | 待审查 |
| 2026-12-19 | 四类模型设置 | 将配置卡片改为表格，默认项置顶，可按行启停、设为默认、试用、编辑、复制和删除，图像保留测连通和测试生图。 | 同次全量验证，隔离 Chrome 检查四类表格、默认切换和停用后的目录、编辑、复制、删除与桌面截图 | 待同步 `specs/gateway.md#连接与模型` | 待审查 |
