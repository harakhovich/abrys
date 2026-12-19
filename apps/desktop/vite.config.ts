import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('../../', import.meta.url)), ['LLM_', 'CHAT_']);
  return {
    plugins: [react(), tailwindcss()],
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
