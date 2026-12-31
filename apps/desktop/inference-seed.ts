import { completeOnboarding, createChat, createProject, ensureProfile, listProjects, updateKnowledgeMap, type KnowledgeSection } from '@abrys/core';
import { insertMessage } from '../../packages/core/src/db/repos/messagesRepo';
import { insertThread } from '../../packages/core/src/db/repos/threadsRepo';
import { listChatKnowledgeSources } from '../../packages/core/src/knowledge/sources';
import { writeKnowledgeCard, writeKnowledgeConnection, writeKnowledgeGraphState, writeKnowledgeNote, writeKnowledgeProjectNotesSnapshot } from '../../packages/core/src/knowledge/storage';
import { getKnowledgeNote } from '../../packages/core/src/knowledge/storage';
import { studyNotes } from './inference-demo-notes';
import { initApp } from './src/app';
import { branches, discoveries, noteTopics, relations, topics } from './inference-demo-data';

const key = 'abrys.demo.local-inference.v1';
const notesVersion = 'abrys.demo.local-inference.notes.v2';
const title = 'Local LLM Inference & AI Accelerators';

function time(day: number, minute = 0): string {
  return new Date(Date.UTC(2026, 8, 7 + day, 9, minute)).toISOString();
}

const exercises = [
  ['Which quantities should I record for my comparison?', 'Record the model and format, software build, prompt and generated lengths, and the number of active requests. Change one variable at a time.'],
  ['What would make a measurement misleading?', 'A warm cache or a shorter prompt can change the result. Label warm and cold runs and keep the prompt set fixed across candidates.'],
] as const;

function expandSection(index: number, original: string): string {
  const specialContent = index === 0 ? original.slice(original.indexOf('| Precision'))
    : index === 2 || index === 4 ? original.slice(original.indexOf('$$'))
      : index === 7 ? original.slice(original.indexOf('### Open decision')) : '';
  return [...(studyNotes[index] ?? []), specialContent].filter(Boolean).join('\n\n');
}

async function seed() {
  const app = await initApp();
  const ctx = { ...app, now: () => new Date(time(0)) };
  const { db } = ctx;
  const previous = localStorage.getItem(key);
  if (previous && (await listProjects(db)).some(({ id }) => id === previous)) {
    if (!localStorage.getItem(notesVersion)) {
      const current = await getKnowledgeNote(db, previous, { kind: 'project' });
      if (current?.revision === 1 && current.sections.every(({ id }) => id.startsWith('inference-section-'))) {
        const sources = await listChatKnowledgeSources(db, previous);
        const sections = current.sections.map((section, index) => ({
          ...section, markdown: expandSection(index, section.markdown),
        }));
        await db.transaction(async (tx) => {
          await writeKnowledgeNote(tx, previous, { ...current, sections, revision: 2 });
          await writeKnowledgeProjectNotesSnapshot(tx, previous, 2, sources.map(({ ref }) => ref));
        });
      }
      localStorage.setItem(notesVersion, '1');
    }
    return previous;
  }
  await ensureProfile(ctx, { displayName: 'Demo learner', uiLocale: 'en' });
  await completeOnboarding(ctx);
  const { id: projectId } = await createProject(ctx, {
    title,
    instructions: 'Study modern AI accelerators, local inference performance, and hardware selection for large language models.',
  });
  const evidence = [];
  for (const [index, [chatTitle, entries]] of topics.entries()) {
    const day = index * 2;
    const chat = await createChat({ ...ctx, now: () => new Date(time(day)) }, { projectId, title: chatTitle });
    if (!chat.mainThreadId) throw new Error('Missing demo chat thread.');
    const mainThreadId = chat.mainThreadId;
    async function exchange(threadId: string, parentId: string | null, id: string, question: string, answer: string, minute: number) {
      const now = time(day, minute);
      const user = await insertMessage(db, { id: `${id}-q`, parentId, threadId, role: 'user', content: question, now });
      return insertMessage(db, { id: `${id}-a`, parentId: user.id, threadId, role: 'assistant', content: answer, now: time(day, minute + 1) });
    }
    let parentId = null;
    for (const [position, [topic, question, answer]] of entries.entries()) {
      const id = `${projectId}-topic-${index}-${position}`;
      const message = await exchange(mainThreadId, parentId, id, question, answer, position * 4);
      parentId = message.id;
      evidence.push({ title: topic, question, answer, id, messageId: message.id });
    }
    if (!parentId) throw new Error('Missing demo branch anchor.');
    const branch = branches.find(([chatIndex]) => chatIndex === index);
    if (branch) {
      const [, question, answer] = branch;
      const thread = await insertThread(db, {
        id: `${projectId}-branch-${index}`, chatId: chat.id, parentThreadId: mainThreadId,
        kind: 'custom', anchorType: 'message', anchorMessageId: parentId, forkMessageId: parentId,
        anchorStart: null, anchorEnd: null, anchorText: null, title: question, depth: 1, now: time(day, 25),
      });
      const reply = await exchange(thread.id, parentId, thread.id, question, answer, 26);
      await exchange(thread.id, reply.id, `${thread.id}-test`, ...exercises[1], 29);
    }
    await exchange(mainThreadId, parentId, `${projectId}-exercise-${index}`, ...exercises[0], 35);
  }

  const sources = await listChatKnowledgeSources(db, projectId);
  const cards = evidence.map(({ messageId, ...topic }) => {
    const source = sources.find(({ ref }) => ref.kind === 'message' && ref.messageId === messageId);
    if (!source) throw new Error('Missing demo citation.');
    return { ...topic, ref: source.ref };
  });
  function card(title: string) {
    const match = cards.find((entry) => entry.title === title);
    if (!match) throw new Error(`Missing demo card: ${title}`);
    return match;
  }
  const groups = [
    ['Model Parameters', 'Floating Point Precision', 'Quantization', 'Weight-only Quantization', 'Model Memory Footprint'],
    ['Transformer Inference', 'Prefill', 'Decode', 'Attention', 'KV Cache', 'Context Length', 'Grouped-Query Attention'],
    ['Memory Bandwidth', 'Memory Capacity', 'Compute Throughput', 'Arithmetic Intensity', 'GPU Memory Hierarchy'],
    ['Tensix Architecture', 'Tenstorrent', 'Explicit Data Movement', 'NVIDIA CUDA', 'Tensor Cores', 'AMD ROCm', 'Apple Silicon', 'Unified Memory'],
    ['vLLM', 'PagedAttention', 'Continuous Batching', 'MLX', 'Kernel Optimization'],
    ['Hardware Selection', 'Software Ecosystem', 'Concurrent Users', 'Throughput vs Latency', 'Inference Economics'],
  ];
  const checkpoint = await updateKnowledgeMap({
    db, projectId, complete: async () => { throw new Error('The seed does not use a model.'); },
    budgets: { inputTokens: 8192, outputTokens: 1024, maxReadCalls: 1, maxReadTextChars: 100 },
    engine: async () => ({ createCards: [], updateCards: [], createConnections: [], updateConnections: [] }),
  });
  if (checkpoint.status === 'error') throw new Error(checkpoint.error.message);

  await db.transaction(async (tx) => {
    for (const [root, ...children] of groups) {
      for (const name of [root, ...children]) {
        if (!name) continue;
        const entry = card(name);
        await writeKnowledgeCard(tx, projectId, {
          id: entry.id, title: entry.title, description: entry.answer,
          parentId: root && name !== root ? card(root).id : null,
          revision: 1, aliases: [], discussions: [{ summary: entry.answer, sources: [entry.ref] }],
        });
      }
    }
    for (const [index, [from, to, label, explanation]] of [...discoveries, ...relations.map(([from, to, label]) => [from, to, label, card(from).answer] as const)].entries()) {
      const inference = index < discoveries.length;
      await writeKnowledgeConnection(tx, projectId, {
        id: `${projectId}-connection-${index}`, fromId: card(from).id, toId: card(to).id, label, explanation,
        directed: !inference, origin: inference ? 'inference' : 'discussion', revision: 1,
        fromSources: [card(from).ref], toSources: [card(to).ref],
      });
    }
    const sections: KnowledgeSection[] = noteTopics.map(([title, ...names], index) => {
      const entries = names.map(card);
      const body = entries.map(({ title, answer }, position) =>
        `### ${title}\n\n${answer} [Discussion](#knowledge-source-topic-${position})`);
      if (index === 0) body.push('| Precision | Packed weights for 70B |\n| --- | ---: |\n| FP16 | 140 GB |\n| INT8 | 70 GB |\n| INT4 | 35 GB |');
      if (index === 2) body.push(String.raw`$$\frac{800\ \mathrm{GB/s}}{40\ \mathrm{GB/token}} = 20\ \mathrm{tokens/s}$$`);
      if (index === 4) body.push(String.raw`$$M_{KV} = 2 L H_{KV} D S B P$$`, 'Multiply the layer count, KV head count, head dimension, sequence length, batch size and the bytes per element. The factor of two accounts for keys and values.');
      if (index === 7) body.push('### Open decision\n\nMeasure a representative long prompt and several concurrent requests before choosing between a local machine and a separate inference server.');
      return {
        id: `inference-section-${index + 1}`, title, markdown: expandSection(index, body.join('\n\n')),
        cards: Object.fromEntries(entries.map(({ id }) => [id, 1])), connections: {},
        citations: Object.fromEntries(entries.map(({ ref }, position) => [`topic-${position}`, ref])),
      };
    });
    await writeKnowledgeGraphState(tx, projectId, { revision: 1 });
    await writeKnowledgeNote(tx, projectId, { scope: { kind: 'project' }, sections, revision: 1, generatedAt: time(23) });
    await writeKnowledgeProjectNotesSnapshot(tx, projectId, 1, sources.map(({ ref }) => ref));
  });
  localStorage.setItem(notesVersion, '1');
  localStorage.setItem(key, projectId);
  return projectId;
}

try {
  if (!import.meta.env.DEV || import.meta.env.VITE_MOCK !== '1') throw new Error('This demo requires local mock mode.');
  const id = await navigator.locks.request(key, seed);
  const requested = new URLSearchParams(location.search).get('view');
  location.replace(`/projects/${id}/${requested === 'notes' ? 'notes' : 'map'}`);
} catch (error) {
  const status = document.getElementById('status');
  if (status) status.textContent = error instanceof Error ? error.message : 'Could not prepare the demo.';
}
