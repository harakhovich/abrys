import { getDocument, GlobalWorkerOptions, TextLayer, type PDFPageProxy } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = worker;

function openPdf(bytes: Uint8Array) {
  return getDocument({
    data: bytes.slice(),
    isEvalSupported: false,
    useSystemFonts: true,
    isOffscreenCanvasSupported: false,
  });
}

async function pageContent(page: PDFPageProxy) {
  const content = await page.getTextContent();
  let text = '';
  const offsets: number[] = [];
  for (const item of content.items) {
    if (!('str' in item)) continue;
    offsets.push(text.length);
    text += item.str;
    if (item.hasEOL) text += '\n';
  }
  return { content, offsets, text };
}

export async function extractPdf(bytes: Uint8Array, signal?: AbortSignal) {
  const task = openPdf(bytes);
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(pageNo);
      const { text, offsets, content } = await pageContent(page);
      const runs = content.items.flatMap((item, index) =>
        'str' in item ? [[offsets[index], item.str.length, ...item.transform, item.width, item.height]] : [],
      );
      pages.push({ pageNo, text, headingPath: null, layout: JSON.stringify({ runs, rotation: page.rotate }) });
      page.cleanup();
    }
    const tags = await pdf.getMetadata().catch(() => null);
    function clean(value: unknown) {
      return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 250) || null : null;
    }
    const info = tags?.info as { Title?: unknown; Author?: unknown } | undefined;
    return {
      pages,
      title: clean(info?.Title) ?? clean(tags?.metadata?.get('dc:title')),
      author: clean(info?.Author) ?? clean(tags?.metadata?.get('dc:creator')),
    };
  } finally {
    await task.destroy();
  }
}

type Pdf = Awaited<ReturnType<typeof openPdf>['promise']>;

async function renderPage(
  pdf: Pdf,
  number: number,
  container: HTMLElement,
  width: number,
  rotation: number,
  signal: AbortSignal,
) {
  const page = await pdf.getPage(number);
  signal.throwIfAborted();
  const turn = (page.rotate + rotation) % 360;
  const scale = width / page.getViewport({ scale: 1, rotation: turn }).width;
  const viewport = page.getViewport({ scale, rotation: turn });
  const canvas = document.createElement('canvas');
  const ratio = Math.min(2, 4096 / Math.max(viewport.width, viewport.height));
  canvas.width = Math.ceil(viewport.width * ratio);
  canvas.height = Math.ceil(viewport.height * ratio);
  canvas.style.width = '100%';
  canvas.style.display = 'block';
  const layer = document.createElement('div');
  layer.className = 'reader-text-layer';
  layer.style.setProperty('--total-scale-factor', String(scale * page.userUnit));
  container.replaceChildren(canvas, layer);
  const render = page.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
  signal.addEventListener('abort', () => render.cancel(), { once: true });
  const [, data] = await Promise.all([render.promise, pageContent(page)]);
  signal.throwIfAborted();
  const text = new TextLayer({ textContentSource: data.content, container: layer, viewport });
  signal.addEventListener('abort', () => text.cancel(), { once: true });
  await text.render();
  text.textDivs.forEach((span, i) => {
    const start = data.offsets[i]!;
    span.dataset.srcStart = String(start);
    span.dataset.srcEnd = String(start + (span.textContent?.length ?? 0));
  });
  return data.text;
}

export function loadPdf(bytes: Uint8Array) {
  const task = openPdf(bytes);
  const ready = task.promise.then((pdf) => ({
    numPages: pdf.numPages,
    async aspect(page: number) {
      const view = (await pdf.getPage(page)).getViewport({ scale: 1 });
      return view.height / view.width;
    },
    render: (page: number, container: HTMLElement, width: number, rotation: number, signal: AbortSignal) =>
      renderPage(pdf, page, container, width, rotation, signal),
  }));
  return { ready, close: () => task.destroy() };
}
export type ReaderPdf = Awaited<ReturnType<typeof loadPdf>['ready']>;
