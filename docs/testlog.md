# codexu-ai-gateway 修正记录

修正模式的缓冲（[`AGENTS.md`](../AGENTS.md) 第 3 节）：只存上次"收一下"以来、已归档功能上的改动，一条一行；活动单元的回修记在该单元 `plan.md`「回修」，不在这里。`python scripts/validate_docs.py` 报 `testlog-debt` 时该收了，收尾步骤见 [`howto/fix-promote.md`](howto/fix-promote.md)；历史查 `git log --grep 'Mode: fix'` 和各 spec 的修订记录，不在这里。

每行记录日期、场景、改动、验证、specs、审查。specs 填 `无` 或 `待同步` 加目标和关联来源，多个目标用全角分号分开。示例见 [记录格式](howto/fix-promote.md#记录格式)。审查填 `无` 或 `待审查`（命中硬线）。

| 日期 | 场景 | 改动 | 验证 | specs | 审查 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-19 | 四类外部请求 | 图像、文本、语音合成和实时语音领票只认本类已启用的默认配置，目录只返回可调用的默认项。请求体带 `model` 返回 400，默认项不可用返回 422。工作台仍可指定同类已启用模型。生图按原请求恢复任务，实时票据绑定领票时的配置。 | `python scripts/gate.py` 全量通过，隔离 QA 验证无默认、停用、拒绝指定模型、切换默认后的幂等恢复与旧票据拒绝，测试栈和卷已清理 | 待同步 `specs/gateway.md#项目权限`；`specs/gateway.md#连接与模型`；`specs/gateway.md#数据契约归档时再生成`；`specs/images.md#任务与幂等`；`specs/images.md#数据契约归档时再生成`；`specs/conversations.md#对话与助手`；`specs/conversations.md#语音合成`；`specs/conversations.md#实时语音`；`specs/conversations.md#数据契约归档时再生成` | 待审查 |
| 2026-12-19 | 外部客户端 | 统一 SDK、简写入口及两个生图客户端移除模型入参和自动选模，更新 OpenAPI、接入与恢复示例。 | 同次全量验证，检查 SDK 不预查目录，隔离 QA 执行指南、TypeScript 与 PowerShell 客户端并核对 OpenAPI | 待同步 `specs/gateway.md#外部项目接入` | 待审查 |
| 2026-12-19 | 四类模型设置 | 将配置卡片改为表格，默认项置顶，可按行启停、设为默认、试用、编辑、复制和删除，图像保留测连通和测试生图。 | 同次全量验证，隔离 Chrome 检查四类表格、默认切换和停用后的目录、编辑、复制、删除与桌面截图 | 待同步 `specs/gateway.md#连接与模型` | 待审查 |
| 2026-12-19 | 移除外部客户端 | 移除统一 SDK、简写入口和两个生图客户端，其他项目直接调用本机 HTTP 接口。保留 OpenAPI 和实时语音 WebSocket，工作台不变。 | 隔离 QA 确认三个旧下载地址均返回 404，OpenAPI 与录音脚本可读。直接请求核对默认配置、上传和下载、幂等恢复、用量、票据过期和断连，已清理测试栈和卷 | 待同步 `specs/gateway.md#外部项目接入`；`specs/gateway.md#连接与模型`；`specs/gateway.md#数据契约归档时再生成` | 无 |
| 2026-12-19 | HTTP 接入指南 | 按功能列出完整地址、参数、返回示例和错误处理，说明语音领票与音频帧。移除原先要求下载和运行脚本的说明。 | 单测按 OpenAPI 核对 11 个 HTTP 接口的文档示例，隔离 QA 提交指南中的四类 JSON 请求并核对所有接口的实际响应 | 待同步 `specs/gateway.md#外部项目接入` | 无 |
| 2026-12-20 | 文档归类 | 分开操作指南、接入协议和迁移记录，合并用量字段、语音帧说明和复验命令表，更新相关引用。经用户同意，AIG-001 归档仅改复验链接路径。 | 文档和锚点检查通过，`python scripts/gate.py workflow unit qa` 通过，指南示例保持不变，隔离测试资源已清理 | 无 | 无 |
| 2026-12-20 | 合成文件完整性 | Gemini 区分裸 PCM 与成品 WAV，避免重复封装，拒绝未正常完成的合成。校验 MP3 帧与 WAV 块的结构和长度。 | `python scripts/gate.py types lint unit build qa`，69 项单测通过，隔离 QA 核验裸 PCM、成品 WAV、截断与 MAX_TOKENS | 待同步 `specs/conversations.md#语音合成` | 无 |
| 2026-12-20 | 实时会话与用量 | 票据、受理和持续复核绑定密钥版本。错序结束事件不再串轮，分帧 Token 只计完成轮，异常断线记失败。沿用模型回复超时，错误返回请求 ID 和错误码。 | 同次单测和隔离 QA 验证连续打断、分帧用量、只换密钥、繁忙、超时、断连和迟到结束帧，旧票据不新增调用 | 待同步 `specs/conversations.md#实时语音`；`specs/gateway.md#项目权限`；`specs/gateway.md#密钥与保存`；`specs/billing.md#token-用量` | 待审查 |
| 2026-12-20 | 合成参数与流式输出 | 模型目录按型号列出字数、格式、语速、采样率、音调、音量与指令。新增原生 MP3 流式合成、试听和取消，兼容整段合成。 | 同次验证，隔离 QA 在上游暂停时收到完整首帧，覆盖参数边界、断流、取消和 SSE 累计用量 | 待同步 `specs/conversations.md#语音合成`；`specs/conversations.md#数据契约归档时再生成`；`specs/gateway.md#连接与模型`；`specs/gateway.md#外部项目接入`；`specs/gateway.md#数据契约归档时再生成`；`specs/billing.md#token-用量` | 待审查 |
| 2026-12-20 | 实时交互 | 保留默认手动模式，新增本次指令、自动断句、停止收音与打断，打断后停止排队播放。 | 同次验证，静音和分片、自动抢话、重连不带旧指令、模拟麦克风释放和立即停播通过 | 待同步 `specs/conversations.md#实时语音`；`specs/conversations.md#没有的`；`specs/conversations.md#数据契约归档时再生成`；`specs/gateway.md#外部项目接入` | 待审查 |
| 2026-12-20 | 语音识别 | 独立默认模型、工作台、历史与 OpenAI 兼容文件转写，最大 12 MiB 的 MP3 或 WAV。原文件名不发给厂商，录音、内容与本次指令不入库。 | 同次验证，核对 14 个 HTTP 接口与 OpenAPI、识别上传限制、独立默认项、用量和历史内容隔离，QA 栈与卷自动清理 | 待同步 `specs/gateway.md#工作台导航`；`specs/gateway.md#连接与模型`；`specs/gateway.md#外部项目接入`；`specs/gateway.md#数据契约归档时再生成`；`specs/conversations.md#语音合成`；`specs/conversations.md#工作台历史`；`specs/conversations.md#没有的`；`specs/conversations.md#数据契约归档时再生成`；`specs/billing.md#token-用量`；`specs/billing.md#数据契约归档时再生成` | 待审查 |
