import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// Only the disposable Compose run can receive historical settings or usage data.
const qa = process.env.COMPOSE_PROJECT_NAME ?? '';
assert.match(qa, /^codexu-ai-gateway-qa-[a-f0-9]{12}$/);
export const sql = (input: string) =>
  execFileSync(
    'docker',
    [
      'compose',
      '-p',
      qa,
      '-f',
      'tests/compose.yaml',
      'exec',
      '-T',
      'db',
      'psql',
      '-XAtq',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'studio_qa',
      '-d',
      'studio_qa',
    ],
    { input, encoding: 'utf8' },
  ).trim();

export function shareEndpoint(source: string, target: string) {
  for (const name of [source, target]) assert.match(name, /^[a-z0-9-]+$/);
  const result = sql(`with old as (select cid from models where alias='${target}'),
    shared as (update models m set cid=s.cid, cfg=jsonb_set(m.cfg,'{connection}',to_jsonb(s.cid))
    from models s where m.alias='${target}' and s.alias='${source}' returning m.cid)
    delete from connections where id=(select cid from old) and id<>(select cid from shared) returning 1`);
  assert.equal(result, '1');
}
