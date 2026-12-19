type PdfRun = { text: string; bold?: boolean; italics?: boolean; link?: string };
type PdfBlock = { text: string | PdfRun[]; fontSize?: number; bold?: boolean; margin?: number[]; font?: string };

function inline(text: string): PdfRun[] {
  return text.split(/(\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean).map((part) => {
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (link) {
      const target = link[2]!;
      const isSource = /^\/chats\/[^/?#]+\?threadId=[^&#]+&messageId=[^&#]+$/.test(target);
      const url = isSource ? new URL(target, window.location.href) : null;
      return { text: link[1]!, ...(url && ['http:', 'https:'].includes(url.protocol) ? { link: url.href } : {}) };
    }
    if (part.startsWith('**') && part.endsWith('**')) return { text: part.slice(2, -2), bold: true };
    if (part.startsWith('`') && part.endsWith('`')) return { text: part.slice(1, -1) };
    return { text: part };
  });
}

/** Export the saved text locally. PDF generation has no model or network dependency. */
export async function renderDocumentPdf(markdown: string, title: string): Promise<Uint8Array> {
  const [{ default: pdf }, { default: fonts }] = await Promise.all([import('pdfmake/build/pdfmake'), import('pdfmake/build/vfs_fonts')]);
  pdf.addVirtualFileSystem(fonts);
  let fenced = false;
  const content: PdfBlock[] = [{ text: title, fontSize: 20, bold: true, margin: [0, 0, 0, 18] }];
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading && !fenced) content.push({ text: inline(heading[2]!), fontSize: Math.max(12, 22 - heading[1]!.length * 2), bold: true, margin: [0, 14, 0, 7] });
    else if (!line.trim()) content.push({ text: ' ', fontSize: 5 });
    else content.push({ text: fenced ? line : inline(line), fontSize: fenced ? 9 : 11, margin: [0, 0, 0, 3] });
  }
  return new Promise((resolve, reject) => {
    try {
      pdf.createPdf({ content, defaultStyle: { font: 'Roboto', lineHeight: 1.25 }, pageMargins: [48, 48, 48, 48], info: { title } })
        .getBuffer((buffer: Uint8Array) => resolve(new Uint8Array(buffer)));
    } catch (error) { reject(error); }
  });
}
