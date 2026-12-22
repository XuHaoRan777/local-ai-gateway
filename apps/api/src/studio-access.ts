import { createConnection } from 'node:net';

const action = process.argv[2];
if (!['enable', 'unlock', 'disable'].includes(action)) {
  console.error('用法 node dist/studio-access.mjs enable|unlock|disable');
  process.exit(1);
}
const socket = createConnection('\0codexu-studio-access');
socket.setTimeout(5000, () => socket.destroy());
socket.on('connect', () => socket.write(action));
let code = '';
socket.on('data', (chunk) => {
  code += chunk.toString();
});
socket.on('error', () => socket.destroy());
socket.on('close', () => {
  if (/^aigc_[\w-]{43}$/.test(code)) process.stdout.write(code + '\n');
  else {
    console.error('取码失败，请核对当前隔离模式和网关运行状态');
    process.exitCode = 1;
  }
});
