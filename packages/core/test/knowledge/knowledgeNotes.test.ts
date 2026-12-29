import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage, updateMessage } from '../../src/db/repos/messagesRepo';
import type { MessageRole } from '../../src/domain/types';
import {
  getKnowledgeNotes,
  refreshKnowledgeNotes,
  type KnowledgeGenerateNotesFunction,
  type KnowledgeNotesRefreshResult,
} from '../../src/knowledge/knowledgeNotes';
import { refreshKnowledgeSummary } from '../../src/knowledge/cardSummary';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import {
  getKnowledgeCard,
  getKnowledgeGraphState,
  getKnowledgeNote,
  writeKnowledgeCard,
  writeKnowledgeConnection,
  writeKnowledgeGraphState,
} from '../../src/knowledge/storage';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeGenerateNotesInput,
  KnowledgeGenerateNotesResult,
  KnowledgeNote,
  KnowledgeNotesPlanItem,
  KnowledgeNotesSectionDraft,
  KnowledgeScope,
  KnowledgeSourceHandle,
  KnowledgeSourceRef,
  KnowledgeSourceSelection,
} from '../../src/knowledge/types';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';
const LATER = '2026-01-02T00:00:00.000Z';

const BUDGETS: KnowledgeEngineBudgets = {
  inputTokens: 10000,
  outputTokens: 256,
  maxReadCalls: 100,
  maxReadTextChars: 100000,
};

let completeCalls = 0;
const unusedComplete = async (): Promise<string> => {
  completeCalls += 1;
  return 'unused';
};

async function addMessage(
  db: SqlDriver,
  input: { id: string; threadId: string; parentId?: string | null; role: MessageRole; content: string },
): Promise<void> {
  await insertMessage(db, {
    id: input.id,
    threadId: input.threadId,
    parentId: input.parentId ?? null,
    role: input.role,
    content: input.content,
    now: NOW,
  });
}

async function refFor(db: SqlDriver, projectId: string, messageId: string): Promise<KnowledgeSourceRef> {
  const sources = await listChatKnowledgeSources(db, projectId);
  const found = sources.find((source) => source.ref.kind === 'message' && source.ref.messageId === messageId);
  if (!found) throw new Error(`No source for ${messageId}.`);
  return found.ref;
}

type Setup = {
  db: SqlDriver;
  projectId: string;
  threadId: string;
  qRef: KnowledgeSourceRef;
  aRef: KnowledgeSourceRef;
  rRef: KnowledgeSourceRef;
};

async function setup(): Promise<Setup> {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Notes' });
  const chat = await createChat(db, { projectId: project.id, title: 'Chat', now: NOW });
  if (!chat.mainThreadId) throw new Error('Chat has no main thread.');
  const threadId = chat.mainThreadId;
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'What is a group?' });
  await addMessage(db, { id: 'a', threadId, parentId: 'q', role: 'assistant', content: 'A group has an identity element.' });
  await addMessage(db, { id: 'r', threadId, parentId: 'a', role: 'assistant', content: 'A ring has a zero element.' });
  return {
    db,
    projectId: project.id,
    threadId,
    qRef: await refFor(db, project.id, 'q'),
    aRef: await refFor(db, project.id, 'a'),
    rRef: await refFor(db, project.id, 'r'),
  };
}

function card(
  id: string,
  title: string,
  discussions: KnowledgeCard['discussions'],
  revision = 1,
): KnowledgeCard {
  return {
    id,
    parentId: null,
    title,
    description: `${title} description.`,
    aliases: [],
    discussions,
    revision,
  };
}

async function writeCards(db: SqlDriver, projectId: string, cards: readonly KnowledgeCard[]): Promise<void> {
  await db.transaction(async (tx) => {
    for (const entry of cards) await writeKnowledgeCard(tx, projectId, entry);
  });
}

async function writeCard(db: SqlDriver, projectId: string, entry: KnowledgeCard): Promise<void> {
  await writeCards(db, projectId, [entry]);
}

function link(id: string, fromId: string, toId: string, fromSources: readonly KnowledgeSourceRef[], toSources: readonly KnowledgeSourceRef[]): KnowledgeConnection {
  return {
    id,
    fromId,
    toId,
    directed: true,
    label: 'relates',
    explanation: 'The cards relate.',
    origin: 'discussion',
    fromSources,
    toSources,
    revision: 1,
  };
}

async function writeConnection(db: SqlDriver, projectId: string, entry: KnowledgeConnection): Promise<void> {
  await db.transaction(async (tx) => {
    await writeKnowledgeConnection(tx, projectId, entry);
  });
}

async function discussionHandle(ctx: KnowledgeEngineContext, cardId: string, index = 0): Promise<KnowledgeSourceHandle> {
  const page = await ctx.reads.discussions(cardId, { limit: 10 });
  const item = page.items[index];
  const handle = item?.sourceHandles[0];
  if (!handle) throw new Error(`No discussion handle for ${cardId} at ${index}.`);
  return handle;
}

function sectionDraft(
  key: string,
  title: string,
  markdown: string,
  cardIds: readonly string[],
  connectionIds: readonly string[],
  citations: Readonly<Record<string, KnowledgeSourceSelection>>,
): KnowledgeNotesSectionDraft {
  return { key, title, markdown, cardIds: [...cardIds], connectionIds: [...connectionIds], citations };
}

function trackedGenerate(
  handler: (ctx: KnowledgeEngineContext, input: KnowledgeGenerateNotesInput) => Promise<KnowledgeGenerateNotesResult> | KnowledgeGenerateNotesResult,
): { generateNotes: KnowledgeGenerateNotesFunction; calls: KnowledgeGenerateNotesInput[] } {
  const calls: KnowledgeGenerateNotesInput[] = [];
  const generateNotes: KnowledgeGenerateNotesFunction = async (ctx, input) => {
    calls.push(input);
    return handler(ctx, input);
  };
  return { generateNotes, calls };
}

function refresh(
  s: Setup,
  generateNotes: KnowledgeGenerateNotesFunction,
  scope: KnowledgeScope,
  extra: { signal?: AbortSignal; now?: string } = {},
): Promise<KnowledgeNotesRefreshResult> {
  return refreshKnowledgeNotes({
    db: s.db,
    engine: generateNotes,
    complete: unusedComplete,
    budgets: BUDGETS,
    projectId: s.projectId,
    scope,
    now: extra.now ?? LATER,
    ...(extra.signal ? { signal: extra.signal } : {}),
  });
}

test('project notes generate before any summary and use complete mode once', async () => {
  const s = await setup();
  completeCalls = 0;
  const groups = card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef, s.aRef] }], 2);
  const rings = card('card-2', 'Rings', [{ summary: 'Discussion of rings.', sources: [s.rRef] }]);
  await writeCards(s.db, s.projectId, [groups, rings]);
  await writeConnection(s.db, s.projectId, link('link-1', 'card-1', 'card-2', [s.qRef], [s.rRef]));

  const fake = trackedGenerate(async (ctx, input) => {
    if (input.mode !== 'complete') throw new Error(`Expected complete mode, got ${input.mode}.`);
    expect(input.scope).toEqual({ kind: 'project' });
    expect(input.cardIds).toEqual(['card-1', 'card-2']);
    expect(input.connectionIds).toEqual(['link-1']);
    const groupHandle = await discussionHandle(ctx, 'card-1');
    const ringHandle = await discussionHandle(ctx, 'card-2');
    return {
      mode: 'complete',
      sections: [
        sectionDraft('groups', 'Groups', 'Groups have an identity. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle: groupHandle } }),
        sectionDraft('rings', 'Rings', 'Rings build on [Groups](#section-groups). [Source](#knowledge-source-c1)', ['card-2'], ['link-1'], { c1: { handle: ringHandle } }),
      ],
    };
  });

  const result = await refresh(s, fake.generateNotes, { kind: 'project' });
  expect(result.status).toBe('refreshed');
  if (result.status !== 'refreshed') return;
  expect(result.note.revision).toBe(1);
  expect(result.note.generatedAt).toBe(LATER);
  expect(result.note.sections).toHaveLength(2);
  expect(result.note.sections[1]?.markdown).toContain(`#section-${result.note.sections[0]?.id}`);
  expect(fake.calls).toHaveLength(1);
  expect(completeCalls).toBe(0);
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary).toBeUndefined();
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toEqual(result.note);
  expect(await getKnowledgeNotes(s.db, s.projectId, { kind: 'project' })).toEqual({
    status: 'fresh', scope: { kind: 'project' }, note: result.note,
  });
});

test('card notes keep deeper detail from originals and only the selected card and links', async () => {
  const s = await setup();
  const groups = card('card-1', 'Groups', [
    { summary: 'First discussion of groups.', sources: [s.qRef] },
    { summary: 'Second discussion of identity.', sources: [s.aRef] },
  ], 2);
  const rings = card('card-2', 'Rings', [{ summary: 'Discussion of rings.', sources: [s.rRef] }]);
  await writeCards(s.db, s.projectId, [groups, rings]);
  await writeConnection(s.db, s.projectId, link('link-1', 'card-1', 'card-2', [s.qRef], [s.rRef]));

  const fake = trackedGenerate(async (ctx, input) => {
    if (input.mode !== 'complete') throw new Error(`Expected complete mode, got ${input.mode}.`);
    expect(input.cardIds).toEqual(['card-1']);
    expect(input.connectionIds).toEqual(['link-1']);
    expect((await ctx.reads.overview({ limit: 10 })).items.map((item) => item.id)).toEqual(['card-1']);
    expect(await ctx.reads.card('card-2')).toBeNull();
    expect((await ctx.reads.discussions('card-2', { limit: 10 })).items).toEqual([]);
    const first = await discussionHandle(ctx, 'card-1', 0);
    const second = await discussionHandle(ctx, 'card-1', 1);
    return {
      mode: 'complete',
      sections: [
        sectionDraft(
          'groups',
          'Groups',
          'First discussion of groups. [First](#knowledge-source-c1) Second discussion of identity. [Second](#knowledge-source-c2)',
          ['card-1'],
          ['link-1'],
          { c1: { handle: first }, c2: { handle: second } },
        ),
      ],
    };
  });

  const result = await refresh(s, fake.generateNotes, { kind: 'card', cardId: 'card-1' });
  expect(result.status).toBe('refreshed');
  if (result.status !== 'refreshed') return;
  expect(result.note.scope).toEqual({ kind: 'card', cardId: 'card-1' });
  expect(result.note.sections[0]?.markdown).toContain('First discussion of groups.');
  expect(result.note.sections[0]?.markdown).toContain('Second discussion of identity.');
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary).toBeUndefined();
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toBeNull();
  expect(await getKnowledgeNotes(s.db, s.projectId, { kind: 'card', cardId: 'card-1' })).toEqual({
    status: 'fresh', scope: { kind: 'card', cardId: 'card-1' }, note: result.note,
  });
});

test('a citation quote resolves to the exact approved span', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef, s.aRef] }]));
  const fake = trackedGenerate(async (ctx) => {
    const page = await ctx.reads.discussions('card-1', { limit: 10 });
    const handle = page.items[0]?.sourceHandles[1];
    if (!handle) throw new Error('No second discussion handle.');
    expect(await ctx.reads.source(handle)).not.toBeNull();
    return {
      mode: 'complete',
      sections: [
        sectionDraft(
          'groups',
          'Groups',
          'A group has an identity element. [Source](#knowledge-source-c1)',
          ['card-1'],
          [],
          { c1: { handle, quote: 'identity element' } },
        ),
      ],
    };
  });
  const result = await refresh(s, fake.generateNotes, { kind: 'project' });
  expect(result.status).toBe('refreshed');
  if (result.status !== 'refreshed') return;
  const citation = result.note.sections[0]?.citations.c1;
  expect(citation).toMatchObject({ kind: 'message', messageId: 'a', version: s.aRef.version });
  if (citation?.kind === 'message') expect(citation.span).toEqual({ start: 15, end: 31 });
});

test('an added topic regenerates only the new section and keeps the retained section byte-identical', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef] }], 2));
  const first = trackedGenerate(async (ctx) => {
    const handle = await discussionHandle(ctx, 'card-1');
    return {
      mode: 'complete',
      sections: [sectionDraft('groups', 'Groups', 'Groups text. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle } })],
    };
  });
  const initial = await refresh(s, first.generateNotes, { kind: 'project' });
  expect(initial.status).toBe('refreshed');
  if (initial.status !== 'refreshed') return;
  const previousNote: KnowledgeNote = initial.note;
  const previousSection = previousNote.sections[0];
  if (!previousSection) throw new Error('Initial note has no section.');

  const rings = card('card-2', 'Rings', [{ summary: 'Discussion of rings.', sources: [s.rRef] }]);
  await writeCard(s.db, s.projectId, rings);
  await s.db.transaction(async (tx) => {
    await writeKnowledgeGraphState(tx, s.projectId, { revision: 1 });
  });

  const second = trackedGenerate(async (ctx, input) => {
    if (input.mode === 'plan') {
      const items: KnowledgeNotesPlanItem[] = [
        { key: 'groups', title: 'Groups', cardIds: ['card-1'], connectionIds: [] },
        { key: 'rings', title: 'Rings', cardIds: ['card-2'], connectionIds: [] },
      ];
      return { mode: 'plan', items };
    }
    if (input.mode === 'section') {
      expect(input.item.key).toBe('rings');
      const handle = await discussionHandle(ctx, 'card-2');
      return {
        mode: 'section',
        section: sectionDraft('rings', 'Rings', 'Rings build on [Groups](#section-groups). [Source](#knowledge-source-c1)', ['card-2'], [], { c1: { handle } }),
      };
    }
    throw new Error(`Unexpected mode ${input.mode}.`);
  });

  const refreshed = await refresh(s, second.generateNotes, { kind: 'project' });
  expect(refreshed.status).toBe('refreshed');
  if (refreshed.status !== 'refreshed') return;
  expect(second.calls.map((call) => call.mode)).toEqual(['plan', 'section']);
  expect(refreshed.note.revision).toBe(2);
  expect(refreshed.note.sections[0]).toEqual(previousSection);
  expect(refreshed.note.sections[0]?.markdown).toBe(previousSection.markdown);
  expect(refreshed.note.sections[0]?.id).toBe(previousSection.id);
  expect(refreshed.note.sections[1]?.markdown).toContain(`#section-${previousSection.id}`);
  expect(refreshed.note.sections[1]?.id).not.toBe(previousSection.id);
});

test('getter reports one independently stale section and refresh restores fresh', async () => {
  const s = await setup();
  await writeCards(s.db, s.projectId, [
    card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef] }]),
    card('card-2', 'Rings', [{ summary: 'Discussion of rings.', sources: [s.rRef] }]),
  ]);
  const fake = trackedGenerate(async (ctx) => {
    const groupHandle = await discussionHandle(ctx, 'card-1');
    const ringHandle = await discussionHandle(ctx, 'card-2');
    return {
      mode: 'complete',
      sections: [
        sectionDraft('groups', 'Groups', 'Groups text. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle: groupHandle } }),
        sectionDraft('rings', 'Rings', 'Rings text. [Source](#knowledge-source-c1)', ['card-2'], [], { c1: { handle: ringHandle } }),
      ],
    };
  });
  const initial = await refresh(s, fake.generateNotes, { kind: 'project' });
  expect(initial.status).toBe('refreshed');
  if (initial.status !== 'refreshed') return;
  const ringsSection = initial.note.sections[1];
  if (!ringsSection) throw new Error('Initial note has no rings section.');

  const ringsCard = await getKnowledgeCard(s.db, s.projectId, 'card-2');
  if (!ringsCard) throw new Error('Rings card is missing.');
  await writeCard(s.db, s.projectId, { ...ringsCard, revision: ringsCard.revision + 1 });

  const stale = await getKnowledgeNotes(s.db, s.projectId, { kind: 'project' });
  expect(stale.status).toBe('stale');
  if (stale.status !== 'stale') return;
  expect(stale.staleSectionIds).toEqual([ringsSection.id]);
  expect(stale.note?.sections).toHaveLength(2);

  const second = trackedGenerate(async (ctx, input) => {
    if (input.mode === 'plan') {
      return {
        mode: 'plan',
        items: [
          { key: 'groups', title: 'Groups', cardIds: ['card-1'], connectionIds: [] },
          { key: 'rings', title: 'Rings', cardIds: ['card-2'], connectionIds: [] },
        ],
      };
    }
    const handle = await discussionHandle(ctx, 'card-2');
    return {
      mode: 'section',
      section: sectionDraft('rings', 'Rings', 'Updated rings text. [Source](#knowledge-source-c1)', ['card-2'], [], { c1: { handle } }),
    };
  });
  const refreshed = await refresh(s, second.generateNotes, { kind: 'project' });
  expect(refreshed.status).toBe('refreshed');
  if (refreshed.status !== 'refreshed') return;
  expect(refreshed.note.sections[1]?.id).toBe(ringsSection.id);
  expect(await getKnowledgeNotes(s.db, s.projectId, { kind: 'project' })).toEqual({
    status: 'fresh', scope: { kind: 'project' }, note: refreshed.note,
  });
});

test('getter withholds a section whose citation lost access and keeps an accessible superseded section', async () => {
  const s = await setup();
  await writeCards(s.db, s.projectId, [
    card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef] }]),
    card('card-2', 'Rings', [{ summary: 'Discussion of rings.', sources: [s.aRef] }]),
  ]);
  const fake = trackedGenerate(async (ctx) => {
    const groupHandle = await discussionHandle(ctx, 'card-1');
    const ringHandle = await discussionHandle(ctx, 'card-2');
    return {
      mode: 'complete',
      sections: [
        sectionDraft('groups', 'Groups', 'Groups text. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle: groupHandle } }),
        sectionDraft('rings', 'Rings', 'Rings text. [Source](#knowledge-source-c1)', ['card-2'], [], { c1: { handle: ringHandle } }),
      ],
    };
  });
  const initial = await refresh(s, fake.generateNotes, { kind: 'project' });
  expect(initial.status).toBe('refreshed');
  if (initial.status !== 'refreshed') return;
  const ringsSection = initial.note.sections[1];
  const groupsSection = initial.note.sections[0];
  if (!ringsSection || !groupsSection) throw new Error('Initial note is incomplete.');

  await updateMessage(s.db, 'a', { deletedAt: NOW });
  const lost = await getKnowledgeNotes(s.db, s.projectId, { kind: 'project' });
  expect(lost.status).toBe('stale');
  if (lost.status !== 'stale') return;
  expect(lost.staleSectionIds).toEqual([ringsSection.id]);
  expect(lost.note?.sections).toEqual([groupsSection]);

  await updateMessage(s.db, 'q', { content: 'What is a ring?' });
  const superseded = await getKnowledgeNotes(s.db, s.projectId, { kind: 'project' });
  expect(superseded.status).toBe('stale');
  if (superseded.status !== 'stale') return;
  expect(superseded.staleSectionIds).toContain(groupsSection.id);
  expect(superseded.note?.sections).toEqual([groupsSection]);
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toEqual(initial.note);
});

test('getter withholds a section when an uncited dependency source loses access', async () => {
  const s = await setup();
  await writeCards(s.db, s.projectId, [
    card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef, s.aRef] }]),
    card('card-2', 'Rings', [{ summary: 'Discussion of rings.', sources: [s.rRef] }]),
  ]);
  const fake = trackedGenerate(async (ctx) => {
    const groupHandle = await discussionHandle(ctx, 'card-1');
    const ringHandle = await discussionHandle(ctx, 'card-2');
    return {
      mode: 'complete',
      sections: [
        sectionDraft('groups', 'Groups', 'Groups text. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle: groupHandle } }),
        sectionDraft('rings', 'Rings', 'Rings text. [Source](#knowledge-source-c1)', ['card-2'], [], { c1: { handle: ringHandle } }),
      ],
    };
  });
  const initial = await refresh(s, fake.generateNotes, { kind: 'project' });
  expect(initial.status).toBe('refreshed');
  if (initial.status !== 'refreshed') return;
  const groupsSection = initial.note.sections[0];
  const ringsSection = initial.note.sections[1];
  if (!groupsSection || !ringsSection) throw new Error('Initial note is incomplete.');
  expect(groupsSection.citations.c1).toMatchObject({ kind: 'message', messageId: 'q' });

  await updateMessage(s.db, 'a', { deletedAt: NOW });
  const lost = await getKnowledgeNotes(s.db, s.projectId, { kind: 'project' });
  expect(lost.status).toBe('stale');
  if (lost.status !== 'stale') return;
  expect(lost.staleSectionIds).toEqual([groupsSection.id]);
  expect(lost.note?.sections).toEqual([ringsSection]);

  await updateMessage(s.db, 'a', { deletedAt: null });
  await updateMessage(s.db, 'a', { content: 'A group has an identity element, updated.' });
  const superseded = await getKnowledgeNotes(s.db, s.projectId, { kind: 'project' });
  expect(superseded.status).toBe('stale');
  if (superseded.status !== 'stale') return;
  expect(superseded.staleSectionIds).toEqual([groupsSection.id]);
  expect(superseded.note?.sections).toEqual([groupsSection, ringsSection]);
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toEqual(initial.note);
});

test('refresh stops before generation when a candidate source loses access', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef, s.aRef] }]));
  const first = trackedGenerate(async (ctx) => {
    const handle = await discussionHandle(ctx, 'card-1');
    return {
      mode: 'complete',
      sections: [sectionDraft('groups', 'Groups', 'Groups text. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle } })],
    };
  });
  const initial = await refresh(s, first.generateNotes, { kind: 'project' });
  expect(initial.status).toBe('refreshed');
  if (initial.status !== 'refreshed') return;

  await updateMessage(s.db, 'a', { deletedAt: NOW });
  const second = trackedGenerate(async () => {
    throw new Error('Generation must not run.');
  });
  const result = await refresh(s, second.generateNotes, { kind: 'project' });
  expect(result).toEqual({
    status: 'error',
    error: { code: 'source-unavailable', message: 'Knowledge map reconciliation is required before notes refresh.', retryable: false },
  });
  expect(second.calls).toHaveLength(0);
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toEqual(initial.note);
});

test('a quote citation with an unopened handle does not publish', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef, s.aRef] }]));
  const fake = trackedGenerate(async (ctx) => {
    const page = await ctx.reads.discussions('card-1', { limit: 10 });
    const handle = page.items[0]?.sourceHandles[1];
    if (!handle) throw new Error('No second discussion handle.');
    return {
      mode: 'complete',
      sections: [
        sectionDraft(
          'groups',
          'Groups',
          'A group has an identity element. [Source](#knowledge-source-c1)',
          ['card-1'],
          [],
          { c1: { handle, quote: 'identity element' } },
        ),
      ],
    };
  });
  const result = await refresh(s, fake.generateNotes, { kind: 'project' });
  expect(result).toEqual({
    status: 'error',
    error: { code: 'invalid-output', message: 'Invalid knowledge note section.', retryable: true },
  });
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toBeNull();
});

test('a failure in the final section leaves the previous publication untouched', async () => {
  const s = await setup();
  await writeCards(s.db, s.projectId, [
    card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef] }]),
    card('card-2', 'Rings', [{ summary: 'Discussion of rings.', sources: [s.rRef] }]),
  ]);
  const first = trackedGenerate(async (ctx) => {
    const groupHandle = await discussionHandle(ctx, 'card-1');
    const ringHandle = await discussionHandle(ctx, 'card-2');
    return {
      mode: 'complete',
      sections: [
        sectionDraft('groups', 'Groups', 'Groups text. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle: groupHandle } }),
        sectionDraft('rings', 'Rings', 'Rings text. [Source](#knowledge-source-c1)', ['card-2'], [], { c1: { handle: ringHandle } }),
      ],
    };
  });
  const initial = await refresh(s, first.generateNotes, { kind: 'project' });
  expect(initial.status).toBe('refreshed');
  if (initial.status !== 'refreshed') return;

  const second = trackedGenerate(async (ctx, input) => {
    if (input.mode === 'plan') {
      return {
        mode: 'plan',
        items: [
          { key: 'groups', title: 'Groups', cardIds: ['card-1'], connectionIds: [] },
          { key: 'rings', title: 'Rings', cardIds: ['card-2'], connectionIds: [] },
        ],
      };
    }
    if (input.mode === 'section' && input.item.key === 'groups') {
      const handle = await discussionHandle(ctx, 'card-1');
      return {
        mode: 'section',
        section: sectionDraft('groups', 'Groups', 'New groups text. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle } }),
      };
    }
    throw new Error('final section failed');
  });
  // Force both entries to regenerate by bumping a dependency revision.
  const groupsCard = await getKnowledgeCard(s.db, s.projectId, 'card-1');
  if (!groupsCard) throw new Error('Groups card is missing.');
  await writeCard(s.db, s.projectId, { ...groupsCard, revision: groupsCard.revision + 1 });
  const ringsCard = await getKnowledgeCard(s.db, s.projectId, 'card-2');
  if (!ringsCard) throw new Error('Rings card is missing.');
  await writeCard(s.db, s.projectId, { ...ringsCard, revision: ringsCard.revision + 1 });

  const result = await refresh(s, second.generateNotes, { kind: 'project' });
  expect(result).toEqual({
    status: 'error',
    error: { code: 'unavailable', message: 'Knowledge notes model is unavailable.', retryable: true },
  });
  expect(second.calls.map((call) => call.mode)).toEqual(['plan', 'section', 'section']);
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toEqual(initial.note);
});

test('cancellation leaves the previous publication untouched', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef] }]));
  const controller = new AbortController();
  const fake = trackedGenerate(async (ctx) => {
    const handle = await discussionHandle(ctx, 'card-1');
    controller.abort();
    return {
      mode: 'complete',
      sections: [sectionDraft('groups', 'Groups', 'Cancelled text. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle } })],
    };
  });
  const result = await refresh(s, fake.generateNotes, { kind: 'project' }, { signal: controller.signal });
  expect(result).toEqual({
    status: 'error',
    error: { code: 'cancelled', message: 'Knowledge notes refresh was cancelled.', retryable: true },
  });
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toBeNull();
});

test('a source changed during generation conflicts and leaves the previous publication untouched', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef] }]));
  const first = trackedGenerate(async (ctx) => {
    const handle = await discussionHandle(ctx, 'card-1');
    return {
      mode: 'complete',
      sections: [sectionDraft('groups', 'Groups', 'First text. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle } })],
    };
  });
  const initial = await refresh(s, first.generateNotes, { kind: 'project' });
  expect(initial.status).toBe('refreshed');
  if (initial.status !== 'refreshed') return;

  const groupsCard = await getKnowledgeCard(s.db, s.projectId, 'card-1');
  if (!groupsCard) throw new Error('Groups card is missing.');
  await writeCard(s.db, s.projectId, { ...groupsCard, revision: groupsCard.revision + 1 });

  // Refresh after a first publication uses plan mode.
  const planAndSection = trackedGenerate(async (ctx, input) => {
    if (input.mode === 'plan') {
      return { mode: 'plan', items: [{ key: 'groups', title: 'Groups', cardIds: ['card-1'], connectionIds: [] }] };
    }
    const handle = await discussionHandle(ctx, 'card-1');
    await updateMessage(s.db, 'q', { content: 'What is a ring?' });
    return {
      mode: 'section',
      section: sectionDraft('groups', 'Groups', 'Changed text. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle } }),
    };
  });
  const result = await refresh(s, planAndSection.generateNotes, { kind: 'project' });
  expect(result).toEqual({
    status: 'error',
    error: { code: 'conflict', message: 'Knowledge note changed during refresh.', retryable: true },
  });
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toEqual(initial.note);
});

test('a long initial note uses plan and section modes', async () => {
  const s = await setup();
  const cards = ['card-1', 'card-2', 'card-3', 'card-4', 'card-5'].map((id, index) =>
    card(id, `Topic ${index + 1}`, [{ summary: `Discussion ${index + 1}.`, sources: [s.qRef] }]),
  );
  await writeCards(s.db, s.projectId, cards);
  const fake = trackedGenerate(async (ctx, input) => {
    if (input.mode === 'plan') {
      expect(input.cardIds).toHaveLength(5);
      return {
        mode: 'plan',
        items: input.cardIds.map((cardId) => ({
          key: cardId, title: `Topic for ${cardId}`, cardIds: [cardId], connectionIds: [],
        })),
      };
    }
    if (input.mode === 'section') {
      const cardId = input.item.cardIds[0];
      if (!cardId) throw new Error('Section item has no card.');
      const handle = await discussionHandle(ctx, cardId);
      return {
        mode: 'section',
        section: sectionDraft(input.item.key, input.item.title, `Text for ${input.item.key}. [Source](#knowledge-source-c1)`, input.item.cardIds, input.item.connectionIds, { c1: { handle } }),
      };
    }
    throw new Error(`Unexpected mode ${input.mode}.`);
  });
  const result = await refresh(s, fake.generateNotes, { kind: 'project' });
  expect(result.status).toBe('refreshed');
  if (result.status !== 'refreshed') return;
  expect(fake.calls.map((call) => call.mode)).toEqual(['plan', 'section', 'section', 'section', 'section', 'section']);
  expect(result.note.sections).toHaveLength(5);
});

test('a mode that does not match the request writes nothing', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef] }]));
  const fake = trackedGenerate(async () => ({
    mode: 'plan',
    items: [{ key: 'groups', title: 'Groups', cardIds: ['card-1'], connectionIds: [] }],
  }));
  const result = await refresh(s, fake.generateNotes, { kind: 'project' });
  expect(result).toEqual({
    status: 'error',
    error: { code: 'invalid-output', message: 'Knowledge notes mode does not match the request.', retryable: true },
  });
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toBeNull();
});

test('summary refresh and note refresh remain independent', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef, s.aRef] }]));
  const fake = trackedGenerate(async (ctx) => {
    const handle = await discussionHandle(ctx, 'card-1');
    return {
      mode: 'complete',
      sections: [sectionDraft('groups', 'Groups', 'Groups text. [Source](#knowledge-source-c1)', ['card-1'], [], { c1: { handle } })],
    };
  });
  const noted = await refresh(s, fake.generateNotes, { kind: 'project' });
  expect(noted.status).toBe('refreshed');
  if (noted.status !== 'refreshed') return;

  const summary = await refreshKnowledgeSummary({
    db: s.db,
    engine: async (_ctx, input) => ({
      markdown: '# Groups',
      openQuestions: [],
      sources: input.discussions.flatMap((discussion) => discussion.sources),
    }),
    complete: unusedComplete,
    budgets: BUDGETS,
    projectId: s.projectId,
    cardId: 'card-1',
  });
  expect(summary.status).toBe('refreshed');
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toEqual(noted.note);
});

test('getter reports missing and does not write', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('card-1', 'Groups', [{ summary: 'Discussion of groups.', sources: [s.qRef] }]));
  expect(await getKnowledgeNotes(s.db, s.projectId, { kind: 'project' })).toEqual({
    status: 'missing', scope: { kind: 'project' },
  });
  expect(await getKnowledgeNotes(s.db, s.projectId, { kind: 'card', cardId: 'missing-card' })).toEqual({
    status: 'missing', scope: { kind: 'card', cardId: 'missing-card' },
  });
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toBeNull();
  expect(await getKnowledgeGraphState(s.db, s.projectId)).toEqual({ revision: 0 });
});

test('knowledgeNotes module has no UI or provider imports', () => {
  const sourcePath = fileURLToPath(new URL('../../src/knowledge/knowledgeNotes.ts', import.meta.url));
  const source = readFileSync(sourcePath, 'utf8');
  expect(source).not.toContain('react');
  expect(source).not.toContain('@tauri-apps');
  expect(source).not.toContain('LLMProvider');
  expect(source).not.toContain('MockProvider');
  expect(source).not.toContain('fetch(');
});
