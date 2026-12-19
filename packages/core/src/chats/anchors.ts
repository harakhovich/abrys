import type { Message } from '../domain/types';

/** UTF-16 offsets, matching the schema comment. */
export function sliceUtf16(text: string, start: number, end: number): string {
  return text.slice(start, end);
}

export function looksLikeProblem(text: string): boolean {
  return /\$[^$]+\$|докажите|найдите|решите|\bprove\b|\bfind\b|dokažte/i.test(text);
}

export interface FragmentAnchor {
  start: number;
  end: number;
  text: string;
}

/** If the stored offsets no longer match, find anchor_text again. */
export function repairFragment(message: Pick<Message, 'content'>, anchor: FragmentAnchor): FragmentAnchor {
  const slice = sliceUtf16(message.content, anchor.start, anchor.end);
  if (slice === anchor.text) return anchor;
  const at = message.content.indexOf(anchor.text);
  if (at < 0) return anchor;
  return { start: at, end: at + anchor.text.length, text: anchor.text };
}
