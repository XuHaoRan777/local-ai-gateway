import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ts from 'typescript';

const download = globalThis.fetch;

export async function withGuide(base: string, run: (execute: Execute) => Promise<void>) {
  const guide = readFileSync('docs/integration/README.md', 'utf8');
  for (const [filename, link] of [
    ['README.md', 'docs/integration/README.md'],
    ['docs/index.md', 'integration/README.md'],
  ])
    assert(readFileSync(filename, 'utf8').includes('](' + link + ')'));
  const dir = mkdtempSync(join(tmpdir(), 'gateway-qa-'));
  try {
    const sdk = await download(base + '/gateway.ts');
    assert(sdk.ok);
    const source = await sdk.text();
    assert.equal(source, readFileSync('apps/web/public/gateway.ts', 'utf8'));
    writeFileSync(join(dir, 'gateway.ts'), source);
    for (const [, file, code] of guide.matchAll(
      /```ts\r?\n\/\/ ([a-z]+\.mts)\r?\n([\s\S]*?)```/g,
    )) {
      writeFileSync(join(dir, file), code + '\n', { flag: 'a' });
    }
    assert.deepEqual(readdirSync(dir).sort(), [
      'check.mts',
      'gateway.ts',
      'recover.mts',
      'run.mts',
    ]);
    // Type-check the copied snippets separately, without Vite, DOM or the project's path aliases.
    const program = ts.createProgram(
      readdirSync(dir).map((file) => join(dir, file)),
      {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        allowImportingTsExtensions: true,
        module: ts.ModuleKind.NodeNext,
        target: ts.ScriptTarget.ES2023,
        lib: ['lib.es2023.d.ts'],
        types: ['node'],
        typeRoots: [resolve('node_modules/@types')],
        erasableSyntaxOnly: true,
      },
    );
    for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
      assert.fail(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    }
    const execute: Execute = (file, token, { status = 0, address = base, record } = {}) => {
      const result = spawnSync(
        process.execPath,
        [file + '.mts', address, ...(record ? [record] : [])],
        {
          cwd: dir,
          windowsHide: true,
          input: token + '\n',
          encoding: 'utf8',
          timeout: 20000,
          env: { SystemRoot: process.env.SystemRoot },
        },
      );
      const out = result.stdout + result.stderr;
      assert(!token || !out.includes(token));
      assert(!/ticket\.|[a-f0-9]{64}/i.test(out));
      assert.equal(result.status, status, file + ' ' + out);
      if (file === 'run') {
        const files = readdirSync(dir);
        for (const ext of ['.png', '.webp', '.mp3', '.json']) {
          const path = files.find((f) => f.endsWith(ext));
          assert(path && readFileSync(join(dir, path)).length > 32);
        }
        assert.match(out, /已关闭 2 轮 12800 字节 24000 Hz/);
        assert.equal(out.match(/done 转录字符数 [1-9]/g)?.length, 2);
        assert.match(out, /已知总用量 120/);
      }
      return out;
    };
    await run(execute);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Execute = (
  file: 'check' | 'run' | 'recover',
  token: string,
  options?: { status?: number; address?: string; record?: string },
) => string;
