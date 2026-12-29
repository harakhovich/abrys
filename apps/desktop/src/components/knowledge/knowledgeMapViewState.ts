import type { KnowledgeMapViewport } from './knowledgeMapLayout';

/**
 * Viewport memory for the knowledge map. This is client state only.
 * It lives in memory for the session, is keyed by project, and is
 * never written to the database or to storage.
 */
const viewports = new Map<string, KnowledgeMapViewport>();

export function readKnowledgeMapViewport(projectId: string): KnowledgeMapViewport | null {
  const viewport = viewports.get(projectId);
  return viewport ? { x: viewport.x, y: viewport.y, zoom: viewport.zoom } : null;
}

export function saveKnowledgeMapViewport(projectId: string, viewport: KnowledgeMapViewport): void {
  if (!Number.isFinite(viewport.x) || !Number.isFinite(viewport.y) || !Number.isFinite(viewport.zoom) || viewport.zoom <= 0) {
    return;
  }
  viewports.set(projectId, { x: viewport.x, y: viewport.y, zoom: viewport.zoom });
}

export function resetKnowledgeMapViewports(): void {
  viewports.clear();
}
