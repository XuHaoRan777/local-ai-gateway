import { submit, results, type Adapter } from '../packages/ai-core/src/index.ts';
import { model, connection, input } from '../packages/contracts/index.ts';
// No web framework or database. The caller owns secrets and transport.
export async function run(endpoint: unknown, config: unknown, request: unknown, adapter: Adapter) {
  const m = model.parse(config);
  if (m.template.poll) throw new Error('This sample uses synchronous delivery');
  const response = await submit(connection.parse(endpoint), m, input.parse(request), adapter);
  return results(m.template, response);
}
