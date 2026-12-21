# 按音色与格式控制整段和流式语音并核对成品 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`in_progress`
- 归档状态：`active`
- 当前任务：T03
- 阻塞：无
- 下一步：已核对 ed45505、1ada25a 及依赖路径。完成隔离回归、硬线审查和原配置复验后交接给 AIG-017。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 按音色查组合并提交语言和情绪 | `done` | AC-01、02、03、05–07，目录与实际请求对照、越权和拒绝零外发 |
| T02 | 取得整段和流式成品、核对采样和取消 | `done` | AC-03、04、08，独立解码、首段与中断、用量和下载 |
| T03 | 显式验证、旧契约、SDK 与真实听样 | `in_progress` | AC-01、02、04、09，隔离对照与原配置复验 |
| T04 | 最终代码审查 | `pending` | 按硬线独立审查或记录免审依据 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01、T02 | passed | `python scripts/gate.py types lint unit` | `a58e4ce1d55f9f7e` | 108 项单测。四个 ID、全采样率选择、语言和情绪映射、同名 Flash 与自定义音色拒绝、WAV 元数据与逐字节分片、错频及截断。集成与最终门另记。 |
| T04 | failed | `7b2b69c..20843da` | 独立 Subagent | 审查目录、权限、失败、计量及相关测试，复现嵌套音频分片漏检、SSE 结束事件不完整或冲突误成功、HTTP 200 JSON 拒绝丢 Token。三项均修正并补测。 |
| T02 | failed | `python scripts/gate.py unit` | `56b3e8c7b5894500` | 修正前新增用例证实首个样本拆开 RIFF 时提前交付。 |
| T02、T03 | passed | `python scripts/gate.py types lint unit build` | `d61c508fe50d894d` | 109 项单测通过。保留可疑前缀到判明格式，分片不能改变嵌套 RIFF、ID3 与 MP3 结果，合法短样本完整。复用核心 SSE 事件解析，等正常收尾，JSON 拒绝按有界正文取已知用量。 |

| T04 | failed | `20843da..11ac265` | 独立 Subagent 补审 | 原三例修复。补测发现 error 事件携带 [DONE] 仍可越过错误判定，改为拒绝并新增终态冲突回归。 |

### 外部调用

- 2026-12-21 编排已用 0，剩余 50。本单所有会话、任务和回修共用。每批先核余量并限制次数，再记实际和剩余。每次提交、下载、重试、重连、失败或未知各算一次。只读本机目录与隔离模拟不计。
- 仅在隔离 QA 通过后，依项目协议用原配置和非敏感合成文本复验。原服务不符或资料不足时记录缺口，不改配置凑结果。`python scripts/gate.py` 核全量，按[重部署](../../../deploy/deploy.md#本机重部署)验证健康、清旧镜像，记清理与门指纹。

## 交接

- 和讨论时不一样的：
- 需要你测的：

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 新视图只投影两种合成操作和扩展验证，按 `operations[].voices[].voice` 查 ID，`languages` 表示可传提示，资料仍查音色清单。验证条件的 `instructions` 只表示显式自由指令，预设由 `emotion` 记录。省略格式单列，流开始无时长。下载保持原占位修正规则，SSE 另校验精确布局、样本对齐和 stop，不给其他型号套用。

- [规划 15（AUD-02）](../../context/multimodal.md#第四阶段--音频与实时交互)。2026-12-21 本机只读 `/v1/models?view=images` 与 `/v1/voices` 显示千问 Plus 两种合成可发起，四个 ID 与[系统音色](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list)相符。别名不作型号依据，按已启用默认项的协议、上游 ID 和音色复核。
- [百炼 HTTP](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api)与[型号页](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-tts-plus)列北京和新加坡，合成按字符收费。文本和控制项发往原配置，厂商[可能存储调用数据](https://help.aliyun.com/zh/model-studio/faq-about-alibaba-cloud-model-studio)，整段下载地址有效 24 小时，不承诺到期即删或中断免单。沿用本机不留正文的规则。
- 复用 AIG-004 的音频校验和 AIG-008 的音色限制。裸 PCM 无自描述头，改从 WAV 提取以便核实声道与采样率。流式须增量取样，核实 RIFF 布局与结束条件，禁止泛化[下载占位值修正](../../pitfalls.md)或把整段切块伪装流。按[朗读指令](https://help.aliyun.com/zh/model-studio/non-realtime-tts-user-guide)标清情绪是预设。
- 独立复核确认整段下载已有一次传输失败重读，保留该行为，禁止重新合成。真实复验整段请求预留提交、下载和可能重读共 3 次，按实际次数扣减。新组合验证与旧样本隔离，避免同格式覆盖。预计触及 models.service.ts 硬线，相关提交写硬线说明并独立审查。
- 按[同场验收](../../howto/relay.md#同场验收)交接。提交干净、登记人工项与下游实际差异后，检查无重复会话，再自动新开主目录会话发送「执行 AIG-017，同场验收，按 docs/howto/relay.md「同场验收」。」。批尾由后者接手。
