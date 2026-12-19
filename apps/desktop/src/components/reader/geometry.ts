import type { PageRange, Rectangle } from '@abrys/core';
import { messageSelection } from '../../lib/messageSelection';

export function selectionIn(root: HTMLElement, texts: Map<number, string>) {
  const range = window.getSelection()?.rangeCount ? window.getSelection()?.getRangeAt(0) : null;
  if (!range || range.collapsed || !root.contains(range.commonAncestorContainer)) return [];
  return [...root.querySelectorAll<HTMLElement>('[data-page-text]')].flatMap((element) => {
    const page = Number(element.dataset.pageText);
    const selection = messageSelection(element, texts.get(page) ?? '', true);
    return selection ? [{ page, ...selection }] : [];
  });
}

export function rectangles(root: HTMLElement, ranges: PageRange[]) {
  const base = root.getBoundingClientRect();
  const elements = [...root.querySelectorAll<HTMLElement>('[data-src-start][data-src-end]')];
  return ranges.flatMap((hit) =>
    elements.flatMap((element) => {
      if (element.querySelector('[data-src-start]')) return [];
      const start = Number(element.dataset.srcStart);
      const end = Number(element.dataset.srcEnd);
      if (start >= hit.end || end <= hit.start) return [];
      const range = document.createRange();
      range.selectNodeContents(element);
      const node = element.firstChild;
      if (node instanceof Text && node.length === end - start) {
        range.setStart(node, Math.max(0, hit.start - start));
        range.setEnd(node, Math.min(node.length, hit.end - start));
      }
      return [...range.getClientRects()].map((rect) => ({
        left: rect.left - base.left,
        top: rect.top - base.top,
        width: rect.width,
        height: rect.height,
      }));
    }),
  );
}

export function rotate(rect: Rectangle, angle: number) {
  let r = rect;
  for (let i = 0; i < (angle + 360) % 360; i += 90) {
    r = { x: Math.max(0, 1 - r.y - r.height), y: r.x, width: r.height, height: r.width };
  }
  return r;
}

export function crop(original: HTMLCanvasElement, r: Rectangle) {
  const canvas = document.createElement('canvas');
  const w = original.width * r.width;
  const h = original.height * r.height;
  const scale = Math.min(1, 1536 / Math.max(w, h));
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const context = canvas.getContext('2d');
  if (!context || w < 4 || h < 4) throw new Error('Empty region');
  context.drawImage(original, r.x * original.width, r.y * original.height, w, h, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

// Keep a UTF-16 position even when wrapping changes with the viewport.
export function firstVisibleOffset(slot: HTMLElement, top: number) {
  for (const element of slot.querySelectorAll<HTMLElement>('[data-src-start]')) {
    if (element.querySelector('[data-src-start]') || element.getBoundingClientRect().bottom <= top) continue;
    const start = Number(element.dataset.srcStart);
    const text = element.firstChild;
    if (!(text instanceof Text) || text.length !== Number(element.dataset.srcEnd) - start) return start;
    const range = document.createRange();
    let low = 0;
    let high = text.length;
    while (low < high) {
      const mid = Math.floor((high + low) / 2);
      range.setStart(text, mid);
      range.setEnd(text, mid + 1);
      if (range.getBoundingClientRect().bottom <= top) low = mid + 1;
      else high = mid;
    }
    return start + low;
  }
}
