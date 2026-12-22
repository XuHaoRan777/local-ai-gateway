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
| 文本、提示词助手、语音合成、实时语音、录音转写、设置页试转写与历史 | 有 | [文本与语音](specs/conversations.md)和[调用历史](specs/conversations.md#工作台历史) |
| 按项目、用途、厂商和模型核对 Token、资源量和耗时，按 ID 追踪失败与重复计费风险 | 有 | [调用详情](specs/billing.md#token-用量)、[统计口径](specs/billing.md#用量字段)、[请求诊断](specs/gateway.md#数据契约归档时再生成) |
| 本机打包、备份与恢复 | 有 | [部署说明](../deploy/deploy.md)与[验收记录](context/migration.md#本机验收) |
| 公共能力发现、按项验证与可选客户端 | 有 | [能力目录、参数组合与最近验证](specs/gateway.md#外部项目接入)、[同版本 TypeScript SDK](integration/sdk.md) |
| 按用途或指定模型预览、限次测试与停止 | 有 | [工作台能力测试](specs/gateway.md#工作台能力测试)、[调用核对](specs/billing.md#token-用量) |
| 公共图文对话、严格结构、文本流和工具调用 | 有 | [多轮图文、严格结构、文本流与工具调用](specs/conversations.md#对话与助手)，按[操作与组合限制](specs/gateway.md#数据契约归档时再生成)使用 |
| 定位、分割、遮罩编辑和输出校验 | 部分 | 已支持[成品校验](specs/images.md#任务与幂等)和[视觉估算定位](specs/images.md#目标定位与坐标)，缺[专业检测、分割和遮罩编辑保护](context/multimodal.md#第三阶段--图像与几何) |
| 音频控制、对齐和连续识别 | 部分 | 已有[合成控制与同次字级时间轴](specs/conversations.md#语音合成)、[文件转写与增强选项](specs/conversations.md#语音识别)、[长录音任务](specs/conversations.md#长录音任务)、[实时对话双向转录](specs/conversations.md#实时语音)和[独立实时识别](specs/conversations.md#独立实时识别)。既有音频独立对齐见[规划 17](context/multimodal.md#第四阶段--音频与实时交互) |
| 用途选择、多项目隔离、限额和音色管理 | 部分 | 已支持[全局与项目用途默认项](specs/gateway.md#连接与模型)、[选模原因](specs/gateway.md#外部项目接入)和可选[项目隔离、月受理次数及并发限制](specs/gateway.md#项目权限)。已有[分组统计](specs/billing.md#token-用量)。工作台和本机 API 已支持[文字设计音色与按 ID 合成](specs/conversations.md#文字设计音色)。金额预算与参考录音创建音色见[第五阶段](context/multimodal.md#第五阶段--多项目与音色扩展) |

以上基线随现行规格更新，接入工作流前的实现未追填历史工作单元。真实厂商连通性和 Token 上报情况取决于具体接口及账号配置，详见[验证边界](context/dev-environment.md#验证边界)。

## 当前工作

由 `python scripts/validate_docs.py --sync-backlog` 按各 `plan.md` 生成，不手改；只列 `归档状态：active` 的单元，个数上限由校验器检查。

| ID | 工作单元 | 状态 | 依赖 | 下一步 |
| --- | --- | --- | --- | --- |
| AIG-030 | [精简语音合成、实时对话和语音识别](work/AIG-030-voice-simplification/spec.md) | `blocked` | 无 | 用户确认 AIG-030 整体验收后同步正式规格、归档并推送 |
| AIG-031 | [移除项目隔离，统一为本机共享直连](work/AIG-031-shared-local-access/spec.md) | `blocked` | AIG-030 | 用户分别确认 AIG-030 与 AIG-031，按确认范围同步规格、归档并推送 |

## 待开单元（未批准，按建议顺序）

[多模态规划](context/multimodal.md)将 25 项需求拆成 31 个目标。顺序 01 至 12 对应已归档的 AIG-004 至 AIG-015。顺序 15、16、18 至 22 对应已归档的 AIG-016 至 AIG-022。顺序 23、29 分别对应已归档的 AIG-023、AIG-024。顺序 24 至 27 对应已归档的 AIG-025 至 AIG-028。顺序 30 对应已归档的 AIG-029。其余按[分批开发与验收](howto/multimodal-batches.md)继续。前置列写直接依赖，数字指规划顺序。正式编号和验收方式在各批开单时确定。

2026-12-22 规划 26、27 归档后复核本机 `images`、`detection`、`alignment`、`capabilities`、`purposes`、音色目录与型号地域，未调用厂商。继续从以下位置恢复。

- 13、14 仍缺实例遮罩服务。[定位](specs/images.md#目标定位与坐标)只有 `vision_estimate`。未核实本机有可用的 [Gemini 分割](https://ai.google.dev/gemini-api/docs/image-understanding#segmentation)配置。[百炼人物分割](https://help.aliyun.com/zh/model-studio/image-instance-segmentation-api-reference)要求公网可读的输入 URL，不能擅自托管本机素材。核实分割和编辑服务、数据去向及授权后从 13 恢复，14 组合验收保护区像素。
- 17 只有同次合成的 `speech_alignment`。[文件转写](specs/conversations.md#语音识别)无法证明给定文本与录音的发音边界。核实独立对齐服务、误差、录音转发和额外费用后单独开单。
- 28 用户决定「继续由厂商管金额，28 保留待办，先推进其他就绪项」。沿用[厂商管花费](adr/0002-token-usage.md)和[项目限额](specs/gateway.md#项目权限)。有可核实的价格、币种、计费周期、单次最大可扣量和未决处置方案后再单审。
- 30 已完成[文字设计音色](specs/conversations.md#文字设计音色)。用户决定「同意，先单独做 30，不发送录音」。31 仍须单审声音授权、用途、接收方、费用、录音留存及删除，不能沿用文字设计授权。

| 顺序 | 目标 | 前置 | 类型 |
| --- | --- | --- | --- |
| 13 | IMG-02 分割目标，下载遮罩与可复位的透明素材 | 12 的坐标约定，分割服务 | P0 · A |
| 14 | IMG-03、IMG-04 按遮罩重绘并逐像素验收保护区 | 11、13，编辑服务 | P0 · A |
| 17 | AUD-03 为既有音频和文本单独请求发音对齐 | 16 的时间约定，对齐服务与转发授权 | P1 · A |
| 28 | SYS-03 按可核实口径执行金额预算 | 26、27，价格、币种、计费依据与未知结果策略单审 | P1 · A |
| 31 | AUD-04 在授权范围内用参考录音创建音色 | 30，声音授权与录音留存评审 | P2 · A |

## 待人工验收

方式 A 交接里「需要你测的」那一行登记在这里；用户一句确认即归档对应单元，不设集中验收单元。并行组的单元在集成单元合并后才登记（[`howto/parallel.md`](howto/parallel.md)）。

| 单元 / 任务 | 需要你测的 | 交接位置 |
| --- | --- | --- |
| AIG-030 | 用一句不含隐私的短句试听并下载整段 MP3 或 WAV，上传同一文件核对全文。用真麦克风对话，打断后继续。确认工作台和用途设置里已无六项扩展。 | [交接](work/AIG-030-voice-simplification/plan.md#交接) |
| AIG-031 | 打开工作台确认无需解锁，检查全局用途默认项和用量页。常用应用去掉旧认证头，使用本机地址直连，核对默认模型和调用记录。 | [交接](work/AIG-031-shared-local-access/plan.md#交接) |

## 已归档

| ID | 工作单元 | 归档日期 | 提交 |
| --- | --- | --- | --- |
| AIG-001 | [外部项目接入指南与统一 TypeScript SDK](work/AIG-001-project-integration/spec.md) | 2026-12-19 | `1427b1d`、`35e7525` |
| AIG-002 | [分别配置和调用文生图与图生图](work/AIG-002-image-defaults/spec.md) | 2026-12-20 | `95ee01d`、`9252439`，回修至 `1802f84`（[回修记录](work/AIG-002-image-defaults/plan.md#回修)） |
| AIG-003 | [取景桌面前端整体重做](work/AIG-003-desktop-redesign/spec.md) | 2026-12-20 | `8c58f55`、`210db44`（[验收与审查](work/AIG-003-desktop-redesign/plan.md#证据)） |
| AIG-004 | [修复默认语音合成与 WAV 输出](work/AIG-004-speech-output/spec.md) | 2026-12-20 | `bf77fd2`、`2bc3476`（[真实复验](work/AIG-004-speech-output/plan.md#真实复验)） |
| AIG-005 | [只读查询公共能力并按相同规则校验调用](work/AIG-005-capability-catalog/spec.md) | 2026-12-21 | `4aea86f`、`7efa077`（[验收与审查](work/AIG-005-capability-catalog/plan.md#证据)） |
| AIG-006 | [按公共操作查看最近一次能力验证结果](work/AIG-006-capability-verification/spec.md) | 2026-12-21 | `5187389`、`63cc9c2`（[验收与审查](work/AIG-006-capability-verification/plan.md#证据)） |
| AIG-007 | [在设置页查看识别状态并独立试转写](work/AIG-007-transcription-check/spec.md) | 2026-12-21 | `6bc4751`（[验收与审查](work/AIG-007-transcription-check/plan.md#证据)） |
| AIG-008 | [按用途和参数筛选音色并用自选文本试听](work/AIG-008-voice-catalog/spec.md) | 2026-12-21 | `4b29c99`、`6f48c22`、`394f701`（[验收与审查](work/AIG-008-voice-catalog/plan.md#证据)） |
| AIG-009 | [通过 HTTP 或可选 TypeScript SDK 独立接入本机网关](work/AIG-009-typescript-sdk/spec.md) | 2026-12-21 | `edb77be`、`ea4287f`（[验收与审查](work/AIG-009-typescript-sdk/plan.md#证据)） |
| AIG-010 | [在多轮公共对话中按顺序引用图片素材](work/AIG-010-vision-chat/spec.md) | 2026-12-21 | `48b68d0`（[验收与审查](work/AIG-010-vision-chat/plan.md#证据)） |
| AIG-011 | [按指定 JSON 结构返回并终验文本和图文结果](work/AIG-011-structured-chat/spec.md) | 2026-12-21 | `8273a0d`（[验收与审查](work/AIG-011-structured-chat/plan.md#证据)） |
| AIG-012 | [流式读取公共文本并识别取消与未完成响应](work/AIG-012-chat-stream/spec.md) | 2026-12-21 | `986877a`、`c9b5c4f`、`9416dc5`、`b83d1b3`（[验收与审查](work/AIG-012-chat-stream/plan.md#证据)） |
| AIG-013 | [由调用方执行或拒绝工具并按调用 ID 回传结果](work/AIG-013-chat-tools/spec.md) | 2026-12-21 | `fe70230`、`d8a002e`、`27d023c`、`2619782`（[验收与审查](work/AIG-013-chat-tools/plan.md#证据)） |
| AIG-014 | [指定生图输出条件并逐张核对实际像素](work/AIG-014-image-output/spec.md) | 2026-12-21 | `9bfa5a4`、`a2a5eee`（[验收与审查](work/AIG-014-image-output/plan.md#证据)） |
| AIG-015 | [在原图上还原目标框与命名关键点](work/AIG-015-image-detection/spec.md) | 2026-12-21 | `4147eeb`、`3f74383`（[验收与审查](work/AIG-015-image-detection/plan.md#证据)） |
| AIG-016 | [按音色与格式控制整段和流式语音并核对成品](work/AIG-016-speech-controls/spec.md) | 2026-12-21 | `20843da`、`11ac265`、`9bcb858`（[验收与审查](work/AIG-016-speech-controls/plan.md#证据)） |
| AIG-017 | [在一次合成中取得音频与原生字级时间轴](work/AIG-017-speech-alignment/spec.md) | 2026-12-21 | `92068c0`、`15cc5c5`、`5a6d458`（[验收与审查](work/AIG-017-speech-alignment/plan.md#证据)） |
| AIG-018 | [按识别模型选择文件转写选项并核对字幕](work/AIG-018-transcription-options/spec.md) | 2026-12-21 | `4f4c70c`、`8c60ab4`、`f340502`（[验收与审查](work/AIG-018-transcription-options/plan.md#证据)） |
| AIG-019 | [断线后凭任务凭据取回或取消长录音转写](work/AIG-019-transcription-jobs/spec.md) | 2026-12-21 | `822bd35`、`275ddf4`、`2375786`、`463522d`、`ef03db5`、`3e42d14`、`132240b`（[验收与审查](work/AIG-019-transcription-jobs/plan.md#证据)） |
| AIG-020 | [在实时对话中按轮区分本人和模型的转录](work/AIG-020-realtime-transcripts/spec.md) | 2026-12-21 | `42c64de`、`33f74b6`（[验收与审查](work/AIG-020-realtime-transcripts/plan.md#证据)） |
| AIG-021 | [只用实时识别模型连续接收分轮字幕](work/AIG-021-realtime-asr/spec.md) | 2026-12-21 | `73269dc`、`d662d46`、`b73f375`、`cd9525f`（[验收与审查](work/AIG-021-realtime-asr/plan.md#证据)） |
| AIG-022 | [按请求追踪调用失败和重复计费风险](work/AIG-022-call-diagnostics/spec.md) | 2026-12-22 | `94a7feb`、`a59f048`、`c0dedb2`（[验收与审查](work/AIG-022-call-diagnostics/plan.md#证据)） |
| AIG-023 | [在设置中按用途指定全局默认模型并查明选模原因](work/AIG-023-purpose-defaults/spec.md) | 2026-12-22 | `b97a22d`（[验收与审查](work/AIG-023-purpose-defaults/plan.md#证据)） |
| AIG-024 | [在工作台确认发送目标并限次测试模型能力](work/AIG-024-capability-tests/spec.md) | 2026-12-22 | `725c810`、`ff45dd1`、`feee85a`、`35476d1`（[验收与审查](work/AIG-024-capability-tests/plan.md#证据)） |
| AIG-025 | [以项目令牌隔离本机调用和资源，单独解锁工作台](work/AIG-025-project-isolation/spec.md) | 2026-12-22 | `eaa00e9`、`ef3cef7`、`5780754`、`8143b3b`（[验收与审查](work/AIG-025-project-isolation/plan.md#证据)） |
| AIG-026 | [按项目继承、指定或停用各用途的默认模型](work/AIG-026-project-defaults/spec.md) | 2026-12-22 | `b239e7d`、`6c9c598`、`4d2e881`（[验收与审查](work/AIG-026-project-defaults/plan.md#证据)） |
| AIG-027 | [按项目限制每月受理次数和同时进行的调用](work/AIG-027-project-limits/spec.md) | 2026-12-22 | `41936d6`、`11ba480`、`228f493`、`af096cc`、`f885683`、`71a2d7a`（[验收与审查](work/AIG-027-project-limits/plan.md#证据)） |
| AIG-028 | [按项目、用途、厂商和模型核对用量与耗时](work/AIG-028-usage-metrics/spec.md) | 2026-12-22 | `1da69d9`、`655d8ec`、`ed8b534`、`ac99a2d`、`51968c2`、`38ef006`（[验收与审查](work/AIG-028-usage-metrics/plan.md#证据)） |
| AIG-029 | [用文字设计音色并在创建空间内试听、合成和删除](work/AIG-029-voice-design/spec.md) | 2026-12-22 | `9712ee9`、`f1a7699`、`9bc6f7d`、`e34e706`、`324b3bd`、`59593f5`、`183e2da`、`4a52917`、`82ce1ea`、`61acc4b`、`51daa9a`、`387aaeb`（[验收与审查](work/AIG-029-voice-design/plan.md#证据)） |
