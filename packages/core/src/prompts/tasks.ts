import { renderFormattingContract } from './formattingContract';

export function renderSummaryPrompt(transcript: string): string {
  return `${renderFormattingContract(true)}

Summarize the study conversation below in at most 280 characters. Keep definitions, the learner's question, and the conclusion. Do not add new claims.

${transcript}`;
}

export function renderTitlePrompt(firstUser: string): string {
  return `${renderFormattingContract(true)}

Write a chat title of at most 6 words for this first learner message. No quotes.

${firstUser}`;
}

export function renderCompactionPrompt(block: string): string {
  return `${renderFormattingContract(true)}

Replace the older turns below with one faithful study note. Keep names, definitions, and results. Do not invent.

${block}`;
}
