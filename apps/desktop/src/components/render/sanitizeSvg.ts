import DOMPurify from 'dompurify';

/** Generated diagrams remain untrusted. Keep SVG geometry, never resources or active HTML. */
export function sanitizeSvg(source: string): string {
  const clean = DOMPurify.sanitize(source, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['foreignObject', 'image', 'a', 'script', 'animate', 'set', 'animateTransform'],
  });
  const document = new DOMParser().parseFromString(clean, 'image/svg+xml');
  const svg = document.documentElement;
  if (svg.localName !== 'svg' || document.querySelector('parsererror')) throw new Error('Invalid SVG');
  const unsafeCss = (value: string) => /@import|@font-face|expression\s*\(|behavior\s*:/i.test(value)
    || [...value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)].some((match) => !/^#[\w:.-]+$/.test(match[2] ?? ''));
  for (const element of [svg, ...svg.querySelectorAll('*')]) {
    if (element.localName === 'style' && unsafeCss(element.textContent ?? '')) { element.remove(); continue; }
    for (const attribute of [...element.attributes]) {
      if ((attribute.localName === 'href' && !attribute.value.startsWith('#')) || unsafeCss(attribute.value)) element.removeAttributeNode(attribute);
    }
  }
  return new XMLSerializer().serializeToString(svg);
}
