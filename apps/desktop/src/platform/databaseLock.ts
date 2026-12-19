/** Share a database lock with other windows on the same origin. */
export async function withDatabaseLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(name, () => work()) : work();
}
