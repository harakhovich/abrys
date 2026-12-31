import type { KnowledgeCompletionRequest, KnowledgeGraphPatch } from '@abrys/core';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

function records(value: Json | undefined) {
  return Array.isArray(value)
    ? value.filter((item): item is { [key: string]: Json } => item !== null && typeof item === 'object' && !Array.isArray(item))
    : [];
}

export function mockKnowledgeCompletion({ input }: KnowledgeCompletionRequest): string {
  const value: Json = JSON.parse(input);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid mock request.');
  if (Array.isArray(value.sources) && value.mode === undefined) {
    const source = records(value.sources).find((item) =>
      item.usage === 'new' && (item.role === 'user' || item.role === 'material') &&
      typeof item.handle === 'string' && typeof item.text === 'string',
    );
    const patch: KnowledgeGraphPatch = { createCards: [], updateCards: [], createConnections: [], updateConnections: [] };
    const encode = (result: KnowledgeGraphPatch) =>
      JSON.stringify(value.protocol === 'map-explore/v1' ? { action: 'apply', patch: result } : result);
    if (!source || typeof source.handle !== 'string' || typeof source.text !== 'string') return encode(patch);
    const title = source.text.trim().split(/\s+/).slice(0, 7).join(' ').slice(0, 100);
    if (!title) return encode(patch);
    const discussion = { summary: source.text.slice(0, 600), sources: [{ handle: source.handle }] };
    const existing = records(value.graphOverview).find((card) => card.title === title)?.id;
    return encode(typeof existing === 'string'
      ? { ...patch, updateCards: [{ id: existing, discussion }] }
      : { ...patch, createCards: [{ tempId: 'topic', parent: null, title, description: title, aliases: [], discussion }] });
  }

  const passages = records(value.sources);
  const evidence = passages.find((item) => item.role === 'user' && typeof item.handle === 'string' && typeof item.text === 'string')
    ?? passages.find((item) => typeof item.handle === 'string' && typeof item.text === 'string');
  if (!evidence || typeof evidence.handle !== 'string' || typeof evidence.text !== 'string') {
    throw new Error('Mock request has no evidence.');
  }
  if (value.mode === 'plan') {
    return JSON.stringify({ items: [{
      key: 'discussion', title: 'Discussion', objective: 'Review the discussion.', focus: 'Source evidence',
      sourceHandles: [evidence.handle],
    }] });
  }
  const excerpt = evidence.text.slice(0, 250);
  const item = records([value.item ?? null])[0];
  return JSON.stringify({ section: {
    key: item?.key, title: item?.title,
    markdown: '{{quote:source}} [Source](#knowledge-source-source)',
    citations: { source: { handle: evidence.handle, quote: excerpt } },
  } });
}
