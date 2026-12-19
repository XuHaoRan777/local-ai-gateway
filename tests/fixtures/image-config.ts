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
