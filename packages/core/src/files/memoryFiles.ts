export interface FileStore {
  write(sha: string, bytes: Uint8Array): Promise<void>;
  read(sha: string): Promise<Uint8Array | null>;
  remove(sha: string): Promise<void>;
  exists(sha: string): Promise<boolean>;
}

export function memoryFileStore(): FileStore {
  const files = new Map<string, Uint8Array>();
  return {
    async write(sha, bytes) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      files.set(sha, copy);
    },
    async read(sha) {
      return files.get(sha) ?? null;
    },
    async remove(sha) {
      files.delete(sha);
    },
    async exists(sha) {
      return files.has(sha);
    },
  };
}
