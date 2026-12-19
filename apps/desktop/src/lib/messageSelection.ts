export interface MessageFragment { start: number; end: number; text: string }

function sourceBoundary(root: HTMLElement, node: Node, offset: number, source: string, end: boolean): number | null {
  // Ranges created by selecting a formatted element can start/end on the
  // element itself. Resolve those boundaries to the precise text span.
  while (node.nodeType !== Node.TEXT_NODE && node.childNodes.length) {
    const child = node.childNodes[end ? offset - 1 : offset];
    if (!child) break;
    node = child;
    offset = end ? (node.nodeType === Node.TEXT_NODE ? node.textContent?.length ?? 0 : node.childNodes.length) : 0;
  }
  const element = node instanceof Element ? node : node.parentElement;
  const anchor = element?.closest<HTMLElement>('[data-src-start][data-src-end]');
  if (!anchor || !root.contains(anchor)) return null;
  const startAt = Number(anchor.dataset.srcStart);
  const endAt = Number(anchor.dataset.srcEnd);
  if (anchor.matches('.math-inline, .math-display')) return end ? endAt : startAt;
  const prefix = document.createRange();
  prefix.selectNodeContents(anchor);
  prefix.setEnd(node, offset);
  // Decoded entities and escapes may have different lengths. Keep their source
  // node intact instead of inventing offsets that point to another word.
  if (source.slice(startAt, endAt) !== anchor.textContent) return end ? endAt : startAt;
  return startAt + prefix.toString().length;
}

export function messageSelection(root: HTMLElement, source: string, acrossPages = false): MessageFragment | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const begins = root.contains(range.startContainer);
  const ends = root.contains(range.endContainer);
  if (!acrossPages && (!begins || !ends) || !range.intersectsNode(root)) return null;
  let start = begins ? sourceBoundary(root, range.startContainer, range.startOffset, source, false) : 0;
  let end = ends ? sourceBoundary(root, range.endContainer, range.endOffset, source, true) : source.length;
  if (start === null || end === null) return null;
  // KaTeX includes both visual and accessibility layers. A selection through
  // either layer always anchors the complete original TeX expression.
  for (const formula of root.querySelectorAll<HTMLElement>('.math-inline[data-src-start], .math-display[data-src-start]')) {
    if (range.intersectsNode(formula)) {
      start = Math.min(start, Number(formula.dataset.srcStart));
      end = Math.max(end, Number(formula.dataset.srcEnd));
    }
  }
  const text = source.slice(start, end);
  const trimmed = text.trim();
  if (!trimmed) return null;
  start += text.indexOf(trimmed);
  return { start, end: start + trimmed.length, text: trimmed };
}

export function isMessageControl(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('a, button, input, textarea, select, summary, [role="button"], [role="menu"], [contenteditable="true"]'));
}
