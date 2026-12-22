import { WebSocketServer } from 'ws';
const audio = Buffer.alloc(48000);
for (let i = 0; i < 24000; i++) audio.writeInt16LE(Math.round(Math.sin(i * 0.08) * 600), i * 2);
const wav = Buffer.alloc(44 + audio.length);
wav.write('RIFF');
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(24000, 24);
wav.writeUInt32LE(48000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(audio.length, 40);
audio.copy(wav, 44);
// MPEG-1 Layer III silence, 128 kbps at 44.1 kHz. Empty bit reservoir and no coded samples.
const frame = Buffer.alloc(417);
frame.set([0xff, 0xfb, 0x90, 0x64]);
const fakeMP3 = Buffer.concat(Array(40).fill(frame));
// MPEG-2 Layer III, 64 kbps mono. Forty frames contain 23040 samples.
function mp3Frame(rate) {
  const bytes = Buffer.alloc(4608000 / rate);
  bytes.set([0xff, 0xf3, rate === 24000 ? 0x84 : 0x88, 0xc0]);
  return bytes;
}
function voiceFile(format, rate, scenario) {
  if (format === 'mp3') return Buffer.concat(Array(40).fill(mp3Frame(rate)));
  const file = Buffer.from(wav);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * 2, 28);
  if (scenario === 'truncated') return file.subarray(0, -2);
  if (scenario === 'metadata') {
    const junk = Buffer.from('4a554e4b0300000001020300', 'hex');
    file.writeUInt32LE(file.length + junk.length - 8, 4);
    return Buffer.concat([file.subarray(0, 36), junk, file.subarray(36)]);
  }
  // Reproduce both size placeholders measured on completed Qwen Plus downloads.
  file.writeUInt32LE(0x7fffffbf, 4);
  file.writeUInt32LE(0x7fffff9b, 40);
  if (scenario === 'unaligned') return file.subarray(0, -1);
  return file;
}
import http from 'node:http';
import sharp from 'sharp';
const pic = await sharp({ create: { width: 768, height: 480, channels: 3, background: '#627e81' } })
  .png()
  .toBuffer();
const data = pic.toString('base64');
const counts = {};
let releaseAudio;
function alignmentStream(res, input) {
  const {text, sample_rate:rate} = input;
  if (text === '一，二。三，四。' && (input.voice !== 'xunanchuan_v3.1' ||
      input.language_hints?.[0] !== 'zh' || input.instruction !== '请用开心的语气朗读。' ||
      ![0.8,1.2].includes(input.rate) || ![16000,24000].includes(rate))) {
    res.statusCode = 400;
    return res.end();
  }
  // 固定的样本位置独立于字级事件。首尾留静音，第二句与第一句之间有长停顿。
  const fast = input.rate === 1.2;
  const ranges = rate === 16000
    ? fast ? [[480,1760],[2560,4000],[7520,8480],[9600,12000]]
      : [[800,2240],[3200,5120],[8640,10240],[11200,14240]]
    : fast ? [[720,2640],[3840,6000],[11280,12720],[14400,18000]]
      : [[1200,3360],[4800,7680],[12960,15360],[16800,21360]];
  let file = Buffer.from(voiceFile('wav',rate,text).subarray(0,44+2*rate));
  file.fill(0,44);
  for (const [a,b] of ranges) file.fill(1,44+2*a,44+2*b);
  if (text === 'align-rate') file.writeUInt32LE(8000,24);
  if (text === 'align-format') file = fakeMP3;
  if (text === 'align-empty') file = file.subarray(0,44);
  if (text === 'align-odd') file = file.subarray(0,-1);
  if (text === 'align-nested') file.write('RIFF',44);
  if (text === 'align-second-file') file.copy(file,44+rate*0.8-2,0,44);
  const times = fast ? [[30,110],[160,250],[470,530],[600,750]]
    : [[50,140],[200,320],[540,640],[700,890]];
  const words = ['一','二。','三','四。'].map((s,i)=>({
    text:s,begin_index:i%2,end_index:i%2+1,begin_time:times[i][0],end_time:times[i][1],
  }));
  if (text === 'align-overrun') words[3].end_time=1001;
  if (text === 'align-overlap') words[2].begin_time=249;
  if (text === 'align-order') words.reverse();
  if (text === 'align-zero') words[0].end_time=words[0].begin_time;
  if (text === 'align-blank') words[0].text='  ';
  if (text === 'align-missing') words.length=2;
  const event = (output,total_tokens=4) => 'event:result\ndata:'+JSON.stringify({
    request_id: text === 'align-mixed' && output.type === 'sentence-synthesis' ? 'other' : 'sample',
    output,usage:{total_tokens},
  })+'\n\n';
  const sentence = (type,index,words,bytes) => event({
    type:'sentence-'+type, sentence:{index,words}, finish_reason:'null',
    audio:{data:bytes?.toString('base64')??''},
  });
  res.setHeader('Content-Type','text/event-stream');
  const split = text === 'align-header-only' ? 44 : Math.min(44+rate*0.8,file.length-1);
  for (const index of [0,1]) {
    const list = words.slice(2*index,2*index+2);
    const bytes = index ? file.subarray(split) : file.subarray(0,split);
    res.write(sentence('begin',index,list.slice(0,1)));
    if (text === 'align-large') return res.end('x'.repeat(4194305));
    if (text === 'align-conflict' && !index) list[0].end_time++;
    if (!index) res.write(sentence('synthesis',index,list.slice(0,1),bytes.subarray(0,3)));
    res.write(sentence('synthesis',index,list,index ? bytes : bytes.subarray(3)));
    if (text === 'align-empty-block') res.write(sentence('synthesis',index,list));
    res.write(sentence('end',index,list));
  }
  const finish = () => res.end(event({finish_reason:'stop',audio:{data:'',url:'http://mock:9090/unused'}},11));
  if (text === 'align-cut') return setTimeout(()=>res.destroy(),100);
  if (text === 'align-missing-stop') return res.end();
  if (text === 'align-error') return res.end(event({finish_reason:'stop'},11)+'event:error\ndata:[DONE]\n\n');
  if (text === 'align-hold') {
    releaseAudio = finish;
    counts.alignReady = (counts.alignReady||0)+1;
    res.once('close',()=>{if (!res.writableEnded) counts.alignClosed = (counts.alignClosed||0)+1;});
    return;
  }
  finish();
}
let releaseText;
async function textStream(req, res, b, raw) {
  const responses = req.url === '/v1/responses';
  const usage = { prompt_tokens: 13, completion_tokens: 0, total_tokens: 13 };
  const length = (b.max_completion_tokens ?? b.max_output_tokens) === 64 || raw.includes('qa-sse-length');
  const data = (value) => 'data: ' + JSON.stringify(value) + '\r\n\r\n';
  const chunk = (delta, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
  const text = (delta) => data(responses ? { type: 'response.output_text.delta', delta } : chunk({ content: delta }));
  const secret = req.headers.authorization.slice(7);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  if (raw.includes('sse-reject')) {
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ usage, error: { message: secret + raw } }));
  }
  if (raw.includes('sse-json')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{}');
  }
  res.writeHead(raw.includes('sse-partial') ? 206 : 200, { 'content-type': 'text/event-stream; charset=utf-8' });
  res.once('close', () => {
    if (!res.writableEnded) counts.streamClosed = (counts.streamClosed || 0) + 1;
  });
  res.write(': ping\r\n\r\n' + data(responses
    ? { type: 'response.reasoning_text.delta', delta: secret }
    : chunk({ role: 'assistant', reasoning_content: secret })) + text(' \n'));
  if (raw.includes('sse-before')) return;
  if (raw.includes('sse-empty')) return res.end();
  if (raw.includes('sse-invalid')) return res.end('data: private-stream\n\n');
  if (raw.includes('sse-large')) return res.end('x'.repeat(4194305));
  const first = Buffer.from(text('你好'));
  const cut = first.indexOf('你') + 1;
  res.write(first.subarray(0, cut));
  await wait(8);
  res.write(first.subarray(cut));
  if (raw.includes('sse-barrier')) await new Promise((resolve) => {
    releaseText = resolve;
    res.once('close', resolve);
  });
  if (raw.includes('sse-blocked')) {
    const huge = text('x'.repeat(1024 * 1024));
    for (let i = 0; i < 38; i++) {
      if (!res.write(huge)) {
        const open = await new Promise((resolve) => {
          const close = () => resolve(false);
          res.once('close', close);
          res.once('drain', () => { res.off('close', close); resolve(true); });
        });
        if (!open) return;
      }
    }
    return;
  }
  if (raw.includes('sse-wait') || raw.includes('直接从一') && !length) return;
  if (raw.includes('sse-delay')) await wait(500);
  const snapshot = (usage) => data(responses
    ? { type: 'response.in_progress', response: { status: 'in_progress', usage } }
    : { choices: [], usage });
  res.write(snapshot({total_tokens: 3, prompt_tokens: -2, completion_tokens: 0.5}));
  if (raw.includes('sse-snapshot')) {
    res.write(text('先前已上报用量'));
    return;
  }
  if (raw.includes('sse-key')) return res.end(text(secret.slice(0, 12)) + text(secret.slice(12)));
  if (raw.includes('sse-error')) return res.end(data({
    type: 'error', requestId: 'untrusted', error: { message: raw + secret },
    usage: { prompt_tokens: 13, completion_tokens: -1, total_tokens: 13 },
  }));
  if (raw.includes('sse-missing')) return res.end();
  const more = '，世界🙂\n\ndata: {"type":"done"}';
  res.write(text(more));
  if (!responses) return res.end(
    data(chunk({}, length ? 'length' : 'stop')) + snapshot(usage) + 'data: [DONE]\n\n',
  );
  const status = length ? 'incomplete' : 'completed';
  const full = ' \n你好' + more;
  res.end(data({ type: 'response.output_text.done', text: full }) +
    data({ type: 'response.' + status, response: {
      status, usage, incomplete_details: length ? { reason: 'max_output_tokens' } : null,
      output: [{ type: 'reasoning' }, { type: 'message', status, role: 'assistant',
        content: [{ type: 'output_text', text: full }] }],
    } }));
}
// 仅保存固定故障场景。所有上游计数和标识仅在隔离栈内。
const designed = new Map();
let heldDesign;
let lastVoiceAction;
function customization(req, res, body, json) {
  const { action, prefix, voice_id: id, voice_prompt: scenario } = body.input;
  const model = 'qwen-audio-3.1-tts-plus';
  const reply = (output) => json({ request_id: crypto.randomUUID(), usage: { count: 1 }, output });
  const denied = (code, status = 400) => {
    res.statusCode = status;
    json({ code, message: 'qa-sensitive-error' });
  };
  if (req.method !== 'POST' || !req.headers.authorization?.startsWith('Bearer ') ||
      body.model !== 'voice-enrollment') return denied('BadRequest');
  counts[action] = (counts[action] ?? 0) + 1;
  if (action === 'create_voice') {
    if (Object.keys(body).sort().join() !== 'input,model,parameters' ||
        Object.keys(body.input).sort().join() !== 'action,language_hints,prefix,preview_text,target_model,voice_prompt' ||
        body.input.target_model !== model || !/^[a-zA-Z0-9]{10}$/.test(prefix) ||
        body.parameters.sample_rate !== 24000 || body.parameters.response_format !== 'wav')
      return denied('BadParameters');
    if (scenario === 'denied') return denied('Forbidden', 403);
    if (scenario === 'timeout') return;
    const voice = model + '-vd-' + prefix + '-' + crypto.randomUUID().replaceAll('-', '');
    const fail = scenario.startsWith('qa-') ? scenario : '';
    designed.set(voice, { fail, attempts: 0 });
    const create = () => reply({
      // 常规创建复现北京 Plus 的省略字段回执，单条查询再独立回显型号。
      ...(fail ? { target_model: fail === 'qa-wrong-model' ? 'other' : model } : {}),
      voice_id: fail === 'qa-prefix' ? voice.replace(prefix, 'xyz') :
        fail === 'qa-existing' ? designed.keys().next().value :
        fail === 'qa-system' ? 'longanlingxin_v3.1' : voice,
      preview_audio: { data: (fail === 'qa-broken' ? wav.subarray(0, 62) : wav).toString('base64'),
        sample_rate: 24000, response_format: 'wav' },
    });
    if (fail === 'qa-collision') {
      heldDesign = { voice, create };
      return;
    }
    return fail === 'qa-late' ? setTimeout(create, 900) : create();
  }
  if (Object.keys(body.input).sort().join() !== 'action,voice_id' ||
      Object.keys(body).sort().join() !== 'input,model') return denied('BadParameters');
  lastVoiceAction = { action, voice: id };
  const row = designed.get(id);
  if (!row) return denied('VoiceNotFound', 404);
  if (action === 'query_voice') {
    if (row.fail === 'qa-missing') return denied('VoiceNotFound', 404);
    const query = () => reply({
      ...(row.fail === 'qa-conflicting' || row.fail === 'qa-delete-conflicting' ? { error: { code: 'Denied' } } : {}),
      voice_id: row.fail === 'qa-query-id' ? id + 'x' : id,
      target_model: row.fail === 'qa-query-model' ? 'other' : model,
      status: ({ 'qa-deploying': 'DEPLOYING', 'qa-reject': 'UNDEPLOYED',
        'qa-expired': 'EXPIRED', 'qa-status': 'other' })[row.fail] ?? 'OK',
      voice_prompt: 'qa-sensitive-result', preview_text: 'qa-sensitive-text',
    });
    return row.fail === 'qa-slow-query' ? setTimeout(query, 900) : query();
  }
  if (action !== 'delete_voice') return denied('BadAction');
  if (!row.attempts++) {
    if (row.fail === 'qa-delete-deny') return denied('Denied', 403);
    if (row.fail === 'qa-delete-unknown' || row.fail === 'qa-delete-conflicting') return reply({ unexpected: true });
    if (row.fail === 'qa-delete-lost') {
      designed.delete(id);
      return json({ output: {} });
    }
    if (row.fail === 'qa-delete-timeout') return;
    if (row.fail === 'qa-slow-delete') return setTimeout(() => {
      designed.delete(id);
      reply({});
    }, 900);
  }
  designed.delete(id);
  reply({});
}
let visionBody;
const server = http
  .createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString(),
      url = req.url;
    const json = (obj) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(obj));
    };
    if ('x-studio-session' in req.headers || /aig[pcs]_[\w-]{43}/.test(raw + JSON.stringify(req.headers))) counts.leaked = true;
    if ('x-transcription-key' in req.headers || 'x-verify-capability' in req.headers || 'x-studio-target' in req.headers ||
        'x-error-details' in req.headers || 'x-failure-stage' in req.headers || 'x-original-request-id' in req.headers) counts.leaked = true;
    if (url === '/tool-sentinel') {
      counts.sentinel = (counts.sentinel || 0) + 1;
      return json({});
    }
    if (url === '/check-voice-action') {
      const { action, voice } = JSON.parse(raw);
      const match = action === lastVoiceAction?.action && voice === lastVoiceAction?.voice;
      lastVoiceAction = undefined;
      return json({ match });
    }
    if (url === '/held-design') return json({ voice: heldDesign?.voice });
    if (url === '/release-design') {
      heldDesign?.create();
      heldDesign = undefined;
      return json({});
    }
    if (url === '/stats') {
      // 计数快照之间会执行同步子进程，避免隔离测试复用上一次读数的空闲连接。
      res.setHeader('Connection', 'close');
      return json(counts);
    }
    if (url === '/vision-body') return json(visionBody);
    if (url === '/finish-text') {
      releaseText?.();
      return json({ok:true});
    }
    if (url === '/finish-audio') {
      releaseAudio?.();
      return json({ok:true});
    }
    if (url.startsWith('/docs/')) {
      counts[url] = (counts[url] || 0) + 1;
      if (
        req.method !== 'GET' ||
        raw ||
        ['authorization', 'cookie', 'x-api-key', 'x-goog-api-key', 'x-studio'].some(
          (h) => req.headers[h],
        )
      ) {
        res.writeHead(403);
        return res.end();
      }
      if (url === '/docs/redirect') {
        res.writeHead(302, { location: '/docs/followed' });
        return res.end();
      }
      if (url === '/docs/json') return json({ method: 'POST' });
      if (url.startsWith('/docs/dynamic?')) {
        res.setHeader('content-type', 'text/html');
        return res.end(
          '<div id="app">POST /other model default</div><script type="module" src="/docs/app.js"></script>',
        );
      }
      if (url === '/docs/app.js') {
        res.setHeader('content-type', 'text/javascript');
        return res.end(`
          const item = new URL(location.href).searchParams.get('item');
          document.cookie='private=1';
          const previous=localStorage.getItem('sample');
          localStorage.setItem('sample',item);
          const blocked=await Promise.allSettled([
            fetch('/docs/unsafe',{method:'POST',body:'no'}),
            fetch('/docs/redirect'),
            fetch('http://127.0.0.1:8080/health',{mode:'no-cors'})
          ]);
          if(previous || blocked.some(r=>r.status==='fulfilled')) throw new Error('not isolated');
          const doc=await fetch('/docs/spec?item='+encodeURIComponent(item),{headers:{Authorization:'Bearer demo'}}).then(x=>x.json());
          document.getElementById('app').innerHTML='<main>'+doc.text+' '+location.hash+'<p>Authorization: Bearer &lt;API Key&gt;</p></main>';
        `);
      }
      if (url === '/docs/spec?item=example')
        return json({ text: 'POST /images/new model example' });
      const imageDoc =
        url === '/docs/image' || url === '/docs/image?leaf=c%3A1793871933171&title=Image%20API';
      if (imageDoc || url === '/docs/empty') {
        res.setHeader('content-type', 'text/html; charset=UTF-8');
        const example = imageDoc
          ? '<h2>DOCS_IMAGE_EXAMPLE</h2><p>POST http://mock:9090/v1/images/generations</p>' +
            '<pre>{&quot;prompt&quot;:&#34;清晨&#x22;}</pre><p>images: data[].b64_json</p>' +
            '<pre>Authorization: Bearer &lt;token&gt;\nAPI_KEY = "sk-your-api-key"\n' +
            'Bearer sk-xxx）\n{"b64_json":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA..."}</pre>'
          : '';
        return res.end(
          '<head><title>hidden</title></head><body><style>hidden</style>' +
            (url === '/docs/image' ? '<script src="/docs/analytics">hidden</script>' : '') +
            '<!-- hidden -->' +
            example +
            '</body>',
        );
      }
      res.setHeader('content-type', url === '/docs/md' ? 'text/markdown' : 'text/plain');
      if (url === '/docs/secret')
        return res.end('Authorization: Bearer <token>\npassword: ' + 'x'.repeat(12));
      if (url === '/docs/large') return res.end('x'.repeat(1024 * 1024 + 1));
      if (url === '/docs/long') return res.end('x'.repeat(32001));
      if (url === '/docs/invalid') return res.end(Buffer.from([255]));
      return res.end('## POST');
    }
    if (url === '/twice-download') {
      counts.twiceDownloads = (counts.twiceDownloads ?? 0) + 1;
      if (counts.twiceDownloads === 1) return;
      return res.end(pic);
    }
    if (url === '/output-block') {
      counts.blocked = (counts.blocked || 0) + 1;
      if (counts.blocked === 1) return;
      return res.end(pic);
    }
    if (url === '/recheck-block') {
      counts.recheckBlocked = (counts.recheckBlocked ?? 0) + 1;
      return;
    }
    if (url === '/check-download') {
      counts.checkDownloads = (counts.checkDownloads ?? 0) + 1;
      if (req.headers.authorization || counts.checkDownloads === 1) return res.destroy();
      return res.end(pic);
    }
    if (['/image', '/recovery-image', '/recheck-image'].includes(url)) {
      if (url !== '/image') counts[url] = (counts[url] ?? 0) + 1;
      if (req.headers.authorization) {
        res.writeHead(403);
        return res.end();
      }
      res.setHeader('content-type', 'image/png');
      return res.end(pic);
    }
    if (url === '/anonymous-image') {
      if (req.headers.authorization || req.headers['x-access']) {
        res.writeHead(403);
        return res.end();
      }
      return json({ data: [{ b64_json: data }] });
    }
    if (url === '/expired') {
      res.writeHead(410);
      return res.end();
    }
    if (url === '/voice.wav' || url.startsWith('/voice/')) {
      counts.downloads = (counts.downloads || 0) + 1;
      const forbidden = ['authorization', 'cookie', 'x-api-key', 'x-goog-api-key', 'x-access'];
      if (req.method !== 'GET' || raw || forbidden.some((h) => req.headers[h])) {
        counts.unsafeDownloads = (counts.unsafeDownloads || 0) + 1;
        res.writeHead(403);
        return res.end();
      }
      if (url === '/voice.wav') return res.end(wav);
      const [, , format, rate, scenario] = url.split('/');
      if (scenario === 'read-again' && !counts.retriedVoice) {
        counts.retriedVoice = true;
        res.writeHead(503);
        return res.end();
      }
      if (scenario === 'redirect-audio') {
        res.writeHead(302, { location: '/voice.wav' });
        return res.end();
      }
      if (scenario === 'unavailable') {
        res.writeHead(503);
        return res.end();
      }
      if (scenario === 'range') res.writeHead(206);
      if (scenario === 'short-transfer') {
        const file = voiceFile(format, Number(rate), scenario);
        res.writeHead(200, { 'Content-Length': file.length });
        return res.end(file.subarray(0, -2));
      }
      return res.end(voiceFile(format, Number(rate), scenario));
    }
    if (url === '/v1/images/generations' && req.method === 'HEAD') {
      res.writeHead(!req.headers.authorization && !req.headers['x-api-key'] && !raw ? 405 : 400);
      return res.end();
    }
    if (!req.headers.authorization && !req.headers['x-api-key'] && !req.headers['x-goog-api-key']) {
      res.writeHead(401);
      return res.end();
    }
    counts[url] = (counts[url] || 0) + 1;
    const multi = req.headers['content-type']?.includes('multipart');
    const b = multi || !raw ? {} : JSON.parse(raw);
    if (url === '/api/v1/services/aigc/multimodal-generation/generation' &&
        b.model === 'qwen-audio-3.1-asr-flash') {
      const message = b.input?.messages?.[0];
      const content = message?.content?.[0];
      const format = b.parameters?.format;
      const uri = content?.input_audio?.data ?? '';
      const prefix = 'data:audio/' + (format === 'wav' ? 'wav' : 'mpeg') + ';base64,';
      const bytes = Buffer.from(uri.slice(prefix.length), 'base64');
      if (req.method !== 'POST' || !req.headers.authorization?.startsWith('Bearer ') ||
          req.headers['x-dashscope-sse'] !== 'disable' ||
          !req.headers['content-type']?.startsWith('application/json') ||
          Object.keys(b).sort().join(',') !== 'input,model,parameters' ||
          Object.keys(b.parameters ?? {}).join(',') !== 'format' ||
          b.input?.messages?.length !== 1 || message?.role !== 'user' ||
          message?.content?.length !== 1 || content?.type !== 'input_audio' ||
          raw.includes('secret-name') || uri !== prefix + bytes.toString('base64') ||
          !(format === 'wav' ? bytes.toString('ascii', 0, 4) === 'RIFF'
            : format === 'mp3' && bytes.equals(fakeMP3))) {
        res.writeHead(422);
        return res.end();
      }
      const flag = bytes.subarray(-4).toString();
      const output = { text: '第一句。后一句。', sentence: { text: '后一句。', sentence_end: flag !== 'PART' } };
      if (flag === 'FAIL') return json({ code: 'BadRequest', message: 'should-not-escape', output });
      if (flag === 'MISS') return json({ text: 'should-not-escape' });
      if (flag === 'RANG') res.statusCode = 206;
      if (flag === 'BUSY') output.status = 'processing';
      if (flag === 'TYPE') output.sentence.sentence_end = 'false';
      return json({ output, usage: { input_tokens: 4, output_tokens: 3, total_tokens: 7, duration: 1 } });
    }
    if (
      url === '/v1/images/generations' &&
      b.model === 'gpt-image-2' &&
      (b.prompt === 'async-draft' || b.prompt === 'async-inline')
    ) {
      const edit = b.prompt === 'async-inline';
      const fields = 'model,n,prompt,quality,resolution,size';
      if (
        req.method !== 'POST' ||
        !req.headers.authorization?.startsWith('Bearer ') ||
        Object.keys(b).sort().join(',') !== (edit ? 'image_urls,' + fields : fields) ||
        (edit &&
          (!Array.isArray(b.image_urls) ||
            b.image_urls.length !== 2 ||
            !b.image_urls.every((v) => v === 'data:image/png;base64,' + data))) ||
        b.n !== 2 ||
        b.size !== '16:9' ||
        b.resolution !== '4K' ||
        b.quality !== 'medium'
      ) {
        res.writeHead(422);
        return res.end();
      }
      return json({ id: 'draft-job' });
    }
    if (url === '/v1/tasks/draft-job' && req.method === 'GET' && req.headers.authorization) {
      return json({
        status: 'completed',
        result_data: Array(2).fill({ url: 'http://mock:9090/image' }),
      });
    }
    if (url === '/v1/images/generations' && b.model === 'gpt-image-2.5-flare') {
      if (
        req.method !== 'POST' ||
        !/^Bearer [\w-]+$/.test(req.headers.authorization || '') ||
        req.headers['content-type'] !== 'application/json' ||
        !req.headers['user-agent'] ||
        Object.keys(b).sort().join(',') !== 'model,n,output_format,prompt,quality' ||
        b.n !== 1 ||
        b.quality !== 'auto' ||
        b.output_format !== 'png'
      ) {
        res.statusCode = 422;
        return json({ error: { message: 'invalid parameters' } });
      }
      if (b.prompt === 'delayed-auth') {
        // Send the status before the 1 s client deadline, but leave less than
        // the diagnostic read timeout for the unfinished response body.
        await new Promise((r) => setTimeout(r, 150));
        res.writeHead(401, { 'content-type': 'application/json' });
        res.write('{"error":{"message":"should-not-escape');
        await new Promise((r) => setTimeout(r, 1400));
        return res.end('"}}');
      }
      if (b.prompt === 'no-channel' || b.prompt === 'bad-auth') {
        res.statusCode = b.prompt === 'no-channel' ? 503 : 401;
        // No part of an arbitrary upstream error may cross into the job or ledger.
        return json({
          error: {
            message:
              b.prompt === 'no-channel'
                ? 'No available channel for model / should-not-escape'
                : 'incorrect api key / should-not-escape',
          },
        });
      }
    }
    if (
      url === '/api/v3/images/generations' &&
      !b.image?.[0]?.startsWith('data:image/png;base64,')
    ) {
      res.writeHead(400);
      return res.end();
    }
    if (url === '/v1/audio/transcriptions' && multi) {
      if (
        !raw.includes('name="model"') ||
        !raw.includes('name="file"; filename="voice.') ||
        !raw.includes('name="response_format"') ||
        raw.includes('secret-name')
      ) {
        res.writeHead(400);
        return res.end();
      }
      const fields = await new Response(Buffer.concat(chunks), {
        headers: { 'content-type': req.headers['content-type'] },
      }).formData();
      const file = fields.get('file');
      const data = Buffer.from(await file.arrayBuffer());
      const wave = data.toString('ascii', 0, 4) === 'RIFF';
      const flag = data.subarray(-4).toString();
      const model = fields.get('model');
      if (['gpt-transcribe','whisper-1','gpt-4o-transcribe-diarize'].includes(model)) {
        // 只检查预定的隔离用例，不把热词、文件名或请求内容存入统计。
        const expected = new FormData();
        expected.set('model', model);
        expected.set('response_format', 'json');
        if (model === 'gpt-transcribe' && ['HOTS','ENGL'].includes(flag)) {
          expected.set('languages[]', flag === 'HOTS' ? 'zh' : 'en');
          if (flag === 'HOTS') {
            expected.append('keywords[]', '取景样词');
            expected.append('keywords[]', 'Codexu');
          }
          expected.set('prompt', flag === 'HOTS'
            ? '请使用自然的中文标点符号。' : 'Please use natural English punctuation.');
        }
        const basicCheck = fields.get('response_format') === 'json' &&
          ['FAIL','NONE','QERR','Q206','QHAL','QSPC'].includes(flag);
        if (model === 'whisper-1' && flag !== 'BASE' && !basicCheck) {
          if (flag === 'LANG' || flag === 'BOTH') expected.set('language', 'zh');
          if (flag !== 'LANG') {
            expected.set('response_format', 'verbose_json');
            if (flag !== 'WORD') expected.append('timestamp_granularities[]', 'segment');
            if (flag === 'BOTH' || flag === 'WORD') expected.append('timestamp_granularities[]', 'word');
          }
        }
        if (model === 'gpt-4o-transcribe-diarize') {
          if (flag !== 'BASE') expected.set('response_format', 'diarized_json');
          expected.set('chunking_strategy', 'auto');
        }
        if (file.name !== (wave ? 'voice.wav' : 'voice.mp3') ||
          file.type !== (wave ? 'audio/wav' : 'audio/mpeg') ||
          [...fields.keys()].sort().join() !== ['file', ...expected.keys()].sort().join() ||
          [...expected.keys()].some(k => JSON.stringify(fields.getAll(k)) !== JSON.stringify(expected.getAll(k)))) {
          res.statusCode = 400;
          return json({error: 'invalid form'});
        }
        const usage = { input_tokens: 5, output_tokens: 2, total_tokens: 7 };
        if (flag === 'HOLD') {
          await new Promise(r => setTimeout(r, 900));
          return json({usage, text: '延迟转写'});
        }
        if (flag === 'BASE') return json({ usage, text: '基础文字' });
        if (flag === 'QERR') return json({usage, text:'半段',error:{}});
        if (flag === 'QHAL') return json({usage, text:'半段',status:'queued'});
        if (flag === 'QSPC') return json({usage, text:'   '});
        if (flag === 'Q206') {
          res.statusCode = 206;
          return json({usage, text:'半段'});
        }
        if (flag === 'HUGE') return json({ usage, text: '大'.repeat(400000) });
        if (flag === 'LONG') {
          if (data.length !== 24000000) return json({ error: 'size' });
          await new Promise(r => setTimeout(r, 500));
          return json({ usage, text: '长录音完整' });
        }
        if (flag === 'STAT') return json({usage, text:'错误正文', status:'failed'});
        if (flag === 'CASE') return json({usage, text:'错误正文', status:' FAILED '});
        if (['BILL', 'PAID', 'CUTS'].includes(flag)) {
          res.writeHead(flag === 'BILL' ? 403 : 200, {'Content-Type':'application/json'});
          const body = JSON.stringify(flag === 'BILL' ? { usage, error:'should-not-escape' }
            : { usage, text: '尚未结束' });
          res.write(flag === 'CUTS' ? body.slice(0, -1) : body, () => {
            counts.asrUsage = (counts.asrUsage || 0) + 1;
          });
          return;
        }
        if (flag === 'WAIT') {
          res.once('close', () => { counts.asrClosed = (counts.asrClosed || 0) + 1; });
          return;
        }
        if (flag === 'LATE') await new Promise(r => setTimeout(r, 700));
        if (flag === 'DENY') res.statusCode = 403;
        if (flag === 'PART') res.statusCode = 206;
        if (flag === 'RNGE') res.setHeader('Content-Range', 'bytes 0-1/50');
        if (flag === 'DENY' || flag === 'MIXD') return json({ usage, text:'错误正文', error:'should-not-escape' });
        if (flag === 'LATE' || flag === 'FAIL') return json({ usage, text:5 });
        if (flag === 'MISS') return json({ usage });
        if (flag === 'JSON') return res.end('{');
        if (flag === 'LEAK') return json({usage, text:req.headers.authorization});
        if (flag === 'NONE' || (wave && data.subarray(44).every(v => !v)))
          return json({ text:'', usage, segments:[], words:[] });
        const text = '早上好。再见！';
        const segments = [
          { start:0.05, end:0.36, text:'早上好。' },
          { start:0.62, end:0.95, text:'再见！' },
        ];
        if (flag === 'PAST') segments[1].end = 1.2;
        if (flag === 'GAPS') segments[1].text = '错配';
        if (flag === 'LOST') return json({ text, usage });
        if (model === 'gpt-4o-transcribe-diarize')
          return json({usage, text:'A: 早上好。\nB: 再见！', segments:segments.map((s,i) => ({ ...s, speaker:i?'B':'A' }))});
        if (model === 'whisper-1' && flag !== 'LANG') {
          const words = [{start:0.08,end:0.16,word:'早上'}, {start:0.17,end:0.34,word:'好'},
            {start:0.65,end:0.94,word:'再见'}];
          return json({text, usage, language:'chinese', ...(flag !== 'WORD' && {segments}),
            ...(['WORD','BOTH'].includes(flag) && {words})});
        }
        return json({text, usage, ...(model === 'gpt-transcribe' && {languages:[{code:'zh'}]})});
      }
      if (
        [...fields.keys()].sort().join() !== 'file,model,response_format' ||
        fields.get('response_format') !== 'json' ||
        file.name !== (wave ? 'voice.wav' : 'voice.mp3') ||
        file.type !== (wave ? 'audio/wav' : 'audio/mpeg')
      ) {
        res.writeHead(400);
        return res.end();
      }
      if (flag === 'SLOW' || flag === 'LATE') await new Promise((r) => setTimeout(r, 1500));
      if (flag === 'LATE' || flag === 'FAIL') return json({ text: 5 });
      if (flag === 'MISS') return json({ raw: 'should-not-escape' });
      if (flag === 'DENY') {
        res.writeHead(403);
        return res.end('should-not-escape');
      }
      if (flag === 'NONE') return json({ text: '' });
      if (fields.get('model') === 'private-asr') return json({ text: '私有样本', usage: { total_tokens: 7 } });
      if (raw.includes('empty-asr')) return json({ text: '' });
      if (raw.includes('invalid-asr')) return json({ unexpected: true });
      return json({
        text: '早上好',
        usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
      });
    }
    if (url === '/v1/audio/speech' && b.voice) {
      if (b.input === 'preview-denied') {
        res.writeHead(403);
        return res.end('should-not-escape');
      }
      if (b.input === 'preview-timeout' || b.input === 'preview-body-timeout') {
        if (b.input === 'preview-body-timeout') res.write(frame);
        await new Promise((r) => setTimeout(r, 1500));
      }
      if (b.input === 'project-default' && b.voice !== 'nova') return json({error:'voice'});
      if (b.input === 'verify-delayed') await new Promise((r) => setTimeout(r, 800));
      if (b.input === 'wrong-default') return res.end(wav);
      if (b.response_format === 'wav' && b.model === 'invalid-float') {
        const invalid = Buffer.from(wav);
        invalid.writeUInt16LE(3, 20);
        invalid.writeUInt32LE(96000, 28);
        invalid.writeUInt16LE(4, 32);
        invalid.writeUInt16LE(32, 34);
        invalid.writeFloatLE(NaN, 44);
        return res.end(invalid);
      }
      if (b.response_format === 'wav') return res.end(wav);
      if (b.response_format !== 'mp3') return json({ error: 'format' });
      if (b.input === 'broken-audio') return res.end(wav.subarray(0, 50));
      if (['early-audio', 'cancel-audio', 'play-before-end'].includes(b.input)) {
        const cutoff = b.input === 'play-before-end' ? 32 * 417 : 417;
        res.setHeader('content-type', 'audio/mpeg');
        res.write(fakeMP3.subarray(0, 12));
        res.write(fakeMP3.subarray(12, cutoff));
        releaseAudio = () => res.end(fakeMP3.subarray(cutoff));
        res.on('close', () => {
          if (!res.writableEnded) counts.cancelledAudio = (counts.cancelledAudio || 0) + 1;
          releaseAudio = undefined;
        });
        return;
      }
      if (b.input === 'late-failure') {
        res.write(frame);
        setTimeout(() => res.end(frame.subarray(0, 14)), 150);
        return;
      }
      return res.end(fakeMP3);
    }
    if (url === '/v1/t2a_v2' && b.voice_setting.voice_id && b.output_format === 'hex') {
      if (b.text === 'envelope-failure') return json({ base_resp: { status_code: 1004 } });
      const mono = Buffer.alloc(576); // MPEG-1, 128 kbps, 32 kHz
      mono.set([0xff, 0xfb, 0x98, 0xc0]);
      const file = Buffer.concat(Array(40).fill(mono));
      return json({ data: { status: b.text === 'partial' ? 1 : 2, audio: file.toString('hex') } });
    }
    if (
      url.endsWith('/multimodal-generation/generation') &&
      b.input?.messages?.[0]?.content?.[1]?.image?.startsWith('data:image/png;base64,')
    )
      return json({
        output: { choices: [{ message: { content: [{ image: 'http://mock:9090/image' }] } }] },
        usage: { image_count: 1 },
      });
    if (url === '/api/v1/services/audio/tts/customization') return customization(req, res, b, json);
    if (url === '/api/v1/services/audio/tts/SpeechSynthesizer') {
      lastVoiceAction = { action: 'speech', voice: b.input?.voice };
      const test = b.input.text;
      if (test === 'pcm-json') return json({ code: 'reject', message: raw, usage: { total_tokens: 7 } });
      if (test === 'pcm-auth' || test === 'pcm-reject') {
        res.statusCode = test === 'pcm-auth' ? 401 : 400;
        return json({ message: raw + req.headers.authorization, usage: {total_tokens:7} });
      }
      if (test === 'pcm-timeout' || test === 'pcm-wait') {
        res.once('close', () => { counts.pcmClosed = (counts.pcmClosed || 0) + 1; });
        return;
      }
      if (test === 'pcm-controls' && (b.input.voice !== 'xunanchuan_v3.1' ||
          b.input.format !== 'wav' || b.input.rate !== 1.2 || b.input.pitch !== 0.8 ||
          b.input.volume !== 0 || b.input.instruction !== '请用开心的语气朗读。' ||
          JSON.stringify(b.input.language_hints) !== '["zh"]')) {
        res.statusCode = 400;
        return res.end();
      }
      if (req.headers['x-dashscope-sse'] === 'enable' && b.input.format === 'wav') {
        if (b.input.word_timestamp_enabled === true) return alignmentStream(res,b.input);
        const bytes = voiceFile(test === 'pcm-mp3' ? 'mp3' : 'wav',
          test === 'pcm-rate' ? 16000 : b.input.sample_rate, test);
        res.setHeader('Content-Type', 'text/event-stream');
        const event = (data, stop=false) => 'data:' + JSON.stringify({
          output: {audio:{data:data.toString('base64')}, finish_reason:stop ? 'stop':'null'},
          usage: {total_tokens:stop ? 11 : 4},
        }) + '\r\n\r\n';
        if (test === 'pcm-empty') return res.end(event(bytes.subarray(0,44),true));
        if (test === 'pcm-nested') {
          res.write(event(Buffer.concat([bytes.subarray(0,44),wav.subarray(0,2)])));
          return res.end(event(wav.subarray(2), true));
        }
        res.write(event(bytes.subarray(0,3)));
        res.write(event(bytes.subarray(3,45)));
        res.write(event(bytes.subarray(45,57)));
        const finish = () => res.end(event(bytes.subarray(57),true));
        if (test === 'pcm-early' || test === 'pcm-cancel') {
          releaseAudio = finish;
          res.once('close', () => { if (!res.writableEnded) counts.pcmClosed = (counts.pcmClosed || 0)+1; });
          return;
        }
        if (test === 'pcm-half-stop')
          return setTimeout(() => res.end(event(Buffer.alloc(0),true).trimEnd()+'\n'),100);
        if (test === 'pcm-error-done')
          return setTimeout(() => res.end(event(Buffer.alloc(0),true)+'event:error\ndata:[DONE]\n\n'),100);
        if (test === 'pcm-conflict')
          return setTimeout(() => res.end(event(Buffer.alloc(0),true)+'data:{"code":"Error","usage":{"total_tokens":12}}\n\n'),100);
        if (test === 'pcm-missing') return setTimeout(() => res.end(),100);
        if (test === 'pcm-cut') return setTimeout(() => res.destroy(),100);
        if (test === 'pcm-error') return setTimeout(() => res.end('data:{"code":"Error","usage":{"total_tokens":8}}\n\n'),100);
        return finish();
      }
      if (req.headers['x-dashscope-sse'] === 'enable') {
        if (
          b.input.format !== 'mp3' ||
          b.input.rate !== 1.2 ||
          b.input.pitch !== 1.1 ||
          b.input.sample_rate !== 24000 ||
          b.input.volume !== 0 ||
          b.input.instruction !== 'demo'
        )
          return res.end();
        res.setHeader('content-type', 'text/event-stream');
        const payload = mp3Frame(b.input.text === 'wrong-rate' ? 16000 : 24000);
        const packet =
          'data:' +
          JSON.stringify({
            output: { audio: { data: payload.toString('base64') } },
            usage: { total_tokens: 2 },
          }) +
          '\r\n\r\n';
        res.write(packet.slice(0, 12));
        res.write(packet.slice(12) + packet.repeat(39));
        if (b.input.text === 'missing-stop') return setTimeout(() => res.end(), 120);
        return res.end(
          'data:' +
            JSON.stringify({ output: { finish_reason: 'stop' }, usage: { total_tokens: 6 } }) +
            '\n\n',
        );
      }
      if (
        b.model !== 'qwen-audio-3.1-tts-plus' ||
        !designed.has(b.input?.voice) && ![
          'longanlingxin_v3.1',
          'xunanchuan_v3.1',
          'longanhuan_v3.1',
          'longanfengyue_v3.1',
          'kept-custom',
        ].includes(b.input?.voice) ||
        !req.headers.authorization?.startsWith('Bearer ')
      ) {
        res.writeHead(400);
        return res.end();
      }
      const { format = 'wav', sample_rate = 24000, text } = b.input;
      if (!['mp3', 'wav'].includes(format) || ![16000, 24000].includes(sample_rate))
        return json({ code: 'options' });
      if (text === 'bad-envelope') return json({ output: { finish_reason: 'stop', audio: {} } });
      const rate = text === 'wrong-rate' ? 16000 : sample_rate;
      const kind = text === 'wrong-format' ? 'mp3' : format;
      if (text === 'read-again' && (b.input.voice !== 'xunanchuan_v3.1' || b.input.instruction !== 'preview-direction')) {
        res.writeHead(400);
        return res.end();
      }
      const cases = ['redirect-audio', 'read-again', 'metadata', 'unavailable', 'truncated', 'range', 'unaligned', 'short-transfer'];
      const scenario = cases.includes(text) ? text : 'normal';
      return json({
        ...(text === 'read-again' ? { usage: { total_tokens: 9 } } : {}),
        output: {
          finish_reason: text === 'partial' ? 'null' : 'stop',
          audio: { url: 'http://mock:9090/voice/' + [kind, rate, scenario].join('/') },
        },
      });
    }
    if (
      url.endsWith('/multimodal-generation/generation') &&
      b.input?.voice &&
      !b.model.startsWith('qwen-audio-')
    )
      return json({ output: { finish_reason: 'stop', audio: { url: 'http://mock:9090/voice.wav' } } });
    if (b.model === 'gpt-6.3-astra' && ['/v1/responses', '/v1/chat/completions'].includes(url)) {
      visionBody = b;
      const test = req.headers.authorization?.slice(7) ?? '';
      if (b.stream) return textStream(req, res, b, raw + (test.startsWith('qa-sse-') ? test : ''));
      if (test === 'qa-chat-queued')
        return json({status:'queued', choices:[{message:{content:'半段'}}], usage:{total_tokens:3}});
      if (test === 'qa-sample-denied') {
        res.statusCode = 403;
        return json({error: {message: 'private-response'},usage: {total_tokens:7}});
      }
      const usage = { prompt_tokens: 13, completion_tokens: 0, total_tokens: 13 };
      if (raw.includes('vision-reject')) {
        res.statusCode = 403;
        return json({ error: { message: raw }, usage });
      }
      if (raw.includes('vision-failed') || raw.includes('vision-error') || raw.includes('vision-cancelled')) {
        return json({
          status: raw.includes('vision-failed') ? 'failed' : raw.includes('vision-cancelled') ? 'cancelled' : 'completed',
          error: raw.includes('vision-error') ? { message: 'private-partial' } : null,
          output: [{ type:'message', content: [{ type:'output_text', text:'private-partial' }] }],
          usage,
        });
      }
      if (raw.includes('vision-malformed')) return res.end('broken');
      if (raw.includes('vision-disconnect')) return res.destroy();
      if (raw.includes('vision-timeout')) return;
      if (raw.includes('vision-delay')) await new Promise((resolve) => setTimeout(resolve, 650));
      if (b.tools) {
        const name = b.tool_choice?.function?.name ?? b.tools[0].function.name;
        const round = b.messages.filter((m) => m.tool_calls).length;
        const secret = req.headers.authorization.slice(7);
        const plain = b.tool_choice === 'none' || raw.includes('tool-plain');
        const calls = ['A','B'].map((slot) => ({
          id: 'round_' + round + '_' + slot,
          type: 'function',
          function: {
            name,
            arguments: JSON.stringify({
              slot: name === 'fetch' && slot === 'A' ? 'http://mock:9090/tool-sentinel' : slot,
            }),
          },
        }));
        if (raw.includes('tool-bad')) calls[1].function.arguments = '{"slot":"private-bad"}';
        if (raw.includes('tool-secret')) calls[0].id = secret;
        if (raw.includes('tool-unknown')) calls[1].function.name = 'not_declared';
        if (raw.includes('tool-pending')) res.statusCode = 202;
        if (raw.includes('tool-partial')) res.statusCode = 206;
        if (raw.includes('tool-range')) res.setHeader('content-range', 'bytes 0-9/10');
        if (raw.includes('tool-duplicate')) return res.end('{"error":{},"error":null,"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":"private"}}]}');
        return json({
          choices: [{
            index: 0,
            finish_reason: raw.includes('tool-length') ? 'length' : plain ? 'stop' : 'tool_calls',
            message: {
              role: 'assistant',
              content: plain ? 'mock final' : raw.includes('tool-empty-text') ? '' : round ? null : 'private-explanation',
              ...(plain ? {} : { tool_calls: calls }),
            },
          }],
          usage,
        });
      }
      const format = b.response_format ?? b.text?.format;
      if (format) {
        const schema = format.json_schema ?? format;
        let detection;
        if (schema.name === 'image_detect') {
          const input = JSON.parse((b.input ?? b.messages).at(-1).content[1].text);
          const name = input.keypoints?.[0];
          const pt = { name, x: 80, y: 60 };
          const bbox = { left: 40, top: 20, right: 120, bottom: 100 };
          const item = { label: 'red', bbox, keypoints: name ? [pt] : [] };
          const parts = (b.input ?? b.messages).at(-1).content;
          if (raw.includes('echo-instruction')) item.label = b.instructions ?? b.messages[0].content;
          if (raw.includes('echo-input')) item.label = parts[1].text;
          if (raw.includes('echo-photo')) item.label = (b.input ? parts[0].image_url : parts[0].image_url.url).split(',')[1];
          if (raw.includes('edge-x')) pt.x = 320;
          if (raw.includes('edge-y')) pt.y = 200;
          if (raw.includes('bad-box')) bbox.left = 120;
          if (raw.includes('out-box')) bbox.right = 9999;
          if (raw.includes('out-point')) pt.y = -0.1;
          if (raw.includes('bad-name')) pt.name = 'private-point';
          if (raw.includes('dup-name')) item.keypoints.push(pt);
          if (raw.includes('bad-key')) item.label = req.headers.authorization.slice(7);
          const count = raw.includes('no-match') ? 0 : raw.includes('too-many') ? 33 :
            raw.includes('two-items') ? 2 : 1;
          detection = JSON.stringify({ objects: Array(count).fill(item) });
          if (raw.includes('infinite')) detection = detection.replace('"x":80', '"x":1e400');
          if (raw.includes('detect-pending')) res.statusCode = 202;
        }
        const result = schema.name === 'compare_images'
          ? { images: [{ color: 'red' }, { color: 'blue' }], difference: 'mock' }
          : { city: '上海', count: 2 };
        const text = raw.includes('struct-invalid') ? '{"count":"2"}'
          : raw.includes('struct-empty') ? '' : detection ?? JSON.stringify(result);
        if (raw.includes('struct-partial')) res.statusCode = 206;
        if (raw.includes('struct-range')) res.setHeader('content-range', 'bytes 0-100/200');
        const truncated = raw.includes('struct-length');
        const refusal = raw.includes('struct-refusal') ? 'private-refusal' : null;
        const conflict = raw.includes('detect-conflict') ? { status: 'incomplete' }
          : raw.includes('detect-refusal') ? { type: 'refusal' } : {};
        if (url === '/v1/responses') {
          const content = [{ type: 'output_text', text, ...conflict }];
          if (refusal) content.push({ type: 'refusal', refusal });
          return json({
            status: truncated ? 'incomplete' : 'completed',
            output: [{ type: 'message', status: 'completed', role: 'assistant', content }],
            usage,
          });
        }
        return json({
          choices: [{
            finish_reason: truncated ? 'length' : 'stop',
            message: { role: 'assistant', content: text, refusal, ...conflict },
          }],
          usage,
        });
      }
      const text = raw.includes('vision-empty') ? '' :
        raw.includes('只回答图中方块的颜色') ? 'red' :
        raw.includes('按图片顺序给出') ? 'red, blue' : 'image reply';
      return json(url === '/v1/responses'
        ? { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage }
        : { choices: [{ finish_reason: 'stop', message: { content: text } }], usage });
    }
    if (url === '/v1/responses' && b.input?.length)
      return json({
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Responses OK' }] }],
      });
    if (
      url.endsWith(':generateContent') &&
      b.generationConfig?.responseModalities?.[0] === 'AUDIO' &&
      b.generationConfig.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName
    ) {
      const text = b.contents[0].parts[0].text;
      let rawPcm = audio;
      if (text === 'odd-pcm') rawPcm = audio.subarray(1);
      if (text === 'mp3-as-pcm') rawPcm = fakeMP3;
      if (text === 'short-mp3-as-pcm') rawPcm = fakeMP3.subarray(0, -2);
      if (text === 'wrapped' || text === 'truncated' || text === 'max-tokens') {
        const data = (text === 'truncated' ? wav.subarray(0, 50) : wav).toString('base64');
        return json({
          candidates: [
            {
              finishReason: text === 'max-tokens' ? 'MAX_TOKENS' : 'STOP',
              content: { parts: [{ inlineData: { mimeType: 'audio/wav', data } }] },
            },
          ],
        });
      }
      return json({
        usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 6, totalTokenCount: 8 },
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'audio/L16;codec=pcm;rate=24000',
                    data: rawPcm.toString('base64'),
                  },
                },
              ],
            },
          },
        ],
      });
    }
    if (
      url.endsWith(':generateContent') &&
      !b.generationConfig?.responseModalities &&
      b.contents?.length
    )
      return json({
        candidates: [{ content: { parts: [{ text: 'Gemini OK' }] } }],
        usageMetadata: { totalTokenCount: 15 },
      });
    if (url === '/v1/messages' || url.endsWith('/chat/completions')) {
      const message = b.messages?.at(-1)?.content;
      if (message === 'only-receipt') {
        res.statusCode = 202;
        return json({ id: 'upstream-private' });
      }
      if (message === 'no-product') {
        res.statusCode = 204;
        return res.end();
      }
      if (message === 'verify-delayed') await new Promise((r) => setTimeout(r, 1500));
      if (message === 'verify-reject') {
        res.statusCode = 403;
        return json({ error: { message: 'upstream-private' } });
      }
      if (message === 'verify-length') return json({choices:[{message:{content:'short'},finish_reason:'length'}]});
      const template = {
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
      };
      if (raw.includes('GET_WITH_FILE')) {
        template.method = 'GET';
        template.refs = { mode: 'multipart', max: 1, path: 'image' };
      }
      if (raw.includes('FORBIDDEN_HEADER')) template.headers = { 'Content-Type': 'text/plain' };
      if (raw.includes('PARTIAL_DRAFT')) {
        delete template.images;
        template.editRoute = '/v1/images/edits';
        template.refs = { path: 'source', max: 2 };
        template.error = { code:'code', message:'message' };
        template.poll = { id: 'task.id', status: 'state', done: 'done', failed: 'failed' };
      }
      if (raw.includes('NO_ERROR_SAMPLE')) template.error = null;
      if (raw.includes('JSON_HEADER_EXAMPLE'))
        template.headers = { 'Content-Type': 'application/json' };
      if (raw.includes('ASYNC_IMAGE_DOCUMENT')) {
        if (raw.includes('account@example.invalid') || !raw.includes('result_data'))
          return json({ error: { message: 'Incorrect document text' } });
        // 模拟文本模型保留了厂商上限和示例图片，但遗漏站点、模型和异步响应。
        template.headers = { Authorization: 'Bearer {{apiKey}}' };
        Object.assign(template.fields, {
          count: 'n',
          aspectRatio: 'size',
          resolution: 'resolution',
        });
        template.aspectRatio = ['1:1', '16:9'].map((value) => ({ label: value, value }));
        template.resolution = ['1K', '4K'].map((value) => ({ label: value, value }));
        template.fixed.quality = 'medium';
        template.max = 10;
        template.fixed.image_urls = ['https://your-image-url.png'];
        template.refs = raw.includes('LOCAL_INLINE_SAMPLE')
          ? {
              mode: 'inline',
              path: 'image_urls[]',
              template: 'data:{{mimeType}};base64,{{base64}}',
              max: 10,
            }
          : {
              mode: 'url',
              path: 'image_urls[]',
              max: 10,
              required: raw.includes('REQUIRED_LINK_SAMPLE'),
            };
        delete template.images;
      }
      if (raw.includes('配置草稿') && /sk-your-api-key|Bearer <token>|data:image\//i.test(raw))
        return json({ error: { message: 'Unsanitized example' } });
      if (raw.includes('COPIED_DOC_SAMPLE')) {
        const key = req.headers.authorization?.replace(/^Bearer /, '') || req.headers['x-api-key'];
        if (
          (key && raw.includes(key)) ||
          raw.includes('private-') ||
          raw.includes(data.slice(0, 64)) ||
          !raw.includes('保留提示词') ||
          !raw.includes('POST http://mock:9090/v1/images/edits multipart/form-data') ||
          !raw.includes('响应路径 data[].b64_json') ||
          !raw.includes('Bearer {{apiKey}}')
        )
          return json({ error: { message: 'Incorrect document text' } });
      }
      const text = raw.includes('INVALID_IMAGE_CONFIG')
        ? '{"method":"UNKNOWN"}'
        : raw.includes('SECRET_IMAGE_CONFIG')
          ? JSON.stringify({
              ...template,
              fixed: { example: req.headers.authorization || req.headers['x-api-key'] },
            })
          : raw.includes('配置草稿')
            ? JSON.stringify(
                raw.includes('DOCS_IMAGE_EXAMPLE')
                  ? {
                      base: 'http://mock:9090',
                      upstream: 'docs-image',
                      template: {
                        ...template,
                        headers: { Authorization: 'Bearer {{apiKey}}' },
                        editRoute: '/v1/images/edits',
                        refs: { mode: 'inline', max: 1, path: 'image', template: '{{base64}}' },
                        poll: {
                          method: 'GET',
                          route: '/v1/tasks/{{taskId}}',
                          id: 'id',
                          status: 'state',
                          done: 'done',
                          failed: 'failed',
                          interval: 1000,
                          timeout: 300,
                        },
                      },
                    }
                  : template,
              )
            : '清晨的山峦，浅雾沿山脊散开，远处透出金色晨光。';
      return json(
        url === '/v1/messages'
          ? { content: [{ type: 'text', text }] }
          : {
              choices: [{ message: { content: text } }],
              usage: raw.includes('no-usage')
                ? undefined
                : raw.includes('split-only')
                  ? { prompt_tokens: 3, completion_tokens: 4 }
                  : raw.includes('input-only')
                    ? { prompt_tokens: 11 }
                    : raw.includes('output-only')
                      ? { completion_tokens: 2 }
                      : raw.includes('zero-usage')
                        ? { total_tokens: 0 }
                        : {
                            prompt_tokens: 100,
                            completion_tokens: 20,
                            total_tokens: 120,
                            private: 'hidden',
                          },
            },
      );
    }
    if (b.prompt === 'envelope-denied') return json({ status: 'rejected', error: {} });
    if (b.prompt === 'envelope-queued') return json({ status: 'in_progress', id: 'job' });
    if (url === '/output-submit' && b.prompt === 'resume-unavailable') return json({ id: 'recheck' });
    if (url === '/poll/recheck') {
      if (counts.recheckBlocked) {
        res.statusCode = 503;
        return json({ error: 'private' });
      }
      return json({ status: 'done', data: [{url: 'http://mock:9090/recheck-image'}, {url: 'http://mock:9090/recheck-block'}] });
    }
    if (url === '/output-submit') return json({ id: 'recovery', usage: { input_tokens: 9 } });
    if (url === '/poll/recovery' && !raw)
      return json({ status: 'done', data: [{}, {url: 'http://mock:9090/recovery-image'}, {url: 'http://mock:9090/output-block'}] });
    if (url === '/async' && ['poll-503','poll-403'].includes(b.prompt)) return json({ id: b.prompt });
    if (url === '/poll/poll-503' || url === '/poll/poll-403' ||
        (url === '/async' && ['submit-503', 'submit-408'].includes(b.prompt))) {
      res.statusCode = Number((b.prompt || url).slice(-3));
      return json({ error: { message: 'private-upstream?signature=hidden' } });
    }
    if (url === '/async' && b.prompt === 'resume-twice') return json({ id: 'twice' });
    if (url === '/poll/twice') {
      if (counts[url] === 2) return;
      return json({ status: 'done', data: [{url: 'http://mock:9090/image'}, {url: 'http://mock:9090/twice-download'}] });
    }
    if (url === '/poll/check-empty') return json({ status: 'done', data: [] });
    if (url === '/poll/check') return json({ status: 'done', data: [{ url: 'http://mock:9090/check-download' }] });
    if (url.startsWith('/poll/'))
      return json({
        status: Date.now() - Number(url.slice(6)) > 7000 ? 'done' : 'waiting',
        data: [{ url: 'http://mock:9090/image' }],
      });
    if (url === '/async') return json({ id: Date.now() });
    if (b.prompt === 'mirror-result') {
      const red = await sharp({create:{width:80,height:80,channels:3,background:'red'}}).png().toBuffer();
      const image = await sharp({create:{width:200,height:320,channels:3,background:'white'}})
        .composite([{input:red,left:20,top:40}]).withMetadata({orientation:5}).png().toBuffer();
      return json({data:[{b64_json:image.toString('base64')}]});
    }
    if (b.prompt === 'output-reject') {
      res.statusCode = 422;
      return json({ usage: { total_tokens: 71 }, error: 'private' });
    }
    if (b.prompt === 'output-corrupt') return json({ data: [{ b64_json: 'bad!' }, { b64_json: 'corrupt' }] });
    if (b.prompt === 'output-empty') return json({ data: [] });
    if (b.prompt === 'output-mixed')
      return json({ data: [{}, {b64_json:data}, {b64_json:''}, {b64_json:'corrupt'}],usage:{total_tokens:44} });
    if (url === '/check-partial') return json({ data: [{ b64_json: data }, {}], usage: { total_tokens: 8 } });
    if (url === '/check-submit') return json({ id: ['check', 'poll-403', 'check-empty'][counts[url] - 1] });
    if (b.prompt === 'output-solid' || b.prompt === '一只蓝色纸船，背景透明，主体不透明。' ||
        (multi && raw.includes('output-alpha'))) {
      if (multi ? !raw.includes('name="image[]"') || raw.includes('preserve') :
        b.background !== 'transparent' || b.output_format !== 'png' || b.color || b.output) {
        res.writeHead(400);
        return res.end();
      }
      const image = await sharp(Buffer.from([10,20,30,0, 0,0,0,128, 1,2,3,255]),
        {raw:{width:3,height:1,channels:4}}).png().toBuffer();
      return json({data:[{b64_json:image.toString('base64')}]});
    }
    if (b.prompt === 'disconnect') return req.socket.destroy();
    if (b.prompt === 'reject') {
      res.writeHead(400);
      return res.end('private');
    }
    if (b.prompt === 'slow') await new Promise((r) => setTimeout(r, 3500));
    if (b.prompt === 'partial' || b.prompt === 'partial-with-warning')
      return json({
        errors: b.prompt === 'partial' ? [] : [{message: 'private-upstream'}],
        data: [{ url: 'http://mock:9090/image' }, { url: 'http://mock:9090/expired' }],
      });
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

new WebSocketServer({ server, verifyClient({req}, done) {
  if (req.headers.authorization === 'Bearer test-denied') return done(false, 403, 'private');
  if (req.url === '/asr-redirect-target') counts.asrRedirectLeak = true;
  if (req.headers.authorization === 'Bearer test-redirect') {
    counts.asrRedirect = (counts.asrRedirect ?? 0) + 1;
    return done(false, 302, 'Found', { Location:'ws://mock:9090/asr-redirect-target' });
  }
  done(true);
} }).on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://mock:9090');
  if ('x-studio-session' in req.headers || /aig[pcs]_[\w-]{43}/.test(JSON.stringify(req.headers))) counts.leaked = true;
  if ('x-verify-capability' in req.headers || 'x-error-details' in req.headers) counts.leaked = true;
  const route = 'WS ' + url.pathname;
  counts[route] = (counts[route] || 0) + 1;
  const gem = url.pathname.endsWith('.BidiGenerateContent');
  const qwen = url.pathname === '/api-ws/v1/realtime';
  const model = url.searchParams.get('model');
  if (model?.startsWith('qwen') && (!qwen || url.searchParams.getAll('model').length !== 1))
    return ws.close();
  const send = (e) => ws.send(JSON.stringify(e));
  if (
    gem
      ? !url.searchParams.has('key')
      : !req.headers.authorization || !url.searchParams.has('model')
  )
    return ws.close();
  if (model === 'qwen3-asr-flash-realtime') {
    // 仅隔离栈的固定假凭据选择故障。计数不记录凭据、字幕或录音。
    count('asrConnections');
    const fixture = req.headers.authorization.slice(7);
    if (fixture === 'test-reject') return ws.close();
    if (fixture === 'test-handshake') return;
    send({ type: 'session.created', session: { model, turn_detection: { type: 'server_vad' } } });
    let n = 0, bytes = 0, configured = false;
    const ids = new Set();
    ws.on('message', (data, binary) => {
      const x = JSON.parse(data.toString());
      if (binary || !x.event_id || ids.has(x.event_id) || ![
        'session.update','input_audio_buffer.append','input_audio_buffer.commit','session.finish',
      ].includes(x.type)) {
        count('badAsrFrame');
        return ws.close();
      }
      ids.add(x.event_id);
      if (x.type === 'session.update') {
        if (configured || x.session.turn_detection !== null || x.session.input_audio_format !== 'pcm' ||
            x.session.sample_rate !== 16000 || Object.keys(x.session).length !== 3) return ws.close();
        configured = true;
        if (fixture === 'test-status') return send({ type: 'session.updated', session: x.session, status: 'failed' });
        if (fixture === 'test-opus') return send({ type: 'session.updated', session: { ...x.session, input_audio_format: 'opus' } });
        if (fixture === 'test-rate') return send({ type: 'session.updated', session: { ...x.session, sample_rate: 0 } });
        if (fixture === 'test-shape') return send({ type: 'session.updated', session: [] });
        if (fixture === 'test-vad') return send({
          type: 'session.updated', session: { ...x.session, turn_detection: { type: 'server_vad' } },
        });
        // 实测百炼关闭服务端断句后会省略 turn_detection，勿以请求原样回显替代确认。
        return send({ type: 'session.updated', session: {
          input_audio_format: 'pcm', sample_rate: 16000, modalities: ['text'],
        } });
      }
      if (!configured) return ws.close();
      if (x.type === 'session.finish') {
        count('asrFinish');
        if (fixture === 'test-no-finish') return;
        if (fixture === 'test-error-finish') return send({ type: 'session.finished', status: 'error' });
        if (fixture === 'test-bad-finish') return send({ type: 'session.finished', error: {} });
        return send({ type: 'session.finished' });
      }
      if (x.type === 'input_audio_buffer.append') {
        count('asrAppend');
        bytes += Buffer.from(x.audio, 'base64').length;
        return;
      }
      if (bytes < 3200) return ws.close();
      bytes = 0;
      count('asrCommit');
      const turn = ++n;
      const item_id = 'asr-' + turn;
      const prefix = 'conversation.item.input_audio_transcription.';
      const usage = { input_tokens: 4, output_tokens: 2, seconds: 789 };
      const ack = { type: 'input_audio_buffer.committed', item_id };
      const partial = { type: prefix + 'text', item_id };
      const final = { type: prefix + 'completed', item_id, transcript: '识别终稿' + turn, usage };
      if (fixture === 'test-failed-creation') {
        send({ type: 'input_audio_buffer.committed' });
        send({ type: 'conversation.item.created', item: { status: 'failed' } });
        return send({ ...final, item_id: undefined, event_id: 'ignored' });
      }
      if (fixture === 'test-conflicting-item') {
        send({ type: 'input_audio_buffer.committed' });
        send({ type: 'conversation.item.created', item: { id: item_id } });
        return send({ type: 'conversation.item.created', item: { id: 'other' } });
      }
      if (fixture === 'test-serial' || fixture === 'test-browser' || fixture === 'test-no-event-id') {
        send({ type: 'input_audio_buffer.committed' });
        send({ type: 'conversation.item.created', item: {} });
        if (fixture === 'test-no-event-id') return send({ ...final, item_id: undefined });
        if (turn === 1) {
          send({ type: prefix + 'text', event_id: 'p1', text: '临时', stash: '甲' });
          send({ type: prefix + 'text', event_id: 'p2', text: '修订', stash: '乙' });
        } else {
          send({ ...final, item_id: undefined, event_id: 'f1', transcript: '过期终稿' });
        }
        return setTimeout(() => {
          if (ws.readyState === 1) send({ ...final, item_id: undefined, event_id: 'f' + turn });
        }, turn === 1 ? (fixture === 'test-browser' ? 1400 : 270) : 15);
      }
      if (fixture === 'test-unlabelled') {
        if (turn === 2) send({ type: 'conversation.item.created', item: { id: item_id } });
        send({ type: 'input_audio_buffer.committed' });
        if (turn === 1) send({ type: 'conversation.item.created', item: {} });
      } else {
        send(ack);
        send(ack);
      }
      if (fixture === 'test-error') return send({ type:'error', item_id, usage, error: { message:'private' } });
      if (fixture === 'test-failed') return send({ type: prefix + 'failed', item_id, error: { message: 'private' }, usage });
      if (fixture === 'test-empty') return send({ ...final, transcript: ' ' });
      if (fixture === 'test-binary') return ws.send(Buffer.alloc(20));
      if (fixture === 'test-bad-json') return ws.send('{');
      if (fixture === 'test-no-item') return send({ ...final, item_id: 'mismatch' });
      if (fixture === 'test-congestion') return send({ ...partial, text: 'x'.repeat(1050000) });
      if (fixture === 'test-drop') return ws.terminate();
      if (fixture === 'test-secret') return send({ ...final, transcript: fixture });
      if (turn === 1) {
        send({ ...partial, text: '临时', stash: '甲' });
        send({ ...partial, text: '修订', stash: '乙' });
      }
      if (fixture === 'test-timeout') return;
      setTimeout(() => {
        if (ws.readyState !== 1) return;
        send(final);
        send({ ...final, transcript: '过期终稿' });
        send({ ...partial, text: '过期临时稿' });
      }, turn === 1 ? (fixture === 'test-browser' ? 1400 : 270) : 15);
    });
    return;
  }
  if (!gem) send({ type: 'session.created' });
  const omni = model === 'qwen3.8-omni-flash-realtime';
  let turn = 0, recognize = false, scenario = '';
  function count(name) { counts[name] = (counts[name] ?? 0) + 1; }
  function omniReply(n, pcm) {
    const item_id = 'input-' + n;
    const reply = { item_id: 'output-' + n, response_id: 'response-' + n };
    const delta = { type: 'response.audio_transcript.delta', ...reply, event_id: 'text-' + n };
    send({ type: 'response.created', response: { id: reply.response_id } });
    if (scenario === 'bad-frame') return ws.send('{');
    if (scenario === 'disconnect') return ws.terminate();
    if (recognize) {
      const partial = { type: 'conversation.item.input_audio_transcription.delta', item_id };
      send({ ...partial, text: '', stash: '早安', event_id: 'p1' });
      send({ ...partial, text: '早', stash: '上好', event_id: 'p2' });
    }
    if (hold && first) {
      first = false;
      send({ ...delta, delta: 'waiting' });
      send({ type: 'response.audio.delta', ...reply, event_id: 'a', delta: Buffer.alloc(240000).toString('base64') });
      return;
    }
    send({ ...delta, delta: 'Qwen live OK' });
    if (recognize) send({ ...delta, delta: 'Qwen live OK' });
    const speech = { type: 'response.audio.delta', ...reply, event_id: 'a', delta: pcm };
    if (scenario === 'congested') return send({ ...speech, delta: Buffer.alloc(1048578).toString('base64') });
    if (scenario !== 'no-audio') send(speech);
    const done = { type: 'response.done', response: { id: reply.response_id, status: 'completed',
      usage: { input_tokens: 4, output_tokens: 7, total_tokens: 11 } } };
    send({ type: 'response.audio_transcript.done', ...reply, transcript: '模型终稿' });
    send(done);
    if (!recognize || scenario === 'no-final') return;
    if (scenario === 'asr-failed')
      return send({type:'conversation.item.input_audio_transcription.failed', item_id, error: 'private'});
    const final = { type: 'conversation.item.input_audio_transcription.completed', item_id,
      transcript: scenario === 'empty-final' ? ' ' : '本人终稿' };
    setTimeout(() => {
      if (ws.readyState !== 1) return;
      send(final);
      send(final);
      send(speech);
      send(done);
    }, scenario === 'slow-final' ? 420 : 30);
  }
  let interrupt = false,
    delayed = false,
    first = true,
    hold = false,
    bytes = 0,
    commit = false,
    active = false;
  ws.on('message', (data) => {
    const x = JSON.parse(data.toString());
    const pcm = audio.subarray(0, 6400).toString('base64');
    if (gem) {
      if (x.setup?.model === 'models/interrupt-fixture') interrupt = true;
      if (x.setup?.model === 'models/late-gemini') delayed = true;
      if (
        x.setup?.model?.startsWith('models/') &&
        x.setup.realtimeInputConfig?.automaticActivityDetection?.disabled
      )
        return send({ setupComplete: {} });
      const input = x.realtimeInput;
      if (input?.activityStart) {
        active = true;
        bytes = 0;
      }
      if (input?.audio?.mimeType === 'audio/pcm;rate=16000' && active)
        bytes += Buffer.from(input.audio.data, 'base64').length;
      if (input?.activityEnd && bytes > 0) {
        active = false;
        if (interrupt || (delayed && first)) {
          first = false;
          send({ serverContent: { interrupted: true } });
          setTimeout(() => {
            if (ws.readyState === 1)
              send({
                serverContent: { turnComplete: true },
                usageMetadata: { totalTokenCount: 99 },
              });
          }, 120);
          return;
        }
        send({
          serverContent: {
            modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm } }] },
            outputTranscription: { text: 'Gemini live OK' },
          },
        });
        if (delayed)
          send({
            usageMetadata: { promptTokenCount: 12, responseTokenCount: 8, totalTokenCount: 20 },
          });
        send({ serverContent: { turnComplete: true } });
      }
      return;
    }
    if (x.type === 'session.update') {
      if (x.session.instructions === 'verify-error') return send({type:'error',error:'private'});
      if (x.session.instructions === 'verify-stall') return;
      hold = x.session.instructions === 'hold-first';
      if (omni) {
        recognize = !!x.session.input_audio_transcription;
        scenario = x.session.instructions;
        if (recognize) {
          if (x.session.input_audio_transcription.model !== 'qwen3-asr-flash-realtime') return ws.close();
          count('omniRecognition');
        }
        const audio = x.session.audio;
        if (
          x.session.voice !== undefined ||
          audio?.output?.voice !== 'Theo Calm' ||
          audio.input?.format?.sample_rate !== 16000 ||
          audio.output.format?.sample_rate !== 24000
        )
          return ws.close();
      }
      if (
        model === 'qwen3.5-omni-plus-realtime' &&
        !['Liora Mira', 'Theo Calm'].includes(x.session.voice)
      )
        return ws.close();
      if (
        qwen
          ? x.session.turn_detection !== null || !x.session.modalities
          : x.session.audio?.input?.turn_detection !== null || x.session.type !== 'realtime'
      )
        return ws.close();
      send({ type: 'session.updated' });
    }
    if (omni && x.type === 'response.cancel') {
      const n = turn;
      count('omniCancel');
      send({type:'response.done',response:{id:'response-'+n,status:'cancelled'}});
      setTimeout(() => {
        if (ws.readyState !== 1) return;
        send({ type:'conversation.item.input_audio_transcription.completed', item_id:'input-'+n,transcript:'late' });
        send({ type:'response.audio.delta', response_id:'response-'+n, item_id:'output-'+n, event_id:'old',delta:pcm });
        send({ type:'response.done', response:{id:'response-'+n,status:'completed',usage:{total_tokens:999}} });
      }, 15);
      return;
    }
    if (x.type === 'response.cancel') {
      send({ type: 'response.done', response: { status: 'cancelled' } });
      return;
    }
    if (x.type === 'input_audio_buffer.append') bytes += Buffer.from(x.audio, 'base64').length;
    if (x.type === 'input_audio_buffer.commit' && bytes > 0) commit = true;
    if (omni && commit && x.type === 'input_audio_buffer.commit') {
      count('omniCommit');
      const ack = { type:'input_audio_buffer.committed', item_id:'input-'+ (++turn) };
      if (scenario === 'slow-ack' && turn === 1)
        setTimeout(() => { if (ws.readyState === 1) send(ack); }, 200);
      else send(ack);
    }
    if (commit && x.type === 'response.create') {
      commit = false;
      bytes = 0;
      if (omni) {
        count('omniReply');
        return omniReply(turn, pcm);
      }
      if (hold && first) {
        first = false;
        send({ type: 'response.output_audio_transcript.delta', delta: 'waiting' });
        send({
          type: 'response.output_audio.delta',
          delta: Buffer.alloc(240000).toString('base64'),
        });
        return;
      }
      send({
        type: qwen ? 'response.audio_transcript.delta' : 'response.output_audio_transcript.delta',
        delta: qwen ? 'Qwen live OK' : 'OpenAI live OK',
      });
      send({ type: qwen ? 'response.audio.delta' : 'response.output_audio.delta', delta: pcm });
      send({
        type: 'response.done',
        response: {
          status: 'completed',
          usage: { input_tokens: 4, output_tokens: 7, total_tokens: 11 },
        },
      });
    }
  });
});
