# codexu-ai-gateway · HTTP 模板

所有协议以页面保存的模板为准。预设仅用作起点。参考 [OpenAI Images](https://developers.openai.com/api/docs/guides/image-generation)、[Gemini GenerateContent](https://aistudio.google.com/api-reference/generate-content)、[Chat Completions](https://developers.openai.com/api/reference/resources/chat) 和 [Anthropic 视觉输入](https://platform.claude.com/docs/en/build-with-claude/vision)。厂商支持的模型、尺寸和单价请按自己的账号核对。

- 连接地址加上 route 原样构造请求，去重边界斜杠。route 留空时直接使用完整连接地址。带图时 editRoute 独立生效，未声明才回退到 route。填完整端点时也检查编辑路径，避免误追加。仅允许同源相对路径。模型 ID 可放在路径的 `{{model}}`，任务 ID 用 `{{taskId}}`。
- 认证优先由连接生成。自定义认证时在 headers 中使用 `{"X-Api-Key":"{{apiKey}}"}`。禁止写入真实密钥、签名 URL、内网地址或脚本。路径、示例和固定参数会进入配置快照，请只填公开的协议内容。
- POST 使用 JSON 或 multipart。GET 将 body 序列化成查询参数，有隐私要求时优先 POST。fixed 的键是写入路径，之后写入 fields 和参考图。支持点路径、数组索引和 [] 追加。不要让不同字段写同一路径。fields 中未声明的可选参数不发送。options 的 label 用于页面和项目 API，value 用于上游，第一项为默认。null 省略，false 和 0 保留。
- refs.mode 有 none、inline、multipart。inline 的 template 可替换 `{{mimeType}}` 和 `{{base64}}`。multipart 使用 path 作为重复文件字段名。只收公网 URL 的供应商无法直接使用这些本地文件。项目没有图床、原生文件上传扩展或自动公开链接。
- images 是按优先顺序提取的完整路径列表，多个路径的结果合并，至多 8 张。支持 Base64、Data URL 和公网 HTTPS 文件。图片按实际解码格式入库。usage 只保存命中数值。错误路径用于判断错误，原始错误内容可能包含密钥，因此仅返回分类提示。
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
