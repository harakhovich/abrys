export function encodeVec(values: Float32Array): string {
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  const copy = new Uint8Array(bytes);
  let binary = '';
  for (const byte of copy) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodeVec(encoded: string): Float32Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

/** Cosine similarity. Vectors from HashEmbedding and Azure embeddings are L2-normalized, so this is a dot product. */
export function cosine(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < n; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return dot;
}

export function knn(
  query: Float32Array,
  rows: Array<{ chunkId: number; vec: Float32Array }>,
  k: number,
): Array<{ chunkId: number; score: number; rank: number }> {
  return rows
    .map((row) => ({ chunkId: row.chunkId, score: cosine(query, row.vec) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((row, index) => ({ ...row, rank: index + 1 }));
}
