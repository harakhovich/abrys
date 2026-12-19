import mermaid from 'mermaid';
import { APP_ID } from '../../brand';

let sequence = 0;
let queue: Promise<unknown> = Promise.resolve();

/** Mermaid configuration is global: serialize theme/config and rendering together. */
export function renderMermaid(source: string, _width: number, dark: boolean): Promise<string> {
  const render = async () => {
    // Model output cannot change renderer configuration or request image/icon resources.
    if (/%%\s*\{|^\s*---|\bimg\s*:|\bicon\s*:|(?:https?:|data:|javascript:)/im.test(source)) throw new Error('Embedded configuration and external resources are disabled');
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', htmlLabels: false,
      suppressErrorRendering: true, theme: dark ? 'dark' : 'default',
      maxTextSize: 50_000, maxEdges: 500,
      secure: ['securityLevel', 'htmlLabels', 'maxTextSize', 'maxEdges', 'suppressErrorRendering'],
    });
    const id = `${APP_ID}-diagram-${++sequence}`;
    try { return (await mermaid.render(id, source)).svg; }
    finally { document.getElementById(`d${id}`)?.remove(); }
  };
  const result = queue.then(render, render);
  queue = result.catch(() => undefined);
  return result;
}
