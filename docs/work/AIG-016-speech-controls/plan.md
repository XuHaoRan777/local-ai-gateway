# 按音色与格式控制整段和流式语音并核对成品 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：无

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 按音色查组合并提交语言和情绪 | `done` | AC-01、02、03、05–07，目录与实际请求对照、越权和拒绝零外发 |
| T02 | 取得整段和流式成品、核对采样和取消 | `done` | AC-03、04、08，独立解码、首段与中断、用量和下载 |
| T03 | 显式验证、旧契约、SDK 与真实听样 | `done` | AC-01、02、04、09，隔离对照与原配置复验 |
| T04 | 最终代码审查 | `done` | 按硬线独立审查或记录免审依据 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01、T02 | passed | `python scripts/gate.py types lint unit` | `a58e4ce1d55f9f7e` | 108 项单测。四个 ID、全采样率选择、语言和情绪映射、同名 Flash 与自定义音色拒绝、WAV 元数据与逐字节分片、错频及截断。集成与最终门另记。 |
| T04 | failed | `7b2b69c..20843da` | 独立 Subagent | 审查目录、权限、失败、计量及相关测试，复现嵌套音频分片漏检、SSE 结束事件不完整或冲突误成功、HTTP 200 JSON 拒绝丢 Token。三项均修正并补测。 |
| T02 | failed | `python scripts/gate.py unit` | `56b3e8c7b5894500` | 修正前新增用例证实首个样本拆开 RIFF 时提前交付。 |
| T02、T03 | passed | `python scripts/gate.py types lint unit build` | `d61c508fe50d894d` | 109 项单测通过。保留可疑前缀到判明格式，分片不能改变嵌套 RIFF、ID3 与 MP3 结果，合法短样本完整。复用核心 SSE 事件解析，等正常收尾，JSON 拒绝按有界正文取已知用量。 |
| T04 | failed | `20843da..11ac265` | 独立 Subagent 补审 | 原三例修复。补测发现 error 事件携带 [DONE] 仍可越过错误判定，改为拒绝并新增终态冲突回归。 |
| T01–T03 | passed | `python scripts/gate.py` | `9fbd30cb37d0f014` | 首轮全量六门通过。QA 项目 9c13d2ee95e8 已清理，运行期间另补测试和审查修正，按提交后指纹重新核对。 |
| T01–T03 | passed | `python scripts/gate.py workflow`、`python scripts/gate.py types lint unit build` | `d61c508fe50d894d`、`a4a292dbb1f21228` | 187 项工作流测试，后续未影响门输入。9bcb858 上类型、Lint、109 项单测和前后端构建通过。 |
| T01–T03 | passed | `python scripts/gate.py qa`、`python scripts/gate.py --status` | `a4a292dbb1f21228` | 六门有效。最终 QA 449.8 秒，3cb9bf24ad12 的容器、卷、网络和镜像标签已清理。AC-01–09 见 `tests/integration/speech-controls.ts` 与原语音、验证、SDK 回归。两个 POST 与目录的来源限制、越权、工作台串参、非法头和受理前断开均零外发、零计量、样本不变。首段 12 字节早于上游放行，整段与流式直连、SDK 各得 24000 个相同样本，外部示例可运行。排队、下载等待、首段前后取消释放并发，不覆盖样本。鉴权、拒绝、超时、匿名下载/重读/重定向、错频、嵌套、空与断流、缺 stop、冲突终态核对调用次数和保留用量。 |
| T03 | passed | `deploy/package.ps1 gateway`、Docker 导出、Compose 重建、`/health` | `cbb364f65ebc` | 打包脚本已构建，替换时 Windows 连续两次报文件占用。按同一导出步骤等新旧文件可独占打开后原子替换 tar，1187220480 字节，未改部署脚本。活动调用 0 时仅重建 gateway，镜像与 QA 一致，healthy、127.0.0.1:8787，健康响应 ok。旧镜像 1ffddeb46899 无引用已删除，仅保留 latest。 |
| T03 | passed | Node 24 同版 SDK + Python wave + Chrome OfflineAudioContext | `evidence/listen.html`、`evidence/listen.png`、`evidence/0*.json` | AC-01–04、09。四个系统音色六次真实合成全成功，均上报 Token。首块与完成时间、请求 ID、样本与参数仅在本单本地留作验收。按 16/24 kHz 单声道 PCM16 独立计数，六段依次为 97920、113280、103680、30720、44800、95165 样本。封装 WAV 后 Chrome 离线解码时长一致。五段流首块 442–679 ms，6–13 块，按实际到达时间回放未见缺样等待，未推定主观音质。 |
| T03 | passed | 人工验收 | 同场验收（本地听样已清理） | 2026-12-21 用户原话「016、017 都通过，归档推送后继续下一批。」确认 AIG-016 整段听感与流式播放通过。 |
| T04 | passed | `11ac265..9bcb858` | 独立 Subagent 补审 | 逐字节测试 error + [DONE] 拒绝并保留 11 Token，正常结束、错误更新和重复结束均符合预期，未见相关新增风险。 |

### 外部调用

- 2026-12-21 编排已用 0，剩余 50。本单所有会话、任务和回修共用。每批先核余量并限制次数，再记实际和剩余。每次提交、下载、重试、重连、失败或未知各算一次。只读本机目录与隔离模拟不计。
- 2026-12-21 第一批限 1，实际 1，累计 1，剩余 49。原配置已通过只读目录的精确能力交集复核。龙安灵心中文开心 PCM 流 24000 Hz，首块 679 ms、收完 1927 ms、成品 4080 ms。第二批上限 7，四个流各一次、整段预留提交、下载及可能重读。
- 2026-12-21 第二批四次流与一次整段均通过，已知 5 次提交及 1 次下载，公共响应无法单独区分下载重读，按未知另扣 1。第二批计 7，累计按 8 扣，剩余 42。无重发合成、换模或更换配置。
- 仅在隔离 QA 通过后，依项目协议用原配置和非敏感合成文本复验。原服务不符或资料不足时记录缺口，不改配置凑结果。`python scripts/gate.py` 核全量，按[重部署](../../../deploy/deploy.md#本机重部署)验证健康、清旧镜像，记清理与门指纹。

## 交接

- 和讨论时不一样的：无。
- 需要你测的：请打开 `docs/work/AIG-016-speech-controls/evidence/listen.html`，听 01–03 的情绪与换音色、04–05 的语言提示、06 的整段朗读，判断边收边播是否连贯。离线回放按本次收包时间重建，不能代替实际设备体验。与 AIG-017 同场，分别确认。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 归档核对。三笔代码提交均已审查。AIG-017 已按同一音色、采样率和控制项实现独立对齐，保留二进制入口与样本。先同步本单的公共合成与计量，时间轴由下游另行归档。交接后无回修，最终代码指纹 `41a83e63886127a9` 六门通过。

- `--impact AIG-016` 与 `--downstream AIG-016` 仅命中 AIG-017 活动单元。三条消费路径均在，复核共享规格、ADR-0002、0006 和产品基线。交付 20843da、11ac265、9bcb858 不改存储、工作台配置或实时语音。未 Promote 的公共合成、独立验证与计量变化由下游接手，确认哪单只同步哪单。

- 新视图只投影两种合成操作和扩展验证，按 `operations[].voices[].voice` 查 ID，`languages` 表示可传提示，资料仍查音色清单。验证条件的 `instructions` 只表示显式自由指令，预设由 `emotion` 记录。省略格式单列，流开始无时长。下载保持原占位修正规则，SSE 另校验精确布局、样本对齐和 stop，不给其他型号套用。

- [规划 15（AUD-02）](../../context/multimodal.md#第四阶段--音频与实时交互)。2026-12-21 本机只读 `/v1/models?view=images` 与 `/v1/voices` 显示千问 Plus 两种合成可发起，四个 ID 与[系统音色](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list)相符。别名不作型号依据，按已启用默认项的协议、上游 ID 和音色复核。
- [百炼 HTTP](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api)与[型号页](https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-tts-plus)列北京和新加坡，合成按字符收费。文本和控制项发往原配置，厂商[可能存储调用数据](https://help.aliyun.com/zh/model-studio/faq-about-alibaba-cloud-model-studio)，整段下载地址有效 24 小时，不承诺到期即删或中断免单。沿用本机不留正文的规则。
- 复用 AIG-004 的音频校验和 AIG-008 的音色限制。裸 PCM 无自描述头，改从 WAV 提取以便核实声道与采样率。流式须增量取样，核实 RIFF 布局与结束条件，禁止泛化[下载占位值修正](../../pitfalls.md)或把整段切块伪装流。按[朗读指令](https://help.aliyun.com/zh/model-studio/non-realtime-tts-user-guide)标清情绪是预设。
- 独立复核确认整段下载已有一次传输失败重读，保留该行为，禁止重新合成。真实复验整段请求预留提交、下载和可能重读共 3 次，按实际次数扣减。新组合验证与旧样本隔离，避免同格式覆盖。预计触及 models.service.ts 硬线，相关提交写硬线说明并独立审查。
- 按[同场验收](../../howto/relay.md#同场验收)交接。提交干净、登记人工项与下游实际差异后，检查无重复会话，再自动新开主目录会话发送「执行 AIG-017，同场验收，按 docs/howto/relay.md「同场验收」。」。批尾由后者接手。
