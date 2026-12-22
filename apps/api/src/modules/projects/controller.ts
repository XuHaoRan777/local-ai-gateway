import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { requireThat } from '@gateway/ai-core';
import type { Project } from '@gateway/contracts/projects.ts';
import { hash, q } from '@api/database/db.ts';
import {
  access,
  allowed,
  authorizedTransaction,
  logout,
  mode,
  replaceProject,
  secretValue,
  withAccessChange,
  type ProjectRow,
} from './grants.ts';
import { redeem } from './pairing.ts';
import { projectLimits } from './limits.ts';
import { projectDefaults } from '../models/purpose-settings.ts';

const name = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}]+$/u);
const create = z.strictObject({ name });
const version = z.strictObject({ revision: z.uuid() });
const edit = version.extend({ name, enabled: z.boolean() });
function view(row: ProjectRow): Project {
  const { id, name, enabled, revision } = row;
  return { id, name, enabled, revision, hasToken: !!row.token_digest };
}

function manage() {
  const grant = access();
  allowed(grant.isolated && grant.owner === 'studio' && grant !== mode());
}
function change(id: string, body: unknown, action: 'edit' | 'issue' | 'revoke') {
  manage();
  const projectId = z.uuid().parse(id);
  const fields = action === 'edit' ? edit.parse(body) : undefined;
  const input = fields ?? version.parse(body);
  return withAccessChange(async () => {
    const { row, token } = await authorizedTransaction(
      async (db) => {
        const before: ProjectRow = (
          await db.query('select * from projects where id=$1 for update', [projectId])
        ).rows[0];
        requireThat(before, '项目不存在', 404, 'NOT_FOUND');
        requireThat(
          input.revision === before.revision,
          '项目已更新，请刷新后重试',
          409,
          'CONFLICT',
        );
        const update = fields ?? before;
        if (action === 'issue')
          requireThat(
            before.enabled && !before.token_digest,
            '项目已停用或已有令牌',
            409,
            'CONFLICT',
          );
        if (action === 'revoke')
          requireThat(before.token_digest, '项目没有当前令牌', 409, 'CONFLICT');
        const token = action === 'issue' ? secretValue('aigp_') : undefined;
        const digest = token ? hash(token) : action === 'revoke' ? null : before.token_digest;
        const row: ProjectRow = (
          await db.query(
            'update projects set name=$2,enabled=$3,revision=gen_random_uuid(),token_digest=$4 where id=$1 returning *',
            [projectId, update.name, update.enabled, digest],
          )
        ).rows[0];
        return { before, row, token };
      },
      ({ before, row }) => replaceProject(before, row),
    );
    return token ? { ...view(row), token } : view(row);
  });
}

@Controller('studio')
export class ProjectsController {
  @Get('access')
  state() {
    return { isolated: access().isolated };
  }
  @Post('access')
  @HttpCode(200)
  pair(@Body() raw: unknown) {
    const input = z
      .strictObject({
        action: z.enum(['enable', 'unlock', 'disable']),
        code: z.string(),
      })
      .safeParse(raw);
    allowed(input.success);
    return redeem(input.data.action, input.data.code);
  }
  @Delete('access')
  exit() {
    return logout();
  }
  @Get('projects')
  async list() {
    manage();
    return {
      projects: (await q('select * from projects order by name,id')).map(view),
    };
  }
  @Post('projects')
  async create(@Body() raw: unknown) {
    manage();
    const { name } = create.parse(raw);
    return withAccessChange(() =>
      authorizedTransaction(async (db) => {
        const { rows } = await db.query(
          `with candidate as materialized (select gen_random_uuid() as id)
         insert into projects(id,name) select id,$1 from candidate p
         where not exists (select from tokens where id=p.id)
           and not exists (select from assets where owner in (p.id::text,'project:'||p.id))
           and not exists (select from jobs where owner in (p.id::text,'project:'||p.id))
           and not exists (select from calls where owner in (p.id::text,'project:'||p.id))
           and not exists (select from budgets where owner in (p.id::text,'project:'||p.id))
         returning *`,
          [name],
        );
        requireThat(rows.length, '项目标识已占用，请重试', 409, 'CONFLICT');
        return view(rows[0]);
      }),
    );
  }
  @Put('projects/:id')
  edit(@Param('id') id: string, @Body() body: unknown) {
    return change(id, body, 'edit');
  }
  @Get('projects/:id/limits')
  limits(@Param('id') id: string) {
    manage();
    return projectLimits(id);
  }
  @Put('projects/:id/limits')
  saveLimits(@Param('id') id: string, @Body() body: unknown) {
    manage();
    return projectLimits(id, { body });
  }
  @Get('projects/:id/purpose-defaults')
  defaults(@Param('id') id: string) {
    manage();
    return projectDefaults(id);
  }
  @Put('projects/:id/purpose-defaults')
  saveDefault(@Param('id') id: string, @Body() body: unknown) {
    manage();
    return projectDefaults(id, { body });
  }
  @Post('projects/:id/token')
  issue(@Param('id') id: string, @Body() body: unknown) {
    return change(id, body, 'issue');
  }
  @Delete('projects/:id/token')
  revoke(@Param('id') id: string, @Body() body: unknown) {
    return change(id, body, 'revoke');
  }
}
