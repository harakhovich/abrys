// Architectural boundaries are documented in ARCHITECTURE.md.
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/target/**', 'docs/**', '**/src-tauri/gen/**', '**/playwright-report/**', '**/test-results/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['apps/desktop/src/{components,hooks}/**/*.{ts,tsx}'],
    ignores: ['**/*.test.*'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'MemberExpression[object.property.name="db"][property.name=/^(select|execute|transaction)$/]',
        message: 'Вынесите SQL в модуль доступа к данным и вызовите прикладную операцию.',
      }],
      'no-restricted-imports': ['error', {
        patterns: [{
          group: ['@tauri-apps/plugin-sql', '@tauri-apps/plugin-fs', '**/platform/tauriSql', '**/platform/wasmSql'],
          message: 'Подключайте хранилище в адаптере приложения.',
        }],
      }],
    },
  },
  {
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['react', 'react-dom', 'react/*'], message: 'core не зависит от UI' },
          { group: ['@tauri-apps/*'], message: 'core не зависит от Tauri — передайте реализацию через ctx' },
          { group: ['**/apps/**', '@abrys/desktop*', '@abrys/cli*'], message: 'core не импортирует приложения' },
        ],
      }],
      'no-restricted-globals': ['error', 'window', 'document', 'localStorage'],
    },
  },
);
