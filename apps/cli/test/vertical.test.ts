import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import { CHAT_SYSTEM_PROMPT } from '../../../verticals/learning/prompts/chatSystemPrompt';

const repoRoot = join(import.meta.dir, '../../..');

interface LearningConfig {
  readonly knowledgeEngine: string;
}

interface PackageManifest {
  readonly name: string;
}

test('the CLI default vertical selects the Learning knowledge engine', async () => {
  const configText = await readFile(join(repoRoot, 'verticals/learning/config.json'), 'utf8');
  const config: LearningConfig = JSON.parse(configText);
  expect(typeof config.knowledgeEngine).toBe('string');
  expect(config.knowledgeEngine).toBe('@abrys/learning-knowledge-engine');

  const manifestText = await readFile(
    join(repoRoot, 'packages/learning-knowledge-engine/package.json'),
    'utf8',
  );
  const manifest: PackageManifest = JSON.parse(manifestText);
  expect(manifest.name).toBe(config.knowledgeEngine);
  expect(CHAT_SYSTEM_PROMPT.trim()).not.toBe('');
});
