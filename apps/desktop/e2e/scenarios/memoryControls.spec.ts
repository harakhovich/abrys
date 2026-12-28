import { expect, test, type Page } from '@playwright/test';
import type { MemoryOperation, MemoryScope } from '@abrys/core';
import { AbrysApp } from '../pages/abrys';

async function changeMemory(page: Page, scope: MemoryScope, operations: MemoryOperation[]) {
  return page.evaluate(async ({ scope, operations }) => {
    const { seedMemory } = await import('/e2e/memory.ts') as typeof import('../memory');
    return seedMemory(scope, operations);
  }, { scope, operations });
}

function projectIdFromUrl(page: Page) {
  return new URL(page.url()).pathname.split('/')[2]!;
}

async function openProjectMemory(page: Page) {
  await page.getByTestId('project-memory-action').click();
  await expect(page.getByTestId('project-memory-panel')).toBeVisible();
}

async function installProjectMemoryCapture(page: Page, write: { decision: string; context: string; content: string }) {
  return page.evaluateHandle(async (input) => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    const provider = ctx.providers.get('mock');
    const originalChat = provider.chat.bind(provider);
    const requests = new Map<string, { tools: string[]; system: string }>();
    provider.chat = async function* (request) {
      const last = request.messages.at(-1);
      if (request.metadata?.task !== 'tutor' || last?.role !== 'user') return yield* originalChat(request);
      requests.set(last.content, {
        tools: request.tools?.map(tool => tool.name) ?? [],
        system: request.messages.filter(message => message.role === 'system').map(message => message.content).join('\n'),
      });
      if (last.content === input.decision) {
        yield {
          type: 'tool_call' as const,
          call: {
            id: 'e2e-project-memory-write',
            name: 'change_project_memory',
            arguments: JSON.stringify({ operations: [{ operation: 'add', context: input.context, content: input.content, evidence: input.decision }] }),
          },
        };
        yield { type: 'done' as const, finishReason: 'tool_calls' as const };
        return;
      }
      yield* originalChat(request);
    };
    return requests;
  }, write);
}

async function openProjectPage(page: Page) {
  await page.getByTestId('project-link').click();
  await expect(page.getByTestId('project-page')).toBeVisible();
  await expect(page.getByTestId('project-chat')).toBeVisible();
}

async function closeProjectMemory(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('project-memory-panel')).toHaveCount(0);
}

test('settings memory shows identical content by context, archived status, and restore', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  const added = await changeMemory(page, { scope: 'application' }, [
    { operation: 'add', context: 'Minimum follow-up for the adult cohort review.', content: 'At least twelve months.' },
    { operation: 'add', context: 'Minimum treatment time for the adult cohort review.', content: 'At least twelve months.' },
  ]);
  await changeMemory(page, { scope: 'application' }, [{ operation: 'archive', targets: [added.ids[1]!] }]);

  await app.settings.open('memory');
  const view = page.getByTestId('memory-view');
  await expect(view.getByText('At least twelve months.')).toHaveCount(2);
  await expect(view.getByText('Minimum follow-up for the adult cohort review.')).toBeVisible();
  await expect(view.getByText('Minimum treatment time for the adult cohort review.')).toBeVisible();
  await expect(view.getByTestId(`memory-entry-${added.ids[1]}`)).toContainText('Archived');

  await view.getByTestId('memory-filter').selectOption('archived');
  await expect(view.getByTestId(`memory-entry-${added.ids[0]}`)).toHaveCount(0);
  await view.getByTestId('memory-filter').selectOption('all');
  await view.getByTestId(`memory-restore-${added.ids[1]}`).click();
  await expect(view.getByTestId(`memory-entry-${added.ids[1]}`)).toContainText('Active');
});

test('project memory is isolated by project and does not show application memory', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.createProject('First review');
  const firstId = projectIdFromUrl(page);
  await app.createProject('Second review');
  const secondId = projectIdFromUrl(page);
  await changeMemory(page, { scope: 'application' }, [
    { operation: 'add', context: 'Units in examples.', content: 'Use metric units.' },
  ]);
  await changeMemory(page, { scope: 'project', projectId: firstId }, [
    { operation: 'add', context: 'Follow-up in the first review.', content: 'First review only.' },
  ]);
  await changeMemory(page, { scope: 'project', projectId: secondId }, [
    { operation: 'add', context: 'Follow-up in the second review.', content: 'Second review only.' },
  ]);

  await page.goto(`/projects/${firstId}`);
  await openProjectMemory(page);
  await expect(page.getByTestId('memory-view')).toContainText('First review only.');
  await expect(page.getByTestId('memory-view')).not.toContainText('Second review only.');
  await expect(page.getByTestId('memory-view')).not.toContainText('Use metric units.');

  await page.goto(`/projects/${secondId}`);
  await openProjectMemory(page);
  await expect(page.getByTestId('memory-view')).toContainText('Second review only.');
  await expect(page.getByTestId('memory-view')).not.toContainText('First review only.');
});

test('project memory shows only a source reference, not source message text', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Source marker question');
  await expect(app.chat.assistants).toContainText('Echo: Source marker question');
  const sourceId = await page.evaluate(async () => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    const rows = await ctx.db.select<{ id: string }>("SELECT id FROM messages WHERE role = 'user' ORDER BY created_at DESC LIMIT 1");
    return rows[0]?.id ?? '';
  });
  expect(sourceId).not.toBe('');
  await app.createProject('Source project');
  const projectId = projectIdFromUrl(page);
  const stored = JSON.stringify({
    revision: 1,
    entries: [{
      id: '01' + '0'.repeat(23) + '1',
      status: 'active',
      context: 'Follow-up in the source project.',
      content: 'At least twelve months.',
      sourceMessageId: sourceId,
    }],
  });
  await page.evaluate(async ({ stored, projectId }) => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    await ctx.db.execute('UPDATE projects SET memory_json = $1 WHERE id = $2', [stored, projectId]);
  }, { stored, projectId });
  await openProjectMemory(page);
  const panel = page.getByTestId('project-memory-panel');
  await expect(panel).toContainText(`Source message ${sourceId}`);
  await expect(panel).not.toContainText('Echo: Source marker question');
  await expect(panel).not.toContainText('Source marker question');
});

test('delete confirmation shows scope and content, Escape cancels, and confirmation removes the entry', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.createProject('Delete project');
  const projectId = projectIdFromUrl(page);
  const added = await changeMemory(page, { scope: 'project', projectId }, [
    { operation: 'add', context: 'Minimum follow-up.', content: 'At least twelve months.' },
  ]);
  await openProjectMemory(page);
  const remove = page.getByTestId(`memory-delete-${added.ids[0]}`);
  await remove.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Delete memory entry' });
  await expect(dialog).toContainText('Project');
  await expect(dialog).toContainText('Minimum follow-up.');
  await expect(dialog).toContainText('At least twelve months.');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(remove).toBeFocused();
  await expect(page.getByTestId(`memory-entry-${added.ids[0]}`)).toBeVisible();

  await remove.click();
  await page.getByTestId('memory-confirm-delete').click();
  await expect(page.getByTestId(`memory-entry-${added.ids[0]}`)).toHaveCount(0);
  await expect(page.getByTestId('memory-revision')).toContainText('Revision 2');
  await expect(page.getByTestId('memory-undo')).toHaveCount(0);
  await page.reload();
  await openProjectMemory(page);
  await expect(page.getByTestId('memory-revision')).toContainText('Revision 2');
  await expect(page.getByTestId('memory-view')).not.toContainText('At least twelve months.');
});

test('a stale confirmation cannot delete a changed entry in narrow settings', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  const app = new AbrysApp(page);
  await app.startPractice();
  const scope = { scope: 'application' } as const;
  const context = 'Reference for the cohort review.';
  const added = await changeMemory(page, scope, [{ operation: 'add', context, content: 'A'.repeat(160) }]);
  await page.getByRole('button', { name: 'Open sidebar' }).click();
  await app.settings.open('memory');
  const panel = page.getByRole('tabpanel');
  const remove = panel.getByTestId(`memory-delete-${added.ids[0]}`);
  await expect(remove).toBeVisible();
  expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await remove.click();
  await page.keyboard.press('Escape');
  await expect(remove).toBeFocused();
  await remove.click();
  await changeMemory(page, scope, [{ operation: 'update', targets: [added.ids[0]!], context, content: 'Revised reference.' }]);
  await page.getByTestId('memory-confirm-delete').click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(panel).toContainText('Revised reference.');
  await expect(panel.getByTestId('memory-revision')).toContainText('Revision 2');
});

test('undo reverses the last application batch at the displayed revision', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await changeMemory(page, { scope: 'application' }, [
    { operation: 'add', context: 'Units in examples.', content: 'Use metric units.' },
  ]);
  await app.settings.open('memory');
  await expect(page.getByTestId('memory-view')).toContainText('Use metric units.');
  await page.getByTestId('memory-undo').click();
  await expect(page.getByTestId('memory-view')).not.toContainText('Use metric units.');
  await expect(page.getByTestId('memory-undo')).toHaveCount(0);
  await expect(page.getByTestId('memory-revision')).toContainText('Revision 2');
});

test('a corrupted stored value shows an error and Retry recovers after repair', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await changeMemory(page, { scope: 'application' }, [
    { operation: 'add', context: 'Units in examples.', content: 'Use metric units.' },
  ]);
  const saved = await page.evaluate(async () => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    const rows = await ctx.db.select<{ value_json: string }>("SELECT value_json FROM settings WHERE key = 'memory.application'");
    await ctx.db.execute("UPDATE settings SET value_json = 'not json' WHERE key = 'memory.application'");
    return rows[0]?.value_json ?? '';
  });
  expect(saved).toContain('Use metric units.');
  await app.settings.open('memory');
  await expect(page.getByTestId('memory-error')).toContainText('Something went wrong.');
  await page.evaluate(async (savedValue) => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    await ctx.db.execute("UPDATE settings SET value_json = $1 WHERE key = 'memory.application'", [savedValue]);
  }, saved);
  await page.getByTestId('memory-retry').click();
  await expect(page.getByTestId('memory-view')).toContainText('Use metric units.');
});

test('an answer shows saved omission diagnostics by entry ID without entry text', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('First question');
  await expect(app.chat.assistants).toContainText('Echo: First question');
  const operations: MemoryOperation[] = Array.from({ length: 30 }, (_, index) => ({
    operation: 'add' as const,
    context: `Omission context ${index + 1} ` + 'context '.repeat(80),
    content: `OMISSION-SECRET-${index + 1} ` + 'value '.repeat(200),
  }));
  const added = await changeMemory(page, { scope: 'application' }, operations);
  await app.chat.ask('Does the omission rule apply?');
  await expect(app.chat.assistants.last()).toContainText('Echo: Does the omission rule apply?');
  const summary = app.chat.assistants.last().getByTestId('memory-omissions-summary');
  await expect(summary).toBeVisible();
  await page.reload();
  await expect(app.chat.assistants).toHaveCount(2);
  await expect(app.chat.assistants.first().getByTestId('memory-omissions')).toHaveCount(0);
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(app.chat.assistants.last().getByTestId('memory-omissions')).toContainText('Some memory entries did not fit in the context.');
  await expect(page.getByTestId(`memory-omission-application-${added.ids.at(-1)}`)).toBeVisible();
  await expect(page.getByTestId('memory-omissions')).not.toContainText('OMISSION-SECRET-');
});

test('a project chat tool call saves project memory, loads it in a fresh chat, and undo removes it', async ({ page }) => {
  const decision = 'Our minimum follow-up is now twelve months.';
  const context = 'Minimum follow-up for the cohort review.';
  const content = 'At least twelve months.';
  const app = new AbrysApp(page);
  await app.startPractice();
  const requests = await installProjectMemoryCapture(page, { decision, context, content });
  async function askInNewChat(text: string) {
    await page.getByTestId('project-chat').click();
    await app.chat.ask(text);
    await expect(app.chat.assistants.last()).toBeVisible();
    await expect(app.chat.stop).toHaveCount(0);
    return requests.evaluate((calls, question) => calls.get(question)!, text);
  }
  await app.createProject('Cohort review');
  expect((await askInNewChat(decision)).tools).toEqual(['change_project_memory']);

  await openProjectPage(page);
  await openProjectMemory(page);
  await expect(page.getByTestId('memory-view')).toContainText(context);
  await expect(page.getByTestId('memory-view')).toContainText(content);
  await expect(page.getByTestId('memory-revision')).toContainText('Revision 1');
  await closeProjectMemory(page);

  const fresh = await askInNewChat('What follow-up should we require for this cohort?');
  expect(fresh.system).toContain('PROJECT MEMORY:');
  expect(fresh.system).toContain(context);
  expect(fresh.system).toContain(content);

  await openProjectPage(page);
  await openProjectMemory(page);
  await page.getByTestId('memory-undo').click();
  await expect(page.getByTestId('memory-view')).not.toContainText(content);
  await expect(page.getByTestId('memory-revision')).toContainText('Revision 2');
  await expect(page.getByTestId('memory-undo')).toHaveCount(0);
  await closeProjectMemory(page);

  const afterUndo = await askInNewChat('What follow-up should we require now?');
  expect(afterUndo.system).not.toContain('PROJECT MEMORY:');
  expect(afterUndo.system).not.toContain(content);
});
