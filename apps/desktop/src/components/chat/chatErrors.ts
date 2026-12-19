const ERROR_KEYS: Record<string, string> = {
  network: 'error.network', auth: 'error.auth',
  context_length: 'reader.limit', not_found: 'error.notFound', rate_limit: 'error.rateLimit', content_filter: 'error.contentFilter',
};
export const errorKey = (code: string) => ERROR_KEYS[code] ?? 'error.generic';
export function errorCode(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : '';
}
