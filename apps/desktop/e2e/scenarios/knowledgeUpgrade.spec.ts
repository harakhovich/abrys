import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('knowledge v1 upgrade from a populated v16 database creates empty stores and preserves the chat', async ({ page }) => {
  const app = new AbrysApp(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const question = 'Why is zero an identity?';

  // Build a real v16 database: remove all migrations above 16 from the Vite response for the first load only.
  await page.route('**/src/platform/migrations.ts*', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()) + '\n;browserMigrations.splice(browserMigrations.findIndex((step) => step.version > 16));';
    await route.fulfill({ response, body });
  });
  await app.startPractice();
  await app.createProject('Knowledge upgrade');
  await page.getByTestId('project-chat').click();
  await app.chat.ask(question);
  await expect(app.chat.assistants).toContainText('Echo:');
  await expect(app.chat.stop).toHaveCount(0);
  expect(await page.evaluate(async () => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    return ctx.db.select<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1');
  })).toEqual([{ version: 16 }]);

  await page.unroute('**/src/platform/migrations.ts*');
  await page.reload();

  await expect(page.getByTestId('user-message')).toContainText(question);
  await expect(app.chat.assistants).toContainText('Echo:');
  expect(await page.evaluate(async () => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    return ctx.db.select<{ version: number }>('SELECT version FROM schema_migrations WHERE version = 17');
  })).toEqual([{ version: 17 }]);
  expect(await page.evaluate(async () => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    const tables = await ctx.db.select<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('knowledge_cards','knowledge_connections','knowledge_notes','knowledge_state') ORDER BY name",
    );
    const counts: Record<string, number> = {};
    for (const table of ['knowledge_cards', 'knowledge_connections', 'knowledge_notes', 'knowledge_state']) {
      const [row] = await ctx.db.select<{ n: number }>(`SELECT count(*) AS n FROM ${table}`);
      counts[table] = row!.n;
    }
    const foreignKeys = await ctx.db.select('PRAGMA foreign_key_check');
    return { tables: tables.map((row) => row.name), counts, foreignKeys };
  })).toEqual({
    tables: ['knowledge_cards', 'knowledge_connections', 'knowledge_notes', 'knowledge_state'],
    counts: { knowledge_cards: 0, knowledge_connections: 0, knowledge_notes: 0, knowledge_state: 0 },
    foreignKeys: [],
  });
  expect(errors).toEqual([]);
});
