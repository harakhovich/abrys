import { extractTexFormulas, type Locale } from '@abrys/core';
import katex from 'katex';
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { translate } from '../../i18n';
import { Button } from '../ui/button';
import { highlightCode } from './highlightCode';

export const CodeBlock = memo(function CodeBlock({ text, lang, complete, locale, failed, renderedPreview }: {
  text: string; lang: string; complete: boolean; locale: Locale; failed: string; renderedPreview?: ReactNode;
}) {
  const [source, setSource] = useState(false);
  const [highlighted, setHighlighted] = useState<{ text: string; lang: string; html: string } | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'copyFailed'>('idle');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const tex = useMemo(() => {
    if (!complete || !['tex', 'latex'].includes(lang)) return null;
    const formulas = extractTexFormulas(text);
    if (!formulas.length) return null;
    try {
      return { html: formulas.map((formula) => katex.renderToString(formula.tex, {
        displayMode: formula.display, throwOnError: true, trust: false, strict: 'ignore',
      })), error: false };
    } catch { return { html: [], error: true }; }
  }, [complete, lang, text]);
  const preview = complete && (tex !== null || renderedPreview !== undefined);
  const showSource = source || !preview || tex?.error;
  useEffect(() => {
    if (!complete || !showSource) return;
    let active = true;
    void highlightCode(text, lang).then((html) => {
      if (active && html) setHighlighted({ text, lang, html });
    }).catch(() => { /* Unknown or unsupported grammars retain readable plain source. */ });
    return () => { active = false; };
  }, [text, lang, complete, showSource]);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopyState('copied'); }
    catch { setCopyState('copyFailed'); }
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyState('idle'), 2000);
  };
  return <div className="code-block" data-testid="code-block" aria-busy={!complete || undefined}>
    <div className="code-block-header">
      <span className="code-language">{lang || 'text'}</span>
      {preview ? <div className="code-block-modes" role="group" aria-label={translate(locale, 'render.view')}>
        <Button variant="ghost" aria-pressed={!source} onClick={() => setSource(false)}>{translate(locale, tex ? 'render.formulas' : 'render.preview')}</Button>
        <Button variant="ghost" aria-pressed={source} onClick={() => setSource(true)}>{translate(locale, 'render.source')}</Button>
      </div> : null}
      <Button variant="ghost" className="code-copy" onClick={() => void copy()}>{translate(locale, copyState === 'idle' ? 'render.copy' : `render.${copyState}`)}</Button>
    </div>
    {tex?.error && !source ? <p className="code-block-status" role="status" data-testid="render-error">{failed}</p> : null}
    {showSource ? highlighted?.text === text && highlighted.lang === lang && complete ? <div className="highlighted-code" dangerouslySetInnerHTML={{ __html: highlighted.html }} /> : <pre><code>{text}</code></pre>
      : tex ? <div className="tex-preview" data-testid="tex-preview">{tex.html.map((html, index) => <div key={index} dangerouslySetInnerHTML={{ __html: html }} />)}</div>
        : renderedPreview}
  </div>;
});
