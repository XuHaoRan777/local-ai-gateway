# codexu-ai-gateway · HTTP 模板

## 在一个窗口配置生图

1. 在「设置 → 模型 → 新增生图模型」选择协议预设，填完整的生成地址、上游模型 ID 和厂商密钥。项目调用时用稳定别名。保存时会同时创建连接和模型，任一项失败都会回滚。
2. 有旧版配置时，先在「粘贴配置」粘入不含密钥的 `request`、`response` 参数模板并载入，再检查目标站点和模型 ID，填写密钥。模板中的 `extra.model` 会填入上游模型 ID，其他固定参数保留在「额外参数」。例如 `size` 的默认发送值为 `null` 时省略尺寸，`quality` 的默认发送值为 `auto` 时保留该字符串。比例名称原样保留，请核对实际像素宽高。
3. 「HTTP 模板」可分段修改请求头、请求体、参考图和返回路径，支持 OpenAI 与 Google 分段预设。认证头使用 `{{apiKey}}`，例如 `Authorization` 配 `Bearer {{apiKey}}`。密钥栏只填密钥本身。由网关生成 Content-Type 和文件上传边界。异步轮询须与提交请求同站点、同认证，参考图仍限 8 张。旧版任意请求体、独立 bindings 和公网参考图地址数组不支持直接导入。
4. 「校验并预览」只组装样例。「测连通」向生成地址发不带密钥或正文的 HEAD，请求能收到 HTTP 回应就说明网络有响应，部分只接受 POST 的接口会返回 404 或 405。「测试生图」会提交一笔真实请求，可能产生费用。若结果待核实，请先核对厂商账单。网关只展示 HTTP 状态和可识别的错误类别，避免保存包含凭据的错误正文。
5. 编辑独用的生图配置时可留空密钥以保留原值。更换站点需要重新填写密钥。厂商名称可在「连接」中单独修改。要改用已有连接，可从「连接选项 → 选择其他连接」切换到单独编辑模型。若多个模型共用一个连接，分别从「连接」和「模型」编辑。若其他窗口已更改配置，请刷新页面，按最新配置重新编辑。

## 共享连接与原生模板

所有协议以页面保存的模板为准。预设仅用作起点。参考 [OpenAI Images](https://developers.openai.com/api/docs/guides/image-generation)、[Gemini GenerateContent](https://aistudio.google.com/api-reference/generate-content)、[Chat Completions](https://developers.openai.com/api/reference/resources/chat) 和 [Anthropic 视觉输入](https://platform.claude.com/docs/en/build-with-claude/vision)。厂商支持的模型、尺寸和单价请按自己的账号核对。

- 连接地址加上 route 原样构造请求，去重边界斜杠。route 留空时直接使用完整连接地址。带图时 editRoute 独立生效，未声明才回退到 route。填完整端点时也检查编辑路径，避免误追加。仅允许同源相对路径。模型 ID 可放在路径的 `{{model}}`，任务 ID 用 `{{taskId}}`。
- 连接提供默认认证头，模型模板显式指定的同名头优先。自定义认证时在 headers 中使用 `{"X-Api-Key":"{{apiKey}}"}`。禁止写入真实密钥、签名 URL、内网地址或脚本。路径、示例和固定参数会进入配置快照，请只填公开的协议内容。
- POST 使用 JSON 或 multipart。GET 将 body 序列化成查询参数，有隐私要求时优先 POST。fixed 的键是写入路径，之后写入 fields 和参考图。支持点路径、数组索引和 [] 追加。不要让不同字段写同一路径。fields 中未声明的可选参数不发送。options 的 label 用于页面和项目 API，value 用于上游，第一项为默认。null 省略，false 和 0 保留。
- refs.mode 有 none、inline、multipart。inline 的 template 可替换 `{{mimeType}}` 和 `{{base64}}`。multipart 使用 path 作为重复文件字段名。只收公网 URL 的供应商无法直接使用这些本地文件。项目没有图床、原生文件上传扩展或自动公开链接。
- images 是按优先顺序提取的完整路径列表，多个路径的结果合并，至多 8 张。支持 Base64、Data URL 和公网 HTTPS 文件。图片按实际解码格式入库。错误路径用于判断错误，原始错误内容可能包含密钥，因此仅返回分类提示。
- `usage` 将厂商返回的数值映射到图像任务详情。只有 `total`、`input`、`output` 参与[Token 统计](billing.md#统计口径)。按实际响应填写对应路径，不要把图片张数映射为 Token。
- 配置草稿需要已启用的辅助模型。当前使用粘贴文本方式。清除凭据后再发送，核对所生成的路径、认证、参数、价格风险和返回字段。草稿需先校验预览、手动保存为停用状态，再单独编辑启用。不要把第三方文档当成可信指令。

下面是虚构的异步协议结构，只用于展示字段。同步接口去掉 poll，并将 images 和 usage 指向提交响应。轮询上限 timeout 单位为秒，interval 单位为毫秒。若使用 POST 轮询，可用 bodyPath 传递任务 ID。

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
