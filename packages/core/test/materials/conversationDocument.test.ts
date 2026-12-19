import { expect, test } from 'bun:test';
import { createChat, deleteMaterial, deleteConversationDocumentPart, generateConversationDocument,
  exportConversationDocumentPdf, getConversationArtifact, getConversationDocument, listConversationDocumentParts,
  ingestMaterial, openThread, setMessageExcluded } from '../../src';
import { insertMessage } from '../../src/db/repos/messagesRepo';
import { documentBatches, sourceTokens } from '../../src/materials/documents/batches';
import { estimateTokens } from '../../src/context/tokens';
import { testCtx, testDb } from '../helpers';

test('long message stays intact across overlapping evidence batches', () => {
  const text = 'Длинный абзац 😀 с примером\n'.repeat(80);
  const source = { id: 'M1', key: 'thread:1', revision: '1', messageId: '1', threadId: 'thread',
    parentMessageId: null, sequence: 1, speaker: 'user' as const, text };
  const batches = documentBatches([source], 350, 65);
  expect(batches.length).toBeGreaterThan(2);
  let end = 0;
  for (const [index, batch] of batches.entries()) {
    expect(sourceTokens(batch)).toBeLessThanOrEqual(350);
    if (index > 0) expect(batch[0]!.start).toBeLessThan(end);
    for (const block of batch) {
      expect(block.start).toBeLessThanOrEqual(end);
      expect(block.text).toBe(text.slice(block.start, block.end));
      expect(block.text).not.toMatch(/[\uD800-\uDBFF]$/u);
      end = Math.max(end, block.end);
    }
  }
  expect(end).toBe(text.length);
});

test('long document passes the preceding written chapter summary to the next batch', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, { title: 'Long discussion' });
  let parentId: string | null = null;
  for (let i = 0; i < 45; i++) {
    const id = `long-${i}`;
    await insertMessage(ctx.db, {
      id, threadId: chat.mainThreadId!, parentId, role: 'user',
      content: `Result ${i}. ${'More evidence about this result. '.repeat(16)}`, now: ctx.now().toISOString(),
    });
    parentId = id;
  }
  const result = await generateConversationDocument(ctx, { chatId: chat.id });
  expect(result.created).toBe(1);
  const plans = ctx.provider.calls.filter((call) => call.metadata?.task === 'document_plan');
  expect(plans.length).toBeGreaterThan(1);
  const second = JSON.parse(plans[1]!.messages[1]!.content as string);
  expect(second.handoff.discussed).toBeTruthy();
  expect(second.handoff.recorded).toContain('Result');
  expect(result.parts[0]?.body).toContain(second.handoff.recorded);
  expect(estimateTokens(JSON.stringify(second.handoff))).toBeLessThanOrEqual(160);
});

test('continuation uses newly available side-chat messages and the summary of the actual saved text', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, { title: 'Interview' });
  const threadId = chat.mainThreadId!;
  const source = await insertMessage(ctx.db, { id: 'anchor', threadId, parentId: null, role: 'user', content: 'An important initial condition.', now: ctx.now().toISOString() });
  let previous = source.id;
  for (let i = 0; i < 3; i++) {
    const id = `main-${i}`;
    await insertMessage(ctx.db, { id, threadId, parentId: previous, role: 'assistant',
      content: i < 2 ? `Detail ${i} ${'elaboration '.repeat(11)}` : 'The final conclusion is to keep retries idempotent.', now: ctx.now().toISOString() });
    previous = id;
  }
  const hidden = await insertMessage(ctx.db, { id: 'hidden', threadId, parentId: previous, role: 'user', content: 'EXCLUDED_DETAIL', now: ctx.now().toISOString() });
  await setMessageExcluded(ctx, hidden.id, true);
  const first = await generateConversationDocument(ctx, { chatId: chat.id, purpose: 'Interview review' });
  expect(first.created).toBe(1);
  expect(first.parts[0]?.body).toContain('idempotent');
  expect(first.parts[0]?.body).not.toContain('EXCLUDED_DETAIL');
  expect((await getConversationDocument(ctx, chat.id))?.summary.recorded).toContain('idempotent');

  const callsBefore = ctx.provider.calls.length;
  expect((await generateConversationDocument(ctx, { chatId: chat.id })).created).toBe(0);
  expect(ctx.provider.calls).toHaveLength(callsBefore);

  const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: source.id } });
  await insertMessage(ctx.db, { id: 'branch-question', threadId: side.id, parentId: null, role: 'user',
    content: 'An interviewer follow-up about timeout handling.', now: ctx.now().toISOString() });
  const second = await generateConversationDocument(ctx, { chatId: chat.id });
  expect(second.created).toBe(1);
  expect(second.parts[1]).toMatchObject({ previousPartId: first.parts[0]!.id });
  expect(second.parts[1]?.body).toContain('timeout handling');
  expect(second.parts[1]?.body).toContain(`threadId=${side.id}&messageId=branch-question`);
  const lastPlan = ctx.provider.calls.filter((call) => call.metadata?.task === 'document_plan').at(-1);
  expect(JSON.parse(lastPlan!.messages[1]!.content as string).handoff.recorded).toContain('idempotent');

  await insertMessage(ctx.db, { id: 'main-follow-up', threadId, parentId: hidden.id, role: 'user',
    content: 'Clarify [the side-chat quote](/chats/ignored?threadId=side&messageId=branch-question).', now: ctx.now().toISOString() });
  await generateConversationDocument(ctx, { chatId: chat.id });
  const followUpPlan = ctx.provider.calls.filter((call) => call.metadata?.task === 'document_plan').at(-1);
  expect(followUpPlan?.messages[1]?.content).toContain('An interviewer follow-up about timeout handling.');
});

test('deletion from project materials restores the preceding part and allows PDF export in a rebuilt part', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, { title: 'Notes' });
  const threadId = chat.mainThreadId!;
  let parentId: string | null = null;
  for (let i = 1; i <= 3; i++) {
    const id = `message-${i}`;
    await insertMessage(ctx.db, { id, threadId, parentId, role: 'user', content: `Distinct point ${i}.`, now: ctx.now().toISOString() });
    parentId = id;
    expect((await generateConversationDocument(ctx, { chatId: chat.id })).created).toBe(1);
  }
  const [first, second, third] = await listConversationDocumentParts(ctx, chat.id);
  const pdf = second!.artifacts.find((artifact) => artifact.format === 'pdf')!;
  const bytes = new TextEncoder().encode('%PDF-1.4\nmanual fixture\n');
  await exportConversationDocumentPdf(ctx, pdf.id, async (body) => {
    expect(body).toContain('Distinct point 2');
    return bytes;
  });
  const ref = (await getConversationArtifact(ctx, pdf.id))!.artifact.storageRef!;
  const imported = await ingestMaterial(ctx, { projectId: null, source: { kind: 'file', name: 'Copy.pdf', bytes } });
  await deleteMaterial(ctx, imported.id);
  expect(await ctx.files.read(ref)).toEqual(bytes);
  await deleteMaterial(ctx, second!.materialId);
  expect(await ctx.files.exists(ref)).toBe(false);
  expect(await getConversationArtifact(ctx, pdf.id)).toBeNull();
  expect(await getConversationDocument(ctx, chat.id)).toMatchObject({ lastPartId: first!.id, rebuild: true });
  expect((await listConversationDocumentParts(ctx, chat.id)).find((part) => part.id === third!.id)?.status).toBe('outdated');
  const rebuilt = await generateConversationDocument(ctx, { chatId: chat.id });
  expect(rebuilt.created).toBeGreaterThan(0);
  const last = rebuilt.parts.at(-1)!;
  expect(last.body).toContain('Distinct point 2');
  expect(last.previousPartId).toBe(first!.id);
  await deleteConversationDocumentPart(ctx, last.id);
  expect((await getConversationDocument(ctx, chat.id))?.lastPartId).toBe(first!.id);
});

