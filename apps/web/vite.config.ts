import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    alias: { '@gateway/contracts': fileURLToPath(new URL('../../packages/contracts', import.meta.url)) },
  },
});
