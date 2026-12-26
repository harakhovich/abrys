import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { checkHttpPluginVersions } from './httpPluginVersions';
import { selectVertical, verticalPlugin } from './vertical';

export default defineConfig(({ mode }) => {
  checkHttpPluginVersions();
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  const env = loadEnv(mode, repoRoot, ['LLM_', 'CHAT_', 'ABRYS_']);
  const vertical = selectVertical(env.ABRYS_VERTICAL_DIR, repoRoot);
  return {
    plugins: [
      verticalPlugin(vertical),
      react(),
      tailwindcss(),
      {
        name: 'abrys-connection-diagnostics',
        apply: 'serve',
        configureServer(server) {
          server.ws.on('abrys:connection-failure', (message: unknown) => {
            if (typeof message === 'string' && message.startsWith('[Abrys connection] ')) {
              server.config.logger.warn(message);
            }
          });
        },
      },
    ],
    clearScreen: false,
    server: { port: 1420, strictPort: true, host: '127.0.0.1' },
    preview: { port: 1420, strictPort: true, host: '127.0.0.1' },
    envPrefix: ['VITE_'],
    define: {
      'import.meta.env.CHAT_RECENT_MESSAGES': JSON.stringify(env.CHAT_RECENT_MESSAGES ?? ''),
      'import.meta.env.LLM_MAX_OUTPUT_TOKENS': JSON.stringify(env.LLM_MAX_OUTPUT_TOKENS ?? ''),
    },
    build: { target: 'es2022', outDir: 'dist', sourcemap: true },
  };
});
