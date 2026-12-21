import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Exercise the published copy instructions without the gateway tsconfig or application tree.
export function consumer() {
  const cwd = mkdtempSync(join(tmpdir(), 'gateway-consumer-'));
  const dispose = () => rmSync(cwd, { recursive: true, force: true });
  try {
    writeFileSync(join(cwd, 'package.json'), '{"type":"module"}');
    for (const item of [
      'packages/sdk',
      'packages/contracts',
      'examples/direct.ts',
      'examples/sdk.ts',
    ])
      cpSync(item, join(cwd, item), { recursive: true });
    mkdirSync(join(cwd, 'node_modules/@types'), { recursive: true });
    for (const name of ['ws', '@types/ws', '@types/node', 'zod'])
      symlinkSync(resolve('node_modules', name), join(cwd, 'node_modules', name), 'junction');
    return { cwd, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
