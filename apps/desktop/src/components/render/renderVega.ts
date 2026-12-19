import embed, { type VisualizationSpec } from 'vega-embed';
import { loader } from 'vega';
import { expressionInterpreter } from 'vega-interpreter';

export async function renderVega(source: string, width: number, dark: boolean): Promise<string> {
  const spec: unknown = JSON.parse(source);
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('Expected a Vega-Lite object');
  const check = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'url' || key === 'href') throw new Error('Only inline chart data is supported');
      check(child);
    }
  };
  check(spec);
  // vega-embed lets usermeta.embedOptions override caller options, including ast.
  // Remove metadata before handing untrusted model output to the embedder.
  const { usermeta: _metadata, ...inlineSpec } = spec as Record<string, unknown>;
  // Nominal axes otherwise use Vega-Lite's 20px category step, ignoring View.width().
  const responsiveSpec = 'mark' in inlineSpec || 'layer' in inlineSpec
    ? { ...inlineSpec, width: Math.max(160, width - 90) } : inlineSpec;
  let resourceRequested = false;
  const denyResource = async () => { resourceRequested = true; throw new Error('External resources are disabled'); };
  const localLoader = loader();
  localLoader.load = denyResource;
  localLoader.sanitize = denyResource;
  localLoader.http = denyResource;
  localLoader.file = denyResource;
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;visibility:hidden;pointer-events:none`;
  document.body.append(host);
  const foreground = dark ? '#ececec' : '#0d0d0d';
  let result: Awaited<ReturnType<typeof embed>> | undefined;
  try {
    result = await embed(host, responsiveSpec as VisualizationSpec, {
      mode: 'vega-lite', renderer: 'svg', actions: false, tooltip: false, defaultStyle: false,
      ast: true, expr: expressionInterpreter, loader: localLoader,
      width: Math.max(160, width - 90),
      config: {
        background: 'transparent',
        axis: { labelColor: foreground, titleColor: foreground, domainColor: foreground, tickColor: foreground, gridColor: dark ? '#444' : '#ddd' },
        legend: { labelColor: foreground, titleColor: foreground }, title: { color: foreground },
        text: { color: foreground },
      },
    });
    const svg = await result.view.toSVG();
    if (resourceRequested) throw new Error('External resources are disabled');
    return svg;
  } finally { result?.finalize(); host.remove(); }
}
