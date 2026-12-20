# 修复默认语音合成与 WAV 输出 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`blocked`
- 归档状态：`active`
- 当前任务：无
- 阻塞：方式 A 待人工验收。两次真实诊断授权已用完。
- 下一步：原 Plus 配置试听并下载默认、WAV 16/24 kHz 和 MP3 24 kHz，确认整体验收后归档。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 用实际响应结构重现默认和 WAV 失败，区分请求、封装提取、下载、解码与格式检查 | `done` | AC-01、07，实测头和等长生成数据复现 RIFF 长度检查失败 |
| T02 | 让默认与显式请求得到正确的音频，保留严格校验及录音边界 | `done` | AC-02 至 05、08，参数、MIME、解码、采样率、坏文件、下载不带凭据和预检零调用的断言 |
| T03 | 回归 MP3、流中断、取消和计量，核对公开示例与复验状态 | `done` | AC-01、05 至 07，隔离接口与浏览器结果、上游请求数、用量差值和实测缺口 |
| T04 | 最终代码审查 | `done` | 独立审查与补审通过 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 | passed | 核对用户补充的 2026-12-20 20:21 报告 | `gateway-20261220-2021` 的目录与 5 份脱敏字段 | 默认、WAV、WAV 16000、WAV 24000 各 1 次均 502 FORMAT（最后一项参数据用户还原）。MP3 24000 成功 1 次，17371 字节。原文件未留存，不能确认每份失败文件的具体布局。 |
| T01 | passed | 2026-12-20 用户原话「授权这两次诊断及必要的本机配置使用」 | `bf77fd2` 合成服务、网关原计量、进程内提取结构 | 本机默认别名与上游均为 `qwen-audio-3.1-tts-plus`，Qwen TTS。默认音色，省略两项、显式 WAV 24000 各 1 次，均收到 stop 和下载地址，均在下载后返回 502 FORMAT。共 2 次已计量，授权用完。未持久化正文、链接、凭据或音频，修复后真实调用 0 次。 |
| T01 | failed | `python scripts/gate.py unit`（规范化前，预期失败） | `2affed4030356689` | 根据两次实测重建的 53804 字节样本在 `validateWave` 首条 RIFF 长度检查触发 502 FORMAT，尚未走到 data 边界检查。 |
| T02 | failed | `python scripts/gate.py unit`（改实现前） | `421eab817f94fcd1` | 新断言有 4 组未抛错。原实现接受 WAV 错频、MP3 后帧错频、Gemini 双声道声明和 MiniMax 未完成音频。这些缺陷不能解释原 4 次拒绝。 |
| T02、T03 | passed | `python scripts/gate.py qa`（首轮） | `be47ae531592fd03` | 隔离 QA 首轮通过，9 次下载合成成功、7 次故障注入符合预期，Chrome 解码通过。测试容器、卷、网络和镜像已清理。 |
| T02、T03 | passed | `python scripts/gate.py types lint unit build` | `5ed6b4f0ebab46b3` | 类型、静态检查、71 项单测和前后端构建通过。参数组合、PCM 声道和采样率、WAV 扩展格式、块填充、零长和未对齐样本、MP3 跨帧与完成信号均有断言。 |
| T01、T02 | passed | `python scripts/gate.py types lint unit build` | `06281fb72bcf349c` | 72 项单测通过。两次实测布局修正后可通过，保留全部样本和格式信息。其他型号、仅一个占位值、嵌套封装、无独立传输边界、空数据、错频和奇数样本长度均拒绝。相同占位头不能作为录音上传。 |
| T02、T03 | passed | `python scripts/gate.py qa`、`python scripts/gate.py workflow`、`python scripts/gate.py --status` | `06281fb72bcf349c` | 六门通过，187 项流程测试。最终隔离 QA 的 Plus 整段组 9 次成功，10 次故障均按预期失败，19 次推理、19 次计量、未知 Token 不增加上报次数。下载端无认证头，503 和短传输各读取两次。无默认及不支持选项零调用。Chrome 解码四种封装，工作台播放下载、流首帧、缺 stop、取消断传均通过。隔离容器、卷、网络和镜像标签已清理。 |
| T03 | passed | `deploy/package.ps1 gateway`、Compose 重建、`GET /health` | `de32bb118176` | 打包脚本导出后立即替换遇文件占用，按相同步骤再次导出并等待解锁后原子替换，核对 tar 配置摘要。空闲时重建，容器与 latest 一致、healthy，127.0.0.1:8787 健康响应 ok。旧镜像与中间镜像均已清理。 |
| 人工验收 | blocked | 见交接 | [待人工验收](../../backlog.md#待人工验收) | 修复后原厂商的真实播放与下载尚未复验。 |
| T04 | passed | `bf77fd2`、`2bc3476` | 独立 Subagent | 按 A 审查失败路径、匿名下载、读取重试与计量。两次指出 MP3 错封装风险，均已修复并复核，通过完整与截断 MP3、嵌套 RIFF 及 PCM 同步前缀对照。未改硬线路径。 |

## 交接

- 和讨论时不一样的：经单独授权做了两次修复前诊断，已定位 Plus 返回的 WAV 长度占位值。修复后只用脱敏结构复验，未追加真实请求。
- 需要你测的：在原 Plus 配置下试听并下载默认、WAV 16000 和 24000 Hz、MP3 24000 Hz，核对格式、采样率及末尾是否完整。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 按[百炼 HTTP 协议](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api)区分整段下载和流式事件。未传选项由上游决定，模拟配置默认 WAV 不是厂商默认值的证据。未发现需要删减的格式或采样率组合，保留旧目录及预检。下游 AIG-005 仍可复用现有选项，不能由目录第一项推断默认值。
- 两次实测相同。总长 53804 字节，RIFF 长度 `0x7fffffbf`，偏移 12 的 fmt 块长 16，PCM 单声道、24000 Hz、48000 字节/秒、对齐 2、16 位，偏移 36 的 data 长度 `0x7fffff9b`。两个数相差 36，都是奇数，和完整 PCM16 样本不相容。按实际边界长度分别应为 53796 和 53760。
- 只对该 Plus 型号已收到 stop 的整段 URL 响应，在 HTTP 200 完整结束且由 Content-Length 或分块终止证明下载完整时，识别上述成对占位值及固定 PCM16 单声道布局。仅改偏移 4、40 的两个长度，再执行相同的块、对齐与采样率检查。无法据此判断厂商合成内容本身是否少了整段话，人工验收仍需听到结尾。
- 有效 WAV 原样保留。只将 [Gemini TTS](https://ai.google.dev/gemini-api/docs/speech-generation) 的单声道小端 PCM16 按声明或协议默认 24 kHz 封装为 WAV。冲突声明、未完成信号、HTTP 部分响应及可识别的 MP3 错封装拒绝交付。转写沿用原校验范围。
- 独立审查发现把截断的 MP3 标作 PCM 时，整段 MP3 校验失败可能让它被重新包成 WAV。已按 ID3 或帧边界识别，补首字节类似 PCM 的对照及末尾截去两字节的回归。单测和模拟端分别使用生成的静音帧与正弦波，无真实音频留存。
- [模拟厂商](../../../tests/fixtures/mock.mjs)按请求生成 16 与 24 kHz 样本。旧千问流样本的 `ff fb 90 64` 是 44.1 kHz，现改用 24 kHz 帧。[公共回归](../../../tests/integration/public-api.ts)以固定样本数和 Chrome 解码时长反推频率，避免用重采样后的上下文采样率代替文件采样率。
- [实测结构单测](../../../tests/unit/audio.test.ts)只重建 WAV 头，样本用合成字节替代。[请求适配](../../../packages/ai-core/src/speech/index.ts)负责正常结束信号，[整段返回](../../../apps/api/src/modules/speech/speech.service.ts)在[传输](../../../apps/api/src/common/http.ts)完成后才做[规范化与校验](../../../apps/api/src/modules/speech/audio.ts)。不新增真实探测入口或常驻诊断。
