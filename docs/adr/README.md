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
- [0005. 模型改址沿用密钥，千问语音按型号选择路径和音色](0005-model-addresses.md)
- [0009. 语音保留整段合成、同步文件转写和实时对话](0009-voice-scope.md)
- [0010. 本机应用共享直连，工作台直接管理网关](0010-shared-local-access.md)

## 已取代

- [0001. 旧版生图配置在工作台转换为网关模板](0001-image-configuration.md) 的定价与连接管理部分分别由 0002、0003 取代，模板转换沿用。
- [0004. 本机 API 共用独立调用空间](0004-local-access.md) 由 0008 取代。
- [0006. 语音输入、实时会话与内容留存边界](0006-audio-sessions.md) 和 [0007. 长录音转写凭独立凭据短时取回](0007-transcription-jobs.md) 由 0009 取代。
- [0008. 本机默认共享，可启用项目隔离并单独解锁工作台](0008-project-isolation.md) 由 0010 取代。
