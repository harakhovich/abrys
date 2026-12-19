import { z } from 'zod';

export interface DocumentSource {
  id: string;
  key: string;
  revision: string;
  messageId: string;
  threadId: string;
  parentMessageId: string | null;
  sequence: number;
  speaker: 'user' | 'assistant';
  text: string;
}
export interface SourceBlock extends DocumentSource { start: number; end: number }
export const chapterSummarySchema = z.object({ discussed: z.string().trim().min(1), recorded: z.string().trim().min(1) });
export const writtenChapterSchema = z.object({ markdown: z.string().trim().min(1), summary: chapterSummarySchema });
export type ChapterSummary = z.infer<typeof chapterSummarySchema>;
export type SourcePositions = Record<string, { sequence: number; revisions: Record<string, string> }>;
export const pointSchema = z.object({
  text: z.string().trim().min(1),
  sourceIds: z.array(z.string()).min(1),
  attribution: z.object({
    kind: z.enum(['direct', 'reported', 'inference']),
    speaker: z.enum(['user', 'assistant']),
    reportedSpeaker: z.string().trim().min(1).optional(),
  }),
});
export const planSchema = z.object({
  purpose: z.string().trim().min(1),
  purposeOrigin: z.enum(['user', 'inferred']),
  parts: z.array(z.object({ startsNewPart: z.boolean().optional(), chapters: z.array(z.object({
    heading: z.string().trim().min(1),
    purpose: z.string().trim().min(1),
    points: z.array(pointSchema).min(1),
  })).min(1) })).min(1),
});
export type DocumentPlan = z.infer<typeof planSchema>;
export type DocumentPoint = z.infer<typeof pointSchema>;
export interface DocumentState {
  id: string; chatId: string; title: string; purpose: string | null;
  lastPartId: string | null; positions: SourcePositions; summary: ChapterSummary;
  generation: number; rebuild: boolean;
}
export interface DocumentPart {
  id: string; documentId: string; chatId: string; partNumber: number; previousPartId: string | null;
  materialId: string; status: 'active' | 'outdated'; title: string; body: string;
  artifacts: DocumentArtifact[];
}
export interface DocumentArtifact {
  id: string; format: 'markdown' | 'pdf'; storageRef: string | null; error: string | null;
}
export class DocumentGenerationError extends Error {
  constructor(readonly stage: 'source' | 'plan' | 'writer' | 'save' | 'pdf', message: string) {
    super(`${stage}: ${message}`);
    this.name = 'DocumentGenerationError';
  }
}
