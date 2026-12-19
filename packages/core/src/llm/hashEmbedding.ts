import type { EmbeddingProvider } from './types';
import { l2normalize } from './azureOpenAI';

/** Deterministic embedding: FNV-1a tokens into 64 buckets, then L2-normalized. */
export class HashEmbedding implements EmbeddingProvider {
  readonly id: string;
  readonly modelId = 'hash-v1';
  readonly dim = 64;
  constructor(id = 'hash') {
    this.id = id;
  }

  async embed(texts: string[], _kind: 'query' | 'passage' = 'passage'): Promise<Float32Array[]> {
    return texts.map((text) => {
      const v = new Float32Array(this.dim);
      const tokens = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      for (const token of tokens) {
        v[fnv1a(token) % this.dim]! += 1;
      }
      if (tokens.length === 0) v[0] = 1;
      return l2normalize(v);
    });
  }
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
