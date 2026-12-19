const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** ULID (Crockford base32). Time prefix keeps inserts roughly ordered. */
export function ulid(time = Date.now()): string {
  let t = time;
  let timePart = '';
  for (let i = 0; i < 10; i++) {
    timePart = ALPHABET[t % 32]! + timePart;
    t = Math.floor(t / 32);
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let rand = '';
  for (let i = 0; i < 16; i++) rand += ALPHABET[bytes[i]! % 32]!;
  return timePart + rand;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
