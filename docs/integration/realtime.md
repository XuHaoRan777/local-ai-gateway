# 实时语音 WebSocket 接入

先通过[本机 HTTP 接口领取票据](README.md#实时语音)，保留响应中的 `ticket` 和 `path`。连接后网关会联系厂商，可能开始计费。仅领票不会发起模型调用。

## 建立连接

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

## 结束与重连

- 使用完毕发送 `{"type":"close"}` 或主动关闭套接字。
- 收到 `error` 时读取 `message` 和可选的 `code`，结束本次连接。握手被拒时检查主机、来源、子协议顺序和票据是否过期或已用过。
- 每次重连先申请新票据。配置变更、空闲及会话时限见[实时语音规格](../specs/conversations.md#实时语音)。可对照[直连测试](../../tests/integration/modalities.ts)核查事件顺序。
