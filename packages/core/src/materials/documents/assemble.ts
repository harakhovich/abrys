import type { ChapterSummary, DocumentPoint } from './types';

interface Section {
  body: string;
  heading: string;
  points: DocumentPoint[];
  summary: ChapterSummary;
}

export interface DraftSegment {
  startsNewPart: boolean;
  sections: Section[];
}

/** Input batch boundaries have no effect on the published part boundaries. */
export function assembleDocumentParts(segments: DraftSegment[]): Section[] {
  const groups: Section[][] = [];
  for (const segment of segments) {
    if (!groups.length || segment.startsNewPart) groups.push([]);
    groups.at(-1)!.push(...segment.sections);
  }
  return groups.flatMap((sections) => {
    const first = sections[0];
    const last = sections.at(-1);
    if (!first || !last) return [];
    const body = sections.map((section, index) => {
      if (index === 0 || sections[index - 1]?.heading !== section.heading) return section.body;
      return section.body.replace(/^#{1,6}[^\n]*\n+/, '');
    }).join('\n\n');
    return [{ heading: first.heading, summary: last.summary, body, points: sections.flatMap((section) => section.points) }];
  });
}
