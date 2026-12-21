# 指定生图输出条件并逐张核对实际像素

> ID：`AIG-014`
>
> 状态：`approved`

## 目标

[第三阶段顺序 11，IMG-04](../../context/multimodal.md#第三阶段--图像与几何)。公共文生图、图生图可选输出条件，调用方能查每张图实际交付的格式、尺寸和透明度，识别不合格的结果。

## 非目标

- 遮罩、局部保护与编辑区外差异归顺序 14。不判断主体提取质量，不自动重生成，不改工作台创作和历史流程。

## 验收标准

- AC-01（`用户要求`）：两入口按能力选择自动、透明或指定纯色背景与 PNG、WebP、JPEG 编码。图生图可要求按第一张参考图保留尺寸、保留全画布 Alpha。未传新字段的旧模板、请求、任务、下载和默认项照旧。
- AC-02（`AI 定`）：目录分用途列出合法组合、原生映射和本机处理。设置可声明、预览、保存并回读可用映射，未声明不猜支持。只读查询及本地预览零推理、零计量。映射冲突不得覆盖固定参数、参考图或提示词。显式选择只传适用值，轮询不重带提交参数。
- AC-03（`用户要求`）：按实际文件解码逐张报告编码、方向校正后宽高、Alpha 通道、全透明与半透明像素占全图的比例。检查真透明、半透明边缘、假棋盘、无 Alpha、全不透明 Alpha、全透明空图、格式伪装、尺寸变化与损坏。透明背景须同时存在全透明与可见像素，不用单例比例推断质量。
- AC-04（`AI 定`）：按 EXIF 1 至 8（缺省 1，含镜像）转正后取完整画布，宽高口径与定位一致。`preserveAlpha:true` 隐含保留尺寸，与显式 `preserveSize:false` 冲突时受理前拒绝，要求基准有 Alpha，逐像素精确比较，不能靠缩图、取整降位或统一填满冒充。纯色用一次原生透明结果经上述透明判定后在本机按指定 sRGB 底色合成无损 PNG，复验成品，报告标明合成来源。除显式纯色外不替换厂商原图。
- AC-05（`用户要求`）：显式约束不符能按序号查看失败条件和已知实测值，不合格图不进入结果或素材下载。未指定背景时报告像素属性，不额外判透明背景。仅有明确不合格结果记 failed。混合批按既有部分交付保留合格图及提示，整批校验不通过。拒绝、传输失败、缺图、结果未知按原因区分，绝不自动重提。
- AC-06（`AI 定`）：非法字段、指定模型、颜色或用途冲突、透明或保留 Alpha 搭配 JPEG、纯色与保留 Alpha、缺基准等在受理前拒绝。缺默认、停用和未声明组合不得换模或降级。均零任务、零外发、零计量、零样本。
- AC-07（`AI 定`）：两入口和报告查询分别验证 Authorization、非法 Host、跨源 Origin 和跨站标记遭拒。伪造归属不能取得其他空间权限。两提交入口非法或重复验证头不受理。报告查询只读。仓库测试核对无外发或副作用。
- AC-08（`AI 定`）：跨空间、隐藏或不存在的基准和其他参考素材不可引用，越权任务报告、原图和缩略图均不可读。新约束所需的失踪、损坏、超限基准在受理前拦截。拒绝不泄露路径或别处数据，不生成调用。
- AC-09（`AI 定`）：新条件参与同空间幂等，旧摘要不变。同键异体或跨用途冲突，同体并发、断连后重查、换默认后恢复均只有一份任务和用量。排队及带上游 ID 的轮询重启按快照恢复，含先失败后成功的多图结果按原序号续存不重复。按映射路径顺序和数组原顺序在过滤前编号。未命中整条备选路径不占位，已展开的数组元素缺字段、空值或坏图须保留失败位置，不能用已保存数量推断断点。提交结果不明待核实。停止等待不撤销任务。
- AC-10（`用户要求`）：已受理按任务结算一次，保留失败时已取得的用量，缺失不填零。带 `X-Verify-Capability: 1` 的首次受理仅完整合格才通过，缺图、明确不合格记失败，未知、恢复或重放不补写。`output:{}` 也不得覆盖普通生图样本。验证不留原文、地址、素材 ID 或凭据。错误可通过请求和任务 ID 追踪。
- AC-11（`AI 定`）：OpenAPI、共享类型、同版本 SDK、HTTP 直连示例和指南一致，能发现组合、提交、恢复、看报告并下载合格图。以独立解码复核下载字节和报告，覆盖历史严格 Schema、新旧任务交错、模板回读及配置失效。

## 验收方式

`A 人工验收`

Agent 用仓库测试覆盖全部失败与越权、模拟厂商、真实浏览器设置与升级回归。用户按真实配置核对两入口的下载原图、像素报告和不合格提示。未声明映射或不可验证的厂商条件单列。

## 结构与契约

- `POST /v1/images/generations`、`/v1/images/edits` 增可选 `output`，空对象只要求报告。可选 `background:auto|transparent|solid`、`color:#RRGGBB`（仅 solid 必填）、`outputFormat:png|webp|jpeg`，仅编辑可选 `preserveSize`、`preserveAlpha` 布尔值。透明搭配 PNG 或 WebP，纯色仅 PNG。报告、保尺寸与保 Alpha 可单独作本机终验，未声明的原生选项不得发送。缺省组合由目录明确。沿用 202、400 INVALID、404 NOT_FOUND、410 MISSING、409 CONFLICT 和 422 UNAVAILABLE。AC-01 至 09。
- 生图模型 `template.output` 可选，按 generate/edit 分列原生字段路径与允许的背景、格式值组合，沿用 HTTP 模板及现有设置、预览、保存接口。`GET /v1/models?view=images` 在 conversation 基础上为两图像操作提供 `limits.output`，含允许的组合、本机校验和合成条件。仅新视图为每个可调用用途增加 `conditions.output` 验证组，只有带 `output` 和验证头的提交能更新本组，未验或过期时以 `output:null` 区别普通样本，有结论时列数量、参考数和公开输出选项。旧视图不变。AC-01、02、06、10。
- `GET /v1/jobs/{jobId}?view=output` 在原任务外层增加 `output`（请求条件）和 `reports`。未选择报告的旧任务分别为 null 和空数组。逐项 `index`（从 0 起，最多 8 项）、`assetId`（仅合格）、`format,width,height,hasAlpha,transparentRatio,semiTransparentRatio`（比例 0 至 1，未知省略）、`source`（原生或本机合成）、`violations`。仅单一精确视图值返回报告，普通、未知或重复查询保留严格 Job 与 params，results 仍为合格 ID 数组。AC-03 至 11。
- 版本化前向迁移给 `jobs` 增可空 `output jsonb`，存约束快照与按序报告，旧行不回填。合格素材、结果关联和对应报告原子落库。不增表、索引、环境键或访问范围。AC-05、08、09。
- 扩展共享契约、图像协议、SDK 的目录、提交和查询类型及方法，支持主动验证和停止等待。AC-01、09 至 11。

## 涉及的当前事实

- Promote `specs/images.md#任务与幂等` ← `context/multimodal.md#IMG-04`
- Promote `specs/images.md#存储与删除`
- Promote `specs/images.md#数据契约归档时再生成`
- Promote `specs/gateway.md#生图配置与验证`
- Promote `specs/gateway.md#外部项目接入`
- Promote `specs/gateway.md#数据契约归档时再生成`
- Promote `specs/billing.md#token-用量`

只读参照[运行边界](../../specs/gateway.md#运行边界)、[项目权限](../../specs/gateway.md#项目权限)、[双默认](../../specs/gateway.md#连接与模型)、[创作与图库](../../specs/images.md#创作与图库)。

## 依赖

- AIG-002：apps/api/src/modules/images/jobs.ts、packages/ai-core/src/image/index.ts
- AIG-005：apps/api/src/modules/models/operations.ts
- AIG-006：apps/api/src/modules/models/verification.ts
- AIG-009：packages/sdk/index.ts、examples/direct.ts、examples/sdk.ts
- AIG-013：packages/contracts/operations.ts、apps/web/public/openapi.json

## 批准记录

- 批准依据：2026-12-21 用户原话「007、008 已完成，剩下的 26 项也按这个方式分批自动串行开发，能一起验收的就一起验收，涉及重大决策再问我。」按[分批授权](../../howto/multimodal-batches.md)确定本批标为 `AI 定` 的实现与验收细节，无额外建议项。
- 批准时间：`2026-12-21`
- 特殊授权：无。沿用第 14 节，禁止直接操作个人库卷、修改个人配置、开通服务或自行推送。
- 归档产物：无
- 接力探针（2026-12-21）：主目录 master 本地提交已授权，git hook run commit-msg 样例退出 0，--env-keys 缺 0 键。Codex 本地项目主目录能自动开会话，本次由上批启动。网关健康，隔离 QA 端口 18787 和 19090 未占用。改为用户手动：无。
