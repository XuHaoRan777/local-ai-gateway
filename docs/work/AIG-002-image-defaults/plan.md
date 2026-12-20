# 分别配置和调用文生图与图生图 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：已完成人工验收与归档
- 阻塞：无
- 下一步：无

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 拆分入口、默认模型和目录，保持历史恢复 | `done` | AC-01 至 AC-04，契约与隔离接口回归 |
| T02 | 配置、选模、文档读取与草稿生成 | `done` | AC-01、AC-05 至 AC-08，浏览器、接口与单测 |
| T03 | 同步接入指南与验证，最终代码审查 | `done` | AC-01 至 AC-08，全量门与独立硬线审查 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01、T02 | failed | `python scripts/gate.py qa` | 隔离 QA 日志 | 首轮浏览器误选同名列表按钮，已限定为弹窗内复选框。复测中出现一次连接重置，补充失败请求定位。两轮测试资源均自动清理。 |
| T02、T03 | failed | `python scripts/gate.py qa`、`python scripts/gate.py types lint unit build qa workflow` | 隔离 QA、类型检查 | 修正正文回填后的标签定位、空站点列表的类型推断和纯 `{{base64}}` 占位字符串被当成 JSON 对象的问题。测试资源已清理。 |
| T03 | passed | `python scripts/gate.py workflow` | `.git/workflow/workflow.log` | 187 项工作流测试和文档校验通过。 |
| T01、T02、T03 | passed | `python scripts/gate.py types lint unit build qa` | `7264adf2e613ae5a`，`.git/workflow/qa.log` | 37 项单测，12 个 HTTP 接口的请求示例及实际响应。AC-01 至 AC-04 验证分设与兼任、停用、拒绝越权和错用入口、混合大小写与重复素材、旧摘要、并发去重、切换默认后重放及计量。AC-06 至 AC-08 覆盖无辅助模型、地址、来源、敏感内容和模板拒绝路径。仅使用模拟厂商，隔离容器、镜像、网络和卷已清理。 |
| T02 | passed | `python scripts/gate.py qa` 的 Chrome 回归 | `.local/reports/image-models-1061.png`、`.local/reports/image-document.png` | AC-01、AC-05 至 AC-08 在「设置 → 图像」核对星标、停用、复制和可编辑正文。工作台增删参考图切换默认，手选保持，缺省不借用其他模型。粘贴及网址两种来源均经预览保存为停用草稿。重开核对头、方法、请求体、编辑、返回和轮询路径。 |
| T03 | passed | `.\package.ps1 gateway`、`.\package.ps1 gateway -SkipBuild`、`docker compose`、`curl.exe` | `deploy/codexu-ai-gateway.tar`、`127.0.0.1:8787` | 旧实例曾重启，部署前已恢复。首次导出遇文件占用，复核 ID 后重导成功。连续采样未见活动 HTTPS 连接。仅重建 gateway，镜像 `4352577e9b2e`，healthy、重启 0 次、/health 正常，OpenAPI 4.0.0 含两个入口。已删除旧镜像 `699a1dd434bd`，只留 latest。 |
| 人工验收 | passed | 用户确认 | AC-01 至 AC-09 | 2026-12-20 用户原话“现在可以了，002任务归档吧，提交推送”。Agent 未调用真实厂商，未使用个人数据做业务验证。 |
| T03 | failed | `95ee01d` | 最终代码审查 | 独立 Subagent 按 A 类核对默认模型事务、隔离、幂等、文档读取和草稿安全。发现 UUID 大小写匹配和生成模板未复用预览校验两处问题。 |
| T03 | passed | `9252439` | 硬线补审 | 独立 Subagent 复核上述两项、模板字符串往返及拒绝路径，未发现遗留问题。 |
| 回修 | passed | `node --import tsx --experimental-test-module-mocks` | 用户给出的 API易编辑文档 | 同页 18 行可单独复现 INVALID。修复后 17091 字正文通过读取、模拟助手与本地预览，另用工作台导入器验证双图依次以 image 字段发送，解析 data[].b64_json 和用量。 |
| 回修 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/validate_docs.py` | `062622b59db7b3eb` | AC-06 至 AC-08 在隔离 QA 验证网址和粘贴内容，覆盖真实密钥、签名及完整图片的拒绝路径。浏览器读入含示例值的页面，生成、预览、保存、重开均通过。测试资源已清理。workflow 沿用输入未变的通过记录。 |
| 回修 | passed | `.\package.ps1 gateway`、`docker compose`、`curl.exe` | `127.0.0.1:8787` | 重建后运行镜像 `11b27b849e7e` 与隔离 QA 一致，状态 healthy，/health 返回正常。已删除旧镜像 `4352577e9b2e`，只留 latest。 |
| 回修 | passed | `e5309ff` | AC-08 补审 | 独立 Subagent 复核示例处理与真实敏感内容拒绝路径。双空格和制表符问题已修复并补测。 |
| 整页粘贴回修 | passed | `node --import tsx --experimental-test-module-mocks`、`python scripts/gate.py types lint unit build qa` | `8e221b08ce484189` | AC-08 同一模拟登录页修复前在发给模型之前报 INVALID，修复后经模拟助手生成并预览。两种文本协议核对收到的正文，保留请求地址、提示词和响应路径，替换 Cookie、密码、已存密钥、签名值与图片数据。浏览器验证本次填写的密钥未随正文提交，草稿能生成和保存。隔离资源已清理。 |
| 整页粘贴回修 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/validate_docs.py` | `d4b76c73d0d8a6b6` | 在 1280 × 720 Chrome 窗口核对 `.local/reports/image-document.png`，说明文字移到输入框上方后完整可见。隔离测试资源已清理。workflow 复用输入未变的通过记录。 |
| 整页粘贴回修 | passed | `.\package.ps1 gateway`、`docker compose`、`curl.exe` | `127.0.0.1:8787` | 本机运行 `4baf456bf992`，与隔离 QA 镜像一致，健康检查正常。旧镜像 `11b27b849e7e` 已清理，仅保留 latest。 |
| 整页粘贴回修 | passed | `2520d3d` | AC-08 补审 | 独立 Subagent 复核带引号的 Cookie、密码、API Key 标签、裸 Base64 以及请求与响应字段的保留情况。回归用例已覆盖，未发现遗留问题。 |
| 异步文档回修 | failed | `python scripts/gate.py qa` | `fc2433724d82e43d` | 模拟厂商提交、轮询和取回两张图通过。浏览器按完整标签匹配下拉框时超时，改由弹窗内的标签定位。隔离测试资源已清理。 |
| 异步文档回修 | failed | `fc2433724d82e43d` | AC-06、AC-08 补审 | 独立 Subagent 发现混合页面可能丢失本地上传配置、固定参数可能残留原图示例地址。已修正并补充回归。 |
| 异步文档回修 | passed | `node --import tsx --experimental-test-module-mocks`、`node --import tsx` | 脱敏的 AI Code With 网页文字、`.local/reports/aicodewith-gpt-image-2.json` | 模拟模型照抄 10 张上限、URL 引用或 Python 任务号占位符均可单独复现原报错。修复后六种模拟输出均可组装提交和查询，解析两张图。另用工作台旧模板导入器验证可粘贴的配置。 |
| 异步文档回修 | passed | `python scripts/gate.py types lint unit build qa` | `8643622e18efa65f` | 模拟厂商确认按指定比例、分辨率和数量提交，带认证查询任务，取回两张图片。浏览器核对文生图提示、图片路径和预览中的 POST、GET 请求。隔离测试资源已清理。 |
| 异步文档回修 | passed | `node --import tsx`、`node --import tsx --experimental-test-module-mocks` | `b5d081e` | 匹配请求格式的 Content-Type 自动省略。混合文档生成本地文件上传请求，厂商上限 3、8、12 时分别接受 3、8、8 张，逐一核对顺序，超出 1 张均拒绝。 |
| 异步文档回修 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/validate_docs.py` | `459e00b2275e6b70` | 最终代码 `b5d081e` 通过 44 项单测、隔离 QA、桌面浏览器与 12 个 HTTP 接口回归。核对 `.local/reports/image-document-async.png`，上游仅提供公网链接时显示文生图限制。已清理隔离资源，workflow 复用输入未变的通过记录。 |
| 异步文档回修 | passed | `.\package.ps1 gateway`、`.\package.ps1 gateway -SkipBuild`、`docker compose`、`curl.exe` | `127.0.0.1:8787` | 导出曾遇文件占用，复核镜像后重导成功。仅重建 gateway，本机运行 `b58b9c29c9ae`，与隔离 QA 一致，健康检查正常。旧镜像 `4baf456bf992` 已清理，只留 latest。 |
| 异步文档回修 | passed | `b5d081e` | AC-06、AC-08 补审 | 独立 Subagent 复核固定原图清理、同格式请求头与混合页面。省略站点时丢失上传配置的问题也已修复，补测站点与轮询有无的四种组合，复核通过。 |
| AI 映射回修 | failed | `python scripts/gate.py unit` | `ee50bac276fd962e` | 6 个用例复现可执行的内联、上传、响应与轮询配置被整份替换、非法路径被遮蔽等问题。 |
| AI 映射回修 | passed | `python scripts/gate.py types lint unit build qa` | `f0d84bfca7cfec1a` | 49 项单测和隔离 QA 通过。模拟厂商核对文生图不带示例图片，图生图含两张完整 Data URL，鉴权查询后分别取得两张结果。 |
| AI 映射回修 | failed | `1d629e6`、`1ecb1a3` | AC-06、AC-08 补审 | 独立 Subagent 发现拆分地址时可能丢失编辑与轮询前缀，嵌套参数可能保留示例原图。两项均先复现再修复。复核发现站点填完整提交地址时被拒，已用脱敏文档离线复现。 |
| AI 映射回修 | passed | `python scripts/gate.py types lint unit build qa`、`node --import tsx` | `0a1611d258603ef1`、`ddab886` | 前缀与嵌套参数修正通过 51 项单测和隔离 QA。完整提交地址另用脱敏示例离线复测，留空或重复填写路径时均正确组装无图请求、8 张有序的内联参考图和独立查询路径。 |
| AI 映射回修 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/validate_docs.py` | `1789d8a7cb72e200` | 最终代码 `ddab886` 通过 52 项单测、隔离 QA 和 12 个 HTTP 接口回归。浏览器核对文生图与内联参考图两种提示和预览，见 `.local/reports/image-document-async.png`、`.local/reports/image-document-inline.png`。仅用模拟厂商，已清理隔离资源。workflow 复用输入未变的通过记录。 |
| AI 映射回修 | passed | `.\package.ps1 gateway`、`docker image save`、`docker compose`、`curl.exe` | `127.0.0.1:8787` | 打包前旧容器曾反复重启并自行恢复，原因未确认。导出遇文件占用，等待后原子替换并核对清单。仅重建 gateway，镜像包、隔离 QA 和运行镜像均为 `8b0357bba4e9`，健康检查通过，重启 0 次。旧镜像 `b58b9c29c9ae` 已删除，只保留 latest。 |
| AI 映射回修 | passed | `1d629e6`、`1ecb1a3`、`ddab886` | AC-06、AC-08 补审 | 独立 Subagent 复核站点、路径与示例参数，确认嵌套原图、编辑及轮询前缀问题已修复，完整地址两种写法和冲突拒绝均有测试，未发现新增问题。 |
| 文档链接回修 | failed | `node --import tsx --experimental-test-module-mocks` | `2825803` | 用户提供的 Quanzil 链接在发送前因含问号被拒。该页 HTML 正文为空，省略 `leaf` 时通用接口资料对应同路径的其他模型。 |
| 文档链接回修 | passed | `python scripts/gate.py types lint unit build qa` | `b6a264a2b9cbf1bd` | 54 项单测和隔离 QA 通过。浏览器原样粘贴带选页参数、空格和锚点的地址，读取成功、生成和预览通过。 |
| 文档链接回修 | failed | `4d66114` | AC-07 补审 | 独立 Subagent 指出部分令牌和签名参数遗漏，以及页面存在加载提示时会跳过条目选择。修正并增加拒绝路径和页面选取测试。 |
| 文档链接回修 | passed | `node --import tsx --experimental-test-module-mocks` | `5323555` | 使用空的模拟凭据库，仅读取用户提供的公开文档及同站数据。`readDocument` 和 `prepareDraftDocument` 都保留 13038 个字符。核对 `POST https://quanzil.com/v1/images/generations`、`gpt-image-2.6-flare`、请求示例及 `url` 和 `b64_json` 响应字段，无默认 Grok 模板混入。未调用厂商模型。 |
| 文档链接回修 | failed | `python scripts/gate.py types lint unit build qa` | `8b3171300c589808` | 类型、lint、55 项单测和构建通过。隔离环境在 `tests/integration/images.ts` 轮询模拟图生图任务时连接重置（`ECONNRESET`），尚未开始文档接口用例。该次隔离容器、卷和镜像已清理。 |
| 文档链接回修 | passed | `python scripts/gate.py qa`、`python scripts/gate.py --status`、`python scripts/validate_docs.py` | `8b3171300c589808` | 同一版本重跑隔离 QA 通过，覆盖编码参数、锚点、令牌和签名拒绝且无请求、空页面及来源限制。核对浏览器截图 `.local/reports/image-document.png` 和 12 个 HTTP 接口回归。隔离资源已清理，workflow 复用输入未变的记录。 |
| 文档链接回修 | passed | `.\package.ps1 gateway`、`docker compose`、`curl.exe` | `127.0.0.1:8787` | 仅重建 gateway，镜像与隔离 QA 均为 `6edbf555de65`。健康检查正常，重启 0 次。旧镜像 `8b0357bba4e9` 已删除，仅保留 latest。 |
| 文档链接回修 | passed | `4d66114`、`5323555` | AC-07 补审 | 独立 Subagent 复核选页、占位文本与凭据参数检查。已覆盖编码形式的凭据和签名，确认条目优先与普通静态页面处理，未发现新增问题。 |
| 通用文档回修 | failed | `python scripts/gate.py types lint unit build qa` | `d443704fcd1d1fbc` | 动态文档连续读取通过，旧夹具用同一路径模拟脚本和重定向目标导致误报，已区分两者。 |
| 通用文档回修 | failed | `459fad0` | AC-07 补审 | 独立 Subagent 指出选页查询在静态占位摘要中被忽略、锚点中的令牌参数可能交给页面。新增两类回归并修复。 |
| 通用文档回修 | passed | `node --import tsx --experimental-test-module-mocks`、`docker run --rm --read-only` | 用户提供的公开文档链接 | Windows 测试使用空凭据库，临时浏览器渲染正文，处理 API Key 占位示例并展开 JSON 响应。另用最终 Linux QA 镜像一次性运行文档读取函数，取得 GPT Image 2.6、完整请求地址、prompt、response_format 和 b64_json。未调用模型或挂载个人数据。 |
| 通用文档回修 | failed | `python scripts/gate.py types lint unit build qa` | `0d272388bcc4002a` | 类型、lint、54 项单测和构建通过，隔离 QA 通过动态渲染、来源拦截和空会话复测，后续用量测试期间发生连接重置（`ECONNRESET`）。已清理该轮资源。 |
| 通用文档回修 | passed | `node --import tsx --experimental-test-module-mocks` | `1fbb40c` | 使用同一读取入口交叉验证用户先前提供的 API易公开图像编辑文档，识别到 `/v1/images/edits`、multipart 和模型名。凭据库为空，未调用模型。 |
| 通用文档回修 | passed | `python scripts/gate.py qa`、`python scripts/gate.py --status`、`python scripts/validate_docs.py` | `0d272388bcc4002a` | 原版本重跑通过完整隔离 QA、浏览器和 12 个 HTTP 接口回归。核对 `.local/reports/image-document.png`。模拟页在两次独立会话中按查询和锚点选页，阻止跨站、重定向和 POST，未转发 Cookie 或认证头。隔离资源已清理，workflow 复用输入未变的通过记录。 |
| 通用文档回修 | passed | `.\package.ps1 gateway`、`docker compose`、`curl.exe` | `127.0.0.1:8787` | 仅重建 gateway，运行镜像与隔离 QA 均为 `4b3800ea8e6e`。健康检查正常，重启 0 次。旧镜像 `6edbf555de65` 已清理，仅保留 latest。内置浏览器后镜像约 1.17 GB。 |
| 通用文档回修 | passed | `459fad0`、`1fbb40c` | AC-07 补审 | 独立 Subagent 复核选页参数与哈希路由的凭据检查，确认两项修正和回归测试，未发现新增问题。 |
| 错误路径回修 | passed | `node --import tsx --experimental-test-module-mocks` | AC-06、AC-08 | 空凭据库读取用户提供的 Quanzil 链接，正文 5235 字符，有成功返回说明，未见错误响应结构。模拟 AI 返回 null、空串、空对象、空数组和单个消息路径对象，修复前均重现 template.error，修复后用实际正文通过草稿解析和本地请求组装，地址及 gpt-image-2.6-flare 保持正确。没有调用真实模型，无法确认用户那次的字段原值。 |
| 错误路径回修 | passed | `python scripts/gate.py` | `c2e4cc0f54625ea5` | 六门通过，187 项工作流测试、56 项单测。两个文本协议均验证空错误路径不影响取图。隔离测试资源已清理。独立 Subagent 复核无效路径、凭据检查和有效映射保留。 |
| 本机打包 | failed | `.\package.ps1 gateway` | `af8372a427f3` | 旧镜像包被占用，替换失败，未重建容器。用户随后明确调整页面流程，改用最终版本重新打包。 |
| 生成入口回修 | passed | `python scripts/gate.py types lint unit build qa` | `0d61e5834e8dd18c` | 浏览器核对网址、粘贴分开生成，空网页失败不提交助手，修改名称和密钥后需重新预览，点击确认保存前没有写入请求。隔离测试资源已清理。 |
| 生成入口回修 | failed | AC-07、AC-08 补审 | `0d61e5834e8dd18c` | 独立 Subagent 发现模板替换后密钥栏已清空，再次提交保留的输入可能漏掉旧密钥。改为只在当前弹窗内保留脱敏匹配值，同时检查解码后的网址。 |
| 生成入口回修 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/gate.py --status`、`python scripts/validate_docs.py` | `da8e1f810ca3d381` | 56 项单测和隔离 QA 通过，复用输入未变的工作流测试。核对 .local/reports/image-document.png，模拟网页和粘贴来回切换，原文未改，助手请求仅含所选来源，自定义字段中的旧密钥已替换，含编码密钥的网址发出前被拦截。验证读空网页不调模型和手动保存前无配置写入。测试栈及卷已清理。 |
| 本机打包 | failed | `.\package.ps1 gateway` | `6e8204d75828` | 构建成功，立即替换镜像包再次报文件占用。 |
| 本机部署 | passed | `docker image save`、`docker compose`、`curl.exe` | `127.0.0.1:8787` | 重导出同一镜像，等待解锁后原子替换并核对大小。本机仅重建 gateway，与隔离 QA 均为 6e8204d75828，healthy，重启 0 次，/health 正常。清理旧镜像 4b3800ea8e6e 和中间镜像 af8372a427f3，仅留 latest。 |
| 生成入口回修 | passed | `87f815c` | AC-06 至 AC-08 补审 | 独立 Subagent 复核错误路径、输入来源、切换入口后旧密钥的处理和手动保存，未发现遗留问题。 |
| 不完整草稿回修 | failed | `python scripts/gate.py types lint unit build qa` | `2e11d52ab360c5cb` | 58 项单测通过。浏览器查出图生图试用按钮在协议和操作列重复，去掉协议列中的重复项。本轮 QA 资源已清理。 |
| 不完整草稿回修 | failed | 独立 Subagent 初审 | AC-08、AC-09 | 发现同步切换会覆盖轮询、换密钥重试的脱敏遗漏，以及参考图缺传输方式时丢失编辑参数。新增保留和拒绝路径复验。 |
| 不完整草稿回修 | failed | `python scripts/gate.py` | `81619d7f3ea71d38` | 工作流 187 项、60 项单测、类型、lint、构建通过。浏览器在生成失败恢复后精确匹配含值的图片路径文本框超时，改为与原测试相同的弹窗内标签定位。隔离资源已清理。 |
| 不完整草稿回修 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/gate.py --status`、`python scripts/validate_docs.py` | `9a3c6de6e815ef7d` | 61 项单测和隔离 QA 通过，复用输入未变的 187 项工作流测试。两种文本协议返回缺项表单，直提预览或保存均拒绝且未入库。Chrome 核对缺项定位、同页补全、轮询切换、试用选模、密钥遮蔽、失败后保留原结果、仅查看保留预览、改动后重新预览、手动保存为停用非默认。核对 .local/reports/image-partial.png 和 image-document-async.png。12 个 HTTP 接口回归通过，隔离容器、卷和镜像已清理。 |
| 不完整草稿回修 | failed | `.\package.ps1 gateway` | `1eab6a38f778` | 构建成功，替换旧镜像包时文件被占用，原容器未变。 |
| 不完整草稿回修 | passed | `docker image save`、`docker compose`、`curl.exe` | `127.0.0.1:8787` | 重新导出，核对清单、标签和大小后原子替换。只读确认队列空闲，只重建 gateway。运行镜像与隔离 QA 同为 1eab6a38f778，healthy，重启 0 次，/health 正常。旧镜像 6e8204d75828 已清理，仅剩 latest。 |
| 不完整草稿回修 | passed | `1802f84` | AC-06 至 AC-09 补审 | 独立 Subagent 复核轮询保留、换密钥与失败重试、参考图候选字段与预览保存拦截。未发现新增实质问题。 |
| 不完整草稿回修 | passed | 人工验收 | AC-09 | 用户确认整个单元通过，原话见人工验收行。 |

## 交接

- 和讨论时不一样的：无
- 需要你测的：从文档添加时分别试网址与粘贴，核对缺项定位、模型与密钥修改、参考图和轮询、预览后确认保存及启用后的两种默认模型。真实调用可能计费，Data URL 是否可用取决于厂商。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |
| 2026-12-20 | ai配置不行，返回：“请清除密钥、签名、图片和私密信息”。这是文档地址：[API易图片编辑](https://docs.apiyi.com/api-capabilities/gpt-image-2-all/image-edit)。这个文档够详细了，为什么不行？ | 做了 | 网址和粘贴正文统一替换示例密钥与截断的图片示例，保留上传字段名和返回路径。 | `e5309ff` |
| 2026-12-20 | 我插一句，别做那么严谨，最重要的是实现功能可用。 | 做了 | 用指定页面原文离线验证，另交付能直接粘贴导入的图生图模板。 | `e5309ff` |
| 2026-12-20 | 有些生图平台的文档要我登录后才能查看，我把网页所有内容复制进下面的接口文档显示“请清除密钥、签名、图片和私密信息”，ai生成配置又不包含密钥，不需要这个检测 | 做了 | AC-08 移除粘贴正文的整段拦截。表单替换本次填写的密钥，网关在发送给助手前替换已存密钥、常见凭据、签名参数和内嵌图片，调整粘贴说明位置。 | `2520d3d`、`135b6e4` |
| 2026-12-20 | 我试了，返回“草稿结构或站点未通过校验，请补充完整请求与响应样例”。我直接把网页ctrl+a、ctrl+c 复制的，按理说可以识别啊 | 做了 | 核对文档中的 cURL 与 Python 示例，补全提交、轮询和返回配置。可选公网原图示例不写入文生图请求。 | `b5d081e` |
| 2026-12-20 | 我插一句，保持本地参考图上限8张就行 | 做了 | 本地参考图上限仍为 8，单独按厂商支持的张数取较低值。 | `b5d081e` |
| 2026-12-20 | 我需要减少干预，但也不要出现旧项目的问题 | 做了 | 保留 AI 已给出的可执行映射，只按匹配示例补缺。可预览内联或文件上传，公网链接模式在草稿阶段提示或拒绝。恢复路径前缀，清除嵌套示例原图。 | `1d629e6`、`1ecb1a3`、`ddab886` |
| 2026-12-20 | 网页地址又出问题了：“文档地址请勿附带查询参数、片段或空格”，这又是什么限制？我插一句，这是文档地址：[Quanzil 接口文档](https://docs.quanzil.com/en/reference/v1/images/generations?leaf=c%3A1793871933171)。把限制去掉，能访问文档就行 | 做了 | 保留查询参数，自动编码空格、忽略锚点。该站点按选中的 `leaf` 读取同站公开的请求和返回说明。 | `4d66114`、`5323555` |
| 2026-12-20 | 你这是专门针对 Quanzil 做的适配？那以后每个生图平台都要单独适配一次么？我需要的是通用的方案，不行旧不校验，直接访问我放的链接。允许，通用读取静态和动态页面 | 做了 | 移除平台专用读取，按原链接获取文档并按需在本机临时渲染。 | `459fad0`、`1fbb40c` |
| 2026-12-20 | ai识别在线文档，新增模型报错：“生成的配置字段不符合要求，请核对 template.error” | 做了 | 明确缺少错误响应时省略错误路径，兼容空值与明确的单一路径。 | `87f815c` |
| 2026-12-20 | 获取到网页内容后不需要在下面的“接口文档”中显示，下面的输入框是我直接复制所有网页内容直接让ai分析的。 | 做了 | 两个生成按钮各自只使用一种输入，读取网页不回写或覆盖粘贴内容。 | `87f815c` |
| 2026-12-20 | 配置就按照之前的流程先放在页面上不直接保存入库，我还要调整名称、密钥之类的。 | 做了 | 生成仅回填，保留手动改名、填密钥、校验预览和确认保存。 | `87f815c` |
| 2026-12-20 | 按你的建议重构，重点是减少我的人工干预，AI 识别不完整也要能回填配置，保留手动修改和确认保存。直接做。 | 做了 | 按 AC-09 分离识别与保存，合并确认页面，保留轮询与参考图参数并增加图生图试用 | `1802f84` |

## 决策与偏差

- Promote `specs/gateway.md#项目权限`
- Promote `specs/gateway.md#生图配置与验证` ← `context/product.md#产品边界`
- Promote `specs/conversations.md#数据契约归档时再生成`
- 2026-12-20 归档对账覆盖两次初始实现提交及 13 次代码回修，硬线补审见证据表。无延后、无下游活动单元。模型内管理地址和密钥的既有决定仍有效。HTTP 直连与按用途默认选模是本单元的接入前提，按已确认行为更正冲突表述，独立修正仍保留在 testlog，未合并收尾。文档归档不改变运行镜像。

- 识别不完整的草稿只在弹窗内编辑，沿用严格的本地预览和手动保存。同步到 `docs/specs/gateway.md`「生图配置与验证」和 `docs/specs/conversations.md`「对话与助手」，图生图试用入口同步到 `docs/specs/images.md`「创作与图库」。

- 开单时独立只读核对了接口、设置和配置生成。按现有待同步修正保留 HTTP 直连和工作台手选，不带回已移除客户端。旧模型的新增标记允许缺省，避免影响编辑快照。图生图默认不回退，防止将参考图交给未选定的厂商。
- 用户选择「从网址生成」时依次读取文档和调用文本模型，网页正文不写入手动粘贴框。选择「从粘贴内容生成」时只提交框内文字。两条路径均只回填页面，预览后手动保存。已同步到 `docs/specs/gateway.md`「生图配置与验证」和 `docs/specs/conversations.md`「对话与助手」。
- 草稿只能建议文档中出现的站点，未给站点时保留相对路径。生成时脱离复制来源的连接，避免旧地址前缀、认证或模型 ID 混入新模板。
- 首次回修按用户给出的公开链接读取该页静态 HTML，离线复现并使用模拟文本模型验证。原始 HTML 仅作排查，未发送到外部模型。
- 整页粘贴回修改为处理文本模型收到的正文副本，避免请求头、签名链接和图片示例阻断生成。网址读取、助手返回结果和配置保存沿用原校验。自动替换无法覆盖所有个人信息，发送前仍需检查正文。
- 异步文档回修按 AC-06、AC-08 处理一次模型返回，不自动重试付费请求。示例中的 `n` 是出图数，和本地参考图数量分别受限。
- AI 映射回修在 AC-06、AC-08 范围内收窄网关干预。保留可执行的模板，能核对同一接口的 cURL 和 Python 查询时补缺，缺少 JSON 时才使用完整示例。仅建议公网链接时允许生成待验证的 Data URL 草稿。网关不托管原图，明确只接受公网链接时不提供本地上传模式。草稿提示不写入配置。已同步到 `docs/specs/gateway.md`「生图配置与验证」。
- 文档链接回修按 AC-07 保留选页参数。最初的单站读取已由通用方案取代。静态内容直接读取，动态页面由单服务内临时 Chromium 渲染。仅网关代取同站公开 GET 资源，不复用登录状态，结束关闭。无需用户安装浏览器，镜像体积相应增加。已同步到 `docs/specs/gateway.md`「生图配置与验证」。
- 错误路径回修沿用 AC-06、AC-08 的可选错误消息路径。只在草稿阶段处理空占位和能确定的单一路径，保留模板校验与保存约束。已同步到 `docs/specs/gateway.md`「生图配置与验证」。
