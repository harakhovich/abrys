import functionPlot, { Chart, type FunctionPlotOptions } from 'function-plot';
import { mathFunction } from './mathFunction';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object');
  return value as Record<string, unknown>;
}

function domain(value: unknown): number[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length !== 2 || !value.every((part) => typeof part === 'number' && Number.isFinite(part)) || value[0] >= value[1]) throw new Error('Invalid axis domain');
  return value;
}

export async function renderFunctionPlot(source: string, width: number, dark: boolean): Promise<string> {
  const spec = record(JSON.parse(source));
  if (!Array.isArray(spec.data) || !spec.data.length || spec.data.length > 12) throw new Error('Expected 1–12 functions');
  const palette = dark ? ['#74b9ff', '#ff8fa3', '#7dd3a8', '#fcbf67'] : ['#2467b0', '#c43d50', '#258454', '#9b6500'];
  const data = spec.data.map((entry, index) => {
    const row = record(entry);
    if (typeof row.fn !== 'string') throw new Error('Expected a function of x');
    const evaluate = mathFunction(row.fn);
    return {
      fn: (scope: { x?: unknown }) => evaluate(typeof scope.x === 'number' ? scope.x : NaN),
      sampler: 'builtIn' as const, graphType: 'polyline' as const, nSamples: 500,
      color: typeof row.color === 'string' && /^#[\da-f]{3,8}$/i.test(row.color) ? row.color : palette[index % palette.length],
    };
  });
  const host = document.createElement('div');
  const options: FunctionPlotOptions = {
    target: host, width, height: 320, disableZoom: true, grid: true, data,
    xAxis: { domain: domain(spec.xAxis === undefined ? undefined : record(spec.xAxis).domain) },
    yAxis: { domain: domain(spec.yAxis === undefined ? undefined : record(spec.yAxis).domain) },
  };
  let chart: Chart | undefined;
  try {
    chart = functionPlot(options);
    const svg = host.querySelector('svg');
    if (!svg) throw new Error('Plot did not produce SVG');
    svg.setAttribute('color', dark ? '#ececec' : '#0d0d0d');
    for (const line of svg.querySelectorAll('.axis .tick line')) line.setAttribute('stroke', dark ? '#aaa' : '#555');
    return new XMLSerializer().serializeToString(svg);
  } finally {
    chart?.removeAllListeners();
    if (options.id) delete Chart.cache[options.id];
    host.remove();
  }
}
