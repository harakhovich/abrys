import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import {
  activateKnowledgeMap, getKnowledgeMapBackgroundConsent, listActivatedKnowledgeMaps, ownsKnowledgeMap,
  releaseKnowledgeMap, reserveKnowledgeMap, setKnowledgeMapBackgroundConsent,
} from '../../src/knowledge/mapActivation';
import { testCtx, testDb } from '../helpers';

test('map activation and consent are separate, and an expired executor cannot commit', async () => {
  const db = await testDb();
  const project = await createProject(testCtx(db), { title: 'Map lease' });
  await activateKnowledgeMap(db, project.id);
  await activateKnowledgeMap(db, project.id);
  expect(await listActivatedKnowledgeMaps(db)).toEqual([project.id]);
  expect(await getKnowledgeMapBackgroundConsent(db, project.id)).toBeNull();
  await setKnowledgeMapBackgroundConsent(db, project.id, 'provider-binding');
  expect(await getKnowledgeMapBackgroundConsent(db, project.id)).toBe('provider-binding');
  await setKnowledgeMapBackgroundConsent(db, project.id, null);
  expect(await getKnowledgeMapBackgroundConsent(db, project.id)).toBeNull();

  expect(await reserveKnowledgeMap(db, project.id, 'first-window', 0)).toBe(true);
  expect(await reserveKnowledgeMap(db, project.id, 'second-window', 119_999)).toBe(false);
  expect(await reserveKnowledgeMap(db, project.id, 'second-window', 120_000)).toBe(true);
  expect(await ownsKnowledgeMap(db, project.id, 'first-window', 120_000)).toBe(false);
  await releaseKnowledgeMap(db, project.id, 'first-window');
  expect(await ownsKnowledgeMap(db, project.id, 'second-window', 120_000)).toBe(true);
});
