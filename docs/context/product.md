# 产品边界

Local AI Gateway 用于同一台电脑上的个人创作、本机脚本和后端调用。[工作台](../specs/gateway.md#工作台导航)只面向桌面浏览器，关注常用桌面窗口的布局和操作效率，无需单独维护移动端样式。更改交互时核对跨页草稿、任务选择、键盘操作和实时录音的退出行为。

- [网关与模型](../specs/gateway.md) 维持单服务部署、可复用调用核心、工作台管理凭据和本机访问范围。脚本和应用仅通过[本机共享入口](../specs/gateway.md#项目权限)直连，工作台的资源和历史分开。能访问端口的程序也能构造管理请求，仅适合可信本机环境。取舍见 [ADR 0010](../adr/0010-shared-local-access.md)。可按[调用指南](../integration/README.md)直接请求 HTTP 接口，实时语音用 WebSocket 收发音频。Node.js 24 还可用[同版本可选 SDK](../integration/sdk.md)。
- [模型配置](../specs/gateway.md#连接与模型)以单个模型为操作单位，直接填写地址和密钥。千问语音保留业务空间域名并按型号匹配路径和音色，见[配置决定](../adr/0005-model-addresses.md)。本机 API 可[按用途选模并核对原因](../specs/gateway.md#外部项目接入)。设置内可在确认样本和去向后[限次测试模型能力](../specs/gateway.md#工作台能力测试)。文生图与图生图保持独立默认，支持手动配置、旧参数导入与[文档生成草稿](../specs/gateway.md#生图配置与验证)。保留已有模型和别名，修改旧共享配置时只影响当前模型，见[按模型管理地址和密钥](../adr/0003-model-settings.md)。
- [图像与素材](../specs/images.md) 使用本机存储。本机 API 可按[输出条件](../specs/images.md#任务与幂等)逐张核对实际成品。调用方可主动请求[视觉估算定位](../specs/images.md#目标定位与坐标)，在转正的原图上复位目标框和命名点。[历史浏览](../specs/images.md#创作与图库)不会改变创作中的草稿与画布选择。旧项目保持只读，载入模板不会迁移旧项目的密钥、数据库或作品。
- [文本与语音](../specs/conversations.md)与生图使用统一的模型设置。两种入口均支持[整段语音合成](../specs/conversations.md#语音合成)、[文字设计音色](../specs/conversations.md#文字设计音色)、[同步文件转写](../specs/conversations.md#语音识别)和[实时对话](../specs/conversations.md#实时语音)。实时收音默认手动开启，遵循[语音输入与留存边界](../adr/0009-voice-scope.md)。[调用历史](../specs/conversations.md#工作台历史)只展示已有记录，不为回放新增内容留存。模型推理由用户选择的外部商业接口完成。
- 工作台按用途、厂商和模型核对本机 API 与工作台的[用量](../specs/billing.md#token-用量)，包括调用、Token、资源量和[耗时](../specs/billing.md#用量字段)。本机 API 仅提供共享入口当月汇总。真实扣费和金额限制由厂商侧管理，见[用量统计边界](../adr/0002-token-usage.md)。
- 继续复用外部 PostgreSQL，保持轻量部署。当前不规划本地推理、Redis、独立对象存储或公网管理入口。服务器示例只是预留配置。
