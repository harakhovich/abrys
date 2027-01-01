import { prepareMarkdown, httpUrl, type Locale } from '@abrys/core';
import katex from 'katex';
import { Component, type ComponentProps, type ReactNode, createContext, memo, useContext, useMemo, useState } from 'react';
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { DiagramPreview } from './render/DiagramPreview';
import { CodeBlock as SourceCodeBlock } from "./render/CodeBlock";
import { ExternalLink } from './ExternalLink';
import { translate } from '../i18n';
import { remarkMathPunctuation } from '../lib/remarkMathPunctuation';
import { rehypeSourceAnchors } from '../lib/rehypeSourceAnchors';

interface RenderingContext {
  source: string;
  mathByStart: Record<number, string>;
  failed: string;
  diagramLater: string;
  locale: Locale;
  allowedUrls?: ReadonlySet<string>;
  renderLocalLink?: (href: string) => ReactNode;
}
const Rendering = createContext<RenderingContext>({ source: '', mathByStart: {}, failed: '', diagramLater: '', locale: 'en' });

const MathBlock = memo(function MathBlock({ tex, display, punctuation = '', start, end }: { tex: string; display: boolean; punctuation?: string; start: unknown; end: unknown }) {
  const html = katex.renderToString(tex, { throwOnError: false, strict: 'ignore', trust: false, displayMode: display });
  const fallback = html.includes('katex-error');
  const Tag = display ? 'div' : 'span';
  return <Tag className={display ? 'math-display' : 'math-inline'} data-testid={fallback ? 'katex-fallback' : 'katex'}
    data-src-start={typeof start === 'number' ? start : undefined} data-src-end={typeof end === 'number' ? end : undefined}><span dangerouslySetInnerHTML={{ __html: html }} />{punctuation}</Tag>;
});

export function RenderErrorBlock({ source, label }: { source: string; label: string }) {
  const [open, setOpen] = useState(true);
  const { locale } = useContext(Rendering);
  return <div className="render-error" data-testid="render-error">
    <p>{label}</p>
    <button type="button" className="btn secondary" onClick={() => setOpen((value) => !value)}>{translate(locale, 'render.showSource')}</button>
    {open ? <pre>{source}</pre> : null}
    <button type="button" className="btn secondary" onClick={() => void navigator.clipboard.writeText(source)}>{translate(locale, 'render.copy')}</button>
  </div>;
}

class BlockBoundary extends Component<{ source: string; failed: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <RenderErrorBlock source={this.props.source} label={this.props.failed} />;
    return this.props.children;
  }
}

function CodeBlock({ text, lang, complete }: { text: string; lang: string; complete: boolean }) {
  const { failed, locale } = useContext(Rendering);
  return <SourceCodeBlock text={text} lang={lang.toLowerCase()} complete={complete} locale={locale} failed={failed} renderedPreview={(lang === 'mermaid' || lang === 'vega-lite' || lang === 'function-plot') && complete ? <DiagramPreview kind={lang} source={text} locale={locale} failed={failed} /> : undefined} />;
}

function MarkdownCode({ className, children, node, ...props }: ComponentProps<'code'> & ExtraProps) {
  const { mathByStart } = useContext(Rendering);
  if (className?.split(' ').includes('math-inline')) return <MathBlock tex={mathByStart[node?.position?.start.offset ?? -1] ?? String(children)} display={false}
    start={node?.properties['data-src-start']} end={node?.properties['data-src-end']}
    punctuation={String(node?.properties['data-punctuation'] ?? '')} />;
  return <code {...props} className={className}>{children}</code>;
}

function MarkdownPre({ children, node }: ComponentProps<'pre'> & ExtraProps) {
  const { source, mathByStart, failed } = useContext(Rendering);
  const code = node?.children.find((child) => child.type === 'element' && child.tagName === 'code');
  if (!code || code.type !== 'element') return <pre>{children}</pre>;
  const classes = Array.isArray(code.properties.className) ? code.properties.className.map(String) : [];
  const text = code.children.map((child) => child.type === 'text' ? child.value : '').join('').replace(/\n$/, '');
  const lang = classes.find((name) => name.startsWith('language-'))?.slice(9) ?? '';
  const fragment = source.slice(node?.position?.start.offset ?? 0, node?.position?.end.offset ?? source.length);
  const fence = /^[ \t]*(`{3,}|~{3,})/.exec(fragment)?.[1];
  const lastLine = fragment.trimEnd().split('\n').at(-1)?.trim() ?? '';
  const complete = !fence || (fragment.includes('\n') && new RegExp(`^${fence[0]}{${fence.length},}$`).test(lastLine));
  return <BlockBoundary source={text} failed={failed}>
    {classes.includes('math-display') || (lang === 'math' && complete) ? <MathBlock tex={mathByStart[node?.position?.start.offset ?? -1] ?? text} display
      start={node?.properties['data-src-start']} end={node?.properties['data-src-end']} />
      : <CodeBlock text={text} lang={lang} complete={complete} />}
  </BlockBoundary>;
}

function MarkdownTable({ children, node: _node, ...props }: ComponentProps<'table'> & ExtraProps) {
  const { locale } = useContext(Rendering);
  return <div className="table-scroll" role="region" tabIndex={0} aria-label={translate(locale, 'render.table')}>
    <table {...props}>{children}</table>
  </div>;
}

function MarkdownLink({ href, children }: ComponentProps<'a'> & ExtraProps) {
  const { locale, allowedUrls, renderLocalLink } = useContext(Rendering);
  if (href?.startsWith('#')) {
    const rendered = renderLocalLink?.(href);
    if (rendered !== undefined) return rendered;
  }
  if (href?.startsWith('#') || (href?.startsWith('/') && !href.startsWith('//') && !href.includes('\\'))) return <a href={href}>{children}</a>;
  return <ExternalLink href={href} locale={locale} allowedUrls={allowedUrls}>{children}</ExternalLink>;
}

const components: Components = { a: MarkdownLink, code: MarkdownCode, pre: MarkdownPre, table: MarkdownTable };

const documentComponents: Components = {
  ...components,
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
  h4: ({ children }) => <h5>{children}</h5>,
  h5: ({ children }) => <h6>{children}</h6>,
};

export const MarkdownRenderer = memo(function MarkdownRenderer({ text, failed, diagramLater, locale = 'en', sourceUrls, renderLocalLink, documentSection, preview }: {
  text: string; failed: string; diagramLater: string; streaming?: boolean; locale?: Locale; sourceUrls?: string[]; renderLocalLink?: (href: string) => ReactNode; documentSection?: boolean; preview?: boolean;
}) {
  const prepared = useMemo(() => prepareMarkdown(text), [text]);
  const allowedUrls = useMemo(() => sourceUrls ? new Set(sourceUrls.flatMap((url) => { const safe = httpUrl(url); return safe ? [safe] : []; })) : undefined, [sourceUrls]);
  const context = useMemo(() => ({ source: prepared.text, mathByStart: prepared.mathByStart, failed, diagramLater, locale, allowedUrls, renderLocalLink }), [prepared, failed, diagramLater, locale, allowedUrls, renderLocalLink]);
  return <Rendering.Provider value={context}>
    <div className="reading"><ReactMarkdown remarkPlugins={[remarkGfm, remarkMath, remarkMathPunctuation]} rehypePlugins={[[rehypeSourceAnchors, { offsets: prepared.sourceOffsets }]]} components={documentSection ? documentComponents : components} disallowedElements={preview ? ['a', 'img'] : []} unwrapDisallowed={preview} skipHtml>{prepared.text}</ReactMarkdown></div>
  </Rendering.Provider>;
});
