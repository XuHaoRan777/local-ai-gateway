# 操作步骤

两类内容，都是"到了那个时机才读、不读会做错"的步骤；规则本身在 [`AGENTS.md`](../../AGENTS.md)。

## 工作流步骤（随模板提供，触发写在内核对应节）

- [开单元](open-unit.md)：讨论新单元，写、批准 `spec.md` 与 `plan.md`，给开工提示词时读（第 5 节）
- [最终代码审查](final-review.md)：派审查、回修补审、修正合审时读（第 9、10 节）
- [单元收尾与归档](archive.md)：单元 `verified|descoped` 后读（第 11 节）
- [修正模式收尾](fix-promote.md)：用户说"收一下"时读（第 3 节）
- [自动接力](relay.md)：单元带「接力」，或批准一条接力线时读（第 6 节）
- [并行组](parallel.md)：单元带「并行组」，或开、并、收一组时读（第 6 节）

## 项目操作

- 多模态规划 06 至 31 的编排、自动开会话和批尾归档按[分批开发与验收](multimodal-batches.md)衔接。
- [接入厂商](providers.md)与[生图 HTTP 模板](image-templates.md)介绍工作台配置。查用量、排查调用或升级旧脚本见[用量与调用日志](usage.md)。
- 从其他项目调用网关时看[本机 HTTP 接口](../integration/README.md)和[实时语音 WebSocket](../integration/realtime.md)。
- 安装依赖、设置 Git 钩子与检查本机资源时看[开发环境](../context/dev-environment.md)。
- 复现问题、验证 API 或工作台时看[回归与复验](verification.md#复验)。旧版数据兼容性结果见[迁移记录](../context/migration.md#结构调整后的兼容性检查)。
- 构建正式镜像或备份恢复时看[部署说明](../../deploy/deploy.md)。

## 同步工作流

[模板版本](../../scripts/template-version)对应本机工作流仓库的 Git 提交。先从本项目根目录预览差异。

```powershell
python F:\project\workflow\sync.py .
```

核对预览后，可用同一命令追加 `--apply` 应用更新。保留内核标题与第 14 节、项目文档、`scripts/workflow.conf` 和 QA 脚本。更新后检查 Git 钩子和 `python scripts/gate.py workflow`。项目通过 `git config --local core.hooksPath scripts/hooks` 启用钩子，首次克隆到新机器时需单独设置。
