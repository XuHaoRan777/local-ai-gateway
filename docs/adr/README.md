# 架构决策记录

本目录保存已经生效的架构与技术决策。ADR 记录**为什么**，`docs/specs/` 记录**是什么**。

文件名：`NNNN-lowercase-slug.md`。

## 记录格式

```markdown
# NNNN. <决策标题>

- 状态：`proposed|accepted|superseded`
- 日期：`YYYY-MM-DD`
- 来源工作单元：`AIG-NNN`
- 取代：`NNNN|-`

## 背景

## 决策

## 后果

## 被否决的方案及原因
```

决策变更采用前向取代：旧 ADR 状态改为 `superseded` 并指向新编号，正文保持历史原文。

## 已采纳

- [0002. 网关按 Token 统计用量，厂商侧管理花费](0002-token-usage.md)
- [0003. 在模型内管理请求地址和密钥](0003-model-settings.md)

## 已取代

- [0001. 旧版生图配置在工作台转换为网关模板](0001-image-configuration.md) 的定价与连接管理部分分别由 0002、0003 取代，模板转换沿用。
