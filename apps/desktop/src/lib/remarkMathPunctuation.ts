interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  data?: { hProperties?: Record<string, unknown> };
}

/** Keep sentence punctuation in the same unbreakable run as inline math. */
export function remarkMathPunctuation() {
  return function transform(node: MarkdownNode) {
    const children = node.children ?? [];
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      const next = children[i + 1];
      if (child.type === 'inlineMath' && next?.type === 'text') {
        const punctuation = /^[,.;:!?)\]]+/.exec(next.value ?? '')?.[0];
        if (punctuation) {
          child.data ??= {};
          child.data.hProperties ??= {};
          child.data.hProperties['data-punctuation'] = punctuation;
          next.value = next.value!.slice(punctuation.length);
        }
      }
      transform(child);
    }
  };
}
