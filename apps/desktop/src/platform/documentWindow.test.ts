import { expect, it, vi } from 'vitest';

const setFocus = vi.fn();
const emitTo = vi.fn();
const getByLabel = vi.fn(async () => ({ emitTo, setFocus }));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }));
vi.mock('@tauri-apps/api/webviewWindow', () => ({ WebviewWindow: { getByLabel } }));

it('retargets an existing native window before focusing it', async () => {
  const { openDocumentArtifact } = await import('./documentWindow');
  await openDocumentArtifact('first-part', 'Part one');

  expect(getByLabel).toHaveBeenCalledWith('artifact-first-part');
  expect(emitTo).toHaveBeenCalledWith('artifact-first-part', 'document-open-artifact', 'first-part');
  expect(setFocus).toHaveBeenCalledOnce();
});
