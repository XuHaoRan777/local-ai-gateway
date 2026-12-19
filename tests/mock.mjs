import http from 'node:http';
import sharp from 'sharp';
const pic = await sharp({ create: { width: 768, height: 480, channels: 3, background: '#627e81' } })
  .png()
  .toBuffer();
const data = pic.toString('base64');
const counts = {};
http
  .createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString(),
      url = req.url;
    const json = (obj) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(obj));
    };
    if (url === '/stats') return json(counts);
    if (url === '/image') {
      if (req.headers.authorization) {
        res.writeHead(403);
        return res.end();
      }
      res.setHeader('content-type', 'image/png');
      return res.end(pic);
    }
    if (url === '/expired') {
      res.writeHead(410);
      return res.end();
    }
    if (!req.headers.authorization && !req.headers['x-api-key'] && !req.headers['x-goog-api-key']) {
      res.writeHead(401);
      return res.end();
    }
    counts[url] = (counts[url] || 0) + 1;
    const multi = req.headers['content-type']?.includes('multipart');
    const b = multi || !raw ? {} : JSON.parse(raw);
    if (url === '/v1/messages' || url === '/v1/chat/completions') {
      const text = raw.includes('配置草稿')
        ? JSON.stringify({
            method: 'POST',
            route: '/v1/images/generations',
            format: 'json',
            headers: {},
            fields: { prompt: 'prompt', model: 'model' },
            fixed: {},
            aspectRatio: [],
            resolution: [],
            min: 1,
            max: 1,
            defaultCount: 1,
            refs: { mode: 'none', max: 0, path: 'image' },
            images: ['data[].b64_json'],
            usage: {},
          })
        : '清晨的山峦，浅雾沿山脊散开，远处透出金色晨光。';
      return json(
        url === '/v1/messages'
          ? { content: [{ type: 'text', text }] }
          : { choices: [{ message: { content: text } }] },
      );
    }
    if (url.startsWith('/poll/'))
      return json({
        status: Date.now() - Number(url.slice(6)) > 7000 ? 'done' : 'waiting',
        data: [{ url: 'http://mock:9090/image' }],
      });
    if (url === '/async') return json({ id: Date.now() });
    if (b.prompt === 'disconnect') return req.socket.destroy();
    if (b.prompt === 'reject') {
      res.writeHead(400);
      return res.end('private');
    }
    if (b.prompt === 'slow') await new Promise((r) => setTimeout(r, 3500));
    if (b.prompt === 'partial')
      return json({ data: [{ url: 'http://mock:9090/image' }, { url: 'http://mock:9090/expired' }] });
    if (url.includes('generateContent'))
      return json({
        candidates: [{ content: { parts: [{ inlineData: { data } }] } }],
        usageMetadata: { totalTokenCount: 10 },
      });
    if (url.endsWith('edits') && (!multi || !raw.includes('name="image[]"'))) {
      res.writeHead(422);
      return res.end();
    }
    return json({
      data: Array.from({ length: b.n || 1 }, (_, i) => ({
        b64_json: i ? 'data:image/png;base64,' + data : data,
      })),
      usage: { total_tokens: 12, input_tokens: 0 },
    });
  })
  .listen(9090, '0.0.0.0');
