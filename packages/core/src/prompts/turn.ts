import type { StyleOp, ThreadKind, AnchorType } from '../domain/types';

const THREAD_INSTRUCTION: Record<Exclude<ThreadKind, 'main'>, string> = {
  clarify: 'The learner asks a side question about the FOCUS. Answer only about it, briefly; the main lesson continues elsewhere.',
  custom: 'The learner asks a side question about the FOCUS. Answer only about it, briefly; the main lesson continues elsewhere.',
  where_else: 'Explain where the idea in the FOCUS is used.',
  example: 'Give a worked example of the FOCUS.',
  rigor: 'State the FOCUS precisely, including assumptions, and give a proof.',
};

const STYLE: Record<StyleOp, string> = {
  stricter: 'More rigorous: precise definitions, state assumptions, proof sketch.',
  intuitive: 'More intuitive: analogies and mental pictures, minimal notation.',
  by_example: 'Explain through 1–2 concrete examples first, then the general rule.',
  simpler: 'Simpler: short sentences, everyday words, assume less background.',
  solution: 'Give the full solution step by step.',
};

export function threadInstruction(kind: ThreadKind): string | null {
  if (kind === 'main') return null;
  return THREAD_INSTRUCTION[kind];
}

export interface TurnInput {
  kind: ThreadKind;
  anchorType: AnchorType | null;
  focus: string | null;
  focusLabel?: string;
  styleOp?: StyleOp | null;
  userText: string;
}

/** Last user turn. Sources and closed-thread notes are appended by the assembler, not here. */
export function renderTurn(input: TurnInput): string {
  const lines: string[] = [];
  if (input.focus) {
    const label = input.focusLabel ?? (input.anchorType === 'document' ? 'the book' : 'your earlier answer');
    lines.push(input.anchorType === 'message' ? 'FOCUS SOURCE MESSAGE:' : `FOCUS FRAGMENT (selected by the learner from ${label}):`);
    lines.push(`"""${input.focus}"""`);
  }
  if (input.anchorType === 'message') {
    lines.push('FOCUS: discuss the original source message, not a later reply in this side conversation.');
  }
  const task = threadInstruction(input.kind);
  if (task) lines.push(`TASK: ${task}`);
  if (input.styleOp) lines.push(`STYLE FOR THIS ANSWER: ${STYLE[input.styleOp]}`);
  if (lines.length === 0) return input.userText;
  lines.push(`LEARNER: ${input.userText}`);
  return lines.join('\n');
}
