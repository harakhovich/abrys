import { createHighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';

const grammars = {
  javascript: () => import('shiki/langs/javascript.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  latex: () => import('shiki/langs/latex.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  bash: () => import('shiki/langs/bash.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
};
const aliases: Record<string, string> = { js: 'javascript', ts: 'typescript', py: 'python', tex: 'latex', sh: 'bash', shell: 'bash', yml: 'yaml', 'vega-lite': 'json', 'function-plot': 'json' };
let highlighter: ReturnType<typeof createHighlighterCore> | undefined;
const languages = new Map<string, Promise<void>>();

export async function highlightCode(source: string, language: string): Promise<string | null> {
  const lang = aliases[language.toLowerCase()] ?? language.toLowerCase();
  if (!(lang in grammars)) return null;
  highlighter ??= createHighlighterCore({
    engine: createJavaScriptRegexEngine(),
    themes: [import('shiki/themes/github-light.mjs'), import('shiki/themes/github-dark.mjs')],
    langs: [],
  });
  const instance = await highlighter;
  if (!languages.has(lang)) {
    const promise = instance.loadLanguage(grammars[lang as keyof typeof grammars]());
    languages.set(lang, promise);
    void promise.catch(() => languages.delete(lang));
  }
  await languages.get(lang);
  return instance.codeToHtml(source, {
    lang, themes: { light: 'github-light', dark: 'github-dark' },
    transformers: [{ span(node) { node.properties['data-testid'] = 'code-token'; } }],
  });
}
