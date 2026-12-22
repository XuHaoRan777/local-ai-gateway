# codexu-ai-gateway 已知陷阱

只记录已经由代码、测试或实际故障确认且仍可能影响后续工作的经验，每条可核对。动手前按触发条件 grep 本页（[`AGENTS.md`](../AGENTS.md) 第 1 节），不通读；工作单元收尾时把最终审查发现的可复现陷阱追加到此处（[`howto/archive.md`](howto/archive.md)）。

改工作流规则的准入也是本页：没有对应失败条目的机制不加。

## 检索方式

按 `触发场景` 分组，不按时间排列——让"我正要做 X"能在读全文之前定位到相关条目。组名取自项目实际动作类型（构建与产物、依赖与包管理、认证与会话、数据库与迁移、渲染与样式……）；一组超过 8 条再分，只有一条时放 `其他`。一条陷阱属于多个场景时放最可能被查到的那组，另一组留一行链接。

## 记录格式

```markdown
### <短标题>

- 触发条件：什么动作或组合会碰到；写具体版本号
- 现象：可观察到的错误信息或行为
- 根因：已确认的机制，不是猜测
- 规避方式：已验证的做法，以及明确禁止的做法
- 验证方式：怎么确认已规避
- 失效条件：什么变化会让本条不再适用
- 首次记录：`AIG-NNN`
```

`触发条件` 决定能不能被检索到，写不具体等于没记录。`失效条件` 决定什么时候该标过时——没有它，本页会随依赖升级慢慢变成误导；写一个能观察到的变化（版本号、工具能力、协作方式），不写"无"：工作流规则的失效条件写"无"，规则就永远退不出内核。条目过时后标注失效原因并保留，不删除。

## 陷阱清单

### 北京 Plus 创建音色不一定单独回显型号

- 百炼北京 `qwen-audio-3.1-tts-plus` 的 `create_voice` 实测可返回标准完整的音色 ID 及预览，省略[接口示例](https://help.aliyun.com/zh/model-studio/voice-design-api-references)中的 `output.target_model`。直接要求独立字段会丢失核对与清理依据。回执未核实时不要重建、遍历账号或推断已删除。
- [创建校验](../packages/ai-core/src/speech/design.ts)仅对缺字段的创建回执核对完整型号、此次服务端随机前缀及 32 位十六进制后缀。显式空值或冲突均拒绝。刷新仍要求型号、ID 双重回显。用 `python scripts/gate.py unit qa` 复核两种回执及跨空间冲突。厂商更改 ID 格式时重新取证。首次记录于 AIG-029。

### 健康检查通过仍可能遗留任务执行锁

- Docker Desktop 经宿主转发连接 PostgreSQL 18 时，网关健康探测使用池中其他连接。持锁会话长期空闲时，已观察到网关约 150 秒后退出，而数据库旧会话空闲 290 秒仍持锁，后续实例不断抢锁失败。仅凭重启计数不能判断数据库、卷或具体网络组件有故障。
- [启动逻辑](../apps/api/src/database/db.ts)在抢锁前给专用会话设空闲回收，持续心跳，失联先退出。不要跳过执行锁或强杀占锁者。用 `python scripts/gate.py unit qa` 核对静默失联退出、同会话持续持锁。部署后跨原故障周期对照重启数和持锁会话空闲时长，后者须有查库授权。更换执行器互斥机制时复核。首次记录于 AIG-029。

### 删除事务断连后直接按新状态更新可能漏行

- 在 PostgreSQL 18 的 READ COMMITTED 下，连接在提交途中断开，补偿事务按 `remote_deletion='pending'` 更新时可能看到旧状态，跳过仍由前一事务锁着的记录。原事务稍后提交，本地长期显示删除中。
- [删除结算](../apps/api/src/modules/voice-designs/manage.ts)先按空间和 ID 加行锁，等原事务决定后再检查状态。只重试本地写入，不能由连接断开推断远端操作失败。用 `python scripts/gate.py qa` 复验[提交过程中断连、回滚和回执丢失](../tests/integration/voice-designs.ts)。变更事务隔离或拆分服务时复核。首次记录于 AIG-029。

### 模拟池化查询异常时必须保留驱动的回调

- pg 8.23.1 的 Pool.query 内部通过回调调用 Client.query。在[隔离注入](../tests/fixtures/upgrade.mjs)直接返回被拒绝的 Promise 会使 Node.js 24 因未处理拒绝退出，SDK 只看到连接中断。
- 向原查询传入触发数据库错误的语句，保留回调或 Promise 调用方式。用 `python scripts/gate.py qa` 核对创建后回读出错仍有已收到结果的诊断，删除终态写入失败只补写本地。升级驱动时复核。首次记录于 AIG-029。

### 项目用例先建模型会使后续空库断言失败

- 触发条件：在[同一轮 QA](../scripts/qa.ps1) 的空库浏览器用例之后、[路由用例](../tests/integration/routes.ts)之前运行会写入模型的测试。
- 现象：项目用例通过，路由用例读取初始目录时却含有项目测试模型。
- 根因：各脚本共用本轮数据库，重启网关或切回共享不会移除模型与历史。
- 规避方式：保留空库断言，将[项目用例](../tests/integration/projects.ts)放在原有回归之后，使用各自的模型名，结束后由 QA 统一清理。
- 验证方式：`python scripts/gate.py qa` 同轮核对首次安装、初始目录、旧客户端与两项目隔离。
- 失效条件：路由用例不再依赖初始目录，或两套数据不再共享生命周期。
- 首次记录：`AIG-025`

### 隔离 QA 在读取计数或恢复配置时断连

- 触发条件：Windows 的 Node.js 24.19.0 通过 Docker 映射端口 18787、19090 运行集成测试，交错执行同步子进程和 HTTP 请求。
- 现象：`fetch failed`，读取模拟厂商 /stats 时出现 `UND_ERR_SOCKET`，恢复配置前读取 /studio/settings 时出现 `ECONNRESET`。
- 根因：两次取证都在复用空闲连接后未收到响应，随后连接关闭。无法仅凭这两个错误判断哪一层断开，也不能推断业务请求未受理。
- 规避方式：[模拟计数](../tests/fixtures/mock.mjs)返回后关闭连接，[图像检查](../tests/integration/images.ts)、[计量检查](../tests/integration/billing.ts)和[公共 HTTP 辅助函数](../tests/integration/public-helpers.ts)为每次检查使用独立连接。不重放业务请求或放宽计量断言。
- 验证方式：`python scripts/gate.py qa` 核对延迟拒绝后恢复配置、损坏图片、重启和异步转写外呼次数。诊断只记录端口、方法、用例行号和时序，勿打印请求头或正文。
- 失效条件：改用不经过 Docker 映射端口的测试方式，或更换测试客户端并确认不再复用失效连接。
- 首次记录：`AIG-019`

### 隔离测试中服务器提前拒绝录音上传

- 向已停止批次提交录音时，服务器可在读取文件前返回 409。Windows 的 Node.js 集成测试曾在 undici 分段写入短表单时收到 `ECONNABORTED`，未取得待断言的拒绝响应。仅凭断连不可推定服务器已拒绝。
- [批次回归](../tests/integration/test-batches.ts)先对短样本完整编码，保留 multipart 边界，单次提交并检查 409 与外呼次数。不要在客户端重发业务请求或吞掉异常。用 `python scripts/gate.py qa` 复验。测试客户端、上传或提前拒绝行为变化时重查。首次记录于 AIG-024。

### 按 UTF-16 码元限长时单用 max 可能放行超长输入

- 触发条件：Zod 4.6.7 的字符串 `max` 或 OpenAPI 3.1 `maxLength` 用于按 UTF-16 码元限长的输入，字符含增补平面码点。
- 现象：33 个地球表情组成的点名有 66 个码元，仍能通过 `max(64)`。
- 根因：两者按码点计数，JavaScript 的 `string.length` 按 UTF-16 码元计数。
- 规避方式：服务端用 `value.length` 显式判定，在 OpenAPI 字段说明写出计数口径。不能只依赖客户端生成的长度检查。
- 验证方式：[定位边界测试](../tests/unit/detection.test.ts)覆盖 64、65、256、257 个码元，[隔离回归](../tests/integration/detection.ts)检查拒绝时不外发。
- 失效条件：契约改用码点计数，或两侧校验器均可直接声明按 UTF-16 码元限长。
- 首次记录：`AIG-015`

### 跨位深比较 Alpha 时保留原始通道

- 触发条件：sharp 0.34.5 将 8 位 PNG 直接转为 rgb16 后提取 Alpha，与原生 16 位图对照。
- 现象：8 位 128 变成 32768，与真正等值的 32896 比较失败，也可能让不等值的样本通过。
- 根因：色彩空间转换中的 Alpha 缩放与归一化后的精确整数比例不一致。
- 规避方式：按原始空间和位深转正取通道，8 位样本乘 257，原生 16 位保持不变。不能用缩略图或统一降至 8 位对照。
- 验证方式：`python scripts/gate.py unit` 中的[跨位深用例](../tests/unit/image-output.test.ts)核对等值、低位差异和灰度图。
- 失效条件：图像库升级后在全范围样本验证直接转换与上述整数映射一致。
- 首次记录：`AIG-014`

### 兼容中转可能忽略文本流输出上限

- 触发条件：2026-12-21 已配置的默认 Chat Completions 中转，公共文本流传 `max_tokens: 64`。
- 现象：计数到 150 后正常 `stop`，上游报告 303 个输出 Token，未触发 `length`。
- 根因：隔离测试核对网关将上限传为 `max_completion_tokens`，真实链路未兑现上限。中转内部处理原因未知。
- 规避方式：用短样本并保留超时，仅根据明确的上游终态识别截断。不得用该参数保证费用上限或按字符数伪造 `length`。
- 验证方式：`python scripts/gate.py qa` 验两协议出站及截断。真实复验仅在有额度与授权时运行一次[计数示例](integration/sdk.md#文本流)，按请求 ID 对照终态和用量。
- 失效条件：对应中转和模型实测执行输出限制并返回明确截断终态。
- 首次记录：`AIG-012`

### 生图轮询失败时，不能从请求总数判断是否重复提交

- 模拟提交和轮询分别返回 503。两次任务都只发起一次推理，后者能看到两次查询。轮询 403 也只说明查询被拒，无法据此确定原推理的结果。
- [传输层](../apps/api/src/common/http.ts)对查询的传输失败可重读一次。[图像任务](../apps/api/src/modules/images/jobs.ts)单独记录原推理进度。改动恢复逻辑时用 `python scripts/gate.py qa` 运行[分阶段对照](../tests/integration/images.ts)，按提交和查询路径分别计数，并核对原请求 ID、任务诊断和调用记录。查询重读规则变化时复核。首次记录于 AIG-022。

### 旧认证设置拦截生图

- 旧工作台将认证方式改为自定义，但模型模板没有 `{{apiKey}}`。旧版会在 HTTP 请求发出前报「自定义认证头缺少 `{{apiKey}}`」。
- 读取这类存量配置时按协议补齐认证。显式模板头优先，认证方式为 `none` 的旧配置不自动发送密钥。用 `python scripts/gate.py unit qa` 检查[协议组装](../tests/unit/image-config.test.ts)和[未重新保存直接调用](../tests/integration/images.ts)。移除旧版认证数据兼容时复核。首次记录于 2026-12-19。

### 只改模型名却启用了旧密钥

- 旧版免认证模型可同时保留密文和带 `{{apiKey}}` 的请求头。编辑时仅按请求头推断认证，会让保存后的下一次请求携带原来停用的密钥。
- 留空编辑时保留免认证状态和模板。服务端在事务内检查原认证和密文，禁止直接重新启用留存密钥。用 `python scripts/gate.py unit qa` 检查[表单往返](../tests/unit/image-config.test.ts)和[模拟厂商收到的请求](../tests/integration/images.ts)。不再支持存量免认证配置时复核。首次记录于 2026-12-19 的模型配置合审。

### 生图表单覆盖另一窗口的设置

- 用一个窗口编辑生图模型，另一个窗口停用同一模型并保留密钥。若只比对厂商名称、别名与引用数量，第一个窗口即使只改模型名也会写回旧的启用状态。
- 在同一事务锁内比较打开表单时的连接与模型配置，冲突时返回 409。比较内容不含密钥。不要只在页面打开时检查连接是否共享。
- 用 `python scripts/gate.py qa` 复核[停用、认证方式、并发和共享配置隔离](../tests/integration/images.ts)。改用局部更新或更换并发控制方式时复核。首次记录于 2026-12-19 的生图配置合审。

### 编辑模板时认证前缀被重置

- 连接使用 Bearer 且模型显式设置 `Authorization: Token {{apiKey}}` 时，编辑器若直接补入连接默认值，保存后请求前缀会变成 Bearer。
- 按不区分大小写的头名查重，只补缺失的默认头。用 `python scripts/gate.py unit` 核对[模板编辑后实际组装的请求头](../tests/unit/image-config.test.ts)。认证头的覆盖规则改变时复核。首次记录于 2026-12-19 的生图配置合审。

### 上游已返回 401，错误正文读取超时

- Node.js 24 中，厂商先发 401 响应头，正文迟迟未结束。若请求超时处理先结束外层 Promise，明确拒绝会被误记为连接中断，任务进入待核实。
- 收到非成功状态时立即让请求结果跟随该状态的处理，限时读取正文只为补充安全提示。用 `python scripts/gate.py qa` 核对[延迟 401 与 503](../tests/integration/images.ts)的终态和请求次数。网络客户端或错误处理方式改变时复核。首次记录于 2026-12-19 的生图配置合审。

### 工作台切页后任务筛选重置

- 触发场景为将筛选状态移入随图像页卸载的历史记录组件。
- 复现时选择「待核实」，关闭弹窗，切到图库再返回，重新打开记录会显示全部任务。
- `AIG-003` 起筛选状态由始终挂载的 Gallery 保存。调整路由和组件边界时，应保留该生命周期。
- 用 `python scripts/gate.py qa` 验证 [跨页断言](../tests/e2e/browser.ts)。若改用持久路由或明确改变筛选保留规则，应重新核对本条。
- 首次确认于工作流接入前，修复见 `2a933f4`。

### Windows 导出镜像后替换文件报占用

- Docker Desktop 29.8.2 下用 [打包脚本](../deploy/package.ps1) 覆盖已有 tar 时，两次在 `File.Replace` 收到文件占用错误。构建已更新 latest，原包和运行容器仍可能是旧版本。占用进程未确定。
- 核对镜像 ID 后重新导出到同目录临时文件，等文件解锁再原子替换，确认正式包大小与导出文件一致后清理备份。不要先删除旧包。打包脚本改为等待解锁后复核。首次记录于 `AIG-002`。

### 切换密钥后重新分析粘贴的文档

- 生图表单保留粘贴原文时，清空或更换密钥栏不会改写原文。首次生成失败后若只按当前值脱敏，未保存的旧密钥可能仍留在自定义字段中。
- 在弹窗内记住已填过的完整值，读取网址前检查原地址与解码后的地址，提交文档副本前替换新旧值。用 `python scripts/gate.py qa` 核对[浏览器发出的助手请求](../tests/e2e/workbench.ts)。弹窗不再保留输入或修改脱敏流程时复核。首次记录于 `AIG-002`。

## 渲染与历史查询

### 图像提交后预览短暂切到无关作品

- 在图像工作台先选中较早的任务，再创建新任务。在新任务进入列表前选中它，预览会短暂回退到列表第一项。只等待图片地址变化会把这种切换误判为生成完成。
- `AIG-003` 起受理后直接按任务 ID 选中，刷新列表期间保持读取态，找不到时不回落到首项。用 `python scripts/gate.py qa` 检查[浏览器回归](../tests/e2e/browser.ts)中的预览变化和目标任务成功后的结果 ID。改变预览回退或任务刷新方式时复核。首次修复于 `a0f5673`，补测见 `f5834c4`。

### 关闭大图后方向键失效

- 点击作品打开大图，跨作品切换后按 Esc，再用方向键浏览详情。原先打开大图的按钮随作品被替换，浏览器可能无法把焦点还给原控件，只监听下层弹窗会漏掉按键。
- 只在当前看图层启用方向键，退出时移除监听。`AIG-003` 保持详情内的放大按钮挂载，只按素材 ID 替换图片，否则跨作品退出大图后焦点会落到 body。用 `python scripts/gate.py qa` 检查[切图和逐层退出](../tests/e2e/browser.ts)。改用其他对话框或键盘管理方式时复核。首次修复于 `f5834c4`。

### 任务生成中按方向键，结果到达后页码异常

- 在任务记录打开仍在生成的任务，按右方向键，等同次两张结果返回。按零张取模会让页码显示 `NaN / 2` 并无法继续翻图。
- `AIG-003` 在没有可翻结果时不监听方向键。结果数减少时按剩余作品校正下标。用 `python scripts/gate.py qa` 核对[实时到图与移除](../tests/e2e/image-studio.ts)，变更翻图逻辑时复核。

### 嵌套弹窗按 Esc 一次关闭两层

- React 19 中从图像历史打开任务记录，再点任务摘要查看详情，内层 dialog 的取消事件会交给外层的 onCancel，导致退回图库。
- `AIG-003` 在共用弹窗的取消处理里停止冒泡。用 `python scripts/gate.py qa` 核对[关闭详情后焦点回到任务摘要](../tests/e2e/browser.ts)。更换弹窗或事件分发方式后复核。

### 从设置试用其他文本模型时，晚到的回复被写入新会话

- 在设置试用 A，手动选 B 并发送消息，回复未到时再次试用 A。若试用绕过工作台切换保护，B 的回复会显示为 A，下一次请求还会将 B 的对话带给 A。
- `AIG-003` 让试用与手选共用等待和清空确认，首轮发送固定该会话的模型，避免目录刷新时默认项发生变化。用 `python scripts/gate.py qa` 检查[延迟响应、取消切换与后续请求](../tests/e2e/settings-checks.ts)。重做文本会话或试用时复核。

### 历史列表为空，响应里却有其他空间的模型

- 仅在本机 API 调用某模型，再按来源查询工作台历史。若候选项独立按整月查询，即使日志、分组和总数已正确隔离，响应仍会带回其他空间或来源的厂商和模型。
- 复用月份、工作台归属及调用来源条件，保留未传来源时的全月选项。用 `python scripts/gate.py qa` 检查[分组、日志和候选项](../tests/integration/billing.ts)。候选项改用独立接口时复核。首次修复于 `14f5010`。

### 打断后的旧结束事件进入新一轮

- Gemini Live 在 `interrupted` 后还可能发送 `turnComplete`。这段时间立即提交下一轮，会把迟到的结束帧和用量算到新回复上。再次打断还可能产生多余的上游提交。
- 先停止播放，等待旧轮结束期间仅暂存新发言。再次打断丢弃暂存音频，旧轮结束才提交仍有效的发言。用 `python scripts/gate.py unit qa` 核对[连续打断](../tests/unit/audio.test.ts)和[延迟结束帧](../tests/integration/public-api.ts)。上游改用独立轮次标识或变更结束语义时复核。首次修复于 `965dc69`。

### 新增录音控件后，图片上传误选隐藏输入框

- 各工作台切页后仍在 DOM 中。全页第一个文件控件可能是隐藏的录音选择器，模糊查找「识别模型」也会命中「语音识别模型」。
- 将定位器限定在当前工作区或打开的弹窗中。用 `python scripts/gate.py qa` 同时核对[图片上传](../tests/e2e/browser.ts)与[录音转写](../tests/e2e/workbench.ts)。工作台改为按页卸载时复核。首次修复于 `965dc69`。

### 比对 MP3 字节仍可能漏掉错采样率

- 千问流请求 24000 Hz，旧模拟端和预期值都复用了 44100 Hz 的 MPEG-1 帧，字节完全相同也会通过。Chrome 的 `decodeAudioData` 会按音频上下文重采样，直接读解码后缓冲区的采样率也会误判。
- 用 `python scripts/gate.py unit qa` 核对[逐帧校验](../tests/unit/audio.test.ts)和[独立解码](../tests/integration/public-api.ts)。模拟数据固定样本数，用解码时长反推原采样率。更换夹具编码、帧数或引入编码器延迟时复核样本数。首次记录于 `AIG-004`。

### Windows 导出镜像后替换 tar 报文件占用

- 2026-12-21，AIG-016 执行 `package.ps1 gateway` 及 `-SkipBuild` 均在镜像导出完成后的 `File.Replace` 报文件占用。旧包仍在，latest 已指向新镜像，此时不能按旧包时间推断当前镜像。
- 按[部署说明](../deploy/deploy.md#本机重部署)核对镜像 ID。重试仍占用时可按脚本相同步骤将当前镜像导出至同目录独立临时文件，确认成功且非空，等新旧文件均能独占打开并关闭句柄后再原子替换。本次等待 4 秒后成功。保留旧包至替换成功，不停用其他程序。

### 千问 Plus 的成品 WAV 仍带长度占位值

- 2026-12-20 实测 `qwen-audio-3.1-tts-plus` 默认与 WAV 24000 Hz 各一次，收到 stop 且完成下载，RIFF 与 data 仍分别声明为 `0x7fffffbf` 和 `0x7fffff9b`。直接按 RIFF 声明长度校验会返回 502 FORMAT。
- 仅在[下载完成](../apps/api/src/common/http.ts)且命中[已知头部结构](../apps/api/src/modules/speech/audio.ts)时按实际长度修正这两个值。禁止对任意截断文件或上传录音套用。用 `python scripts/gate.py unit qa` 检查[实测布局与反例](../tests/unit/audio.test.ts)及[传输截断](../tests/integration/public-api.ts)。厂商更改封装或结束信号时复核。首次记录于 `AIG-004`。

### 多句 SSE 中的 WAV 头不能计作样本

- 将两句独立的 100 ms 未定长 WAV 拼接时，第二个文件头会落进第一段的 data 区。只查文件首部、总长度和样本对齐会多出 22 个样本，24 kHz 下被误报为 200.9167 ms。只检查每句收到非空音频块还会把仅有文件头的一句判为成功。
- 对齐模式统计每句实际收到的样本字节，完整拼接后检查数据区的额外 RIFF/WAVE 头。用 `python scripts/gate.py unit qa` 复验[跨片文件头、跨句缺样本](../tests/unit/speech-alignment.test.ts)和[整组失败与计量](../tests/integration/speech-alignment.ts)。这是模拟反例，未认定厂商会这样返回。首次记录于 AIG-017。

### 同值重加密导致验证样本误过期

- 重填相同密钥仍会生成新密文。旧共享连接在单独编辑时也会分配新 ID，保留的密钥须重新加密。如果用密文或新 ID 判断验证失效，单独切换图生图默认项也会误清文生图结论。
- 验证按锁内确认的原配置和密钥实际值比较，仅在提交成功后按用途失效。实时票据仍按原密钥版本判断。用 `python scripts/gate.py qa` 核对[同值重填与换钥](../tests/integration/verification.ts)及[共享连接拆分](../tests/integration/public-api.ts)。连接拆分、密钥版本或验证失效规则改变时复核。首次记录于 AIG-006。

### 刷新时不能把旧草稿绑定到新目标

- 另一页用同一别名换站，同时调整默认音色，切回原页会触发刷新。如果先读模型再读目标，或在默认重排时无条件采用新标识，旧页面可能用新标识把原稿发给新站。
- [工作台](../apps/web/src/hooks/useWorkspace.ts)先读目标再读模型，中途换站交由服务端拒绝。目标变化时即使下拉框展示新默认，也要重新选择或确认才能发出。用 `python scripts/gate.py qa` 核对[跨页改址和重排](../tests/e2e/voices.ts)。合并目录或调整刷新时机时复核。首次记录于 AIG-008。

### 未开始读取就结束音频迭代仍占着连接

- Node.js 24 中，HTTP 响应已经建立，异步生成器第一次 `next()` 前调用 `return()` 会跳过生成器内部的 `finally`。若已有 `next()` 在等待下一段，`return()` 又会排在它后面。上游未结束时，连接可能一直不释放。
- [SDK 音频流](../packages/sdk/http.ts)在迭代器的 `return()` 里先主动中止请求，再收尾生成器。用 `python scripts/gate.py unit` 跑[本机断开检查](../tests/unit/sdk.test.ts)，不传调用方超时，观察服务端收到关闭。改用其他流实现时复核。首次记录于 AIG-009。

### 原图损坏仍能生成缩略图

- 静态 PNG 的 IDAT 或 IEND 块校验值被改写，文件长度与格式仍一致，Sharp 即使用严格模式也可能生成缩略图。JPEG 结束标记损坏也可能通过解码。仅检查元数据与解码结果会把损坏的原图发给厂商。
- [图文预检](../apps/api/src/modules/images/storage.ts)在解码之外核对块长度、CRC、动画标记与文件结束位置。用 `python scripts/gate.py qa` 跑[损坏原图检查](../tests/integration/vision.ts)，验证 400、零外发及调用记录不变。更换解码器时复核。首次记录于 AIG-010。

### 上游错误正文可能带用量或部分答案

- 错误 JSON 回显图片时可能超过原有 8 KiB 诊断窗口，末尾的用量会随解析失败丢失。HTTP 200 也可能带失败状态和部分文字，直接提取文字会误记成功。
- [对话](../apps/api/src/modules/chat/chat.service.ts)在正文校验前提取有效 Token，[错误响应](../apps/api/src/common/provider-failure.ts)在限时和 JSON 大小限制内读取用量。用 `python scripts/gate.py qa` 检查[大图片拒绝和部分正文](../tests/integration/vision.ts)。修改读取限额或终态判据时复核。首次记录于 AIG-010。

### 解析后的 JSON 可能掩盖不合规的原文

- JavaScript 会把 `2.0000000000000001` 读成整数 2，重名字段也只剩最后一个。只看解析结果可能误放行小数、越界值或被覆盖的错误字段。
- [结构终验](../packages/ai-core/src/text/output.ts)使用 Node.js 24 的 JSON 数字原文比较十进制值，并核对原文与解析后的属性数量。更换运行时或解析器时，用 `python scripts/gate.py unit` 复验[精度、科学计数法与重名字段](../tests/unit/structured.test.ts)。首次记录于 AIG-011。

### 文本流的完成事件可能互相矛盾

- Responses 的分段完成正文、消息状态和最终快照可能不一致。只认最后的 completed 会把前面的失败或不同正文记为正常完成。Chat Completions 的 finish_reason 后仍可能有用量或异常。
- [流式解析](../packages/ai-core/src/text/stream.ts)按消息和内容下标核对增量、完成事件和最终状态。按原始字节检查 SSE 限额，CRLF 也计两个字节。客户端需拦截重名键覆盖错误终态。改动时用 `python scripts/gate.py unit` 复验[协议冲突和边界](../tests/unit/chat-stream.test.ts)及 [SDK 终态检查](../tests/unit/sdk.test.ts)。首次记录于 AIG-012。

### 工具结果按 ID 对应，模型仍可能把对象说反

- 实测默认中转。同名函数查询 A 和 B，先回 B 的值，再按 ID 回 A 的拒绝。只写状态和值时，模型曾把 A 说成有值、B 说成拒绝。固定历史和 ID，只给两条结果各加样本名后，本次回答正确。工具验证通过只说明调用格式合规。
- 调用方保存 ID 与业务对象的对应关系及真实执行状态；结果中可带允许外发的对象标识，不能用自然语言总结回写业务状态。按[工具调用示例](integration/sdk.md#工具调用)人工核对，改动时用 `python scripts/gate.py qa` 复验[出站原文和逆序对应](../tests/integration/chat-tools.ts)。首次记录于 AIG-013。

## 文件转写

### 文件超限后断开可能卡住上传

- `@fastify/multipart` 9.4.0 自动抛出超限错误时会清空当前文件引用。遇到超过上限又没有结束边界的上传，Busboy 3.2.7 仍需等分段结束才结束文件流。此时请求断开，插件清理已无法销毁该文件流，`toBuffer()` 可能一直等待。
- [录音解析](../apps/api/src/modules/speech/recording.ts)关闭自动超限抛错，按 `file.truncated` 返回 413。升级解析器时用 `python scripts/gate.py qa` 核对[长录音上传](../tests/integration/transcription-jobs.ts)的完整超限、超限后停写断线、上传窗口恢复和超时释放。首次记录于 AIG-019。

### 已读完录音仍可能缺少最后一个表单字段

- `@fastify/multipart` 9.4.0 将部分意外结束当成迭代完成。录音先到而后续选项被截断时，仅凭读到了文件就可能按基础请求发送。
- [录音上传](../apps/api/src/modules/speech/recording.ts)检查文件、字段截断和实际结束边界。换解析器时用 `python scripts/gate.py qa` 复验[截断选项及末尾边界](../tests/integration/transcription-options.ts)，应返回 400 且无调用。首次记录于 AIG-018。

### 取消排队的上传还可能占用内存

- 等待方先收到取消后，`p-limit` 队列仍保留回调。若回调一直引用发送函数，反复取消可在慢连接后积压录音、热词和凭据。
- [传输队列](../apps/api/src/common/http.ts)取消时释放原工作闭包，轮到时复查信号，不清空其他调用。改用可单独出队的调度器时复核。用 `python scripts/gate.py qa` 对照[五个传输和一个排队取消](../tests/integration/transcription-options.ts)的外呼与结算次数，内存引用还须审查代码。首次记录于 AIG-018。

### 客户端关闭和网关观察到断开有时间差

- 隔离 QA 中，客户端主动断开后等 100 毫秒再释放受理锁，仍出现过额外的流式调用和实时建连。慢上传也可能在同一时间内仍占上传窗口。
- [QA 夹具](../tests/fixtures/upgrade.mjs)只按随机 ID 记录响应或升级连接的关闭，不能用客户端的关闭时间代替。用 `python scripts/gate.py qa` 复核 [HTTP 受理事务](../tests/integration/vision.ts)、[实时握手](../tests/integration/live-fixture.ts)和[上传窗口回收](../tests/integration/transcription-jobs.ts)。首次记录于 AIG-027。

### 等齐响应首段会错过排队占用

- 模型连接可同时受理六路时，[传输队列](../apps/api/src/common/http.ts)仍只同时提交五路。若前五条流一直不结束，等待第六条也收到首段会把观测推迟到其他流释放之后。
- 用 `python scripts/gate.py qa` 对照[项目并发用例](../tests/integration/project-limits.ts)，在第六条等待时分别核对项目在途数和模拟厂商请求数，再分开取消排队和已发送的流。修改传输并发时同步复核。首次记录于 AIG-027。

### 逐段检查会漏掉跨片段的凭据和错配的说话人

- 各段不含完整凭据时，逐条校验仍可能在拼接后泄漏。若把说话人前缀与标点一起去掉，`ABC` 也可被误认成 `A: BC`。
- [结果检查](../packages/ai-core/src/speech/transcript.ts)同时比对原始片段拼接值和含分隔符的标签。变更上游协议或字幕拼接时用 `python scripts/gate.py unit` 复验[跨段、标签冲突与时间边界](../tests/unit/transcription.test.ts)。首次记录于 AIG-018。

### 拆分共享连接时，留在原连接上的模型也可能继承凭据

- 旧数据中实时识别与文件识别共用连接时，只拦截对实时识别项的编辑仍有遗漏。编辑或删除另一项后，实时识别会变成原凭据的唯一使用者。
- [模型管理](../apps/api/src/modules/models/models.service.ts)在锁内检查拆分后留下的模型。调整连接复用或删除逻辑时，用 `python scripts/gate.py qa` 复验[两侧编辑、反向删除与原配置不变](../tests/integration/realtime-asr.ts)。首次记录于 AIG-021。

### 百炼确认手动断句时可能省略空字段

- 工作台点击连接后，领票为 201，WebSocket 在 ready 前就收到 UPSTREAM_RESPONSE 并以 1011 结束。空音频握手同样复现。[客户端事件](https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-client-events)要求请求显式发送 `turn_detection: null`。实测 session.updated 可以省略该字段，模拟服务照抄请求会漏检。
- [握手校验](../packages/ai-core/src/realtime/asr.ts)区分创建时默认值与配置确认，确认中仅允许省略或 null。用 `python scripts/gate.py unit qa` 对照[省略和显式空值](../tests/unit/realtime-asr.test.ts)与[上游仍开 VAD](../tests/integration/realtime-asr.ts)。改断句协议时复核。首次记录于 AIG-021。

### 百炼接受音频后未必随确认返回识别项标识

- 连接已经 ready，提交短句后立即失败。实测 `input_audio_buffer.committed` 与临时稿都可能没有可用的 `item_id`，按[服务端事件样例](https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-server-events)总是回传标识的模拟服务覆盖不到。
- [轮次关联](../apps/api/src/modules/realtime/asr-turns.ts)遇到无标识确认时保留唯一待绑定轮，不把下一轮发出去。后续识别项只能绑定一次，迟到的已知标识仍属于原轮。提交确认和创建通知都没有标识时，只允许唯一在途轮接收带独立事件标识的结果。保留去重，等终态再发下一轮。不能按最新录音覆盖上一轮的归属。用 `python scripts/gate.py unit qa` 对照[两种确认、打断和迟到](../tests/unit/realtime-asr.test.ts)及[连续两轮的验证与计量](../tests/integration/realtime-asr.ts)。首次记录于 AIG-021。

### 百炼文件识别不能照搬兼容转写表单

- 用户的工作空间、`qwen-audio-3.1-asr-flash` 和请求路径均正确，旧的 OpenAI Transcription 预设却生成 multipart，且只取顶层 `text`。[百炼原生接口](https://help.aliyun.com/zh/model-studio/qwen-audio-asr-http-api)要求 JSON 内联音频，完整文字在 `output.text`，`output.sentence.text` 只有最后一句。用单句样本容易漏检。
- [文件协议匹配](../packages/contracts/qwen-file.ts)按旧配置拼合后的完整目标和精确型号判断，保持原地址、凭据和默认项。用 `python scripts/gate.py unit qa` 复验[地址拆分与全文](../tests/unit/qwen-file.test.ts)及[双格式、计量和拒绝路径](../tests/integration/transcription-check.ts)。首次记录于 AIG-021。
