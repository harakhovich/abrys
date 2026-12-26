import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { checkHttpPluginVersions } from './httpPluginVersions';
import { selectVertical, verticalPlugin } from './vertical';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const vertical = selectVertical(undefined, repoRoot);
checkHttpPluginVersions();

export default defineConfig({
  plugins: [verticalPlugin(vertical), react()],
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.ts'],
  },
});
