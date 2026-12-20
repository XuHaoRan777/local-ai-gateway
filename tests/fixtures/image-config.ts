// 登录页全选复制。文生图、可选公网原图、任务查询和最终结果分别出现在不同示例中。
export const asyncImageDocument = String.raw`去对话
account@example.invalid
模型列表
接口文档 ASYNC_IMAGE_DOCUMENT
size	string	否	推荐使用 auto、1:1、16:9、9:16
resolution	enum<string>	否	支持 1K、2K、4K，默认 1K
n	integer	否	生成数量，范围 1-10，默认 1
image_urls	array	否	原图 URL 列表，传入公网链接
cURL 文生图
curl -X POST http://mock:9090/v1/images/generations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer sk-xxx" \
  -d '{
    "model": "gpt-image-2", "prompt": "示例提示词",
    "size": "1:1", "resolution": "2K", "n": 1, "quality": "medium"
  }'
curl http://mock:9090/v1/tasks/example -H "Authorization: Bearer sk-xxx"
cURL 图生图
curl -X POST http://mock:9090/v1/images/generations \
  -d '{"model":"gpt-image-2","prompt":"改成蓝色","image_urls":["https://your-image-url.png"]}'
Python
BASE_URL = "http://mock:9090"
resp = requests.post(f"{BASE_URL}/v1/images/generations", headers=headers, json=body)
task_id = resp.json()["id"]
while True:
    result = requests.get(f"{BASE_URL}/v1/tasks/{task_id}", headers=headers).json()
    if result["status"] == "completed":
        for index, item in enumerate(result["result_data"], start=1):
            print(f"Image {index}: {item['url']}")
        break
    elif result["status"] == "failed":
        break
    time.sleep(5)
错误响应格式
{ "error": "错误信息" }`;

// 脱敏的旧工作台参数模板。文生图只能发 1 张，auto 尺寸必须省略。
export const previousImageConfig = {
  request: {
    method: 'POST',
    url: 'https://api.apiyi.com/v1/images/generations',
    contentType: 'json',
    headers: { Authorization: 'Bearer {{apiKey}}', 'Content-Type': 'application/json' },
    body: {
      prompt: { path: 'prompt' },
      aspectRatio: {
        path: 'size',
        options: [
          { label: 'auto', value: null },
          { label: '1:1', value: '1024x1024' },
          { label: '4:3', value: '1536x1024' },
          { label: '3:4', value: '1024x1536' },
          { label: '1:1 2K', value: '2048x2048' },
          { label: '16:9 2K', value: '2048x1152' },
          { label: '16:9 4K', value: '3840x2160' },
          { label: '9:16 4K', value: '2160x3840' },
        ],
      },
      resolution: {
        path: 'quality',
        options: [
          { label: 'auto', value: 'auto' },
          { label: '0.5k', value: 'low' },
          { label: '1k', value: 'medium' },
          { label: '2k', value: 'high' },
          { label: 'xhigh', value: 'xhigh' },
          { label: 'max', value: 'max' },
        ],
      },
      quantity: { enabled: true, path: 'n', min: 1, max: 1, defaultValue: 1 },
      referenceImages: { mode: 'none', maxCount: 16 },
      extra: [
        { path: 'model', value: 'gpt-image-2.5-flare' },
        { path: 'output_format', value: 'png' },
      ],
    },
  },
  response: {
    images: { type: 'base64', dataPath: 'data[].b64_json', mimeType: 'image/png' },
    usage: {
      totalTokensPath: 'usage.total_tokens',
      inputTokensPath: 'usage.input_tokens',
      outputTokensPath: 'usage.output_tokens',
    },
  },
};
