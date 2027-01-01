import { invoke } from '@tauri-apps/api/core';
import Defuddle from 'defuddle/full';

export function extractPage(html: string, url: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const { title, content } = new Defuddle(doc, {
    url, markdown: true,
    fetch: async () => { throw new Error('External requests are disabled.'); },
  }).parse();
  return { title, content };
}

export async function readPage(url: string) {
  try {
    const html = await invoke<string>('fetch_web_page', { url });
    if (typeof html !== 'string') return { error: 'invalid_response' };
    return extractPage(html, url);
  } catch (error) {
    return { error: typeof error === 'string' && ['blocked', 'unsupported_format', 'unsupported_encoding', 'timeout', 'too_large', 'redirect_limit'].includes(error) ? error : 'network' };
  }
}
