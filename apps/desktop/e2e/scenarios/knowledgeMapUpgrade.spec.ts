import { expect, test, type Dialog, type Page } from '@playwright/test';
import type { MemoryOperation, MemoryScope } from '@abrys/core';
import { AbrysApp } from '../pages/abrys';

async function changeMemory(page: Page, scope: MemoryScope, operations: MemoryOperation[]) {
  return page.evaluate(async ({ scope, operations }) => {
    const { seedMemory } = await import('/e2e/memory.ts') as typeof import('../memory');
    return seedMemory(scope, operations);
  }, { scope, operations });
}

test('cancel keeps the legacy map data and approval preserves the chat and project memory', async ({ page }) => {
  const app = new AbrysApp(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const question = 'Why is zero an identity?';
  const context = 'Minimum follow-up for the upgrade cohort review.';
  const content = 'At least twelve months.';

  // Build a real v15 database: remove all migrations above 15 from the Vite response for the first load only.
  await page.route('**/src/platform/migrations.ts*', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()) + '\n;browserMigrations.splice(browserMigrations.findIndex((step) => step.version > 15));';
    await route.fulfill({ response, body });
  });
  await app.startPractice();
  await app.createProject('Upgrade cohort');
  const projectId = new URL(page.url()).pathname.split('/')[2]!;
  await changeMemory(page, { scope: 'project', projectId }, [{ operation: 'add', context, content }]);
  await page.getByTestId('project-chat').click();
  await app.chat.ask(question);
  await expect(app.chat.assistants).toContainText('Echo:');
  await expect(app.chat.stop).toHaveCount(0);

  // One extracted concept linked to the project chat, using the real v15 tables.
  await page.evaluate(async () => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    const [chat] = await ctx.db.select<{ id: string }>('SELECT id FROM chats ORDER BY last_activity_at DESC LIMIT 1');
    await ctx.db.execute("INSERT INTO concept_maps(id,title,domain,source,created_at) VALUES('extracted-map','Extracted','general','extracted','2026-01-01T00:00:00.000Z')");
    await ctx.db.execute("INSERT INTO concepts(id,map_id,slug,label_json,verification,created_at) VALUES('homo','extracted-map','homomorphism','{\"en\":\"Homomorphism\"}','unverified','2026-01-01T00:00:00.000Z')");
    await ctx.db.execute('UPDATE chats SET concept_id = $1 WHERE id = $2', ['homo', chat!.id]);
  });

  await page.unroute('**/src/platform/migrations.ts*');
  page.once('dialog', dialog => dialog.dismiss());
  await page.reload();
  await expect(page.getByText(/Update canceled/)).toBeVisible();
  expect(errors).toEqual([]);

  const prompt = page.waitForEvent('dialog');
  const reload = page.reload();
  const dialog = await prompt;
  expect(dialog.message()).toContain('Knowledge Map');
  await dialog.accept();
  await reload;
  await expect(page.getByTestId('user-message')).toContainText(question);
  await expect(app.chat.assistants).toContainText('Echo:');

  let promptCount = 0;
  const onDialog = async (dialog: Dialog) => {
    promptCount += 1;
    await dialog.accept();
  };
  page.on('dialog', onDialog);
  await page.reload();
  await expect(page.getByTestId('user-message')).toContainText(question);
  expect(promptCount).toBe(0);
  page.off('dialog', onDialog);

  expect(await page.evaluate(async () => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    return ctx.db.select("SELECT name FROM sqlite_master WHERE name IN ('concept_maps','concepts','concept_edges','concept_sources','thread_concepts')");
  })).toEqual([]);

  await page.goto(`/projects/${projectId}`);
  await page.getByTestId('project-actions').click();
  await page.getByTestId('project-memory-action').click();
  await expect(page.getByTestId('project-memory-panel')).toBeVisible();
  await expect(page.getByTestId('memory-view')).toContainText(context);
  await expect(page.getByTestId('memory-view')).toContainText(content);
  expect(errors).toEqual([]);
});
