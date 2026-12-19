import type { Locale } from '@abrys/core';
import { useEffect, useRef, useState } from 'react';
import { translate } from '../../i18n';

export type DiagramKind = 'mermaid' | 'vega-lite' | 'function-plot';

export function DiagramPreview({ kind, source, locale, failed }: { kind: DiagramKind; source: string; locale: Locale; failed: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let active = true;
    let started = false;
    let timer: ReturnType<typeof setTimeout>;
    let revision = 0;
    let width = element.clientWidth;
    const draw = async () => {
      const current = ++revision;
      started = true;
      try {
        const { renderDiagram } = await import('./renderDiagram');
        const svg = await renderDiagram(kind, source, Math.max(240, Math.floor(element.clientWidth)), document.documentElement.dataset.theme === 'dark');
        if (!active || current !== revision) return;
        element.innerHTML = svg;
        element.querySelector('svg')?.setAttribute('data-theme', document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
        setState('ready');
      } catch {
        if (active && current === revision) { element.replaceChildren(); setState('error'); }
      }
    };
    const schedule = () => { if (started) { clearTimeout(timer); timer = setTimeout(() => void draw(), 100); } };
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (Math.abs(element.clientWidth - width) < 8) return;
      width = element.clientWidth;
      schedule();
    });
    resize?.observe(element);
    const theme = new MutationObserver(schedule);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const visible = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { visible?.disconnect(); void draw(); }
    }, { rootMargin: '400px' });
    if (visible) visible.observe(element); else void draw();
    return () => { active = false; clearTimeout(timer); resize?.disconnect(); theme.disconnect(); visible?.disconnect(); };
  }, [kind, source]);
  return <div className="diagram-preview">
    {state === 'loading' ? <p className="code-block-status" role="status">{translate(locale, 'render.loading')}</p> : null}
    {state === 'error' ? <div data-testid="render-error"><p className="code-block-status" role="status">{failed}</p><pre><code>{source}</code></pre></div> : null}
    <div ref={host} className="diagram-canvas" data-testid={kind === 'mermaid' ? 'diagram-svg' : kind === 'vega-lite' ? 'vega-chart' : 'plot-svg'} aria-label={translate(locale, 'render.preview')} />
  </div>;
}
