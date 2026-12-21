# 配置生图 HTTP 模板

## 在一个窗口配置生图

1. 打开「设置 → 图像 → 新增图像模型」。先选预设或[导入旧模板](#导入旧模板)，再填写密钥。切换预设会覆盖已有地址和参数。
2. 在「基础配置」填写配置名称、交付方式、模型快照（上游模型 ID）和 API Key。在「HTTP 模板」核对生成与编辑地址，分段修改请求头、请求体、参考图和返回路径。OpenAI 和 Google 可直接套用分段预设。
3. 点「校验并预览」核对样例。保存后可「测连通」，即使收到 401、404 或 405 也只说明目标站点有响应。要确认生成结果，用「测试生图」，确认后会提交可能计费的真实请求。若状态为待核实，先[核对厂商记录](../specs/images.md#任务与幂等)。
4. 编辑已有模型前检查[密钥去向和保存条件](../specs/gateway.md#密钥与保存)。若另一个窗口已修改配置，请刷新后重新编辑。

### 输出映射

只在厂商明确支持时填写「HTTP 模板 → 输出映射」。下面的示例让文生图支持透明 PNG、单独指定 JPEG 或显式自动背景，让图生图只支持指定 WebP。留空时仍可按[接入指南](../integration/README.md#输出条件和报告)请求实测报告或做本机保留检查。

```json
{
  "generate": {
    "background": "background",
    "outputFormat": "output_format",
    "combinations": [
      {"background": "transparent", "outputFormat": "png"},
      {"outputFormat": "jpeg"},
      {"background": "auto"}
    ]
  },
  "edit": {
    "outputFormat": "options.format",
    "combinations": [{"outputFormat": "webp"}]
  }
}
```

字段路径支持点分对象，取值原样发送。请核对额外参数中的固定值，例如已有 `output_format` 时不能再映射同一路径。删除固定值会影响未指定条件的旧调用，建议先复制为停用配置试验。预览先列原有请求，再逐组合展示提交样例，轮询只使用轮询配置。原生透明可供本机合成纯色，不向上游发送色值或保留标记。

### 导入旧模板

在「粘贴配置」中只粘入不含密钥的 `request`、`response` 参数模板。载入后检查目标站点和模型 ID，再填写密钥。模板中的 `extra.model` 或 Google 路径中的模型名会填入模型快照，其他固定参数保留在「额外参数」。无需模型参数的自定义接口可以留空快照，网关以 `configurable-http` 标识，不额外发送 `model`。

核对每个选项的实际发送值。例如 `size` 的默认值为 `null` 时省略尺寸，`quality` 的默认值为 `auto` 时保留该字符串。比例名称原样保留，请核对像素宽高。旧版任意请求体、独立 bindings 和公网参考图地址数组不支持直接导入。

### 从厂商文档生成草稿

1. 先在「设置 → 文本」启用可用的文本模型。打开「设置 → 图像 → 从文档添加」，也可从「新增图像模型 → AI 配置」进入。可切换识别模型，优先使用已启用的文本默认项。
2. 选择一种来源。**点击对应的生成按钮会把处理后的正文发给所示文本模型，可能产生费用。** 两种方式的正文上限均为 32000 字。网关会在本机替换已知密钥、常见认证值、Cookie、签名参数和内嵌图片。请自行检查其他个人信息。
   - 公开网页填写「文档网址」，点击「从网址生成」。读取成功后直接分析网页，读取失败不会调用模型。「接口文档」中的文字会原样保留，不参与这次分析。
   - 需要登录或想自行选择内容时，把文字粘贴到「接口文档」，点击「从粘贴内容生成」。只分析粘贴的文字，请保留接口地址、请求与响应示例，按需补充参考图格式和轮询说明。
3. 在「识别结果」核对请求地址、模型 ID 和参考图。点击「待补充」中的字段可直接定位。若只有相对路径，请在前面补上接口站点，不要填写文档站点。需要调整映射时展开「HTTP 详细配置」。
4. 在同一页确认名称、交付方式、API Key 与密钥接收站点。补齐必填项后点「校验并预览」。切换查看保留预览，修改后须重新预览。重新识别会替换配置，识别失败仍可返回原结果继续修改。
5. 点「确认保存草稿」才会写入本机。保存后先在列表启用，再按需[设置默认模型](#设置两种默认模型)。「测试生图」会在确认后提交真实文生图请求。「试用图生图」会选中模型并打开工作台，核对参考图和提示词后手动提交。实际调用可能计费。

文档网址支持公开 HTTPS 链接，可保留查询参数和锚点。请勿在链接里填写账号、密钥或签名。网关直接读取静态正文，动态页面由本机临时浏览器读取。每次使用独立会话，只请求同站公开资源，不复用登录信息。支持 UTF-8 HTML、Markdown、纯文本和 JSON，首个响应最多 1 MiB，超时 10 秒。页面需要跳转、跨站加载或读取不完整时，请粘贴相关段落。

异步接口可以粘贴创建任务的 cURL 和查询结果的 Python 示例，不必另写成功响应 JSON。网关保留模型给出的可执行配置，只用相互印证的同一接口示例补缺。例如提交后读取 `id`，查询 `/v1/tasks/{task_id}`，完成后遍历 `result_data` 取 `url`，对应的轮询路径是 `/v1/tasks/{{taskId}}`，图片路径是 `result_data[].url`。预览应同时显示提交和查询请求。

`n` 表示一次生成的图片数量。它与本地参考图数量分别限制，网关各自最多支持 8 张，厂商限制更低时按较低值设置。

**同一个地址也可以兼顾文生图和图生图。** 若厂商接受 Data URL 数组，在「参考图」选择「内联 Base64」，路径用 `image_urls[]`，模板用 `data:{{mimeType}};base64,{{base64}}`。预览时，文生图请求应省略 `image_urls`，图生图请求应包含图片数组。支持文件上传的接口可直接用 multipart。

文档建议使用公网链接时，AI 可能给出 Data URL 草稿。本地预览只检查请求能否组装，不能证明厂商接受这种格式。网关不会把本地图片上传到图床。若接口只接受公网链接，链接可选时保留文生图，必填时会在生成草稿时提示限制。

## 设置两种默认模型

在「设置 → 图像」的「外部调用」列分别点选文生图、图生图。实心星标表示当前指定的模型。编辑模型时也可勾选或取消两项。只有支持参考图的配置可以设为图生图默认。同一配置可以兼任，若两路的请求体或返回结构不同，请分别建配置。

旧默认继续用于文生图。图生图首次使用前需要明确选定默认项。外部接口不会借用另一路的默认配置，见[本机接入说明](../integration/README.md#默认配置)。工作台选择「自动」时，添加第一张或移除最后一张参考图会切换对应模型。如果没有可用的默认项，请手动选择模型或前往设置。手选后增减参考图会保留选择。

## 请求地址与原生模板

所有协议以页面保存的模板为准。预设仅用作起点。参考 [OpenAI Images](https://developers.openai.com/api/docs/guides/image-generation)、[Gemini GenerateContent](https://aistudio.google.com/api-reference/generate-content)、[Chat Completions](https://developers.openai.com/api/reference/resources/chat) 和 [Anthropic 视觉输入](https://platform.claude.com/docs/en/build-with-claude/vision)。厂商支持的模型、尺寸和单价请按自己的账号核对。

路径、示例和固定参数会进入配置快照。只填公开的协议内容，禁止写入真实密钥、签名 URL、内网地址或脚本。密钥只填在专用输入框中。

| 检查项 | 配置方法 |
| --- | --- |
| 地址 | 完整地址拆成站点和 `route`，路径只拼接一次。改图优先使用 `editRoute`，未声明时回退到 `route`。只填同源相对路径，可用 `{{model}}` 代入上游模型 ID |
| 请求头 | 自定义认证时可在 `headers` 中使用 `{"X-Api-Key":"{{apiKey}}"}` 或 `{"Authorization":"Bearer {{apiKey}}"}`。网关生成 Content-Type 和上传边界。[密钥与保存](../specs/gateway.md#密钥与保存)说明同名头覆盖和旧配置兼容规则 |
| 请求体 | POST 使用 JSON 或 multipart。GET 会将请求体转成查询参数，涉及隐私时优先 POST |
| 写入路径 | 按 `fixed`、`fields`、参考图的顺序写入。支持点路径、数组索引和 `[]` 追加。避免多个字段共用同一路径。`fields` 未声明的可选参数不发送 |
| 比例与分辨率 | `label` 供工作台和本机 API 选择，`value` 发给上游，首项为默认值。`null` 省略，`false` 和 `0` 保留 |
| 参考图 | `refs.mode` 可选 `none`、`inline` 或 `multipart`。内联模板支持 `{{mimeType}}` 和 `{{base64}}`，文件上传用 `refs.path` 作为重复字段名。网关不提供图床，无法为只接受公网链接的厂商自动公开本地图片 |
| 返回图片 | `images` 填完整路径，按顺序合并结果，最多 8 张。支持 Base64、Data URL 和公网 HTTPS 文件。图片按实际解码格式入库 |
| 错误 | `error` 指向错误字段。原始错误内容可能包含密钥，网关只返回分类提示 |
| 用量 | `usage` 将响应数值映射到[图像任务用量](../specs/images.md#任务与幂等)。不要把图片张数映射为 Token。[统计口径](../specs/billing.md#token-用量)由用量模块统一维护 |

### 异步模板示例

以下示例使用虚构的接口展示字段。按[生图配置规则](../specs/gateway.md#生图配置与验证)核对轮询站点和认证。`poll.timeout` 单位为秒，`poll.interval` 单位为毫秒。路径中的 `{{taskId}}` 代表任务 ID，POST 轮询也可用 `bodyPath` 传递。同步接口移除 `poll`，将 `images` 和 `usage` 指向提交响应。

```json
{
  "method":"POST","format":"json","route":"/create","headers":{},
  "fields":{"model":"model","prompt":"input.text","count":"n","aspectRatio":"input.ratio"},
  "fixed":{"input.watermark":false,"seed":0},
  "aspectRatio":[{"label":"自动","value":null},{"label":"3:4","value":"portrait"}],
  "resolution":[],"min":1,"max":3,"defaultCount":1,
  "refs":{"mode":"inline","max":3,"path":"input.photos[]","template":{"type":"{{mimeType}}","data":"{{base64}}"}},
  "poll":{"method":"GET","route":"/jobs/{{taskId}}","id":"task.id","status":"status","done":"completed","failed":"failed","interval":2000,"timeout":300},
  "images":["result[].url","result[].base64"],"usage":{"total":"usage.total"},"error":"error.message"
}
```
