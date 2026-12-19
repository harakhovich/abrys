import type { DiagramKind } from './DiagramPreview';
import { sanitizeSvg } from './sanitizeSvg';

export async function renderDiagram(kind: DiagramKind, source: string, width: number, dark: boolean): Promise<string> {
  const renderer = kind === 'mermaid' ? (await import('./renderMermaid')).renderMermaid
    : kind === 'vega-lite' ? (await import('./renderVega')).renderVega
      : (await import('./renderFunctionPlot')).renderFunctionPlot;
  return sanitizeSvg(await renderer(source, width, dark));
}
