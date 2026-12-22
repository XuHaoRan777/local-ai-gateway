# 本机网关、工作台与模型

代码（归档时再生成）见 [API 启动](../../apps/api/src/main.ts)、[权限守卫](../../apps/api/src/common/access.guard.ts)、[数据库初始化](../../apps/api/src/database/db.ts)、[厂商凭据](../../apps/api/src/modules/providers/)、[模型](../../apps/api/src/modules/models/)、[设置页](../../apps/web/src/features/settings/) 和 [公开 HTTP 契约](../../apps/web/public/openapi.json)。

## 运行边界

- 本机 Compose 仅映射到回环地址。只接受 `127.0.0.1` 或 `localhost` 的 Host。HTTP 请求带 Origin 时必须与本站一致，带 Fetch Metadata 的站点标记时只允许同源或直接访问。不同端口也是跨源。健康检查 `GET /health` 仅检查服务与数据库连通性。
- 仅本机部署开放业务。工作台 `/studio/` 要求 `Sec-Fetch-Site: same-origin` 和 `X-Studio: 1`，原图与缩略图 GET 只免第二个头。原生程序可以构造这些头，隔离时仍须独立验证[管理会话](#项目权限)。健康检查与公开静态页面不要求项目身份，不能据此访问业务数据。
- 连接和图像任务元数据保存在专用 PostgreSQL 库，[长录音任务](conversations.md#长录音任务)只驻留当前进程，图片及主密钥分卷存储。启动时核对数据库标记、主密钥指纹和迁移版本。已有库缺少对应主密钥时拒绝启动。[任务执行器](../../apps/api/src/database/db.ts)用专用数据库会话独占执行锁。启用 TCP 保活，抢锁前仅给该会话设置 90 秒空闲回收。持锁后每 20 秒发一次心跳，设置、抢锁与每次心跳分别限时 10 秒。锁已占用时拒绝启动，连接中断或查询超时时退出，避免两个执行器并行。
- 本机通过[独立 Compose 覆盖](../../deploy/deploy.md#本机数据库直连)在内部网络直连现有 `local-pg18:5432`。保留双方原网络和默认路由，应用端口仍只发布到回环地址。数据库生命周期由外部管理。
- 生产上游请求使用 HTTPS，实时语音通过 WSS 连接。服务限制目标地址、端口与解析结果，禁用重定向，素材下载不携带厂商凭据。测试模式只允许隔离模拟厂商。

## 项目权限

本机 API 默认共享直连。首次安装与从旧版本升级均保留 `local` 和工作台 `studio` 两个空间。共享时所有能访问端口的本机程序都能使用默认模型、产生费用及按 ID 读取共享资源，也能构造管理请求。业务请求和握手拒绝 `Authorization` 或隔离会话。仅在信任同机程序时使用。可按[管理步骤](../../deploy/deploy.md#项目隔离与工作台解锁)启用隔离，取舍见 [ADR 0008](../adr/0008-project-isolation.md)。

- 启用、解锁和恢复共享分别从本机 gateway 容器取一次性码，须在工作台确认。码绑定动作及本次模式，5 分钟内有效，取码不切换。启用或解锁取得独立页面会话，最长 8 小时，刷新须重新解锁。退出使该会话失效。恢复共享须已解锁并另行取码，同时停用所有项目。切换作废原码、会话、票据和在途授权，断开实时连接。重启保留模式与项目状态，临时凭据失效。模式不明拒绝业务。
- 隔离时所有 `/v1` 请求含目录、下载、用量、领票和两条 WebSocket 握手都要求唯一的 `Authorization: Bearer <项目令牌>`。工作台管理、资源、用量和调用用独立会话。两类身份不可代用或混用。身份缺失、伪造、过期、重复、已停用或已撤销均拒绝，HTTP 返回 403。拒绝在查询或业务正文夹带本机凭据。旧版令牌和管理路由不恢复。不能自报项目、来源或工作台标识改变归属。
- 隔离下已解锁的管理员可创建、改名、停用和恢复项目。项目按稳定 ID 区分，允许同名。启用的项目最多有一枚当前令牌，明文只在签发时显示，丢失先撤销再重发。改名不影响连接。停用立即暂停令牌，恢复只恢复未撤销的令牌。撤销不可恢复，新令牌仍可访问原项目资源。恢复共享后隐藏隔离项目及其记录，再次启用隔离需逐个恢复项目。 管理员可[逐用途配置项目默认项](#连接与模型)，停用项目只读，恢复沿用原绑定。项目令牌只能读取本项目的实际选择，无权查看候选、写本项目或其他项目设置、修改全局项或执行工作台测试。
- 仅隔离且解锁的管理员可查看、设置或解除项目的月受理次数和并发上限。停用项目只读，项目令牌无管理权。额度按认证项目的稳定 ID 在所有用途和模型间共享，其他项目、共享调用和工作台互不占用。两项默认均不限，可单独设为零以暂停新受理。改限只影响后续判定，不取消在途任务，不影响凭据、选模或验证样本。改名、换证、停用恢复、切换模式或重启均不清零，见[计次与释放](billing.md#token-用量)。
- [鉴权](../../apps/api/src/common/access.guard.ts)在读正文前固定身份，[提交时复核授权](../../apps/api/src/modules/projects/grants.ts)。停用、撤销或模式切换后旧授权不能再提交、领票、重放、查询或取消，恢复也不会复活旧请求、旧票或实时连接。实时会话立即断开。其他已受理任务仍可按原快照执行，包括尚未外发的排队任务，可能继续计费。

[长录音任务](conversations.md#长录音任务)按当前空间隔离。调用方在上传前为每个任务生成 32 个安全随机字节，以无填充规范 base64url 编码为 43 个字符，通过唯一的 `X-Transcription-Key` 请求头提交。同空间的持有人能读取和取消该任务，不能据此取得项目身份。请求 ID、图像任务 ID 和实时票据均不能代替它。网关按归属和凭据摘要查找，不将凭据放入 URL、响应、日志、历史、验证样本、上游请求或持久存储。三个入口和目录均执行本机来源和业务授权头限制。

服务端按入口和有效身份确定归属。项目空间为 `project:<uuid>`，工作台、共享空间和既有数据均不迁移。图像任务、素材、幂等键、长录音、设计音色、验证样本和公共用量按空间隔离。跨空间查资源返回 404，不返回原请求 ID。工作台历史仅含工作台记录，[用量概览](billing.md#token-用量)按当前管理范围统计。

[用量报表](billing.md#数据契约归档时再生成)的候选、汇总、分组、分页、明细和诊断遵守同一授权范围。隔离时只有已解锁的管理会话可核对各项目历史，停用和撤销不删除记录。切回共享后，筛选项目 ID、换页或切组均看不到隔离项目。项目令牌仅能读取本项目当月公共汇总，停用或撤销即失效，换证后新令牌沿用项目归属。共享公共汇总仅含 `local`。

[文字设计音色](conversations.md#文字设计音色)只归创建空间所有。共享调用者共用 `local`，工作台独占 `studio`，隔离项目按稳定项目 ID 区分。不同空间可以用同一创建 ID。列表、详情、刷新、合成及删除均只查本空间，越界不向厂商查询。切换模式、项目改名、换证和重启不转移音色。外发前复核身份与绑定，受理前撤权或断开不占创建 ID。

## 工作台导航

桌面端沿用「取景」光圈标志和[曜黑青设计规范](../DESIGN.md)。[左侧导航](../../apps/web/src/layouts/Navigation.tsx)依次为工作台、历史、用量、设置。工作台、历史和设置的顶栏依次为图像、文本、语音合成、实时语音和语音识别。初始进入图像工作台，切换分区保留类别。用量直接显示[用量概览](billing.md#token-用量)，离开用量时沿用本次页面中最后选择的类别。

在「用量」按月选择项目、用途、厂商或模型分组。点「统计」核对本组样本数、资源量、耗时与失败或拦截原因，点「明细」查看匹配日志。可按状态和 ID 继续筛选。切换条件或翻页时不展示上一查询的数据，退出、会话失效或切换模式后清除受保护详情，迟到响应不能恢复旧内容。

隔离时未解锁只显示解锁入口。设置中可打开[项目管理](../../apps/web/src/features/settings/Projects.tsx)，按名称和 ID 区分项目，查看启停与令牌状态。[限额](../../apps/web/src/features/settings/ProjectLimits.tsx)显示北京时间月份、本月已受理数、跨月在途数与两项上限。按项目隔离草稿和迟到的加载、保存结果。同一项目保存中不能重复提交，成功后刷新项目版本。启用前提示改造旧脚本、已有数据归属与单独解锁。停用和撤销前提示在途任务可能继续收费。工作台会话只留页面内存，解锁码和令牌不写草稿。 退出或会话失效后清空受保护显示并释放媒体，旧确认和未用票据失效，重新解锁不会自动重发。

窗口宽度不超过 1060 px 时，分区收进导航抽屉。开关抽屉不切页，离开实时语音工作台或隐藏页面时按[会话规则](conversations.md#实时语音)断开并释放采集。键盘可切换分区和类别，Esc 逐层关闭弹窗并将焦点还给入口。服务连接中断时顶栏显示提示。

创作与历史分开。切页保留[图像草稿、当前任务与筛选](images.md#创作与图库)和本页的文本对话。历史记录在列表上方打开详情，见[图像历史](images.md#创作与图库)和[文本与语音历史](conversations.md#工作台历史)。

工作台的配置入口直达同类设置。设置中的「试用」返回同类工作台选模，不自动发送请求。[文本工作台](../../apps/web/src/features/modalities/Studio.tsx)从首轮发送起沿用同一模型别名，目录默认项变化不会转移当前对话。手动切模和从设置试用其他文本模型都受会话保护。等待回复时不切换，已有消息时须先确认清空，取消则保留模型与消息。试用同一模型保留对话。

## 连接与模型

按模型直接管理协议、上游模型 ID、请求地址与密钥，支持新增、编辑、复制、启停和删除。工作台可手选同类已启用模型，[本机 API](#外部项目接入) 按用途使用默认项。两者都要求模型和连接已启用。

- 在设置的全局[用途默认项](../../apps/web/src/features/settings/PurposeDefaults.tsx)中查看每项的来源、当前目标、能否调用及原因。七个基础项仍从模型行设置。十个专用项起初跟随各自基础项，也可单独指定符合条件的模型、停用或恢复跟随。同一模型可兼任多项。改基础项只影响仍跟随它的用途，工作台手选和助手独立。
- [用途划分](../../packages/contracts/purposes.ts)中，文本 `chat` 下分识图、纯文本 JSON、文本流、工具和定位。合成 `speech` 下分流式与同次对齐，文件识别 `transcription` 下分同步增强与长录音，实时对话 `realtime` 下分分轮转录。文生图 `image_generate`、图生图 `image_edit` 和独立识别 `realtime_asr` 各自独立。
- 停用模型或连接保留绑定。删除单独指定的模型会停用对应专用项，同名重建也须重新指定。专用项无效时不回退。用途设置读写不解密密钥、不外发，也不新增调用或验证样本。
- 隔离时在「设置 → 项目管理 → [用途默认项](../../apps/web/src/features/settings/ProjectDefaults.tsx)」按名称和 ID 切换项目。逐项查看选择、来源、可用性、原因与实际目标，单行保存。切换后不带入上个项目的草稿、候选或迟到的读写响应。编辑项目不切换工作台手选、助手、试转写、全局能力测试的目标或确认。
- 每个项目的 17 项初始都继承全局**同一用途的最终结果**。全局识图跟随普通文本时，继承识图取全局普通文本。项目指定或关闭普通文本不改变识图、纯文本 JSON、文本流、工具或定位。恢复继承立即重取当前全局结果。
- 可独立指定符合条件的模型，即使全局未选或该用途全局停用也能生效。模型或连接本身停用始终阻断。项目单项停用、指定目标失效或不支持时不回退。删除指定模型将对应项目项置为停用，同名重建不恢复。合成和实时候选按项目可见系统音色判断。

- 设置按类别列出模型表格，默认项优先，可从行内试用、设为默认、启停、编辑、复制和删除。文本、合成、实时对话、文件转写和独立实时识别分别选默认项。语音识别无需音色。合成工作台只提供当前型号支持的选项，见[语音合成](conversations.md#语音合成)。
- 「设置 → 语音识别」按用途区分文件和实时。文件可选 OpenAI Transcription 或「阿里百炼 · 文件转写」对应的 `Qwen Audio ASR`。旧 OpenAI Transcription 配置使用标准 Bearer 认证且无额外头，完整目标和型号[精确匹配百炼原生接口](../../packages/contracts/qwen-file.ts)时无需重存，保留地址、密钥及默认项，不按别名或中转地址猜测。
- `Qwen ASR Realtime` 仅用于[独立实时识别](conversations.md#独立实时识别)，型号固定为 `qwen3-asr-flash-realtime`。新增和复制均默认停用、不设默认，须分别启用并设为全局或项目默认。与其他协议不能原地互转。实时识别项不进入文件转写、音色和原有模型目录。
- 文件配置区分未配置、未设默认和默认模型或连接停用，提示新增、设为默认或重新启用。可对已启用且通过配置检查的文件模型单独[试转写](conversations.md#语音识别)，分别查看 MP3 与 WAV 的结论。测试不改默认项，也不影响[公共验证](#外部项目接入)。
- 「设置 → [能力测试](#工作台能力测试)」可核对全局用途或直接选定模型。测试可用的非默认模型不要求先切换默认项，也不改变工作台已选模型、用途绑定、公共验证或试转写结论。
- 图像模型的文生图和图生图默认项分别设置，互不顶替。同一模型可兼任，图生图默认要求支持本地参考图。升级时原默认继续用于文生图，图生图须显式指定。停用默认项会保留标记，依赖该模型的外部新请求暂不可用。
- 手动配置生图时在「基础配置」填写名称、交付方式、模型快照和密钥，在「HTTP 模板」核对请求地址、请求头、请求体、参考图、返回路径和轮询。其他类别按协议填写地址与上游 ID。
- [千问语音匹配](../../packages/contracts/qwen-audio.ts)按已识别的精确型号匹配路径，保留百炼工作空间域名。自定义中转的非标准路径保持原样。设置用中文下拉选择默认音色，保存该选择与已有的同型号自定义音色。切换型号不沿用原型号的自定义音色。原配置可直接使用匹配的系统音色，未识别的旧型号保留原有地址与音色。详见[语音合成](conversations.md#语音合成)和[实时语音](conversations.md#实时语音)。
- [音色目录](../../apps/api/src/modules/models/voices.ts)按模型别名、用途和原始 ID 区分音色。按协议、精确型号、地区和已保存配置展开并去重，保留首项默认规则和原顺序。同名或 ID 相同不代表兼容，每个用途都须在目标清单中独立匹配。没有已知名称时显示原 ID。工作台的筛选、临时选音和试听不改默认音色。 隔离项目在普通目录和通用调用中只可查询和使用可确认的系统音色，排除自定义或手填 ID。允许省略时取过滤后的第一项，没有可见音色时该用途不可用。
- 「高级设置」可调整超时和并发上限。新建时可填写稳定别名，留空由工作台根据上游 ID 生成，重名时追加数字后缀。保存后别名固定。切换基础默认只取消该项的原标记，复制配置不继承默认标记或专用绑定。

[设计音色目标](../../apps/api/src/modules/voice-designs/targets.ts)只允许启用的 Qwen TTS、精确型号 `qwen-audio-3.1-tts-plus`、标准 Bearer 和独立 HTTPS 连接，必须是百炼北京业务空间原生站点。工作台手选，公共调用使用本空间的 `speech`，不新设用途。按原模型别名、连接 ID、上游型号、实际站点和凭据核对。只改显示名或同值重填凭据保留长期绑定。改绑、同名重建、换站或换密钥后，不用新目标操作原资源，仍可读本地记录和停用。

- 新音色认领与保存模型互斥，已配置或已被占用的厂商 ID 不重新认领。设计音色只能通过专用入口使用，厂商 ID 不作为目录音色、默认项或验证样本，不允许手填绕过归属。普通合成、流式、对齐、实时语音及能力测试沿用原有可见范围。

### 密钥与保存

- 百炼原生文件转写和独立实时识别只接受北京或新加坡业务空间、对应标准路径和 Bearer 认证，不允许额外模板头。实时识别单独配置连接和凭据，不从副本、其他用途或共享连接继承。旧共享异常项禁止调用，编辑或删除另一模型也不能变相将共享凭据留给实时识别。
- 语音请求在受理时核对配置和密钥版本。仅替换密钥也会让原实时票据失效，已有会话在下一次复核时断开。密钥版本只作内部比较，不进入票据响应、调用日志或目录。
- 密钥单独填写并加密保存在本机。工作台只返回掩码。编辑时留空沿用原值，替换与清除不能同时操作。改到旧基础路径之外或更换站点也可沿用原密钥。跨站沿用时表单提示新站点，不拦截保存。后续认证请求会把密钥发给该站点。需要认证的模型须有密钥才能启用。复制只带非敏感配置，副本默认停用且不设为默认。
- 按协议处理认证，模板显式指定的同名头优先，头名不区分大小写。自定义认证头使用 `{{apiKey}}`。旧配置标为自定义认证但模板缺少占位符时，直接调用也按协议补齐认证，无需重新保存。旧免认证模型即使留有密文和占位符，留空编辑仍保持免认证。启用凭据须显式重填密钥。
- 地址、模板、密钥与模型在同一事务中保存。编辑时锁内核对原模型、地址配置和归属，快照不含密钥。快照过期或缺失返回 409。该模型仍有未完成图像任务时，编辑和删除也返回 409。
- 新模型各自保存凭据，分别计算并发。旧版共享配置的模型在分开保存前仍共用并发名额。编辑或启停其中一个模型时，只为当前模型分出独立配置，保留原密钥时按新记录重新加密。删除模型只清理不再被其他模型或未结束任务引用的配置和密钥。升级前未绑定模型的旧配置仍留在本地，不出现在模型列表中。历史调用见[Token 用量](billing.md#token-用量)。

### 生图配置与验证

- 工作台可在本机载入[旧版参数模板](../howto/image-templates.md#导入旧模板)，把请求与响应映射转换成网关模板。完整地址只拼接一次，已有站点前缀保留。轮询与提交使用同一站点和认证。也可从「设置 → 图像 → 从文档添加」或「新增图像模型 → AI 配置」生成[可编辑草稿](conversations.md#对话与助手)。
- 「从网址生成」只读取指定的公开 HTTPS 文档。保留选页参数和锚点，拒绝含凭据的地址、内网、重定向、非文本、超限或空正文。静态内容直接提取，动态页面由本机临时 Chromium 在独立会话渲染，只允许同站公开 GET，结束即关闭。读取失败不调用助手。网页正文不写入粘贴框，「从粘贴内容生成」只分析框内文字。
- 「识别结果」集中显示请求、参考图和图片路径，名称、模型 ID、地址、交付方式和密钥可就地修改。点击待补项定位字段，也可展开「HTTP 详细配置」。同一草稿切换交付方式保留轮询参数，查看标签不清除预览。重新生成成功会替换模板。同站重新生成保留手填密钥，已生成草稿换站或无法确认站点时清空密钥栏。
- 缺项只在弹窗内保留，补全后才能预览。改动配置或密钥会使预览失效。用户核对目标和预览后点击「确认保存草稿」才写入，保存时停用且不设默认。启用后可试用，外部调用另需设置对应默认项。
- 生图 HTTP 模板可按 `template.output.generate` 和 `template.output.edit` 分别设置[输出映射](../howto/image-templates.md#输出映射)。本机预览和保存校验背景、编码路径与允许组合，路径不可与固定值、参考图或其他字段冲突。只在提交时发送显式映射的原生值，不进入轮询。未声明时仍可请求本机实测或适用的保留检查。
- 「校验并预览」在本机组装样例，隐藏认证内容。「测连通」只向生图模型的生成地址发送不带密钥和正文的 HEAD，收到 HTTP 响应只说明对端可达。「测试生图」确认后按默认数量提交真实文生图请求，保留任务并可能计费。[试用图生图](images.md#创作与图库)只打开工作台并选中模型。其他能力的「试用」只打开对应工作台并选择该模型。
- [能力测试](#工作台能力测试)分别核对文生图、参考图编辑和透明背景。预告所用的固定提示词、参考图、参数及轮询和下载风险。沿用工作台的[任务与素材](images.md#任务与幂等)，保留任务、提示词、参考图和成品。按实际交付张数及适用的像素报告判定，部分交付或确认完成却全部缺图均未通过。轮询被拒不能判定缺图，须停止后续项并核实原任务。
- [调用核心](../../packages/ai-core/src/index.ts) 使用[共享契约](../../packages/contracts/)组装请求和转换结果。网络、凭据、数据库、限流和文件访问由宿主提供。[独立集成示例](../../examples/core.ts)展示同步图像请求。上游 HTTP 错误只返回状态和固定分类提示，不转发错误正文。图像任务的失败处理见[任务与幂等](images.md#任务与幂等)。

### 工作台能力测试

隔离时仅已解锁的工作台能预览、确认、执行和停止测试，项目令牌不能访问测试入口或借用工作台票据。[设置弹窗](../../apps/web/src/features/settings/capability-tests/CapabilityTests.tsx)可按模型、用途和能力筛选。按用途时显示有效选择和依据，指定模型时直接核对该模型。未配置、停用、组合不符、缺样本和未适配分别提示。打开、筛选、查看样本和刷新结论不外发、不领票、不开麦、不计量。

[测试清单](../../packages/contracts/capability-tests.ts)有 24 种已接入的测试，实际可发项取决于所选目标和样本。实例分割、遮罩编辑、既有音频独立对齐仅显示受阻。通过只表示该样本按对应协议和条件取得所需结果。连通、型号声明、HTTP 成功或取得任务号都不足以通过。

| 类别 | 核对内容 |
| --- | --- |
| 文本 | 普通生成、文本流、严格 JSON 结构和工具请求。核对正常收尾、结构终验或合规调用。无调用的纯正文未完成工具测试，网关不执行工具 |
| 图像 | 单图、多图顺序、图文 JSON 核对固定色块的颜色与顺序。视觉估算定位核对原图像素框。文生图、参考图编辑、透明背景见[生图配置与验证](#生图配置与验证) |
| 音频 | 整段合成实际解码，流式检查有效输出和收尾，同次对齐检查字级时间轴。基础、增强和长录音协议用所选录音检查转写结果 |
| 实时 | 手动与自动断句、打断后继续、本人、模型与双向转录、独立实时识别。核对实际轮次、回复、所选方向终稿及正常结束，见[测试输入与票据](conversations.md#数据契约归档时再生成) |

1. 按勾选顺序逐项核对模型、目标站点、[样本与参数](../../apps/api/src/modules/capability-tests/samples.ts)、附加服务、留存、收费可能和预计外呼次数。可移除项目、限次或取消。默认上限 1，超过上限的项不发。只有点击「确认并发送」后才执行。变更顺序、目标、条件或样本须重新确认。不接收任意地址、模板或跨空间素材，不把生成结果转给其他模型。
2. 服务端每次只允许启动下一项，每项最多一次。图像受理即占名额，实时领票预留一个名额，握手受理核销。同一推理或建连失败、结果未知也占一次。仅领票、排队、执行中或上游受理情况未明均不启动下一项。不自动重发、重连或降级。
3. 达到上限、停止、关闭、页面隐藏、离页或批次中断后不再启动后续项，停止使未用票据失效。中止可取消的传输与采集。已受理整段对话和定位仍按实际结果结算。已受理图像即使停止或重启也可能从队列首次发出，轮询、下载和收费仍可能继续。
4. 逐项查看本次状态、来源、条件、时间、耗时、首个有效流输出耗时、次数、结果或失败分类。占用名额与实际外呼分列，后者包括推理或连接、轮询、下载及重读。失去计数证据时显示未知。用原请求 ID [核对调用](billing.md#token-用量)，结果不明时勿直接重发。

[最近结论](../../apps/api/src/modules/models/test-history.ts)在当前进程内最多保留 1024 组脱敏摘要，按选模方式、用途、别名、测试项分组，录音再分 WAV 与 MP3。刷新可重读。仅实际发出且有通过或失败结论的测试按受理顺序更新，区分隔离模拟与已配置上游。受阻、取消、未完成、未知或跳过不覆盖，旧请求不能覆盖更新的结论。

模型、连接或凭据有效变更后受影响组过期，改回或迟到结果不能恢复。同值保存与回滚不误清。用途改绑只影响相关用途选择，不影响直接指定。停用隐藏，删除后同名重建或进程重启为未验。摘要不保存正文、工具内容、音视频、文件名、字幕、完整地址、模板、确认标识、目标引用、票据、凭据或原始错误。

## 外部项目接入

- 同机程序按[接入指南](../integration/README.md)直连 HTTP，实时音频使用 [WebSocket](conversations.md#实时语音)。Node.js 24 也可从网关构建所用的同一仓库提交复制[可选 TypeScript SDK](../../packages/sdk/index.ts)和[示例](../../examples/sdk.ts)，按[接入与升级步骤](../integration/sdk.md)使用。未发布包或提供下载路由。只读自检可查询健康状态、默认配置和[当月 Token 汇总](billing.md#数据契约归档时再生成)，无需领票或调用模型。
- 默认 `GET /v1/usage` 与 SDK `usage()` 保留原字段，自报筛选不能改变范围。显式请求 `GET /v1/usage?view=metrics` 或 `usageMetrics()` 可核对[增强用量](../integration/README.md#增强用量)，仅返回本空间本月汇总。两种公共视图都不提供项目名或归属键、候选、分组、明细、诊断、厂商或配置，均不返回金额。
- SDK 只直连显式指定的 HTTP 回环地址，不跟随重定向。按原请求提交，只有显式选择才附带验证标记。领票与连接分开，原票据对象绑定到同一客户端，握手后等就绪再发音频。无自动重试、重连、选模或录音重放。 隔离客户端用 `createGateway(baseUrl, { projectToken })`，只向指定回环网关发送令牌，包含下载与握手。遇 403 不切换到匿名。见[项目接入](../integration/README.md#项目隔离)。
- HTTP 结果区分状态、内容类型、响应头对应的 `xRequestId` 与响应数据。错误按实际响应保留诊断字段，握手拒绝和会话错误分开。可用取消信号停止等待或读取。中断的流须丢弃，已受理的任务和用量仍须核实。

- 每个 HTTP 请求由网关生成新的 `X-Request-Id`，错误体 `requestId` 与其相同。调用方自报的 ID 和诊断不能替换网关证据。按受理时的请求 ID 在[调用详情](billing.md#token-用量)核实结果。未受理的请求仅在项目限额拦截时留下记录。
- [项目限额](../integration/README.md#项目限额)只检查新受理。原有连接并发、任务容量不足仍报 `BUSY`。两项同时触顶先报 `PROJECT_MONTHLY_LIMIT`，等北京时间下月或调高、解除月限。`PROJECT_CONCURRENCY_LIMIT` 须等在途结束或调高、解除并发上限。零上限须由管理员调整。两项均有余量才可再次提交，网关不会自动排队、换模或重试。
- HTTP 在首包前返回 429，保留本次请求 ID。实时升级后发送带领票请求 ID 的 `error`，以 1011 关闭，恢复后须重新领票。限额诊断为 `selection`、`not_sent`、`retryable=false`、`duplicateChargeRisk=false`，实时只按原选择附带诊断。错误不返回项目详情。
- [请求追踪与重试](../integration/README.md#请求追踪与重试)区分直接重试、按原键恢复和新发一次推理。SDK 用 `originalRequestId` 关联[图像任务](images.md#任务与幂等)、长录音或已知的实时领票，用 `diagnostic` 提供已有判断。流失联、诊断缺失、重复或不合法时只保留可核实的信息，不能由此认定可安全重发。
- [音色查询](../integration/README.md#音色查询)只返回当前可调用的合成与实时默认项，不能通过查询参数列出其他模型。工作台可见全部启用的同类项。目录查询不读密钥、不外发、不计量。公开条目不含上游模型 ID、请求地址、凭据或工作台目标标识。调用方按用途选取原始 ID 传给合成或领票接口，保留大小写和空格。实际调用按当前默认项重新检查。
- [用途目录](../integration/README.md#按用途查默认模型)与设置按同一配置解释选模。网关从合法请求确定一个用途，在一个模型上检查整组条件，不拆分、改参、重发或转投。请求体指定 `model` 返回 400，自报用途、项目或工作台标记不能选模或改属。缺少唯一可用目标返回 `422 UNAVAILABLE`，保留原有格式、音色、选项等专门错误。
- 基础目录按调用空间的有效基础项标记默认，项目指定的专用模型不会因此成为基础默认，兼任两种生图用途的模型只列一次。旧操作视图保持结构，按实际用途展示可调用目标，专用别名可能不在基础目录。原来未适配的操作不因新绑定扩大可见范围。指定目标不可用时不泄露该别名或型号支持信息。
- 查询不锁定后续发送。受理前复核用途映射、模型、连接及凭据，快照失效返回 409，无外发、任务、票据、计量或验证写入。改绑后新请求走新配置。已受理的调用和任务不重选，原键重放仍查原任务。实时票据和会话另按[实时复核](conversations.md#实时语音)处理。 项目受理在同一事务内检查授权、该项目的用途绑定、实际继承的全局链和模型配置。首次覆盖、恢复或改后切回都能识别旧请求。无关全局角色变化不影响项目独立指定的目标。
- [公共能力查询](../integration/README.md#能力查询)按操作区分型号声明、公共输入是否开放和当前默认项可调用性。只按已有精确型号表提供声明，未匹配或没有依据时为未知。兼容协议、助手的 `vision` 开关和一次调用结果均不能代替型号声明。旧能力和验证视图仍将 `vision` 列为未适配。公共[多轮图文](conversations.md#对话与助手)查 `view=multimodal`，仅 Chat Completions、Responses 的精确上游 ID `gpt-6.3-astra` 且识图开启时可用。缺少唯一启用的默认项或组合不支持时返回 422，不切换模型。
- 可发起只说明至少一种组合通过本机预检。目录查询与健康检查不调用上游，不创建票据、任务、验证样本或计量。新请求重新核对默认配置和参数，已受理的图像任务、幂等恢复和实时票据仍按各自规则处理。
- 本机调用方可用[一次正常请求](../integration/README.md#最近验证)验证所选条件。验证不改变协议、计量、幂等和选模，不额外探测或重试。未标记、工作台、预览、测连通、本机预检未过、未受理或主动取消均不覆盖。标记不发给厂商，调用方不能自报结果。
- [结构化输出](conversations.md#对话与助手)只对 Chat Completions、Responses 的精确上游 ID `gpt-6.3-astra` 开放，含图还须开启识图并通过素材预检。网关按当前默认项复核整个组合，不支持时返回 `422 UNAVAILABLE`。前者发送 `response_format`，后者发送 `text.format`。HTTP 和 [SDK](../integration/sdk.md#结构化输出) 使用相同的公共请求结构。
- [文本流](conversations.md#对话与助手)只对 Chat Completions 或 Responses 的精确 `gpt-6.3-astra` 开放。SDK 的 [chatStream](../integration/sdk.md#文本流)自行设置流标记，支持取消和提前退出迭代。chat 保持整段。验证仅在收到有效正文并正常 stop 时通过，length 记 `INCOMPLETE`，受理后异常记失败。主动取消不覆盖样本。
- [工具调用](conversations.md#对话与助手)仅开放给默认 Chat Completions 的精确 `gpt-6.3-astra`，不支持时返回 `422 UNAVAILABLE`。[SDK](../integration/sdk.md#工具调用) 用 chatTools，按结束原因区分纯正文和可能带空正文的调用。三种对话方法发送前检查模式，不能串用。显式工具验证只在有合规调用时通过，合法纯正文不覆盖，已受理失败记失败，主动取消不覆盖。
- 普通文本返回有效正文即通过，允许因长度限制结束。结构化输出仅在正常完成且终验通过后记验证成功。整段合成须通过音频检查，流式须正常收尾。基础转写按实际文件格式，返回字符串（含空串）算协议通过。上游拒绝、响应异常、超时、断流记失败。通过只说明该样本通过现行协议检查，不推断质量、其他参数或账号持续可用。
- [图像任务](images.md#任务与幂等)只在首次受理时绑定意图，不纳入幂等摘要。完整交付才通过，明确失败或缺图均记验证失败，即使部分成功的任务状态仍为成功。确认全部缺图时，即使任务待核实也记验证失败。排队、轮询、结果不明和幂等恢复不写结论。
- 用 SDK 的 `images()` 查询各用途的[输出条件和报告](../integration/README.md#输出条件和报告)，再用 `generate()` 或 `edit()` 提交、`output(jobId)` 查询。带 `output`（包括空对象）的显式验证只更新该用途的输出样本，与普通生图和其他视图隔离。中止等待不撤销已受理任务。
- 通过 SDK `detection()` 查[定位来源](../integration/README.md#目标定位与坐标)，用 `detect()` 请求[原图坐标](images.md#目标定位与坐标)。当前仅支持显式 `vision_estimate`，要求 `image_detect` 选中的模型为 Chat Completions 或 Responses 的精确型号 `gpt-6.3-astra`，已开启识图且支持 `json_schema`。专业来源 `detector` 未接入，指定它或缺少所需组合时返回 422，不替换来源或模型。
- 仅定位 POST 显式带验证头时更新独立样本。合法空结果也通过，已受理的上游或终验失败记失败，主动取消不覆盖。沿用配置失效和迟到结果规则。协议通过不代表识别精度。
- [分轮转录](conversations.md#实时语音)按 `realtime_transcript` 及所选方向检查。SDK 用 `transcriptCatalog()`、`transcriptTicket()`、`connectTranscript()`，基础会话方法不接收增强票据。工作台只可在已启用的增强目标中选择，领票传模型并以 `X-Studio-Target` 携带确认时的引用，目标变化须重新确认。本机 API 不接收模型或引用。拒绝不支持的方向、音色或目标，不自动降级。
- [独立识别](conversations.md#独立实时识别)使用同版本 SDK 的 `asrCatalog()`、`asrTicket()`、`connectAsr()` 或[直接领票](../integration/README.md#独立实时识别)。公共入口只选实时识别默认项，拒绝指定模型或目标引用。工作台按确认的目标领票。配置变更使原票失效，在途会话复核失败即断开。
- 独立识别显式验证按手动与自动模式分组。至少一轮有效完成且正常收尾才成功。上游故障、握手或识别超时记失败。空会话、仅打断、客户端错误、直接断网或本机空闲到期不更新。与对话、文件和设置试转写样本隔离。
- [实时对话](conversations.md#实时语音)从一次性票据继承验证意图，握手不可更改。至少一轮有效音频回复正常完成且发送 `close` 控制帧正常结束才通过，打断轮的迟到事件不计。受理后上游拒绝、异常、握手或回复超时记失败。空会话、仅打断、客户端帧错误、直接断开或本机空闲超时不更新。
- [验证样本](../../apps/api/src/modules/models/verification.ts)在同一调用空间内共享，项目之间、项目与共享空间之间互不可见。按实际用途、别名及条件分组，每组按受理顺序保留最近一条已有结论的样本。项目改绑只使该项目对应用途的组过期，全局改绑只影响实际依赖者，基础默认变更只连带跟随项。模型、连接或密钥的已提交变更使受影响的组过期，改回不恢复，旧请求不能回填。未修改、同值重填、保存失败或回滚不影响。拆分旧共享连接时，新分配的内部 ID 和同值重加密不影响其他用途。实时票据仍按密钥版本复核。停用或取消默认时隐藏，恢复时旧样本过期，两类图像默认单独切换。删除清除样本，同名新建及进程重启均未验证，恢复的旧任务不补记。
- [语音合成](conversations.md#语音合成)一次提交全文。用 SDK `speechCatalog()` 查询整段与流式组合，再用 `speech()` 或 `speechStream()` 读取二进制内容和 `audio` 规格。各用途按自身目标与音色取交集。原音色查询只有在同一别名承接流式时才列流式限制。语言提示和情绪预设查[合成参数](../integration/README.md#合成参数与音频规格)，音色资料不能代替参数声明。原模型目录、通用视图和音色查询保持原形。
- [文字设计音色](../integration/README.md#文字设计音色)使用独立入口。SDK 提供 `voiceDesigns()`、`createVoiceDesign()`、`voiceDesign()`、`refreshVoiceDesign()`、`designSpeech()`、`deleteVoiceDesign()`，见[双端示例](../integration/sdk.md#文字设计音色示例)。创建前保存本空间的 UUID，回执不明只按原 ID 查详情，不自动重发。
- 需要[字级时间轴](../integration/README.md#合成与字级时间轴)时，用 `alignmentCatalog()` 选择可用组合，再用 `speechAligned()` 取得同次音频与时间轴。SDK 的两个二进制方法拒绝对齐参数。仅整组检查通过才记对齐验证成功，受理后失败记失败，主动取消不覆盖。
- [录音转写](../integration/README.md#语音识别)使用文件上传。SDK 的 `transcribe()` 只传文件。`transcriptionCatalog()` 查询[增强组合](conversations.md#语音识别)，`transcribeDetailed()` 传文件和选项。显式验证只在增强终验后通过，受理后失败记录脱敏分类，不覆盖基础或工作台样本。
- [长录音 SDK](../integration/sdk.md#长录音示例)用 `transcriptionJobsCatalog()` 查询组合，用 `createTranscriptionKey()` 在本机生成并由调用方保管凭据。用 `submitTranscription()` 提交一次。丢应答后只用 `getTranscription()` 查询，需撤销时用 `cancelTranscription()`。不自动轮询、重传或改投。
- [实时语音](../integration/realtime.md)先领票，再对同一主机建立 WebSocket 连接。
- [文生图](../integration/README.md#文生图)和[图生图](../integration/README.md#图生图)分别提交，共用素材、任务查询与下载。提交结果不明时按[幂等规则](images.md#任务与幂等)恢复，不要更换幂等键重复提交。

## 没有的

没有本地模型推理、独立用户登录、面向公网的管理服务或集群任务调度。工作台没有独立连接管理、默认连接或跨模型批量更改密钥的入口。项目隔离不提供独立账号、按能力分权、金额预算或跨空间的音色授权。未开放参考录音创建音色，也不支持导入或枚举厂商账号中的其他音色。

## 数据契约（归档时再生成）

[项目管理](../../apps/api/src/modules/projects/controller.ts)使用[共享类型](../../packages/contracts/projects.ts)。隔离时工作台业务 HTTP 请求须另带唯一 `X-Studio-Session`，查询模式、启用与解锁除外。工作台图片通过带会话的请求读取，链接不含凭据。

| 工作台接口 | 请求与响应 |
| --- | --- |
| `GET /studio/access` | 仅返回 `isolated` |
| `POST /studio/access` | `action` 为 `enable`、`unlock` 或 `disable`，另传一次性 `code`。返回 `isolated`，启用与解锁另返 `session`、`expiresAt` |
| `DELETE /studio/access` | 退出当前会话 |
| `GET /studio/projects` | 仅隔离且解锁可管理。返回 `projects[]`，含 `id,name,enabled,hasToken,revision` |
| `POST /studio/projects`、`PUT /studio/projects/:id` | 新建传 `name`，去除首尾空白后长度 1 至 80，无控制字符。编辑另传 `enabled,revision`。返回项目条目 |
| `POST`、`DELETE /studio/projects/:id/token` | 传 `revision` 签发或撤销，返回更新条目，仅签发另返 `token`。项目编辑与令牌操作按版本防并发覆盖，冲突返回 409 |
| `GET /studio/projects/:id/limits` | 返回 `revision,monthlyCalls,concurrentCalls,month,used,active`。`used` 为本月非拦截次数，`active` 为跨月全部在途数 |
| `PUT /studio/projects/:id/limits` | 只收且必填 `revision,monthlyCalls,concurrentCalls`，成功返回同形新快照。身份无效 403，非法 ID、字段或数值 400，不存在 404，停用、过期或套用其他项目版本 409 |

[用量接口](../../apps/api/src/modules/billing/billing.controller.ts)沿用原有身份检查，隔离下凭据错误返回 403。公共 `/v1/usage` 的增强视图只接受唯一的 `view=metrics`，额外或重复参数返回 400。`/studio/billing` 仅在显式增强视图开放项目与用途筛选和分组。字段及可见范围见[报表契约](billing.md#数据契约归档时再生成)。

[迁移 011](../../apps/api/migrations/011.sql)新增 `voice_designs`。`(owner,id)` 联合主键，`call_id` 唯一关联创建调用。`alias,connection_id,upstream,target_version` 记录原目标，用主密钥 HMAC 核实实际站点与凭据。`provider_voice_id` 可空且全表唯一，删除后仍保留归属，不返回给调用方。`status,remote_deletion,created_at,checked_at` 分别记录本地状态、远端删除结果和时间，删除原配置不级联清除记录。

[音色设计接口与状态](conversations.md#数据契约归档时再生成)按归属和规范化小写 UUID 定位。工作台创建、主动刷新、合成及向原厂商删除时用唯一 `X-Studio-Target` 回传当前 `targetRef`。原绑定不可用时可省略该头仅停用本地，提供失效引用则拒绝。公共调用不接受该头或指定模型。

[迁移 009](../../apps/api/migrations/009.sql)在 `projects` 增加 `monthly_call_limit`、`concurrent_call_limit`。两项各为 `null`（不限）或 0 至 2147483647 的整数。[限额读写](../../apps/api/src/modules/projects/limits.ts)沿用项目版本，按 `calls` 实时核对占用。

[迁移 007](../../apps/api/migrations/007.sql)用 `project_access` 单行保存 `isolated`，初值为 false。`projects` 以 UUID 为主键，保存名称、启用状态、编辑版本及唯一可空的令牌摘要。创建时排除历史归属冲突。令牌由 `aigp_` 与 32 个随机字节的无填充 base64url 编码组成。授权版本和临时会话由进程管理，独立于项目编辑版本。

公共与工作台的模型调用 POST（含领票、助手、试转写与任务提交）失败时保留原错误体和状态码，在响应头给出以下[四项诊断](../../packages/contracts/diagnostic.ts)。成功查询单个异常或部分交付的任务时，有证据才返回原任务诊断。查询或取消本身失败不返回原任务 ID 或风险判断。

| HTTP 头 | 诊断字段 | 含义 |
| --- | --- | --- |
| `X-Failure-Stage` | `stage` | `validation` 输入校验、`selection` 选模与能力检查、`upstream` 厂商请求、`polling` 图像轮询、`result` 解析与交付、`gateway` 网关自身 |
| `X-Upstream-State` | `upstreamState` | `not_sent` 确定未发推理、`possible` 可能受理、`rejected` 原请求明确被拒、`received` 收到完整结果（仍可能终验失败） |
| `X-Retryable` | `retryable` | 同一请求能否直接重试。沿用 HTTP 和 SSE 原值，异常任务终态和实时会话错误为 false |
| `X-Duplicate-Charge-Risk` | `duplicateChargeRisk` | 只在 `not_sent` 为 false。其余包括明确拒绝均须核实厂商账单，无法据此确定实际扣费 |

HTTP 头的布尔值为小写 `true` 或 `false`，事件和日志使用 JSON 布尔值。只有片段、任务号或传输结果不明时按可能受理处理。超时、408、5xx、无用量和取消本身都不能证明未发送。下载、解码、标注或保存失败保留原推理进度。[扩展事件](conversations.md#数据契约归档时再生成)仅显式选择时携带诊断。

| 入口 | 用途 |
| --- | --- |
| `GET /health` | 服务和数据库健康检查，无需凭据 |
| `GET /openapi.json` | 本机 HTTP 契约 |
| `GET /v1/models`、`GET /studio/models` | `catalog` 提供各能力目录，`models` 保留图像模型列表，图像项分别用 `primary`、`editPrimary` 标记文生图和图生图默认。工作台返回可选项及 `helpers`，独立实时识别另查设置 |
| `GET /v1/models?view=purposes` | 单个精确视图名或 SDK `purposes()` 返回 `purposes[]`，含七个基础项和十个专用项 |
| `GET /v1/models?view=capabilities` | 保留同一份公共目录，在顶层增加 `operations`。视图名须唯一且精确匹配，省略、未知或重复均沿用旧响应。工作台不提供扩展 |
| `GET /v1/models?view=verification` | 同一配置下返回能力视图的全部字段和 `verification`。仅列当前 `callable` 操作，由 `operation` 关联别名 |
| `GET /v1/models?view=multimodal` | 单个精确视图名或 SDK `multimodal()` 返回 `catalog`、`models`、`operations` 和 `verification`，开放图文能力。重复或未知视图名仍返回基础目录 |
| `GET /v1/models?view=conversation` | 精确单一视图或 SDK `conversation()` 在多模态目录上单列 `chat_stream` 和 `chat_tools`，按操作名查找，旧视图和 Operation 不变 |
| `GET /v1/models?view=images` | 在 conversation 的 10 项操作上扩展两种生图用途，最多 20 组验证。旧视图不变 |
| `GET /v1/models?view=detection` | 在 conversation 基础上增加 `image_detect`，共 11 项操作、最多 19 组验证。与 images 视图独立 |
| `GET /v1/models?view=speech` | 仅返回 `operations` 和 `verification`，操作为整段 `speech` 与流式 `speech_stream` |
| `GET /v1/models?view=transcription` | 仅返回 `operations` 和 `verification`，操作为 `transcription_detailed`，仅可调用时列格式、字节、语言、热词、标点、时间、分人和字幕限制 |
| `GET /v1/models?view=transcription_jobs` | 仅返回 `operations` 和 `verification`。操作为 `transcription_job`，可用时按增强组合列出限制，`maxBytes` 为 24000000，另含 `retentionSeconds: 600`、连接的 `timeoutSeconds`、`maxUpstreamCalls: 1` 和 `cancel: "local"` |
| `GET /v1/models?view=alignment` | 仅返回 `operations` 和 `verification`，操作为 `speech_alignment`，与二进制合成视图独立 |
| `GET /v1/models?view=realtime_asr` | 仅含 `operations` 和 `verification`。操作 `realtime_asr` 可用时列别名、输入方向、模式、音频限制、时限与提示。无默认、停用、重复默认或配置不合分别为 unconfigured、disabled、unsupported，均隐藏别名且无样本 |
| `GET /v1/models?view=realtime_transcripts` | 仅返回 `operations` 和 `verification`。操作 `realtime_transcript` 可用时列别名、方向、模式、音色、采样率、时限、内置识别型号和费用提示。缺默认、停用、重复默认或不支持分别按 unconfigured、disabled、unsupported 返回 |
| `GET /v1/voices`、`GET /studio/voices` | 无必填参数，返回 `voices[]`，没有可用音色时为空。原模型目录及其扩展视图不增加字段 |
| `GET /studio/settings` | 返回 `models`、`purposeDefaults`、`realtimeTargets` 和只读的 `transcriptionChecks`。模型的 `endpoint` 含请求配置和密钥掩码 `mask` |
| `GET /studio/capability-tests` | 返回 `source`、单次 `confirmationRef` 与 `cases[]`，含选模方式、用途、别名、上游型号、站点、条件、样本、提示、预计次数、状态、原因、最近摘要和可选 `targetRef` |
| `POST /studio/capability-tests` | 提交 `confirmationRef`、有序 `items[]` 和正整数 `maxCalls`。清单 1 至 32 项，上限不超过项数。每项传 `caseId` 与不可重复的 `targetRef`，转写另需 `recording`。成功后返回批次 |
| `POST /studio/capability-tests/:batchId/items/:index` | 从 0 起按序执行，唯一 `X-Studio-Target` 必须与该项匹配。除转写上传外可省略正文或传 `{}`。返回批次及适用的当次 `output` 或 `ticket` |
| `GET /studio/capability-tests/:batchId`、`DELETE /studio/capability-tests/:batchId` | 查询或停止，返回批次。停止不删除原调用、图像任务或素材 |
| `PUT /studio/purpose-defaults` | 工作台提交单个专用 `purpose`、`revision` 和 `mode`（`inherit`、`assign` 或 `off`），仅 `assign` 须带 `alias`。返回更新后该项 |
| `POST /studio/image-models/document` | 同源工作台传 `url`，返回文档正文 `text`，此接口本身不调用模型 |
| `POST /studio/connect` | 按生图模型 `alias` 检查生成地址，附带 `id` 时校验归属 |
| `POST /studio/preview`、`POST /studio/image-models/preview` | 本机预览模型请求，后者限生图 |
| `POST /studio/models`、`PUT /studio/models` | 按模型新建、编辑完整配置，成功返回 `id` 与 `alias` |
| `POST /studio/image-models`、`PUT /studio/image-models` | 生图表单专用，沿用同一保存契约 |
| `DELETE /studio/models/:alias` | 删除模型 |

[测试入口](../../apps/api/src/modules/capability-tests/controller.ts)只限同源工作台 `studio`，沿用[本机守卫](#运行边界)。拒绝查询参数、覆盖归属、来源、结果、验证头、公共任务凭据与幂等键。没有公共测试接口。[候选引用](../../apps/api/src/modules/capability-tests/catalog.ts)绑定本次确认、选模方式、用途、模型、测试项、有效配置版本和条件。服务端在建批、执行与受理时复核，确认有效期 5 分钟，成功创建时原子消费。失效、错配或抢先消费后须重新预览。跳项、重放或并发执行不能重复受理。

[批次](../../apps/api/src/modules/capability-tests/batch.ts)含 `batchId`、`maxCalls`、`reservedCalls`、`stopped` 和 `items[]`。每项按适用性返回 `status`、`caseId`、`selection`、`alias`、`conditions`、`source`、`checkedAt`、`durationMs`、`firstOutputMs`、`calls`、`polls`、`downloads`、`requestId`、`result`、`code` 和 `diagnostic`。未知次数为 `null`。确认和批次各最多 128 个，批次最多保留 30 分钟。满时可淘汰已结束批次，均占用时拒绝新建。批次不存在或已过期返回 404，重启不恢复批次或调度未受理项。

[用途条目](../../packages/contracts/purposes.ts)含 `purpose`、`base`、`source`（`default`、`inherited`、`assigned`、`off`）、`status` 与 `reason`。只有 `callable/selected` 返回 `alias`、`verification` 及适用的 `limits`、`voices`。其余按 `unconfigured/missing`、`disabled`（`off`、`model_disabled`、`connection_disabled`）、`unsupported`（`conflict` 或 `unsupported`）区分，无身份或样本。 隔离项目的 `GET /v1/models?view=purposes` 及 SDK `purposes()` 逐项多出 `projectMode`。继承为 `inherit`，`source` 沿用全局来源。指定为 `assign/assigned`，停用为 `off/off`。共享直连省略 `projectMode`。公共条目不含管理候选或编辑版本。

[项目用途设置](../../apps/api/src/modules/models/purpose-settings.ts)仅允许隔离下的已解锁工作台访问。读取、切换与保存不解密厂商密钥，不产生模型请求或计量。

- `GET /studio/projects/:id/purpose-defaults` 返回 `purposes[]`。每项含 `purpose,base,projectMode,source,status,reason,configuredAlias,candidates,revision`，可用时另有 `alias`。`configuredAlias` 仅反映项目直接指定，其他为 null。候选只列可指定的别名，无验证样本。
- `PUT /studio/projects/:id/purpose-defaults` 传 `purpose,revision,mode`。仅 `assign` 必须带 `alias`，`inherit` 与 `off` 不接受别名。返回更新条目。非法输入 400，项目不存在 404，项目停用、版本过期、跨项目或跨用途混用版本、误传全局快照均 409，不可指定的目标 422。快照绑定项目及其版本、用途、实际依赖与候选配置。
- [迁移 008](../../apps/api/migrations/008.sql)增加 `project_purpose_defaults`，联合主键 `(project_id,purpose)`，引用 `projects.id`，用途限既有 17 项。无行即继承，有行且 `alias` 为空即停用，非空引用 `models.alias`，删模时置空。

[工作台设置](../../apps/api/src/modules/models/purpose-settings.ts)的 `purposeDefaults[]` 另含 `configuredAlias`、可指定的 `candidates` 与不透明编辑快照 `revision`。配置中的别名可能已停用，快照只用于编辑。写入在锁内校验，非法字段返回 400，过期返回 409，目标不可用或不支持返回 422。并发写同一旧快照不能覆盖已提交变更。公共 API 无写入口。

[音色条目](../../packages/contracts/voices.ts)含 `alias`、`kind`、`id`、`name`、`languages`、`styles`、`limits` 和 `limitsSource`。语言和风格取[已核实的音色资料](../../apps/api/src/modules/models/voice-tags.ts)，缺资料分别返回空数组，不从模型支持的语言、名称或样例猜测。`model` 表示仅有模型依据，`voice` 表示已取该音色与模型能力的交集。

- `kind: speech` 的 `limits` 含 `maxInputLength`、`speed`、`speech` 和可用时的 `speech_stream`。按对应操作的同一行选择格式和采样率。只有工作台合成条目另含 `targetRef`，供[文本试听](conversations.md#语音合成)核对目标。
- `kind: realtime` 的 `limits` 含 `inputRate`、`outputRate` 和 `realtime` 操作限制。领票只用所选条目的 `id` 指定音色。

`GET /studio/settings` 在配置锁内生成 `realtimeTargets[]`。增强对话项含 `alias`、`operation: realtime_transcript`、`directions`、`notice` 和不透明的 `targetRef`。独立识别项沿用这些字段，操作为 `realtime_asr`，方向仅 input，验证按 `conditions.mode` 分组。公共目录不暴露此引用。增强验证按 `conditions.transcription` 分组，结论附 `mode` 和 `voice`，与普通 realtime 验证隔离。必须至少一轮取得所选终稿和有效音频、正常完成并正常 close 才验证通过。

[设置响应](../../apps/api/src/modules/providers/providers.service.ts)中的 `transcriptionChecks[]` 只列模型与连接均启用且可用的文件识别项。异常百炼配置仍可在设置中编辑，但不进入可选目录或取得试转写目标。每个 `alias` 按 `operation: transcription`、`conditions.format`（`mp3` 或 `wav`）分两行。两行共用不透明的 `targetRef`，供[试转写请求](conversations.md#数据契约归档时再生成)核对目标。状态 `status` 及有结论时的 `checkedAt`、`source` 和失败时的 `code` 沿用下方验证条目的格式，样本独立保存。

[通用扩展响应](../../packages/contracts/operations.ts)按 `operation` 各列一项。先看 `status`，无默认为 `unconfigured`，模型或连接停用为 `disabled`，两者均省略身份。可见默认项由 `alias` 关联。入口未开放或无合法组合为 `unsupported`，存在可发起的组合为 `callable`。`providerSupport` 取布尔值或未知 `null`，`adapted` 表示公共入口是否开放。仅可调用项按需提供 `limits`。

- `chat` 与 `vision` 分别按用途选模。网关限制消息条数、单条和总长度（UTF-16 码元）及输出 Token，厂商上下文未知时 `contextTokens` 为 `null`。多模态视图的 `limits.responseFormats` 仅在同别名承接纯文本 JSON 时为 `chat` 列出支持的 JSON 格式。`vision` 按自身能力列格式。用途目录把普通文字和纯文本 JSON 分列为 `chat` 与 `structured`，后者仍按 `operation=chat` 与实际 JSON 格式验证。`vision` 另列 `maxImages`、`formats`、`maxBytes`、`maxPixels`、`maxTotalBytes`，规则见[素材预检](conversations.md#对话与助手)。
- `chat_stream` 的 limits 沿用文本上限，`responseFormats` 仅 text，`images`、`tools` 均为 false。验证按空条件独立分组。
- `chat_tools` 沿用文本上限，`responseFormats` 仅 text，`images`、`stream` 均为 false，`textWithCalls` 为 true。另列 `maxTools`、`maxToolCalls`、`maxToolBytes`、`maxCallIdLength` 和 `choices`（auto、none、required、function）。验证条件为 `{}`，与其他对话操作分开。对话视图共 10 项操作、最多 18 组验证。
- `image_generate` 和 `image_edit` 分别关联图像参数及默认值。图生图另列静态格式、单张字节与像素上限、合计字节上限。
- 仅 images 视图的可调用生图项带 `limits.output`。原生参数按 `native` 同一项精确选择，不能拼接。按用途查 `local` 的 `report`、`preserveSize`、`preserveAlpha` 与 `solid`，后者非空时按 `from` 取透明组合。每个可调用用途另有一组 `conditions.output`，未验或过期为 null，有结论时记录公开输出条件及 `count`、`referenceCount`。
- `image_detect` 的 `providerSupport` 为 null。可调用时由 `limits` 列出 `sources`（仅 vision_estimate）、`modes`、素材、目标、点名和对象上限、裁剪支持、像素坐标与 `maxInputSide`。验证按 `conditions.source` 区分定位来源，有结论时附 `mode` 与 `keypointCount`。外层 `source` 表示 mock 或 upstream，不保存目标、点名和坐标。
- 通用视图的 `speech` 和 `speech_stream` 可对应不同模型，按各自 `limits.formats` 的同一行选择格式和可指定采样率。`format: null` 代表请求省略格式，空采样率列表代表必须省略采样率。音量、音调和指令限制按支持情况提供。
- `transcription` 列文件格式及大小，`realtime` 列编码、声道、断句、打断和回复转录方向。音色与实时采样率按别名查 `catalog`。

[合成专用视图](../../packages/contracts/speech.ts)的操作仅含 `operation`、`status`、可见时的 `alias` 与 `voices`。状态沿用通用视图，不可调用时音色为空。每个音色按 `voice` 查 `formats`、`languages`、`emotions`、`defaults`、`units`、`exclusive` 和参数范围。按同一行选择 `format`、`sampleRates` 和 `sampleRateRequired`，`source` 数组列出可能来源 `native`（原生）、`wrapped`（加 WAV 头）或 `unwrapped`（提取 PCM）。缺省值 `provider` 由厂商决定。

[对齐视图](../../apps/api/src/modules/models/speech-catalog.ts)复用上述状态和音色控制项，仅列可返回原生标注的音色。音色的 `source` 为 `provider`，`granularities` 为 `["character"]`。格式仅 `wav` 和 `pcm`，均须指定采样率。对齐目标无匹配音色时为 `unsupported`。

十个公共 POST（文本对话、文生图、图生图、目标定位、整段和流式合成、同步转写、长录音提交、实时对话领票和独立识别领票）接受可选请求头 `X-Verify-Capability: 1`。非法或重复返回 `400 INVALID`。[验证视图](../../packages/contracts/operations.ts)按 `operation` 分组，合成按各入口的请求 `format`（省略为 `null`）分列，转写按文件内容的 `format` 分列。

- `verification[]` 含 `operation`、`status` 和 `conditions`。未验证 `unverified` 与过期 `stale` 只列分组条件。通过 `verified` 与失败 `failed` 另有 UTC 完成时间 `checkedAt` 和来源 `source`（隔离模拟 `mock`，配置的上游路径 `upstream`），失败另列网关分类 `code`。
- 带验证头且使用 `language`、`emotion` 或 PCM 的二进制调用只更新 `view=speech` 中对应操作和请求格式组。结论附 `voice`、`sampleRate`、`language`、`emotion` 和 `instructions`，最后一项只标记是否传入自由指令。其他二进制验证仍在原组。
- 同步增强样本只在 `view=transcription` 按实际 MP3、WAV 分组。有效结论附 [applied](conversations.md#数据契约归档时再生成) 中的公开条件，不含热词内容。多个默认项或未匹配精确型号为 `unsupported`。
- 异步转写只在首次提交时绑定验证意图，按实际 `format` 和 `mode`（`basic`、`detailed`）独立分组。增强结论附公开条件。只在最终成功或失败时记录，受理、重放、取消、配置失效和重启不补记。与工作台、同步和旧视图隔离。
- 显式验证对齐请求时，只更新 `view=alignment` 的 `speech_alignment` 组，按请求格式分列，结论附 `voice`、`sampleRate` 与 `granularity`。即使指定语言、情绪或 PCM，也不覆盖二进制样本。
- 有效样本仅记录公开条件。旧验证视图中文本为空对象，沿用 `chat` 普通文本的结果。多模态视图分别按 `chat` 和 `vision` 的 `conditions.format` 分组，省略格式和显式 `text` 共用样本，`json_object`、`json_schema` 各自独立。有结论的图文样本另有 `imageCount`，不记录 Schema 或名称。多模态视图合计最多 16 组，旧验证视图仍最多 11 组。图像为请求数量 `count` 与参考图数量 `referenceCount`，合成除格式外有音色 `voice` 和请求采样率 `sampleRate`（省略为 `null`），实时为 `mode` 和 `voice`。不保留请求正文、媒体、文件名、素材或任务 ID、错误原文、模板、地址、票据和凭据信息。

目录的 `kind` 为 `image`、`text`、`speech`、`realtime` 或 `transcription`。合成模型的 `capabilities` 包含 `maxInputLength`、`streaming`、`formats`、`sampleRates`、`speed` 范围及 `volume`、`pitch`、`instructions` 支持标记。目录项原有的布尔字段 `speed` 仍可用于判断能否调速。

[模型表单](../../apps/api/src/modules/models/model-setup.ts)用 `model` 和 `connection` 一起预览、保存。新建不指定配置 ID。编辑携带 `connection.id` 和 `previous`，后者包含原 `model` 与原 `connection`，不含掩码或密钥。保存时可用 `connection.key` 设置新密钥或用 `connection.clear` 清除。本机 API 不提供这组管理操作。语音模型配置最多保存 64 个音色 ID，目录按已存选择和型号展开系统音色，可超过 64 项。工作台的千问目录还提供与 `voices` 对应的 `voiceLabels`。

[迁移 006](../../apps/api/migrations/006.sql)保留 `models.cfg.primary`、`editPrimary` 和旧数据。`purpose_defaults.purpose` 为仅允许十个专用值的文本主键，`alias` 为指向 `models.alias` 的可空外键，删除置空。无行表示跟随，空值表示停用，有值表示指定。[受理复核](../../apps/api/src/modules/models/purpose-routing.ts)在事务内共享锁定映射表，覆盖首次写入。提交后更新进程内用途版本，切回旧值也不能复用旧快照。

[迁移](../../apps/api/migrations/) 中的 `connections` 在内部保存请求配置和密钥密文，`models` 用 `alias` 标识模型并通过 `cid` 关联配置。图像模型的 `models.cfg.editPrimary` 为可选布尔值，缺省按未指定处理。旧令牌表保留在原库，不参与请求判定。错误对象含 `code`、`message`、`requestId` 和 `retryable`。[OpenAPI 3.1](../../apps/web/public/openapi.json) 覆盖健康检查与 25 个本机 HTTP 操作（22 条 `/v1` 路径），包含[图像和素材](images.md#数据契约归档时再生成)、[文本与语音](conversations.md#数据契约归档时再生成)和[本机 API 用量](billing.md#数据契约归档时再生成)。WebSocket 另见[帧协议](../integration/realtime.md#websocket-帧约定)。

## 修订记录

接入工作流时建立基线。

- 2026-12-19 · AIG-001 提供单文件统一 SDK、按能力自动选模、只读自检和图像恢复示例，补齐公开 HTTP 契约。
- 2026-12-19 · 连接表单默认显示三项，支持单独修改厂商名称。生图可在一个窗口载入旧模板、预览并保存，按模型测连通与真实生图分开操作。
- 2026-12-19 · 移除设置页的价格和预算入口。SDK 和只读自检改用 Token 用量字段。
- 2026-12-19 · 移除独立连接管理，生图、文本和语音直接按模型设置地址与密钥。旧自定义认证缺少占位符时按协议补齐，修改旧共享配置只影响当前模型。
- 2026-12-19 · 工作台、历史和设置按四类能力在左侧导航，用量紧随历史。移除项目接入，本机后端直接调用共享 API，作品与工作台隔离。
- 2026-12-19 · 编辑模型时改址可保留密钥，跨站提示去向。千问语音按型号保留工作空间域名、匹配接口并提供中文音色。

- 2026-12-20 · AIG-002 将图像默认配置分为文生图和图生图，支持从公开网址或粘贴的文档生成可补全的草稿，预览后手动确认保存。
- 2026-12-20 · AIG-003 统一桌面配色和分区导航，类别改在顶栏选择，跨分区保留类别。文本试用与手动切模共用会话保护。
- 2026-12-20 · 外部调用只用默认项，移除 SDK 与下载脚本，改用 HTTP 指南。配置使用分类表格，新增识别模型和合成能力目录，密钥更换会使旧实时票据和会话失效。
- 2026-12-21 · AIG-005 通过显式查询提供八项公共操作、默认配置状态与参数组合限制，原目录保持兼容。
- 2026-12-21 · AIG-006 支持在一次公共调用上显式验证，按操作和格式读取本进程最近结论，配置变更后过期。
- 2026-12-21 · AIG-007 语音识别设置新增配置指引和按模型、格式分列的试转写结论，启用的非默认项也能单独测试。
- 2026-12-21 · AIG-008 新增公共与工作台只读音色目录，分用途提供原始 ID、语言、风格与实际可用参数。
- 2026-12-21 · AIG-009 提供同提交的 Node.js 24 TypeScript SDK，保留独立 HTTP、WebSocket 接入及原计量方式。
- 2026-12-21 · AIG-010 新增多模态目录，按操作列出图文限制和验证样本，保留原有目录响应。
- 2026-12-21 · AIG-011 多模态目录按文本和图文分别列出支持的输出格式，验证按操作和格式独立记录。
- 2026-12-21 · AIG-012 新增对话视图和独立的文本流验证，SDK 支持取消及流内错误。
- 2026-12-21 · AIG-013 对话视图新增工具操作与独立验证，SDK 提供 chatTools。
- 2026-12-21 · 生图模板可分用途声明输出组合，外部可查询条件并单独验证。
- 2026-12-21 · 新增定位目录和独立验证样本，专业检测不可用时拒绝请求。
- 2026-12-21 · AIG-016 新增按音色和操作查询的合成视图，扩展参数样本与原验证组隔离。
- 2026-12-21 · AIG-017 新增同次合成对齐目录与按格式独立验证，SDK 可按音色选取原生字级片段。
- 2026-12-21 · AIG-018 增加文件转写增强目录、独立格式验证和 SDK 入口。
- 2026-12-21 · AIG-019 新增异步转写目录、单任务凭据和按格式、模式分组的独立验证。
- 2026-12-21 · AIG-020 增加分轮对话转录目录、确认目标和按方向独立验证。
- 2026-12-21 · AIG-021 文件与实时识别分开配置默认项。新增独立实时识别目录、票据、工作台目标及分模式验证，支持百炼原生文件预设。
- 2026-12-22 · AIG-022 模型调用错误可按请求 ID 核对失败阶段、上游进度与重试风险。SDK 提供原请求 ID 和可选诊断。
- 2026-12-22 · AIG-023 设置可按用途指定、跟随或停用全局默认模型。直连和 SDK 可查选择原因、组合限制与对应验证。
- 2026-12-22 · AIG-024 工作台可预览发送清单，按用途或指定模型逐项限次测试、停止后续项并核对脱敏结论和调用。
- 2026-12-22 · AIG-025 增加可选项目隔离、独立工作台解锁和项目令牌管理。默认仍共享，旧数据不改属。
- 2026-12-22 · AIG-026 隔离项目可对 17 项分别继承、指定或停用，目录返回选择依据，实际受理与验证按同一选择执行。
- 2026-12-22 · AIG-027 管理员可按项目控制每月受理次数和并发，调用方可区分月限和并发拒绝。
- 2026-12-22 · AIG-028 用量概览支持四种分组和明细回查，公共调用方可用 `usageMetrics()` 核对本空间当月用量和耗时。
- 2026-12-22 · AIG-029 开放按创建空间隔离的文字设计音色接口和 SDK，保留原目录与选模方式。执行锁被占用或失联时给出独立的启动或退出提示。
