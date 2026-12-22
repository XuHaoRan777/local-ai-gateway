# 实时语音 WebSocket 接入

先通过[本机 HTTP 接口领取票据](README.md#实时语音)，保留响应中的 `ticket` 和 `path`。连接后网关会联系厂商，可能开始计费。仅领票不会发起模型调用。

在 Node.js 24 运行[直连示例](../../examples/direct.ts)或[SDK 示例](../../examples/sdk.ts)的 `live` 动作可发送一轮静音，见[运行步骤](sdk.md#取得相同版本)。

## 建立连接

默认共享模式不带授权头。[项目隔离](README.md#项目隔离)开启后，普通对话、带分轮转录的对话和独立识别的领票和升级请求都须带同一个当前项目令牌。按返回路径使用 `/v1/realtime` 或 `/v1/realtime/transcription`。30 秒内一次性使用，换令牌、停用再恢复也须重新领票。停用或撤销时在用连接会收到 `CANCELLED` 错误并以 1011 关闭，按已完成的轮次和可知用量结算。未完成的轮次不能视为成功。

隔离下的工作台只走同源 `/studio/realtime` 和 `/studio/realtime/transcription`。服务端检查工作台票据绑定的解锁会话。项目不能借用这些票。浏览器原生 WebSocket 无法设置项目认证头，项目请用 Node.js 客户端。

按[项目用途](README.md#按用途查默认模型)分别检查普通对话 `realtime`、分轮转录 `realtime_transcript` 和独立识别 `realtime_asr`。有效绑定改变时，该项旧票不能升级，已连接会话在下一次复核时关闭，切回旧值也不会恢复。重新查询后按需领新票，网关不会迁移会话。

两种公共领票 POST 都可加单个 `X-Error-Details: 1`，其他值或重复返回 400。选择随票据生效，握手不能覆盖。请在连接前保存领票响应的 `X-Request-Id`。握手被拒时没有会话诊断，不能从响应取得原票的 ID。

沿用领票时的网关主机和端口，使用返回的 `path` 拼接 WebSocket 地址，默认是 `ws://127.0.0.1:8787/v1/realtime`。握手时依次提供 `gateway.v1` 和 `ticket.<实际票据>` 两个子协议。不要把票据或厂商密钥放入 URL，也不要记录票据和握手子协议。

等待 `{"type":"ready","inputRate":16000,"outputRate":24000}` 再发言。以实际收到的采样率为准。OpenAI 预设输入为 24 kHz，Gemini 和千问为 16 kHz。

## WebSocket 帧约定

控制消息用 JSON 文本帧。音频用单声道、16 位有符号小端 PCM 二进制帧，省略 WAV 文件头。

| 顺序 | 方向 | 帧与处理 |
| --- | --- | --- |
| 1 | 发送 | `{"type":"start"}`，开始一轮发言 |
| 2 | 发送 | 按 `inputRate` 分帧传输音频，建议每帧 40 毫秒，单帧不超过 1 秒。每轮合计 0.1 至 60 秒 |
| 3 | 发送 | `{"type":"commit"}`，结束发言并等待回复 |
| 4 | 接收 | 按 `outputRate` 顺序播放音频帧。若收到 `{"type":"transcript","data":"早上好"}`，将 `data` 追加到转录文本 |
| 5 | 接收 | 收到 `{"type":"done"}` 或 `{"type":"interrupted"}` 后才可开始下一轮 |

## 分轮转录

[领票前核对去向和费用](README.md#实时语音)。启用后仍走原路径和子协议，`ready` 增加 `transcription`，保留二进制回复音频。手动开始发言或自动检测到有效发言时收到 `turn_started`。新协议以 `caption` 代替旧的 `transcript`，用本次连接、`turnId` 和 `direction` 定位同一行。示意顺序如下，终稿可能直接到达。

```json
[
  {"type":"turn_started","turnId":1},
  {"type":"caption","turnId":1,"direction":"input","phase":"partial","update":"replace","text":"早安"},
  {"type":"caption","turnId":1,"direction":"output","phase":"partial","update":"append","text":"你好"},
  {"type":"caption","turnId":1,"direction":"output","phase":"final","update":"replace","text":"你好！"},
  {"type":"caption","turnId":1,"direction":"input","phase":"final","update":"replace","text":"早上好。"},
  {"type":"done","turnId":1}
]
```

- `partial` 允许修订，`append` 追加，`replace` 整段替换。`final` 只覆盖一次。只显示选中方向，不保证有临时稿。输入临时稿取百炼 text 与 stash 拼接的当前快照，模型临时稿取音频转录增量。网关收到提交确认才请求回复。
- `done` 需要有效回复音频、回复正常结束以及所选方向的非空终稿。等待从本轮提交开始计时，最长为目录中的 `replySeconds`。迟迟缺稿返回 `TIMEOUT`，识别失败、空终稿或异常回复返回 `UPSTREAM_RESPONSE`。原始回复已完成时保留已知 Token，即使随后转录失败。一次上游连接只结算一次实时对话，不根据录音长度推测 Token。
- 收到 `{"type":"interrupted","turnId":1}` 后冻结该轮，临时稿不能转为终稿。可立即再说，旧确认或旧回复尚未结束时暂存新发言，再次打断会丢弃已打断的待送发言。打断和关闭不能保证免单。`close` 丢弃未提交录音，等待中关闭会取消本次验证。重连后轮号从 1 开始，不会重传。
- 工作台增强领票在 `/studio/realtime/sessions` 传 `model` 和相同方向选项，用 `X-Studio-Target` 携带同源 `GET /studio/settings` 中该模型的 `realtimeTargets` 引用。目标过期后重新确认。公共调用不能指定目标或模型。握手和控制帧不得修改领票选项。控制帧只传 `type`。
- 使用 [SDK 和直连示例](sdk.md#实时对话转录示例)练习打断与继续。仅显式验证、至少一轮正常完成且正常发送 close 时更新成功样本。用户断网、中断或本机帧错误都不会把临时稿记为验证成功。

## 自动断句与打断

- 领票时指定 `"mode":"auto"`，就绪后发一次 `start` 并持续传送 PCM，包含停顿期间的静音帧。网关在本机按 20 毫秒窗口检测音量，持续约 100 毫秒的有效声音触发 `speech_started`，停顿约 600 毫秒或累计 60 秒触发 `speech_stopped` 并提交本轮。背景噪声可能触发误判，建议使用耳机。上游保持手动提交。
- 自动收音时可在回复中继续说话。收到 `speech_started` 或 `interrupted` 立即停止播放并清空排队音频。每次收到 `done` 只表示本轮生成结束，无需再发 `start`。发送 `commit` 停止持续收音并提交尚未结束的有效语音。收到 `capture_stopped` 时，`waiting` 为真表示仍须等回复结束。
- 两种模式均可在等待或播放中发送 `{"type":"interrupt"}` 并清空本机播放队列。正在生成时网关通知 `interrupted`，已收到 `done` 时直接停止本机播放即可。中断前未完成的回复不计入汇总，已完成的回复按会话汇总。响应等待时限沿用模型配置的秒数。
- 保留领票的 `X-Request-Id`。连接建立后的 `error` 携带同一个 `requestId`、`code` 和 `message`。`BUSY` 表示连接已满，稍后重新领票。`CONFIG_CHANGED` 表示模型、默认项、连接或凭据已变更，请刷新目录。`FRAME` 表示帧格式或顺序错误。`TIMEOUT`、`SESSION_LIMIT` 表示超时。上游失败或异常断开后先核实调用记录。

## 结束与重连

实时对话、分轮转录和独立识别均在升级后、连接厂商前按会话检查[项目限额](README.md#项目限额)。领票时不预留名额。收到 `PROJECT_MONTHLY_LIMIT` 时等下月或提高月限，收到 `PROJECT_CONCURRENCY_LIMIT` 时等已有调用结束或提高并发。网关用领票请求 ID 发送 `error` 并以 1011 关闭。仅选择扩展诊断时附 `selection`、`not_sent` 和两项 `false`。上限为 0 时须请管理员调高或解除。两项都有余量后重新领票。会话中打断一轮不会释放并发。

需要[最近验证](README.md#最近验证)时，在领票 POST 上加一次 `X-Verify-Capability: 1`。握手无法改变验证意图或调用空间。领票、握手、就绪均不算通过。至少收到一轮有效音频和对应的 `done`，发送 `{"type":"close"}` 正常结束会话后再查 `realtime`。直接断开套接字不更新样本。样本注明模式和音色。上游拒绝、异常、握手或等待回复超时记失败。空会话、仅打断、非法帧、异常断开及本机空闲超时不更新。

- 使用完毕发送 `{"type":"close"}` 或主动关闭套接字。
- 收到 `error` 时读取 `message` 、`code` 和 `requestId`，结束本次连接。握手被拒时检查主机、来源、子协议顺序和票据是否过期或已用过。
- 选择[扩展诊断](README.md#请求追踪与重试)后，只有错误帧增加 `diagnostic`。例如升级后发现连接繁忙，`code` 为 `BUSY`，诊断为 `{"stage":"selection","upstreamState":"not_sent","retryable":false,"duplicateChargeRisk":false}`。稍后须重新领票，原票不能重用。连接中断或超时无错误帧时，按领票请求 ID 核对已受理会话。一次打断或一轮结束都不能证明整场会话已完成。
- 每次重连先申请新票据。配置变更、空闲及会话时限见[实时语音规格](../specs/conversations.md#实时语音)。可对照[直连测试](../../tests/integration/modalities.ts)核查事件顺序。

## 独立实时识别

在「设置 → 语音识别」单独新增 Qwen ASR Realtime，使用 `qwen3-asr-flash-realtime`、北京或新加坡的[百炼业务空间地址](https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-interaction-process)和独立密钥。新增和复制时默认关闭，启用后可在「语音识别 → 实时字幕」选择。另行设为默认后才可通过[本机 API 领票](README.md#独立实时识别)。工作台走 `/studio/realtime/transcription-sessions`，传 model，另用 X-Studio-Target 携带 settings 内同别名 realtime_asr 的 targetRef。

- 使用上文两个子协议连接 `/v1/realtime/transcription`。收到 `{"type":"ready","inputRate":16000}` 再发 start。只有输入字幕，没有回复音频。PCM16LE 单声道，每帧最多 32000 字节，手动每轮至少 3200 字节，会话累计提交最多 60 秒。空闲 90 秒或就绪后 10 分钟断开。
- 手动每次 start 后发录音和 commit。自动一次 start 可连续说多轮，断句在本机完成，commit 停止收音并提交有效尾音，静音不成轮。两者都可再次 start。未提交音频只缓存在本机。等待从提交开始按 replySeconds 计时，连续说话不延长前轮期限。
- 按 turn_started 的 turnId 建行，caption 的 direction 只有 input。提交后才可能收到 partial，用 replace 整段替换。final 也用 replace，随后 done。可能直接收到终稿，前轮晚到时仍更新对应行。interrupt 只打断最早仍在等待的轮次，收到 interrupted 后冻结该行。已发送的录音不能撤回，可能按时长计费，厂商决定留存。
- 发 close 丢弃未提交的录音，等未决轮与厂商结束确认后由网关正常关闭。不要立即断开套接字。收尾也受 replySeconds 限制。超时、异常、音频超限 AUDIO_LIMIT 或帧错误 FRAME 结束会话，错误含领票请求 ID。重新领票从头开始，不重播。
- 只在明确请求验证、至少一轮完成且正常收尾时记成功。上游故障或等待超时记失败。查询 realtime_asr 的 verification，按 mode 查找。会话按一次 transcription 结算，未知 Token 留空。
