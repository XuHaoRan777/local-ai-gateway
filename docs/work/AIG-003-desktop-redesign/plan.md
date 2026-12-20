# 取景桌面前端整体重做 - 执行计划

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
| T01 | 先做共用导航和图像创作样板，跑通选模、调参、提交、预览和异常恢复 | `done` | AC-01～07、12、13、18。已有历史时新开空画布、同标签页刷新与切页恢复、混合参数、参考图切换、多结果与失败态的浏览器断言及同视口对照 |
| T02 | 将任务记录移至「历史 → 图像」，重做图库、详情与大图 | `done` | AC-06～08、12、14、17、18。核对空图库找任务、原地浏览、主动回工作台预览、草稿保留、跨页、删除后空态、失败重试和待核实限制 |
| T03 | 重做文本、语音合成、实时语音与三类历史 | `done` | AC-01、02、06、09、12、13。会话、切页、音频、断开、月份分页与详情的隔离 QA 及截图 |
| T04 | 重做用量、调用日志和四类模型设置，统一表格、表单及弹窗 | `done` | AC-01、02、10～13、15、16。筛选与详情、默认项、试用、草稿、失败与取消路径的隔离 QA 及截图 |
| T05 | 最终代码审查 | `done` | 核对全量机器门及硬线差异，按[审查范围](../../howto/final-review.md#范围)记录结论 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 | passed | `python scripts/gate.py types build` 后以隔离样本拦截全部请求，Chrome 对照组合稿 | `.local/reports/sample-1440.png`、`sample-1061.png` | 首轮样板。根路径图像工作台有 3:2、1K 作品，另一份草稿、0/4 参考图。1440×900 画布 944×629，1061×720 两栏完整，后续行为与最终截图随 QA 复核 |
| T01、T02 | failed | `python scripts/gate.py qa` | `7ff2d6baf593fb33` | 空实例与接口通过。数量文字上覆盖实际单选输入，定位改为按可访问名称选择 radio。QA 容器和卷已清理，随下轮重跑 |
| T01 | failed | `python scripts/gate.py qa` | `16c04bb2219529e3` | 长目录、组字、等待、提交、运行、部分结果通过。粘贴模拟未携带文件，隔离对照确认通用 Event 缺 clipboardData，改为 ClipboardEvent。测试栈已清理 |
| T01、T02 | failed | `python scripts/gate.py types lint build qa` | `519159f3313cf2a7` | 前三门和隔离目录、粘贴、替换、无作品、旧任务恢复通过，嵌套详情 Esc 同时关闭任务记录，修复取消事件冒泡。测试栈已清理 |
| T01～T04 | passed | `python scripts/gate.py qa` | `30c06250efcb28f8` | 隔离 Chrome、模拟厂商、接口与客户端通过。覆盖长目录、参考图、无作品任务、模板、取消、令牌与来源隔离。已移除该栈的容器、卷、网络和镜像。后续复核补上翻图退出焦点、下拉键盘与音轨释放断言 |
| T01～T04 | passed | Chrome 渲染及 `shoot.mjs --stitch` | `.local/reports/` 下的 `comparison/stitch.png`、`images/stitch.png`、`studio/stitch.png`、`usage/stitch.png`、`settings/stitch.png`、`dialogs/stitch.png` | 根路径 `/`，1440×900 和 1280×720。对照组合稿、图像历史与大图入口、多轮文本、合成回放、实时发言、用量与日志、表格和弹窗。四区沿用同一导航及选中样式，弹窗前后景区分清楚 |
| T01 | failed | `python scripts/gate.py` | `03ca11c07522e032` | 工作流、类型、静态检查、单测与构建通过。长目录切模后检查下拉早于尺寸回调，改为选项变化在布局阶段重测，QA 等待选择框。隔离栈已清理 |
| T01 | failed | `python scripts/gate.py types lint unit build qa` | `3207c423cdf8de0f` | 前四门通过。Chrome 以 Ctrl + End 到最后一行后仍余 3～4 px 行距，已实测两种高度并排除末行留白的误提示。测试栈已清理 |
| T01～T04 | passed | 独立 Subagent 看图，Chrome 实测补正 | `.local/reports/sample-1061.png` | 保留右侧完整单图、图下工具和左栏纯文字参数。1061×720 的长提示词起初看不出下方仍有文字，已增加随滚动和尺寸变化的提示。核对 Ctrl + Home 提示，Ctrl + End 消失，创建按钮仍完整 |
| T01～T04 | passed | `python scripts/gate.py types lint unit build qa` | `4ec6c188492f54d0` | 40 项键盘选至末项，标签换行无裁切，目录断线可恢复。跨作品翻图后焦点回到放大入口，麦克风在结束发言、离页和隐藏后均为 ended。隔离栈已清理。追加复现生成过程中按方向键导致页码异常，随终版复验 |
| T01、T02 | passed | Chrome 本地构建拦截任务、素材请求 | `.local/reports/recovery/stitch.png` | 根路径 `/` 的空实例、单图缺失、部分结果和无作品待核实。百条以外的 ID 在 503 时保留且提示断线，200 后只显示所选作品，404 后清空。素材首次 404 时重新加载，解码宽度 1536，当前任务未换 |
| T01～T04 | passed | Chrome 本地构建按 `visual-check.md` 第三、四节采集和断言 | `.local/reports/` 下 `studio-ready.json`、`gallery-ready.json`、`task-browser.json`、`image-info.json`、`modality-*.json`、`small-*.json`、`history-call.json`、`usage-*.json` 和 `settings-*.json` | 根路径 `/`，15 种状态跨 24 种视口，共 170 次。主桌面、980 和 1060、850、740、720、620、560、355 断点及相邻宽度按影响检查。无页面横滚和意外隐藏。复核保留图库与记录摘要单行省略、对话框覆盖背景列表的提示。浏览器使用隔离数据拦截，拼图仅离线对照 |
| T01、T02 | passed | Chrome 重放生成中任务，方向键及任务刷新 | `tests/e2e/image-studio.ts` 中的 `pendingDetails` | 原先空结果按方向键会使两图到达后显示 NaN。现在从 1 / 2 翻至 2 / 2，移除所选图后打开剩余图片，期间无新生图。详见[踩坑记录](../../pitfalls.md) |
| T01～T05 | passed | `python scripts/gate.py types lint unit build qa workflow` 和 `python scripts/gate.py --status` | `5e0bdca9f7abbb06`，`.git/workflow/*.log` | 六门齐全。workflow 187 项、types、lint、unit 61 项、build 与 qa。隔离 Chrome、模拟麦克风、WebSocket、接口集成及全部 12 个 HTTP 契约通过。测试专用库随卷清理，容器、网络、镜像已移除。未调用真实厂商 |
| T01、T02 | passed | 同次 qa，AC-01～08、12～14、17、18 | `tests/e2e/empty.ts`、`image-studio.ts`、`browser.ts`、`.local/reports/desktop-widths/stitch.png`、`image-long-picker.png` | 无默认与直达设置、不同模板、业务原值、手选保留、上传与优化撤销、等待与失败、重试与不重试、多图和跨页翻图、取消删除、空画布与同标签恢复。三档桌面左右分栏，窄窗抽屉与逐层 Esc 可用 |
| T03、T04 | passed | 同次 qa，AC-01、02、06、09～13、15、16 | `tests/e2e/workbench.ts`、`settings-checks.ts`、`billing-ui.ts`、`tests/integration/` | 对话与复制、合成与下载、离页释放、历史分页和状态更新。按月、厂商、模型、状态、ID 检索，零值与缺报、来源隔离、跨源拒绝。表格默认置顶、启停与编辑、跨站密钥提示、复制及预览失效、导入与重生成。读取失败或关闭未追发助手，取消测试及删除、试用未发出写请求 |
| T01～T04 | passed | `python C:/Users/29019/.agents/skills/oil-ui-pro/scripts/check_design_md.py docs/DESIGN.md` | [设计规范](../../DESIGN.md) | 路径、变量、来源标记与篇幅通过 |
| T05 | failed | `git diff 7d7af2e..8c58f55` | 独立 Subagent，A 硬线和失败路径 | AC-09、11。工作台手选 B 等待回复时，从设置再次试用 A 会跳过切换保护。主会话用拦截请求复现 B 回复标为 A，下一请求误带三条消息。其余用量、来源、密钥、取消、图像失败与音轨释放未见阻断。该版仅打包，未重建运行容器 |
| T03、T04 | failed | `python scripts/gate.py types lint unit build qa` | `2f814e05288436e1` | 延迟响应、取消、确认与下一次请求体回归通过，测试栈已清理。types 报空数组断言将对话框消息收窄成 never，改为断言次数，另补目录默认项变化场景 |
| T03、T04 | passed | Chrome 本地构建拦截两模型对话 | `.local/reports/text-trial-pending.png` | 根路径 `/`，1061×720。等待 B 时试用 A 出现未切换提示，回复仍署名 B，取消后 B 的两条消息保留。确认切到 A 后提交，A 仅收到一条新消息。首轮用默认项后，模拟另一页更改默认项，第二轮仍到原模型 |
| T03～T05 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/gate.py workflow` 及 `python scripts/gate.py --status` | `6870d6ce4771a4fb`，`.git/workflow/*.log` | 终版六门齐全，workflow 187 项、unit 61 项。Chrome 在 `checkTextTrial` 核对等待、取消、确认、后续请求内容和目录默认模型变化，未跨模型发送上一会话，前述其余回归同次通过。隔离测试容器、卷、网络和镜像已清理 |
| T01～T04 | passed | 在 `deploy/` 执行 [本机重部署](../../../deploy/deploy.md#本机重部署) 的配置校验、打包、重建、检查及清理 | `codexu-ai-gateway:latest`，镜像 `bc465671beac` | 部署代码 `210db44`，和终版 QA 镜像一致。重建前只确认无活动调用，保留配置、数据库和卷。仅原回环端口 8787，容器 healthy，`/health` 返回 `{"ok":true}`。无容器引用的原镜像 `1eab6a38f778` 和未运行的中间版本 `a2c2c4f8d08c` 已删除，复查只留 latest |
| 人工验收 | passed | 方式 A，2026-12-20 用户整体验收 | [交接](#交接) | 用户原话「AIG-003 整体验收通过，归档并推送。」业务自动化验证使用隔离栈和模拟厂商，未测试真实厂商和实体麦克风 |
| T05 | passed | `git diff 8c58f55..210db44` | 独立 Subagent 限定补审 | 已解除 AC-09、11 阻断。核对试用与手选共用保护、回复署名、取消与确认、后续请求体及默认项变更。结合首审覆盖用量页硬线与失败路径，未见新增阻断，未改统计、凭据处理或后端。已核对六门证据，审查者未另跑门 |

## 交接

- 和讨论时不一样的：按批准范围交付。预览顶部补任务张数，长提示词有下文提示。文本试用沿用手动切模保护，正在对话的模型不随默认项变化。
- 需要你测的：图像首屏与纯文字参数手感、工作台和历史的分工，以及其余页面的视觉一致性。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

### 归档对账

- 2026-12-20，用户确认整个单元通过。代码提交 `8c58f55` 与 `210db44` 均在交接 `1bc85e8` 前完成，交接后无回修或延后项。终版指纹 `6870d6ce4771a4fb` 六门有效，独立审查与补审已覆盖用量页硬线和失败路径。
- 已同步[工作台导航](../../specs/gateway.md#工作台导航)与[创作及图库](../../specs/images.md#创作与图库)，更新[工作台使用说明](../../../README.md#工作台)。保留[设计规范](../../DESIGN.md)。产品基线和调用历史的现有引用仍适用，迁移记录保留当时的界面说明。[四类模型表格等独立修正](../../testlog.md)仍按原队列处理，不计入本次交付。
- 无下游活动单元。单元没有 evidence 目录，QA 容器已退出且 18787、19090 无监听。归档只修改文档，本机 8787 保留已验收的运行版本。

### 已采纳的两处行为

- AC-17 将任务记录移至「历史 → 图像」。图库按结果展示，任务记录按任务展示。用仅有失败和待核实任务的数据验证入口可达，区分普通浏览与「在工作台打开」，核对后者仅切换预览并保留草稿。
- AC-18 去掉无选择时自动回落到首条记录的行为。用同一批已有任务分别验证新开、原标签页刷新、切页返回和当前作品删除。恢复时按任务 ID 定位，避免较早任务尚未加载时闪现其他作品。

独立只读复核另核对了分区落点、单值与缺项、已存配置和文档草稿换站两种行为，已分别纳入 AC-13、04～05、15～16。

### 试用入口与当前对话

AC-09、11 沿用工作台手动切换文本模型的等待与确认保护。试用同一模型不清空会话，等待另一模型的回复时保留原会话并提示，已有消息时切换需确认。首条文本请求选定本次对话所用的模型，防止刷新目录把进行中的对话带给另一默认模型。只在页面内保存，刷新页面仍清空对话。试用入口的说明随本单工作台导航同步，服务端模型选择、权限和留存规则不变。

### 选定的方向与边界

- 2026-12-20，第一轮 01 确定左侧创作，第二轮 02 确定曜黑青，第三轮确定纯文字参数。以组合稿为准，早期白底、第二轮 02 的参数下拉和第三款的比例图形不沿用。选定的是风格、布局和交互。间距与尺寸可随实际内容调整。
- 组合小样 `.visual/web/round-03/index.html`，首屏 `.visual/web/shots/round-03/mock.png`，差异 `.visual/web/shots/round-03/models/stitch.png`，原界面 `.visual/web/baseline/current.png`。开工先查工作树与文件可读性，忽略目录不随工作树复制。小样只有选模和调参可交互，业务以现行规格与本单为准。
- 主视口 1440×900，参考比例为导航宽 82、顶栏高 66、创作栏宽 350，右侧为大图。画布 `#090A0B`、导航 `#101112`、创作区 `#151718`、输入底 `#222527`、主文字 `#F1F4F4`、强调 `#65ECCB`。原分散色值不作为约束。保留光圈、取景、线性图标，提示词优先、主操作靠下，参数组变化不挪动模型入口。右侧状态与工具针对当前任务，左侧展示下一次创作草稿。
- 依照 `F:/project/workflow/tool/visual.md` 的「开单与取证」、步骤二和三。使用 `oil-ui-pro` 的工作区、`rollout.md`、`design-spec.md` 与 `task-review.md`。先做 T01 并在真实界面检查，再按样板分批覆盖。现无独立设计规范，样板完成后在 `docs/DESIGN.md` 记录用户确认与实现推断、变量来源和样板路径。用 `python C:/Users/29019/.agents/skills/oil-ui-pro/scripts/check_design_md.py docs/DESIGN.md` 核对。
- 写入限 `apps/web/src/` 中相关页面、导航、组件、样式与界面状态，配套 `tests/e2e/`、必要的 `tests/unit/` 及本单、设计规范和相关文档。按实际改动更新[浏览器验证说明](../../howto/verification.md#隔离-qa)。不改 API、共享契约或统计与密钥处理逻辑。`apps/web/src/features/billing/*`、`apps/web/src/features/settings/SettingsDialog.tsx` 和 `useSettingsForm.ts` 是硬线，涉及时仅限界面，差异标明硬线并独立审查。保留 [testlog](../../testlog.md) 中四类表格与默认置顶，未同步修正不在本单收尾。

### 样板实施对照

沿用下表的页面地图和任务表进度。桌面创作以 1440×900 为主，锁定取景光圈、已有业务与数据边界。左边准备下次任务，右边只操作当前任务，创建按钮常驻底部，次操作用线性图标与文字。首屏直接显示，忙碌用状态文字与旋转图标，减少动态时停转。

| 组合稿 | 项目基础 | 实施 |
| --- | --- | --- |
| 曜黑青、字阶、间距、圆角 | base.css、Segoe UI 和微软雅黑、Lucide | 用现成的，更新角色变量，正文常规，标题与选中项加粗 |
| 窄栏与横排类别 | Navigation、原生 dialog | 现成的加一个变体，分区和类别分开，窄窗抽屉只收分区 |
| 提示词、上传、模型、主按钮 | ImageEditor、原生表单 | 现成的加一个变体，保留快捷键与文件操作 |
| 纯文字参数 | 目录与草稿 | 新建组件，用原生单选、下拉与固定值逐行适配 |
| 状态、等比预览、下方工具 | Canvas、ImageViewer、ImageDetails | 现成的加一个变体，用任务快照显示参数，操作移到图下 |
| 历史、筛选、表格、对话框、通知 | Gallery、JobHistory、RecordDetails、Modal、各页现有控件 | 用现成的，沿用筛选和排序，记录入口移到图像历史 |

### 页面与复验重点

| 页面 | 入口、去向与样板 | 必测状态 |
| --- | --- | --- |
| 工作台 → 图像 | 首片，空配置到图像设置 | 提示词、首末参考图、手选与默认、缺默认、参数重排、组字、运行、多图、部分结果与失败 |
| 历史 → 图像 | 图库到作品详情与大图，空态可去创作 | 筛选、跨任务翻图、翻页失败、逐层关闭、任务状态与草稿隔离 |
| 工作台 → 文本、语音合成、实时语音 | 延续外壳，保留各自对话、试听和通话控件 | 复制、音色、合成下载、开始与结束发言、离页断开，展开窄窗导航不应提前断开 |
| 历史 → 文本、语音合成、实时语音 | 以文本历史为列表和详情样板 | 空月、读取失败重试、状态更新、未上报、关闭回原位 |
| 用量 → 用量概览、调用日志 | 分组进入日志，再开详情 | 全局范围、零值和缺失、筛选、分页、查询 ID |
| 设置 → 图像、文本、语音合成、实时语音 | 图像作复杂表单样板，文本作通用表单样板，试用回同类工作台 | 无模型、启停、两类默认、导入、文档草稿补全、换站提示、预览失效、取消与错误 |

### 基线与检查方法

- 基线 `77f4053`。`App.tsx:27–77`、`layouts/Navigation.tsx:24–147` 的旧分组折叠与 `features/images/ImageEditor.tsx:24–204` 的顺序、控件将改变。升级 `tests/e2e/navigation.ts`、`empty.ts:11–63`、`browser.ts:61–164,281–314`、`workbench.ts` 的相关定位和布局断言，保留行为、可见性、键盘、焦点和防溢出检查，既有窄屏回归不删。
- `oil-ux` 走查使用本地构建和 `.visual/web/sample.mjs`，所有请求被拦截，7 条任务只产出 5 张图库作品。见 `features/images/Gallery.tsx:68–75`、`Canvas.tsx:77–129`、`JobHistory.tsx:36–78`、`hooks/useWorkspace.ts:33–41`。旧版无会话选择会回落第一条，刷新能恢复选择。设置测试生图的结果去向提示也须与批准的路径一致。
- 按 `packages/contracts/index.ts:143–161` 读取目录，核对 `apps/web/src/features/images/useImageEditor.ts:46–119` 的草稿、默认与重试。覆盖 OpenAI 画质、Gemini 比例、Seedream、Qwen Image、脱敏旧模板、40 个长选项与 1～8 张。旧模板 `9:16 4K`、`2k` 仍由网关映射，见 `tests/unit/image-config.test.ts:169–198`。核对真正发送的参数，预览比例不能反推请求。
- 同状态比对用一张 3:2、1K 的已完成结果、0/4 参考图和另一份编辑中草稿。用隔离样本复现，演示插画仅作构图参照。主视口加 1280×720、1061×720、980×720，受影响断点检查前后各 1px 和断点本身。按 `F:/project/workflow/tool/visual-check.md` 第三、四节先采集再操作，查长文字、滚动、遮挡、选中态、Esc 和焦点。每批 3～5 个页面与样板拼图复核，代表画面做一次独立视觉评审，记录路由、状态、结果及截图路径。
- 开工核对[开发环境](../../context/dev-environment.md#起停与归属)。浏览器和模拟厂商走 `python scripts/gate.py qa`，截图留 `.local/reports/`。交接前以 `python scripts/gate.py` 及 `python scripts/gate.py --status` 核对完整证据。实际运行变更通过验证后，按[本机重部署](../../../deploy/deploy.md#本机重部署)执行常设授权，再按方式 A 交接。开单不动运行实例。
