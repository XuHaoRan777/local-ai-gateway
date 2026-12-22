# 移除项目隔离，统一为本机共享直连 - 执行计划

> 规格：[`./spec.md`](./spec.md)

## 当前状态

- 工作单元状态：`blocked`
- 归档状态：`active`
- 当前任务：无
- 阻塞：待用户人工验收
- 下一步：用户分别确认 AIG-030 与 AIG-031，按确认范围同步规格、归档并推送

## 任务表

| ID | 任务 | 状态 | 交付的 AC 与证据 |
| --- | --- | --- | --- |
| T01 | 收回到本机直连，删除工作台配对、项目管理、容器命令和专属权限链路 | `done` | AC-01、02、06 至 08。路由、启动、拒绝路径、工作台渲染与部署入口 |
| T02 | 统一选模、资源归属和实时连接，移除项目额度与项目用量 | `done` | AC-02 至 04、09 至 13。模拟上游核对调用、失败零外发、幂等、报告、票据、音色与图像边界 |
| T03 | 精简 SDK、契约和使用说明，核对交付与运行效果 | `done` | AC-01 至 13。直连与 SDK 对照、页面渲染、文档、完整机器门及本机部署复验 |
| T04 | 最终代码审查 | `done` | AC-01 至 13。独立复核启动、鉴权、模型、计量、配置和实时通道等硬线差异与测试 |

## 证据

| 任务 | status | command | artifact | 备注 |
| --- | --- | --- | --- | --- |
| T01 至 T03 | failed | `python scripts/gate.py types lint unit` | `.git/workflow/types.log` | 能力测试还在读取响应中已删除的 space。改为在隔离库核对工作台归属，并断言不再向客户端返回该字段 |
| T01 至 T03 | passed | `python scripts/gate.py types lint` | `3f7c644036bf0663` | 修订测试后类型和 lint 通过，后续以最终指纹为准 |
| T01 至 T03 | failed | `python scripts/gate.py` | `3f7c644036bf0663` | 工作流 187 项、类型、lint、单测 147 项和构建通过。隔离 QA 至 Chrome 日志详情仍断言显示旧的“共享”字段，改为在用量页检查项目筛选、分组和旧状态消失，在详情检查无项目字段并保留耗时与诊断 |
| T01 至 T03 | passed | `python scripts/validate_docs.py --sync-backlog` | `tests/integration/shared-access.ts` | 删除配对、项目、限额及相关展示字段，保留两入口、一次性票据、全局用途与连接资源上限。旧迁移和配置未动。重跑隔离 QA，最终结论另记 |
| T01 至 T03 | failed | `python scripts/gate.py types lint unit build qa` | `eadd7647e4de5ec8` | 类型、lint、单测、构建和原有集成及 Chrome 回归通过。共享直连用例只等了一个合法任务，另一个任务的正常外发落进越权检查窗口。改为先核对两任务都成功且只发两次。共享访问用例独立于空库回归，先行运行后由 QA 清理隔离栈并在同一槽位重建 |
| T01 | passed | `python scripts/gate.py types lint unit build qa` 共享访问段 | `tests/integration/shared-access.ts` | AC-01、02、06 至 09。旧隔离设置与零限额仍在库时重启，旧管理路径不可用，伪造头不能扩大权限。模拟关闭本机部署，业务、领票和握手拒绝，健康仍通。误带认证和会话、误贴旧凭据与实时票据均无外发、无写入、无回显。拒绝不消费合法票据，普通摘要放行 |
| T02 | passed | `python scripts/gate.py types lint unit build qa` 共享访问段 | `tests/integration/{shared-access,usage-metrics,design-spaces}.ts` | AC-03、04、09 至 13。两入口同键各一张图，同 ID 设计音色分别命中各自记录。两类旧归属与旧拦截均排除，26 条可见记录分页 25+1，历史只见工作台 13 条。五路传输满后取消排队请求，六次结算五次外发，BUSY 无新增记录。音色断连和重启恢复通过 |
| T01 至 T03 | passed | `python scripts/gate.py workflow`、`python scripts/gate.py types lint unit build`、`python scripts/gate.py qa`、`python scripts/gate.py --status` | `88f25a5`、`f88bc392025c9295` | AC-01 至 13。工作流 187 项、类型、lint、单测 147 项、构建和 QA 的 82 组检查均通过。使用模拟厂商，对真实厂商外呼 0 次。本轮两段均清理隔离容器、网络和卷，移除测试镜像标签 |
| T01、T02 | passed | `python scripts/gate.py qa` | `tests/integration/{routes,shared-access,verification,public-api}.ts` | 跨源、跨站、错误 Host、缺工作台来源或管理头、重复认证与表单前后字段均拒绝。两端有效裸票据和完整子协议误贴，含紧邻十六进制字符的正文、表单、查询与幂等键均拒绝，无外发、无记录、原票仍可用。同前缀不同摘要放行。旧票、重放、空闲超时和在途配置变化按预期失败。默认切回和工作台目标恢复返回 CONFIG_CHANGED 并以 1011 关闭，不新增连接或计量 |
| T02、T03 | passed | `python scripts/gate.py qa` | `tests/integration/{purposes,capability-tests,sdk,public-api}.ts` | 两端按全局用途和显式模型规则解析，未配、停用、失效及变更后切回均不自动回退。工作台能力测试、公共验证样本互不覆盖。独立 Node 24 直连与 SDK 比对五类调用、OpenAPI、诊断、幂等和计量，整段音频及模拟麦克风打断后继续可用 |
| T01、T03 | passed | `python scripts/gate.py qa` 中 Chrome 渲染与草稿持久化检查 | `.local/reports/settings-text-table.png`、`settings-purposes.png`、`billing-overview.png`、`billing-detail.png` | 直接打开工作台，五类设置和能力测试可见，无配对、项目按钮或访问探测。用量保留用途、厂商、模型、状态、耗时和诊断。疑似票据不覆盖安全草稿，移除后恢复自动保存 |
| T03 | passed | `deploy/package.ps1 gateway`、Compose 重建 gateway、健康检查和四个公开目录 | `d93e0f415887`、`deploy/codexu-ai-gateway.tar` | 两次确认在途数为零后重建。沿用原配置和卷，只绑定 `127.0.0.1:8787`。容器与 QA、latest 镜像一致且 healthy，只含 main.mjs 入口。`/health` 返回 `{"ok":true}`。清理无引用旧镜像 `ae7b43ccb108` 前后四个目录均为 200，模型 4 项、用途 11 项、合成操作 1 项、音色 60 项，无 projectMode，仅留 latest |
| T01 至 T03 | blocked | A 人工验收 | [交接](#交接) | AC-01 至 05。常用应用直连与工作台使用体验由用户确认。按同场验收分别记两单结论 |
| T04 | failed | `a0ed25e` | `e4ed87e..a0ed25e` | 独立 Subagent 审查启动、鉴权、实时、选模、并发、计量、两端归属和失败测试。AC-08 缺少误贴实时票据的拦截，其余未见阻断。将签发和消费共用的摘要表用于识别有效票据，完整子协议另由共享契约识别，补测两入口拒绝、无泄漏和原票可用 |
| T04 | failed | `005209c` | `a0ed25e..005209c` | 独立 Subagent 复核普通票据与原有八组共享访问用例。紧邻十六进制字符的裸票据会漏检，浏览器还可能在提交前保存。服务端改为短前缀定位并核对完整摘要，图像草稿遇同形字符串暂停自动保存，补充相邻字符、相同前缀不同内容和 Chrome 草稿回归 |
| T04 | passed | `88f25a5` | `005209c..88f25a5` | 独立 Subagent 定向补审通过。服务端核对相邻字符中票据的完整摘要，浏览器保留上次安全草稿，未发现新增阻断。主会话对同一代码指纹补齐上述 QA 运行证据 |

## 交接

- 和讨论时不一样的：浏览器无法判断裸票据是否有效。图像草稿含连续 64 个小写十六进制字符时暂停自动保存，保留上一次安全内容。普通摘要仍能提交。
- 需要你测的：打开工作台确认无需解锁，检查全局用途默认项和用量页。常用应用去掉旧认证头，使用本机地址直连，核对默认模型和调用记录。

## 回修

| 日期 | 用户原话 | 状态 | 改动或去向 | 提交 |
| --- | --- | --- | --- | --- |

## 决策与偏差

- 2026-12-22 用户批准直接实施并同场验收。按[同场验收](../../howto/relay.md#同场验收)在本单执行会话接管两单后续交接、回修与归档。前一单已完成代码交接，不重新开工，不将本次批准记作验收。各自保留交接清单。

- 以语音减负交接提交 `51c010a` 为代码起点。上游待人工验收，未同步的六项删除继续有效。上游曾要求隔离模式可用，本单在其后取代隔离专属行为，保留共享模式的安全校验。分别确认、分别同步，不能把开单当作上游验收或推送授权。
- 现有工作台与本机 API 两个入口继续由服务端确定归属。移除项目分支时直接简化调用，不保留恒定的模式开关或空授权层。所有能访问端口的本机应用共享模型、费用和 API 资源，工作台来源头无法防止本机程序构造请求。
- 开单独立复核发现 `LOCAL_STUDIO` 现由项目鉴权模块检查，删除前把判断移到保留的业务入口，复验 `tests/unit/openapi.test.ts`。保留 `tests/integration/verification.ts` 的目标失效和恢复回归，区分无效票据拒绝握手与配置失效后发错误并关闭。报表按两个保留归属直接限定查询，同步移除限额专用字段。
- 仅使用仓库隔离 QA 和模拟厂商，不外呼、不操作个人库和卷。覆盖旧路由不可用、敏感信息不外泄、跨入口资源和票据失败、SDK 与直接请求一致。修改受影响的测试，保留共享路径上的负例和外发计数。
- 按[开发环境与验证](../../context/dev-environment.md)和[回归与复验](../../howto/verification.md)执行。经 `python scripts/gate.py` 取得完整结果。验证通过后依[本机重部署](../../../deploy/deploy.md#本机重部署)更新网关并检查健康、公开模型及音色目录，业务验收仅用隔离环境。
- 同步接入、SDK、实时和部署文档，清理取码指令和项目预算前置描述。规划中的独立金额预算仍待单审，不重新引入项目机制。单元编号与多模态规划的顺序号无关。
