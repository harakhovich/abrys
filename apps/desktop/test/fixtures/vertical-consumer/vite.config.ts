import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { selectVertical, verticalPlugin, type KnowledgeEnginePackage } from '../../../vertical';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const fixtureEngine: KnowledgeEnginePackage = {
  name: '@abrys/fixture-knowledge-engine',
  importSpecifier: fileURLToPath(new URL('../fixture-knowledge-engine/index.ts', import.meta.url)),
};

const vertical = selectVertical(
  fileURLToPath(new URL('../fixture-vertical', import.meta.url)),
  repoRoot,
  [fixtureEngine],
);

export default defineConfig({
  plugins: [verticalPlugin(vertical)],
  build: {
    rollupOptions: { input: fileURLToPath(new URL('./main.ts', import.meta.url)) },
  },
});
