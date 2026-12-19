interface SourceNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: SourceNode[];
}

/** Preserve original Markdown boundaries through React Markdown and KaTeX. */
export function rehypeSourceAnchors({ offsets }: { offsets: number[] }) {
  return function transform(node: SourceNode) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    const properties = start !== undefined && end !== undefined
      ? { 'data-src-start': offsets[start], 'data-src-end': offsets[end] }
      : {};
    if (node.type === 'element') node.properties = { ...node.properties, ...properties };
    // Custom code/math renderers need the original text children.
    if (node.tagName === 'code' || node.tagName === 'pre') return;
    node.children = node.children?.map((child) => {
      if (child.type === 'text' && child.position) {
        const from = child.position.start.offset;
        const to = child.position.end.offset;
        if (from !== undefined && to !== undefined) return {
          type: 'element', tagName: 'span',
          properties: { 'data-src-start': offsets[from], 'data-src-end': offsets[to] },
          children: [child],
        };
      }
      transform(child);
      return child;
    });
  };
}
