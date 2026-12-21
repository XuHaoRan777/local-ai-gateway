import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { z } from 'zod';
import type { FastifyReply } from 'fastify';
import { Fault } from '@gateway/ai-core';
import { describeFailure, failureOf, isCall } from './diagnostic.ts';

// Zod 的路径可含用户定义的 Schema、工具或模板字段名。
const publicFields = new Set([
  'messages', 'response_format', 'tools', 'tool_choice', 'stream', 'input', 'format',
  'model', 'mode', 'voice', 'instructions', 'alignment', 'sampleRate', 'speed', 'pitch',
  'volume', 'emotion', 'language', 'transcription', 'assetId', 'crop', 'target', 'keypoints',
  'source', 'count', 'prompt', 'referenceAssetIds', 'output', 'operation', 'resolution',
  'aspectRatio', 'alias', 'text', 'images', 'connection', 'template',
]);
@Catch()
export class Errors implements ExceptionFilter {
  catch(e: any, host: ArgumentsHost) {
    const ctx = host.switchToHttp(),
      reply = ctx.getResponse<FastifyReply>();
    let err: Fault;
    if (e instanceof Fault) err = e;
    else if (e instanceof z.ZodError)
      err = new Fault(
        '参数格式错误，请检查 ' +
          e.issues
            .slice(0, 3)
            .map((x) => publicFields.has(String(x.path[0])) ? String(x.path[0]) : '请求体')
            .join('、'),
      );
    else if (e.code === '23505') err = new Fault('模型别名已存在', 409, 'CONFLICT');
    else if (e.code === '23503') err = new Fault('请检查关联的连接和模型，先解除引用', 409, 'IN_USE');
    else if (e.code === 'ENOSPC') err = new Fault('磁盘空间不足', 507, 'DISK_FULL');
    else if (e.code === 'FST_PROTO_VIOLATION' || e.code === 'FST_INVALID_JSON_FIELD_ERROR')
      err = new Fault('上传字段格式错误', 400, 'INVALID');
    else if (e.code === 'FST_FILES_LIMIT' || e.code === 'FST_PARTS_LIMIT' || e.code === 'FST_FIELDS_LIMIT')
      err = new Fault('上传文件或字段数量超限', 400, 'INVALID');
    else if (e.statusCode === 413 || e.code === 'FST_REQ_FILE_TOO_LARGE')
      err = new Fault('文件或请求过大', 413, 'TOO_LARGE');
    else if (e instanceof HttpException) err = new Fault('路径或请求格式错误', e.getStatus(), 'REQUEST');
    else err = new Fault('服务异常，请检查数据库和磁盘', 500, 'INTERNAL');
    if (isCall(ctx.getRequest())) describeFailure(reply, failureOf(e, err));
    reply.status(err.status).send({
      code: err.code,
      message: err.message,
      retryable: err.retryable,
      requestId: ctx.getRequest().id,
    });
  }
}
