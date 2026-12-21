# 在原图上还原目标框与命名关键点

> ID：`AIG-015`
>
> 状态：`approved`

## 目标

[第三阶段顺序 12，IMG-01](../../context/multimodal.md#第三阶段--图像与几何)。用同空间一张上传图或生图结果定位主体、指定或多个目标及命名关键点，能在校正方向后的原图上复位，区分来源、未检出和失败。

## 非目标

- 不接入未经核实的专业检测商，不做身份识别、本地推理、分割、编辑或自动转发。没有专业协议与授权时保留能力缺口，不把估算宣传为专业检测。
- 不新建异步任务、素材、历史或工作台。无通用识别精度承诺，不把模型估算误差计作坐标转换误差。

## 验收标准

- AC-01（`用户要求`）：按目录选择来源、主体或指定目标、单个或多个，按调用方给定的不重复名称请求人脸、人体、手部或其他关键点。每个目标有本次唯一标识、标签、正面积框与命名点。合法未检出返回空数组，未检出的点按名称缺席，允许空点集，不伪造点位或置信度。
- AC-02（`AI 定`）：显式请求视觉估算时仅用现有文本默认项，沿用图文和严格结构组合，单次整段请求。来源由网关确定。目录标出模型别名、可选来源、范围与限制，不宣称专业支持。专业请求在本机明确不可用，禁止改投估算。查询不读密钥、不调用、不计量。
- AC-03（`用户要求`）：采用完整原图经 EXIF 方向校正后的宽高，左上原点，向右、向下，像素为单位。框左闭右开、上闭下开。回传原文件 EXIF 方向（1 至 8，缺省 1）、实际裁剪偏移、送模尺寸和还原后的框与点，支持镜像、非方图、触边、缩放和裁剪。禁止用缩略图代替。
- AC-04（`AI 定`）：以标注图和固定上游坐标对照八种方向、不同缩放和非零偏移，逐坐标还原误差不超过 0.000001 像素。另用人工标注的非敏感样本记录目标命中、漏检、误检、框重叠和命名点像素误差，附可核对的实际叠图。分别报告真实识别与确定性几何结果，不用模拟推断真实精度。
- AC-05（`AI 定`）：非法字段、指定模型、URL、内联数据、路径、超限、空或重复点名、非法模式及越界裁剪返回 400。缺默认、停用、未开启识图、不支持严格结构或来源不支持返回 422。均无外发、计量、验证及生图任务。
- AC-06（`AI 定`）：仓库行为测试分别覆盖非法 Host、跨源 Origin、跨站标记、Authorization、伪造空间和非法或重复验证头。请求被拒绝，不接触其他空间、不外发、不计量、不写样本。
- AC-07（`AI 定`）：工作台、旧空间、隐藏、已删和不存在素材统一不可见。文件失踪、内容损坏、动态或超限图片拒绝。受理前复核素材、配置及凭据版本，清理竞态、目标变化或已断开不得错发、计量或写验证。
- AC-08（`用户要求`）：上游拒绝、超时、拒答、截断、空正文、格式错误、越界或退化框、重复或未请求的点名、非法数量及非有限坐标均明确失败，不截断、钳制、补值或当成未检出。不增加请求，不泄露图片、指令、原文或凭据。
- AC-09（`AI 定`）：按整段请求受理、并发和结算一次，无生图轮询。受理后断开仅停止等待，不保证厂商停止收费。未检出属成功，终验失败保留有效用量，未知不填零。显式验证独立于普通图文和结构化输出，取消不覆盖，配置失效及迟到结果按既有规则处理。
- AC-10（`AI 定`）：OpenAPI、共享类型、同版本 SDK 和直连示例一致，能从目录选来源、引用素材、复位并核对空结果及失败。用同一非方形带镜像 EXIF 的公共生图结果 ID 核对报告、定位宽高与叠图，定位只由调用方主动发起。旧目录、对话、任务和下载保持兼容。

## 验收方式

`A 人工验收`

Agent 用仓库行为测试覆盖访问、失败、计量和几何转换。人工核对真实估算叠图、命名点、漏检和空结果，明确样本与模型限制。

## 结构与契约

- `POST /v1/images/detections` 同步 JSON，必填 `assetId`、`source:vision_estimate|detector`、`mode:subject|target|multiple`。`target` 指定目标时必填、多目标时可选、主体模式禁用，传入时非空，最长 256 个 UTF-16 码元。可选 `keypoints`（1 至 32 个各 1 至 64 码元的名称）、`crop:{x,y,width,height}`（转正后整数像素框，省略取整幅）。最多 32 个目标，单目标模式最多 1 个。沿用单张静态原图限制。AC-01 至 07。
- 200 返回 `width,height,orientation,coordinateSystem:pixel,source,crop,inputWidth,inputHeight,objects,usage`。`objects[]` 含 `id,label,bbox:{x,y,width,height},keypoints:[{name,x,y}]`。估算不报置信度。送模前转正、裁剪，按需等比缩放，按实际送模宽高将连续边界坐标分别逆缩放再加偏移，框和点均在裁剪框内，保留小数。方向只描述原文件，返回的宽高、裁剪、框和点已转正，不再旋转。沿用请求 ID 与错误封装 400 INVALID、403 FORBIDDEN、404 NOT_FOUND、410 MISSING、422 UNAVAILABLE、502 FORMAT 或 INCOMPLETE 及现有传输分类。AC-01、03 至 10。
- `GET /v1/models?view=detection` 沿用 conversation 视图并增加 `image_detect`，`limits` 列来源、模式、点名、目标、裁剪和素材限制。仅 `POST /v1/images/detections` 显式带 `X-Verify-Capability: 1` 记录独立样本，GET 只读展示，按操作和 `conditions.source` 分组，有结论附模式与点名数量，不存目标、点名或坐标。未有检测型号声明，`providerSupport` 用 null。旧视图含 images 不变。AC-02、05、06、09、10。
- 增共享请求、坐标、响应、目录与验证类型，SDK 提供查询和定位方法。沿用文本默认、图文协议、`source=chat` 调用记录与 Token 汇总，定位来源与验证样本的 mock/upstream 来源分开，不增数据库结构、环境键、厂商配置或服务。AC-02、08 至 10。

## 涉及的当前事实

- Promote `specs/images.md#目标定位与坐标` ← `context/multimodal.md#IMG-01`
- Promote `specs/images.md#数据契约归档时再生成`
- Promote `specs/gateway.md#外部项目接入`
- Promote `specs/gateway.md#数据契约归档时再生成`
- Promote `specs/billing.md#token-用量`

只读参照[素材](../../specs/images.md#存储与删除)、[任务与幂等](../../specs/images.md#任务与幂等)、[图文与结构终验](../../specs/conversations.md#对话与助手)、[运行边界](../../specs/gateway.md#运行边界)、[项目权限](../../specs/gateway.md#项目权限)。

## 依赖

- AIG-005：apps/api/src/modules/models/operations.ts
- AIG-006：apps/api/src/modules/models/verification.ts
- AIG-009：packages/sdk/index.ts、examples/direct.ts、examples/sdk.ts
- AIG-010：apps/api/src/modules/chat/images.ts、apps/api/src/modules/chat/chat.service.ts
- AIG-011：packages/contracts/structured.ts、packages/ai-core/src/text/structured.ts
- AIG-013：packages/contracts/operations.ts
- AIG-014：apps/api/src/modules/images/storage.ts、apps/web/public/openapi.json

## 批准记录

- 批准依据：2026-12-21 用户原话「007、008 已完成，剩下的 26 项也按这个方式分批自动串行开发，能一起验收的就一起验收，涉及重大决策再问我。」按[分批授权](../../howto/multimodal-batches.md)确定本批标为 `AI 定` 的实现与验收细节，无额外建议项。
- 批准时间：`2026-12-21`
- 特殊授权：无。沿用第 14 节，禁止直接操作个人库卷、修改个人配置、开通服务或自行推送。
- 归档产物：无
- 接力探针（2026-12-21）：主目录 master 本地提交已授权，git hook run commit-msg 样例退出 0，--env-keys 缺 0 键。Codex 本地项目主目录能自动开会话，本次由上批启动。网关健康，隔离 QA 端口 18787 和 19090 未占用。改为用户手动：无。
