# 本机回归与复验

首次检出先[安装依赖和钩子](../context/dev-environment.md#环境)。在仓库根目录执行命令。全程使用隔离的数据库和模拟厂商，无需个人库连接或模型密钥。

## 复验

| 目的 | 命令 |
| --- | --- |
| 校验文档、链接、配置契约与钩子 | `python scripts/validate_docs.py`，更新单元状态时追加 `--sync-backlog` |
| 校验文档并运行工作流测试，含提交钩子、配置、归档和门记录 | `python scripts/gate.py workflow` |
| 检查 TypeScript、ESLint、单元测试和前后端构建 | `python scripts/gate.py types lint unit build` |
| 单独跑单测，含核心、Token 统计和 HTTP 指南示例与 OpenAPI 的一致性 | `python scripts/gate.py unit` |
| 重跑浏览器、HTTP 和 WebSocket 回归 | `python scripts/gate.py qa` |
| 执行全量检查 | `python scripts/gate.py` |
| 查看结果及哪些门需要重跑 | `python scripts/gate.py --status` |
| 提交后核对工作树、机器门和文档是否满足归档条件 | `python scripts/validate_docs.py --archive-gate` |

修改[本机 HTTP 接口](../integration/README.md)里的示例时，注意[单测](../../tests/unit/public-contract.ts)会按请求地址定位示例，[直连回归](../../tests/integration/public-api.ts)会实际提交其中的请求。两者都读取这份指南。

## 隔离 QA

QA 运行前先核对[端口与测试栈归属](../context/dev-environment.md#起停与归属)。[隔离测试脚本](../../scripts/qa.ps1)构建当前源码对应的镜像，通过[测试 Compose](../../tests/compose.yaml)启动 PostgreSQL 18、模拟厂商和测试网关，依次执行以下检查。

1. [空实例](../../tests/e2e/empty.ts)使用 `--qa` 指向隔离端口。Chrome 检查左侧分区与顶部类别、经用量返回、窄窗抽屉、键盘焦点、各类新增模型的入口、OpenAPI 文件和旧下载路径返回 404。[图像创作](../../tests/e2e/image-studio.ts)在此测试栈拦截目录、任务和素材请求，验证长短参数、原值与数量、失配恢复、组字、拖放和粘贴、部分结果、空图库、详情打开后到图、断线恢复与百条以外的任务恢复。[视口检查](../../tests/e2e/visual.ts)在点击前检查横向裁切与操作遮挡。
2. [接口集成测试](../../tests/integration/)检查来源限制、管理越权、空间隔离、幂等、任务恢复、多模态、Token 汇总和旧预算停用。图像用例会重启测试网关。旧版配置用例覆盖缺失认证头、共用密钥、免认证模型改名和重新启用认证、跨站改址、密钥不回显与同名冲突回滚。核对改动只影响当前模型，回滚后配置和密文总数保持不变。
3. [浏览器回归](../../tests/e2e/)检查各类模型表格与行内操作、切换默认配置或停用后的目录变化、旧模板预览和图像助手。[设置检查](../../tests/e2e/settings-checks.ts)验证取消测连通、测试生图或删除时没有写请求，核对试用只选模、文档重生成保留或清除手填密钥，以及读取中关闭弹窗不再调用助手。延迟文本回复后重复试用不同模型，检查等待、取消与确认切换后的消息归属。检查历史详情，重点看「历史 → 图像 → 任务记录」中原地查看与在工作台打开的区别、同任务多结果选图、跨任务和跨页翻图、加载失败重试、缩放与拖动、方向键、逐层返回、参考图、长提示词、缺失用量和状态保留。另测多轮对话与复制、流式合成、取消、录音转写、千问语音的域名与路径匹配、默认音色、[组合筛选和整段试听](../../tests/e2e/voices.ts)与中文选音、模拟麦克风、自动收音与打断、离页和隐藏时释放音轨、用量筛选与日志 ID 查询。
4. [HTTP 直连回归](../../tests/integration/public-api.ts)提交[接入指南](../integration/README.md)中的文生图、图生图、文本、合成、流式合成、识别和实时领票请求，按 OpenAPI 检查全部 26 项 HTTP 操作。核对[音色目录和工作台试听](../../tests/integration/voices.ts)的访问限制、目标失效与匿名下载重读，核对两种图像默认项、入口误用、停用和拒绝指定模型、只读查询和领票不记调用、切换默认后的幂等恢复、图片与音频字节、首帧到达、流中断和取消、识别文件限制、票据过期、密钥切换、自动断句、迟到结束帧和分帧用量。[合成控制回归](../../tests/integration/speech-controls.ts)检查音色组合、PCM 首段与终验、受理前后断开、错误与扩展验证隔离。[验证样本回归](../../tests/integration/verification.ts)检查已提交变更、共享连接、逆序完成和实时超时。[定位回归](../../tests/integration/detection.ts)检查镜像成品复位、两协议终验、受理竞态和验证隔离。空闲超时按实际 90 秒等待。 [诊断对照](../../tests/integration/diagnostics.ts)按当次或原请求 ID 核实失败阶段、上游进度、直接重试与重复计费风险。对照[图像提交和轮询](../../tests/integration/images.ts)、[长录音排队取消和外发后取消](../../tests/integration/transcription-jobs.ts)、[错误事件](../../tests/integration/chat-stream.ts)与[工作台详情](../../tests/e2e/billing-ui.ts)，分开检查提交次数、查询次数和结算次数。
   [文字设计音色](../../tests/integration/voice-designs.ts)核对创建有无独立型号字段、预览、审核、计量、未知结果、迟到响应及清理，运行直连与 SDK 示例。通过[桌面回归](../../tests/e2e/voice-designs.ts)检查取消确认、试听、下载、离页清理与删除回执丢失。持锁会话在票据过期检查期间保持同一连接并持续活动，静默失联由[执行锁单测](../../tests/unit/executor-lock.test.ts)注入。

5. [SDK 回归](../../tests/integration/sdk.ts)在同一隔离栈运行。复制公开包和两份示例到仓库外，在 Node.js 24 对照直连与 SDK 的上游次数、用量和响应。另测图像幂等与空间隔离、音频中断、实时握手和关闭。[SDK 单测](../../tests/unit/sdk.test.ts)独立检查类型、取消和重定向拒绝。改动示例或消费目录准备逻辑后应主动重跑 unit 与 qa。
6. [项目隔离](../../tests/integration/projects.ts)只在当次 QA 栈取码和签发，复核两项目、共享空间和工作台的认证失败、任务恢复、撤销竞态与计量。使用容器内测试预载推进时钟验证过期，重启后恢复。查看 [Chrome 项目管理](../../tests/e2e/projects.ts)的 `.local/reports/projects-*.png`，不截取填写的码或签发窗口。[音色隔离回归](../../tests/integration/design-spaces.ts)检查同一 ID 在四个空间分别命中本方资源，逐段确认取消、断连和限额释放。仅使用模拟厂商。
7. [项目调用限额](../../tests/integration/project-limits.ts)在上述隔离栈核对月限、跨月在途、任务恢复、并发、撤权、拒绝留痕与同键重放。仅[测试预载](../../tests/fixtures/upgrade.mjs)可切换两个月界时刻、模拟数据库提交回执丢失或写入失败。对照管理员快照、公共汇总、厂商计数和实际记录。桌面截图为 `.local/reports/projects-limits*.png` 和 `.local/reports/projects-limit-log.png`。
8. [多维用量](../../tests/integration/usage-metrics.ts)在同一栈以直连和 SDK 并发提交，核对四个分组、拦截、恢复和越权拒绝。对照[计量时钟](../../tests/unit/usage-metrics.test.ts)、[旧记录与分页](../../tests/integration/billing.ts)和各协议回归中的原请求 ID。Chrome 核对 `.local/reports/billing-*.png` 和 `.local/reports/projects-usage-summary.png`。

[合成时间轴回归](../../tests/integration/speech-alignment.ts)在直连回归中同时跑 HTTP 与 SDK。对照同次成品内的实际样本位置、厂商事件和两种返回格式，逐项核对外呼、用量、验证分组、断开与失败。真实音频的发音同步仍需独立听标。

[增强转写回归](../../tests/integration/transcription-options.ts)对照 HTTP、SDK 和独立示例。用固定录音和模拟标注核对重复表单字段、时间、说话人、字幕、空文与静音、已知用量、排队取消和受理事务中的配置变化。重启前后的样本检查随[试转写回归](../../tests/integration/transcription-check.ts)执行。真实精度、停顿和分人效果须另用有权外发的录音复验。

[异步转写回归](../../tests/integration/transcription-jobs.ts)覆盖任务凭据、断线恢复、长录音、重放、取消与结算。重启检查复用同一隔离栈。[时钟单测](../../tests/unit/transcription-jobs.test.ts)推进十分钟核对主动清理、访问时过期和容量归还。

运行结束后按[开发环境说明](../context/dev-environment.md#验证命令)定位门日志、截图和下载样本。自动化检查的限制见[验证边界](../context/dev-environment.md#验证边界)。旧版模拟数据升级的结果另见[历史兼容性检查](../context/migration.md#结构调整后的兼容性检查)。

[独立实时识别回归](../../tests/integration/realtime-asr.ts)与[对话转录](../../tests/integration/realtime-transcripts.ts)共用握手、并发和受理前冲突检查。独立识别另核对配置来源、跨路径票据、乱序输入字幕、打断、收尾与用量。浏览器用模拟麦克风核对停收、隐藏和离页。真实厂商在同一连接多次提交的事件顺序、计费和语音效果需另行实测。
