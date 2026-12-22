import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RequestMethod, type ExecutionContext } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AccessGuard } from '../../apps/api/src/common/access.guard.ts';
import { AppModule } from '../../apps/api/src/app.module.ts';
import { designInput, designSpeech } from '../../packages/contracts/voice-designs.ts';
import {
  apiInputs,
  input,
  chatInput,
  speechInput,
  sessionInput,
} from '../../packages/contracts/index.ts';
import {
  api,
  checkResponse,
  guideExample,
  matches,
  matchesLegacyModels,
  responseFor,
} from './public-contract.ts';

test('only opt-in streaming and tickets accept error details, existing JSON errors stay closed', () => {
  const paths = Object.keys(api.paths).filter((path) => api.paths[path].post?.parameters?.some(
    (p: { $ref?: string }) => p.$ref === '#/components/parameters/ErrorDetails'));
  assert.deepEqual(paths.sort(), ['/v1/chat/completions','/v1/realtime/sessions','/v1/realtime/transcription-sessions']);
  const names = ['X-Failure-Stage','X-Upstream-State','X-Retryable','X-Duplicate-Charge-Risk'];
  for (const path of paths) {
    const headers = responseFor(api.paths[path].post, 400).headers;
    for (const name of names) assert(headers[name]);
  }
  for (const path of ['/v1/jobs/{jobId}', '/v1/audio/transcription-jobs']) {
    const headers = responseFor(api.paths[path].get, 200).headers;
    for (const name of names) assert(headers[name]);
    assert.equal(!!headers['X-Original-Request-Id'], path.includes('{jobId}'));
  }
  const diagnostic = { stage: 'result', upstreamState: 'possible', retryable: false, duplicateChargeRisk: true };
  const event = { type: 'error', code: 'FORMAT', message: 'error', requestId: 'id', retryable: false, usage: {} };
  const { ChatStreamEvent, Error: error } = api.components.schemas;
  assert(matches(ChatStreamEvent, event) && matches(ChatStreamEvent, { ...event, diagnostic }));
  assert(!matches(ChatStreamEvent, { ...event, diagnostic: { ...diagnostic, duplicateChargeRisk: false } }));
  assert(!matches(ChatStreamEvent, { ...event, diagnostic: { ...diagnostic, unsafe: 'private' } }));
  assert(!matches(error, { code: 'FORMAT', message: 'error', requestId: crypto.randomUUID(), retryable: false, diagnostic }));
});

test('without local deployment both the API and workspace fail closed', () => {
  const local = process.env.LOCAL_STUDIO;
  try {
    delete process.env.LOCAL_STUDIO;
    const guard = new AccessGuard();
    const health = { method: 'GET', routeOptions: { url: '/health' } };
    assert.equal(guard.canActivate({ switchToHttp: () => ({ getRequest: () => health }) } as ExecutionContext), true);
    for (const url of [
      '/v1/models',
      '/v1/models?view=capabilities',
      '/v1/models?view=purposes',
      '/studio/purpose-defaults',
      '/v1/models?view=verification',
      '/v1/models?view=multimodal',
      '/v1/models?view=conversation',
      ...Object.keys(api.paths).filter((p) => p !== '/health'),
      '/v1/usage',
      '/v1/voices',
      '/studio/voices',
      '/studio/audio/speech',
      '/studio/audio/speech/stream',
      '/studio/realtime/sessions',
      '/studio/settings',
      '/studio/audio/transcriptions/test',
    ]) {
      const req = {
        url,
        query: Object.fromEntries(new URL(url, 'http://localhost').searchParams),
        routeOptions: { url: url.split('?')[0] },
        method: url === '/studio/purpose-defaults' ? 'PUT' : api.paths[url]?.post || url.endsWith('/test') || url.includes('/audio/') || url.endsWith('/sessions') ? 'POST' : 'GET',
        headers: { 'x-verify-capability': '1', 'x-studio': '1', 'sec-fetch-site': 'same-origin' },
      };
      const context = { switchToHttp: () => ({ getRequest: () => req }) } as ExecutionContext;
      assert.throws(() => guard.canActivate(context), { status: 403, code: 'FORBIDDEN' });
    }
  } finally {
    if (local === undefined) delete process.env.LOCAL_STUDIO;
    else process.env.LOCAL_STUDIO = local;
  }
});

const json = 'application/json';
test('OpenAPI matches every public Nest route, local access and success status', () => {
  assert.equal(api.openapi, '3.1.0');
  assert.deepEqual(api.security, [{}, { projectToken: [] }]);
  assert.equal(api.components.securitySchemes.projectToken.type, 'http');
  assert.equal(api.components.securitySchemes.projectToken.scheme, 'bearer');
  const documented = Object.keys(api.paths).flatMap((path) =>
    Object.keys(api.paths[path]).map((method) => method + ' ' + path.replace(/\{[^}]+\}/g, ':id')),
  );
  const found = [];
  for (const controller of Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AppModule)) {
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)]?.toLowerCase();
      if (!method || method === 'all') continue;
      for (const prefix of [Reflect.getMetadata(PATH_METADATA, controller)].flat()) {
        for (const route of [Reflect.getMetadata(PATH_METADATA, handler)].flat()) {
          const path = ('/' + prefix + '/' + route).replace(/\/+/g, '/').replace(/\/$/, '');
          if (path !== '/health' && !path.startsWith('/v1/')) continue;
          found.push(method + ' ' + path);
          const key = path.replace(':id',
            path.includes('/voice-designs/') ? '{id}' : path.includes('/jobs/') ? '{jobId}' : '{assetId}');
          const op = api.paths[key]?.[method];
          assert(op, method + ' ' + key);
          const success =
            Reflect.getMetadata(HTTP_CODE_METADATA, handler) ?? (method === 'post' ? 201 : 200);
          assert(responseFor(op, success));
          assert.deepEqual(op.security, key === '/health' ? [] : undefined);
          assert(!op.responses[401]);
          assert(responseFor(op, 403));
          for (const status of Object.keys(op.responses)) {
            const media = responseFor(op, status).content[json];
            if (media && status !== 'default') {
              const examples = media.examples
                ? Object.values<{ value: unknown }>(media.examples).map((e) => e.value)
                : [media.example];
              assert(
                examples.length && examples.every((e) => e && matches(media.schema, e)),
                key + ' ' + status,
              );
            }
          }
        }
      }
    }
  }
  assert.equal(found.length, 26);
  assert.deepEqual(documented.sort(), found.sort());
});

test('voice designs have closed requests and only a single local detail exposes the original call', () => {
  const root = '/v1/voice-designs';
  const item = root + '/{id}';
  const create = api.paths[root].post.requestBody.content[json];
  const speech = api.paths[item + '/speech'].post.requestBody.content[json];
  assert(!api.paths[item + '/refresh'].post.requestBody);
  assert(!api.paths[item].delete.requestBody);
  for (const values of [
    {}, { prompt: '🎤'.repeat(500), previewText: '晨'.repeat(15) },
    { prompt: 'a', previewText: '🎤'.repeat(200) }, { prompt: '\ud800' }, { prompt: '  ' },
    { prompt: '🎤'.repeat(501) }, { previewText: ' '.repeat(15) }, { previewText: 'a'.repeat(14) },
    { previewText: 'b'.repeat(201) }, { id: '11111111-1111-3111-8111-111111111111' },
    { model: 'reader' }, { owner: 'studio' }, { voice_id: 'hidden' }, { file: 'private' }, { url: 'https://example.org' },
  ]) {
    const body = { ...create.example, ...values };
    assert.equal(matches(create.schema, body), designInput.safeParse(body).success);
  }
  for (const values of [{}, { input: ' ' }, { input: '🎵'.repeat(4000) }, { input: '🎵'.repeat(4001) },
    { model: 'reader' }, { voice: 'other' }, { format: 'wav' }]) {
    const body = { ...speech.example, ...values };
    assert.equal(matches(speech.schema, body), designSpeech.safeParse(body).success);
  }
  const detail = guideExample('get', item).response;
  const { VoiceDesign, VoiceDesignDetail, VoiceDesignCatalog } = api.components.schemas;
  assert(!matches(VoiceDesign, detail));
  assert(!matches(VoiceDesignDetail, { ...detail, prompt: 'text' }));
  assert(!matches(VoiceDesignCatalog, { targets: [], designs: [detail] }));
  assert(!matches(VoiceDesignCatalog, {
    targets: [{ ...guideExample('get', root).response.targets[0], targetRef: 'studio' }], designs: [],
  }));
});

test('the HTTP guide covers each public operation with valid request and response examples', () => {
  for (const path of Object.keys(api.paths)) {
    for (const [method, op] of Object.entries<any>(api.paths[path])) {
      const { section, request, response } = guideExample(method, path);
      const input = op.requestBody?.content[json];
      if (input) assert(matches(input.schema, request), path);
      if (op.requestBody?.content['multipart/form-data']) assert(section.includes('file=@'));
      const status = Object.keys(op.responses).find((s) => s.startsWith('2'))!;
      assert(section.includes('`' + status + '`'), path);
      const media = responseFor(op, status).content;
      if (media[json]) checkResponse(op, Number(status), json, response);
      else {
        const mime = /Content-Type: ([^\s]+)/.exec(section)?.[1];
        assert(mime && media[mime]?.schema.format === 'binary', path);
      }
    }
  }
});

test('OpenAPI request examples and boundary values agree with the project validators', () => {
  const samples = [
    [
      'images/generations',
      apiInputs.image,
      input,
      { prompt: 'x'.repeat(16000), count: 8 },
      [
        { count: 9 },
        { count: 0 },
        { prompt: ' ' },
        { originalPrompt: 'x'.repeat(16001) },
        { operation: 'edit' },
        { referenceAssetIds: ['11111111-1111-4111-8111-111111111111'] },
        { referenceAssetIds: Array(9).fill('11111111-1111-4111-8111-111111111111') },
        { aspectRatio: '' },
        { resolution: 'x'.repeat(101) },
      ],
    ],
    [
      'images/edits',
      apiInputs.edit,
      input,
      {
        operation: 'edit',
        referenceAssetIds: Array(8).fill('11111111-1111-4111-8111-111111111111'),
      },
      [
        { operation: 'generate' },
        { referenceAssetIds: [] },
        { referenceAssetIds: ['invalid'] },
        { referenceAssetIds: Array(9).fill('11111111-1111-4111-8111-111111111111') },
      ],
    ],
    [
      'chat/completions',
      apiInputs.text,
      chatInput,
      { max_tokens: 16384, temperature: 0, stream: false },
      [
        { messages: [] },
        { messages: [{ role: 'user', content: ' ' }] },
        { stream: 'true' },
        { max_tokens: 16385 },
        { temperature: 2.1 },
        { messages: Array(65).fill({ role: 'user', content: 'x' }) },
      ],
    ],
    [
      'audio/speech',
      apiInputs.speech,
      speechInput,
      { speed: 0.5, input: 'x'.repeat(4000), voice: 'Ono Anna' },
      [
        { input: 'x'.repeat(4001) },
        { speed: 2.1 },
        { voice: 'bad voice' },
        { volume: -1 },
        { pitch: 2.1 },
        { sampleRate: 96000 },
        { format: 'ogg' },
        { instructions: ' ' },
      ],
    ],
    [
      'realtime/transcription-sessions',
      sessionInput.pick({ mode: true }),
      sessionInput.pick({ mode: true, model: true }),
      { mode: 'auto' },
      [{ mode: 'unknown' }, { voice: 'x' }, { instructions: 'x' }, { transcription: 'input' }],
    ],
    [
      'realtime/sessions',
      apiInputs.realtime,
      sessionInput,
      { voice: 'Liora Mira', mode: 'auto', instructions: '例子' },
      [
        { voice: 'x'.repeat(101) },
        { voice: 'Eldric Sage' },
        { voice: 'Liora  Mira' },
        { mode: 'unknown' },
        { instructions: ' '.repeat(2) },
        { instructions: 'x'.repeat(5001) },
      ],
    ],
  ] as const;
  for (const [route, validator, studio, valid, invalid] of samples) {
    const op = api.paths['/v1/' + route].post;
    assert.equal(op.requestBody.required, true);
    const { schema, example } = op.requestBody.content[json];
    for (const changes of [
      {},
      valid,
      ...invalid,
      { model: 'allowed-only-in-studio' },
      { model: '' },
      { model: 'x'.repeat(81) },
      { unknown: true },
    ]) {
      const data = { ...example, ...changes };
      const ok = validator.safeParse(data).success;
      assert.equal(matches(schema, data), ok, route + ' ' + Object.keys(changes));
      assert.equal(ok, changes === valid || !Object.keys(changes).length);
    }
    assert(!('model' in example));
    assert(!studio.safeParse(example).success);
    assert(studio.safeParse({ ...example, model: 'studio-model' }).success);
    if (route === 'realtime/sessions') assert(matches(schema, {}));
    assert(responseFor(op, 422));
    assert(!op.responses[402]);
    assert(responseFor(op, 429));
  }
});

test('upload, idempotency, download parameters and media types are explicit', () => {
  const post = api.paths['/v1/assets'].post;
  const form = post.requestBody.content['multipart/form-data'].schema;
  assert.deepEqual(form.required, ['file']);
  assert.equal(form.properties.file.format, 'binary');
  const recognize = api.paths['/v1/audio/transcriptions'].post;
  const upload = recognize.requestBody.content['multipart/form-data'].schema;
  assert.deepEqual(upload.required, ['file']);
  assert.equal(upload.properties.file.format, 'binary');
  assert(!matches(upload, { file: 'audio', model: 'forbidden' }));
  const stream = api.paths['/v1/audio/speech/stream'].post;
  const input = stream.requestBody.content[json].schema;
  assert.deepEqual(Object.keys(stream.responses[200].content), ['audio/mpeg','application/octet-stream']);
  assert(matches(input, { input: '🎵'.repeat(4000), format: 'mp3' }));
  assert(!matches(input, { input: 'test', format: 'wav' }));
  for (const schema of [input, api.components.schemas.SpeechInput]) {
    for (const options of [{format:'pcm'}, {format:'pcm', sampleRate:16000, language:'en'}, {emotion:'happy', instructions:'x'}, {language:'xx'}, {emotion:'bad'}]) {
      const body = {input:'test',...options};
      assert.equal(matches(schema, body), apiInputs.speech.safeParse(body).success);
    }
  }
  assert(!matches(input, { input: 'test', model: 'forbidden' }));
  const generation = api.paths['/v1/images/generations'].post;
  const [key] = generation.parameters;
  assert.equal(key.name, 'Idempotency-Key');
  assert.equal(key.in, 'header');
  assert(matches(key.schema, 'a'.repeat(128)));
  for (const invalid of ['', 'a b', 'a'.repeat(129)]) assert(!matches(key.schema, invalid));
  assert(responseFor(generation, 409));
  for (const part of ['content', 'thumb']) {
    const op = api.paths['/v1/assets/{assetId}/' + part].get;
    const [id, download] = op.parameters;
    assert(id.required && id.name === 'assetId' && id.schema.format === 'uuid');
    assert(download.in === 'query' && download.name === 'download' && !download.required);
    assert(responseFor(op, 404));
    assert(op.responses[200].headers['Content-Disposition']);
    assert.deepEqual(
      Object.keys(op.responses[200].content).sort(),
      part === 'thumb' ? ['image/webp'] : ['image/jpeg', 'image/png', 'image/webp'],
    );
  }
  assert.deepEqual(Object.keys(api.paths['/v1/audio/speech'].post.responses[200].content).sort(), [
    'application/json',
    'application/octet-stream',
    'audio/mpeg',
    'audio/wav',
  ]);
});

test('only whole speech accepts a strict explicit character alignment request', () => {
  const post = (suffix: string) => api.paths['/v1/audio/speech'+suffix].post.requestBody.content[json].schema;
  const aligned = {input:'一', voice:'xunanchuan_v3.1', format:'pcm', sampleRate:16000, alignment:{granularity:'character'}};
  for (const change of [{}, {format:'wav'}, {format:'mp3'}, {voice:null}, {format:null},
    {sampleRate:null}, {alignment:null}, {alignment:{granularity:'word'}}, {alignment:{granularity:'character',extra:true}},
    {emotion:'happy', instructions:'x'}, {audio:'x'}, {model:'x'}]) {
    const data = {...aligned,...change};
    assert.equal(matches(post(''), data), apiInputs.speechAligned.safeParse(data).success);
    assert(!matches(post('/stream'),data));
    assert(!apiInputs.speech.safeParse(data).success);
  }
});

test('both catalog examples select a closed schema, including hidden and unavailable operations', () => {
  const media = api.paths['/v1/models'].get.responses[200].content[json];
  const legacy = guideExample('get', '/v1/models').response;
  const extended = guideExample('get', '/v1/models?view=capabilities').response;
  assert.deepEqual(legacy, media.examples.default.value);
  assert.deepEqual(extended, media.examples.capabilities.value);
  assert(matchesLegacyModels(legacy));
  assert(!matchesLegacyModels(extended));
  assert(matches(api.components.schemas.CapabilityCatalog, extended));
  for (const change of [
    { alias: 'disabled-model' },
    { limits: {} },
    { providerSupport: true },
    { status: 'unsupported', providerSupport: true },
    { status: 'unsupported', providerSupport: false },
    { operation: 'vision' },
    { status: 'callable' },
    { verified: true },
  ]) {
    const data = structuredClone(extended);
    Object.assign(data.operations[0], change);
    assert(!matches(media.schema, data));
  }
});

test('only public model calls accept the opt-in header, verification has a separate closed schema', () => {
  const header = api.components.parameters.VerifyCapability;
  assert.equal(header.name, 'X-Verify-Capability');
  assert.equal(header.in, 'header');
  assert(!header.required && matches(header.schema, '1'));
  for (const value of ['0', '', '1, 1', 1]) assert(!matches(header.schema, value));
  const paths = Object.keys(api.paths).filter((path) =>
    api.paths[path].post?.parameters?.some(
      (p: any) => p.$ref === '#/components/parameters/VerifyCapability',
    ),
  );
  assert.deepEqual(paths.sort(), [
    '/v1/audio/speech',
    '/v1/audio/speech/stream',
    '/v1/audio/transcription-jobs',
    '/v1/audio/transcriptions',
    '/v1/chat/completions',
    '/v1/images/detections',
    '/v1/images/edits',
    '/v1/images/generations',
    '/v1/realtime/sessions',
    '/v1/realtime/transcription-sessions',
  ]);
  const media = api.paths['/v1/models'].get.responses[200].content[json];
  const { response, section } = guideExample('get', '/v1/models?view=verification');
  assert.deepEqual(response, media.examples.verification.value);
  assert(section.includes(header.name + ': 1'));
  assert(!matchesLegacyModels(response));
  assert(!matches(api.components.schemas.CapabilityCatalog, response));
  assert(matches(api.components.schemas.VerificationCatalog, response));
  const [good, bad] = response.verification;
  for (const entry of [
    { ...good, checkedAt: undefined },
    { ...bad, code: undefined },
    { ...good, code: 'FORMAT' },
    { ...good, source: 'client' },
    { ...good, operation: 'vision' },
    { ...good, status: 'stale' },
    { ...good, conditions: { ...good.conditions, prompt: 'x' } },
    { ...bad, jobId: 'x' },
    { operation: 'speech', status: 'unverified', conditions: {} },
    { operation: 'speech_stream', status: 'stale', conditions: { format: 'wav' } },
    { operation: 'realtime', status: 'unverified', conditions: { voice: 'x' } },
  ])
    assert(!matches(media.schema, { ...response, verification: [entry] }));
});
