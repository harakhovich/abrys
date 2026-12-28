import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('cancel keeps the old entries and approval preserves the conversation across restarts', async ({ page }) => {
  const app = new AbrysApp(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await app.startPractice();
  await app.chat.ask('Why is zero an identity?');
  await expect(app.chat.assistants).toContainText('Echo:');
  await expect(app.chat.stop).toHaveCount(0);
  await page.evaluate(async () => {
    const path = '/src/app.ts';
    const { ctx } = await import(path) as typeof import('../../src/app');
    await ctx.db.transaction(async db => {
      await db.execute('DELETE FROM schema_migrations WHERE version = 13');
      await db.execute("UPDATE learner_profile SET ui_locale='cs'");
      await db.execute('CREATE TABLE project_memory(content TEXT)');
      await db.execute("INSERT INTO project_memory VALUES ('private')");
    });
  });
  page.once('dialog', dialog => dialog.dismiss());
  await page.reload();
  await expect(page.getByText(/Aktualizace byla zrušena/)).toBeVisible();
  expect(errors).toEqual([]);

  // The second prompt is only possible if the first attempt left the saved data intact.
  const prompt = page.waitForEvent('dialog');
  const reload = page.reload();
  const dialog = await prompt;
  await dialog.accept();
  await reload;
  expect(dialog.message()).toContain('trvale odstraní');
  await expect(app.chat.assistants).toContainText('Echo:');
  await page.reload();
  await expect(page.getByTestId('user-message')).toContainText('Why is zero an identity?');
  expect(await page.evaluate(async () => {
    const path = '/src/app.ts';
    const { ctx } = await import(path) as typeof import('../../src/app');
    return ctx.db.select("SELECT name FROM sqlite_master WHERE name = 'project_memory'");
  })).toEqual([]);
});
