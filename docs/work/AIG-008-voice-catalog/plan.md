# 按用途和参数筛选音色并用自选文本试听 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`verified`
- 归档状态：`archived`
- 当前任务：无
- 阻塞：无
- 下一步：无，已归档。

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 按模型和用途提供只读音色目录 | `done` | AC-01 至 03、08 至 17。逐项核对公开范围、ID、同名、地区、自定义项、元数据来源、缺信息回退和各类访问拒绝。 |
| T02 | 筛选适用音色并保留有效选择 | `done` | AC-01 至 04、06、07。实际桌面检查组合筛选、无结果、刷新、切模、同名区分和会话保护，记录路由和截图。 |
| T03 | 用选定音色及文本试听 | `done` | AC-04 至 08、10 至 18。覆盖跨页改址后拒发、输入校验、不可用组合、真实页面播放和停止、下载重读、失败重试、请求归属及用量，确认不误触发实时连接。 |
| T04 | 从公共示例独立查询并使用音色 | `done` | AC-01 至 03、06 至 09。核对 OpenAPI、类型与指南示例，回归旧目录、整段及流式合成、实时选音，注明真实复验条件及用量。 |
| T05 | 最终代码审查 | `done` | 复核最终差异，按[审查范围](../../howto/final-review.md)对硬线及其调用链做独立审查，未命中时记录免审依据。 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01–T04 | failed | `python scripts/gate.py types lint`、`python scripts/gate.py types lint unit build` | `14be98b17073325c`、`430c0cc3488becc9` | 首轮发现名称表缺索引类型，补显式类型后 types、lint、build 通过。第二轮独立打包单测发现仅作类型用的导入进入依赖表，已改为 import type，最终全量结果见下。 |
| T01、T04 | passed | `git log`、`git hook run commit-msg`、`python scripts/validate_docs.py --env-keys`、`--impact AIG-008`、`--downstream AIG-008` | AIG-004 至 007 | 主目录初始干净，依赖路径齐，钩子和文档校验通过，0 缺键。AIG-007 尚未 Promote，无回修或待同步修正冲突，无下游。两单共享连接与模型和数据契约两节，分别按确认范围同步。 |
| T01–T04 | failed | `python scripts/gate.py` | `25167d3e2250fdfd` | workflow 187 项、types、lint、unit 76 项、build 通过。隔离 QA 首轮播放了 1 秒样本，停止控件先于 Chrome 操作消失。固定控件位置，暂停后提供本地重播，放慢夹具播放以验证切换时的清理。测试栈 428bb1ac5399 由脚本清理。 |
| T01–T04 | passed | `python scripts/gate.py types lint unit build` | `99ed338f3911785f` | 四门通过，76 项单测含兼容现行型号和空格 ID、地区过滤、同名及同 ID 分用途、仅模型依据的未知条目、缺省与显式禁传指令。OpenAPI 逐项覆盖 15 个 HTTP 路径。未启用本机服务时 AC-15 的公共及工作台目录、合成、领票均经 [AccessGuard 测试](../../../tests/unit/openapi.test.ts)验证为 403。 |
| T02、T03 | failed | `python scripts/gate.py qa` | `99ed338f3911785f` | 组合筛选与播放、换音、拒发和改址重排均已运行，最后构造缺标识场景时 Playwright route.fetch 未拿到工作台目录。改用带工作台请求头并核对成功响应的既有隔离测试助手。e844a3161f6a 测试栈已清理。 |
| T05 | failed | `8e9c4ba..4b29c99` | 独立 Subagent 初审 | 发现焦点刷新时改址并重排、两次查询间替换、旧播放器清理、普通成品保留和头后超时分类问题。修复并加回归后补审。 |
| T01–T04 | passed | `python scripts/gate.py workflow`、`python scripts/gate.py types lint unit build qa` 中前四门 | `394f701` / `9401029017e0abb3` | workflow 187 项、types、lint、unit 76 项、build 均通过。 |
| T02、T03 | passed | [Chrome 桌面回归](../../../tests/e2e/voices.ts)及实际渲染检查 | `/` 下语音合成和实时语音，截图在本机 `.local/reports/` | `voice-preview.png` 1440×900，普通话、沉稳、WAV 命中 2/48，沧明子原 ID 为 Eldric Sage，可见费用、发送对象和本地重播。`omni-voice.png` 1280×720，治愈命中 2/56，予安提示无法文本试听。`speech.png` 同尺寸缺资料时仍可正常合成。验证空集恢复、停止、重播、切音清理、失败保留、取消、跨页换站 409、焦点刷新后重排需确认、缺标识禁发和前单试转写。 |
| T01–T04 | passed | `python scripts/gate.py types lint unit build qa`、`python scripts/gate.py --status` | `9401029017e0abb3`，[接口回归](../../../tests/integration/voices.ts)、[公共指南回归](../../../tests/integration/public-api.ts) | QA 311.9 秒，六门全绿。隔离栈 fcc0cf8514c0 的容器、写入的测试卷、网络和镜像标签已清理。15 个 HTTP 入口与 OpenAPI 一致，按指南选择普通话音色并合成。整段、流式、实时三协议、前单转写和验证状态回归通过。 |
| T01、T03 | passed | [目录和试听访问矩阵](../../../tests/integration/voices.ts) | AC-07、08、10 至 18 | 目录保持顺序、范围及隐私。Authorization、Host、跨源含同机异端口、Fetch Metadata、工作台缺头或错值返回 403。重复、伪造、错配、替换地址或上游、同名重建后的旧标识返回 409。无效输入、参数和跨用拒绝，核对模拟请求、计量、验证状态未变。上游拒绝、首部及正文超时、异常音频均仅提交一次。首次下载失败后匿名重读，1 次合成、2 次下载、工作台 1 次计量 9 Token，公共用量和验证状态不变。 |
| T03、T04 | passed | [本机重部署](../../../deploy/deploy.md#本机重部署) | `9320d50dde4e` → `7b9818d83a14` | config 校验通过。`package.ps1 gateway` 构建后两次替换包报文件占用，复用 latest 执行 `-SkipBuild`，在替换前等待 6 秒成功，导出 1132 MB。活动数 0 时仅重建 gateway，127.0.0.1:8787 映射不变，容器与 latest 一致、healthy、/health 返回 ok。已删除无引用旧镜像，复查仅留当前版本。 |
| T03 | passed | 真实工作台目录和一次带目标标识的整段合成 | HTTP 200，audio/wav，176684 字节 | 许南川，非敏感短句，24 kHz 单声道 16 位，3.68 秒，内存读取完整 PCM 帧。未保存音频或试听标识，听感待人工核对，未建实时会话。 |
| 人工 | passed | 2026-12-21 用户确认 AIG-008 | [交接](#交接) | 用户原话「两单都通过」，同场确认 AIG-007 和 AIG-008。 |
| T05 | passed | `4b29c99..6f48c22` | 独立 Subagent 补审 | 复核目标读取顺序、目标变化和重新确认、播放器清理与成品保留、音频响应头后超时及相应回归，初审问题已修复。 |
| T05 | passed | `6f48c22..394f701` | 独立 Subagent 增量补审 | 缺标识夹具先通过隔离助手获取成功响应，保留提示、禁用和无新增提交断言，未发现新增问题。 |

## 交接

- 和讨论时不一样的：无。
- 需要你测的：在「工作台 → 语音合成 / 实时语音」看筛选和切换是否顺手。用非敏感短句试听，核对音色、停止和本地重播。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-21 归档复核。与 AIG-007 共享的连接与模型、数据契约已合并复核。保留普通合成及试转写的独立请求语义。无活动下游。规划 15 的音频扩展及 30、31 的设计与克隆仍待评审。交接后无回修或延后项。最终代码指纹 `9401029017e0abb3` 六门通过。
- 2026-12-21 对照百炼 [Audio TTS](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list)、[非实时 Qwen3 TTS](https://help.aliyun.com/zh/model-studio/qwen-tts-voice-list) 和 [Omni](https://help.aliyun.com/zh/model-studio/omni-voice-list)。先取协议、精确型号、地区和已存音色清单，再查系统音色资料。3.0 Flash 的三个精品英文音色禁用指令，合成和流式均按所选音色预检。3.1 Plus 只核实了逐项指令能力，不把模型语种和试听文案当音色标签。自定义、未知型号等无依据时保留原 ID、空标签和模型限制。
- 工作台复用原类别、选模、参数和朗读文本。试听只发整段请求，服务端在同一配置锁内按别名签发和校验前单的目标标识，计量前复核配置与密钥快照。过滤失配须重新选音，试听失效不降级为普通请求。

- [规划 05](../../context/multimodal.md#第一阶段--已接入能力与公共契约)对应 AUD-01。按[现有目录](../../../packages/contracts/catalog.ts)和[操作限制](../../../packages/contracts/operations.ts)求有效范围。对照[音色清单](../../../packages/contracts/qwen-voices.ts)与厂商公开依据，保留缺失信息。复用[工作台选音](../../../apps/web/src/features/modalities/Studio.tsx)和[合成](../../../apps/web/src/features/modalities/Synthesizer.tsx)，用[接口回归](../../../tests/integration/modalities.ts)和[桌面回归](../../../tests/e2e/workbench.ts)取证。
- 开单独立复核发现，同一 ID 可能同时存在于合成与实时清单，分别按目标清单校验。只按别名发送可能遇到跨页换站，复用 AIG-007 的工作台目标校验。开工核对前单提交与未 Promote 的语音、设置和契约变化。按[同场验收](../../howto/relay.md#同场验收)接手两单回修和验收，分别交接、分别确认，合并复核共享小节。未确认的单元保留活动状态。
- 千问有下载地址时按一次合成提交、一次匿名下载和最多一次下载重读预留 3 次外呼，复核[传输逻辑](../../../apps/api/src/common/http.ts)后按实际请求扣减。用量记录仍按一次合成核对。
- 开工时复核上游路径、主目录、钩子和环境。按[本机回归与复验](../../howto/verification.md)和[项目协议](../../../AGENTS.md)第 10、14 节完成机器门、真实渲染取证及影响运行时的本机重部署。业务回归使用隔离 QA，写库注明清理。人工项登记 Backlog，确认整单后归档。
- 2026-12-21 本机只读目录核实有 1 个启用合成模型、4 个音色，含许南川。隔离 QA 通过和重部署后，用非敏感短句经工作台做了 1 次真实整段试听，批前已用 0、剩余 50，预留 3 次（提交、匿名下载和可能的下载重读），不重发合成、不领票或建连，不涉及个人素材。
- 2026-12-21 第 1 批成功。网关回包未区分匿名下载是否重读，按本批上限保守计 3 次，累计占用 3 次，剩余 47 次。仅在有适用的已配置厂商和非敏感样本时按需复验，沿用正常按量计费。每批外呼前核对历史，预留全部请求含失败、重试和下载，结束时更新累计用量、余量和结果。换会话或回修不重置。缺条件则记录真实复验缺口，不开通新服务。
