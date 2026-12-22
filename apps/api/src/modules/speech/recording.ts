import type { FastifyMultipartBaseOptions } from '@fastify/multipart';
import { alias } from '@gateway/contracts';
import { uploadBytes } from '@gateway/contracts/operations.ts';
import {
  transcriptionOptions,
  type TranscriptionOptions,
} from '@gateway/contracts/transcription.ts';
import { Fault, parseUniqueObject, requireThat } from '@gateway/ai-core';
import { checkFormIdentity, rejectCredential, type GatewayRequest } from '@api/common/access.guard.ts';
import { prepareRecording } from './speech.service.ts';

function parseOptions(value: string) {
  try {
    return transcriptionOptions.parse(parseUniqueObject(value));
  } catch {
    throw new Fault('转写选项格式或组合无效');
  }
}

export async function readRecording(req: GatewayRequest, maxBytes = uploadBytes, sampleOnly = false) {
  requireThat(req.admin || req.headers['x-studio-target'] === undefined, '不支持工作台目标标识');
  requireThat(req.isMultipart(), '请使用 multipart 上传录音');
  // multipart 解析器可能在最后一个字段截断时正常结束。保留一小段尾部核对闭合，
  // 避免将缺失 options 的不完整请求当成基础转写受理。
  const match = /;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(req.headers['content-type'] ?? '');
  requireThat(match, '缺少表单边界');
  const closing = '\r\n--' + (match[1] ?? match[2]) + '--';
  let tail = '';
  const track = (chunk: Buffer) => {
    tail = (tail + chunk.subarray(-closing.length - 2).toString('latin1')).slice(
      -closing.length - 2,
    );
  };
  req.raw.on('data', track);
  let bytes: Buffer | undefined,
    model: string | undefined,
    options: TranscriptionOptions | undefined;
  try {
    // 由下方 truncated 判断统一返回 413。插件自动抛错会在 limit 时清空 currentFile，
    // 若此时未收到结束边界就断线，清理逻辑将无法销毁文件流，toBuffer 也无法退出。
    const multipart: FastifyMultipartBaseOptions = {
      limits: { fileSize: maxBytes },
      throwFileSizeLimit: false,
    };
    for await (const part of req.parts(multipart)) {
      checkFormIdentity(part.fieldname, part.type === 'file' ? part.filename : part.value);
      if (part.type === 'file') {
        requireThat(part.fieldname === 'file' && !bytes, '只允许上传一份录音');
        bytes = await part.toBuffer();
        requireThat(!part.file.truncated, '录音超过大小限制', 413, 'TOO_LARGE');
      } else {
        requireThat(!sampleOnly && !part.valueTruncated && typeof part.value === 'string', '录音参数无效');
        if (req.admin && part.fieldname === 'model' && !model) model = alias.parse(part.value);
        else {
          requireThat(
            !req.admin &&
              part.fieldname === 'options' &&
              !options &&
              part.mimetype === 'text/plain',
            '不支持的录音参数',
          );
          options = parseOptions(part.value);
          rejectCredential(JSON.stringify(options));
        }
      }
    }
    requireThat(tail.endsWith(closing) || tail.endsWith(closing + '\r\n'), '录音表单不完整');
  } catch (e) {
    if (e instanceof Fault) throw e;
    if (e && typeof e === 'object' && 'code' in e && e.code === 'FST_REQ_FILE_TOO_LARGE')
      throw new Fault('录音超过大小限制', 413, 'TOO_LARGE');
    throw new Fault('录音表单无效或不完整');
  } finally {
    req.raw.off('data', track);
  }
  requireThat(bytes && (sampleOnly || !req.admin || model), '请提供录音并选择模型');
  return { model, input: prepareRecording(bytes, options) };
}
