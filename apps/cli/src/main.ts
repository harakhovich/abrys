import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  compactChat,
  readContextConfig,
  createChat,
  createProject,
  lastAssistantMessageId,
  migrate,
  openThread,
  sendMessage,
  version,
  type CoreCtx,
  type MigrationStep,
} from '@abrys/core';
import { bunSqliteDriver } from '@abrys/core/bun-sqlite';
import { MockProvider } from '@abrys/core';
import { memoryFileStore } from '@abrys/core';
import { CHAT_SYSTEM_PROMPT } from '../../../verticals/learning/prompts/chatSystemPrompt';

async function loadMigrations(): Promise<MigrationStep[]> {
  const dir = join(import.meta.dir, '../../../packages/core/migrations');
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
  const steps: MigrationStep[] = [];
  for (const file of files) {
    steps.push({ version: Number(file.slice(0, 4)), sql: await readFile(join(dir, file), 'utf8') });
  }
  return steps;
}

async function demo() {
  const db = bunSqliteDriver(':memory:');
  await migrate(db, await loadMigrations());
  const ctx: CoreCtx = {
    db,
    providers: MockProvider.registry({ script: 'echo' }),
    files: memoryFileStore(),
    now: () => new Date(),
    chatSystemPrompt: CHAT_SYSTEM_PROMPT,
    config: readContextConfig({ CHAT_RECENT_MESSAGES: process.env.CHAT_RECENT_MESSAGES }),
  };

  const project = await createProject(ctx, { title: 'Теория групп', instructions: 'Объясняй сверху вниз.' });
  const chat = await createChat(ctx, { projectId: project.id, title: 'Демо' });
  for await (const ev of sendMessage(ctx, { chatId: chat.id, text: 'Что такое группа?' })) {
    if (ev.type === 'delta') process.stdout.write(ev.text);
  }
  const anchor = await lastAssistantMessageId(ctx, chat.id);
  if (!anchor) throw new Error('demo produced no assistant message');
  const thread = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor } });
  process.stdout.write('\n--- thread ---\n');
  for await (const ev of sendMessage(ctx, { chatId: chat.id, threadId: thread.id, text: 'Пример?' })) {
    if (ev.type === 'delta') process.stdout.write(ev.text);
  }
  const res = await compactChat(ctx, { chatId: chat.id, force: true });
  process.stdout.write(`\nOK: project=${project.id} chat=${chat.id} thread=${thread.id} summaries=${res.created}\n`);
}

const cmd = process.argv[2];
if (cmd === 'demo') await demo();
else if (cmd === '--version') process.stdout.write(`${version}\n`);
else process.stdout.write('usage: bun apps/cli/src/main.ts demo | --version\n');
