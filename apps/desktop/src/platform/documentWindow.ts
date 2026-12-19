import { isTauri } from '@tauri-apps/api/core';

export const nativeDocumentWindows = isTauri();

export async function openDocumentArtifact(id: string, title: string): Promise<void> {
  const url = `/artifacts/${encodeURIComponent(id)}`;
  if (!nativeDocumentWindows) {
    const opened = window.open(url, `artifact-${id}`);
    if (!opened) throw new Error('window was blocked');
    return;
  }
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  const label = `artifact-${id}`;
  const existing = await WebviewWindow.getByLabel(label);
  if (existing) {
    await existing.emitTo(label, 'document-open-artifact', id);
    await existing.setFocus();
    return;
  }
  const viewer = new WebviewWindow(label, { url, title, width: 900, height: 820, minWidth: 480, minHeight: 400 });
  await new Promise<void>((resolve, reject) => {
    void viewer.once('tauri://created', () => resolve());
    void viewer.once('tauri://error', (event) => reject(new Error(String(event.payload))));
  });
}

export async function listenForDocumentArtifact(open: (artifactId: string) => void) {
  if (!nativeDocumentWindows) return () => {};
  const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  return getCurrentWebviewWindow().listen<string>('document-open-artifact', ({ payload }) => open(payload));
}

export async function openDocumentSource(url: string): Promise<void> {
  if (!nativeDocumentWindows) {
    if (window.opener && !window.opener.closed) {
      window.opener.location.assign(url);
      window.opener.focus();
    } else {
      window.location.assign(url);
    }
    return;
  }
  const [{ emitTo }, { WebviewWindow }] = await Promise.all([import('@tauri-apps/api/event'), import('@tauri-apps/api/webviewWindow')]);
  await emitTo('main', 'document-source', url);
  await (await WebviewWindow.getByLabel('main'))?.setFocus();
}

export async function listenForDocumentSource(navigate: (chatId: string, source: { threadId?: string; messageId?: string }) => void) {
  if (!nativeDocumentWindows) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<string>('document-source', ({ payload }) => {
    const url = new URL(payload, window.location.origin);
    const match = /^\/chats\/([^/]+)$/.exec(url.pathname);
    if (!match?.[1] || url.origin !== window.location.origin) return;
    navigate(decodeURIComponent(match[1]), {
      threadId: url.searchParams.get('threadId') ?? undefined,
      messageId: url.searchParams.get('messageId') ?? undefined,
    });
  });
}

export async function showArtifactMenu(items: Array<{ text: string; action: () => void }>, point: { x: number; y: number }) {
  const [{ Menu }, { LogicalPosition }] = await Promise.all([import('@tauri-apps/api/menu'), import('@tauri-apps/api/dpi')]);
  const menu = await Menu.new({ items });
  try { await menu.popup(new LogicalPosition(point.x, point.y)); }
  catch (error) { await menu.close(); throw error; }
  return { close: () => menu.close() };
}
