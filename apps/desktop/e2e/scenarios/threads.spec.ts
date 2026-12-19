import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('a side thread rejects repeated submits until its answer is stopped', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Anchor message');
  await expect(app.chat.assistants).toContainText('Anchor message');
  await expect(app.chat.stop).toHaveCount(0);
  await app.chat.openLastReply();
  await app.threads.composer.fill('[[slow]] one two three four five six seven eight nine ten');
  await app.threads.composer.evaluate((input) => {
    input.closest('form')!.requestSubmit();
    input.closest('form')!.requestSubmit();
  });
  await expect(page.getByTestId('thread-stop')).toBeVisible();
  await app.threads.composer.fill('Next question');
  await app.threads.composer.evaluate((input) => input.closest('form')!.requestSubmit());
  await expect(app.threads.panel.locator('.msg.user')).toHaveCount(1);
  await expect(app.threads.composer).toHaveValue('Next question');
  await page.getByTestId('thread-stop').click();
  await expect(page.getByTestId('thread-stop')).toHaveCount(0);
  await app.threads.send.click();
  await expect(app.threads.panel.locator('.msg.user')).toHaveCount(2);
  await expect(app.threads.panel.locator('.msg.assistant').last()).toContainText('Next question');
});

test('Given a tutor reply, when the learner selects a word, then a side thread opens on that anchor', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Explain abelian groups please');
  await expect(app.chat.assistants.last()).toContainText('abelian');
  await app.chat.selectInLastReply('abelian');
  await app.chat.assistants.last().getByTestId('message-actions').focus();
  await app.chat.assistants.last().getByTestId('message-actions').selectOption('branch');
  await expect(app.threads.panel).toBeVisible();
  await expect(app.threads.anchor).toContainText('abelian');
});

test('only a modifier click opens a message branch with a focused, empty composer', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('What is a ring?');
  await expect(app.chat.assistants.last()).toContainText('ring');
  await expect(app.chat.stop).toHaveCount(0);
  await app.chat.assistants.last().locator('.reading').click();
  await expect(app.threads.panel).toHaveCount(0);
  await app.chat.openLastReply();
  await expect(app.threads.panel).toBeVisible();
  await expect(app.threads.anchor).toContainText('ring');
  await expect(app.threads.composer).toBeFocused();
  await expect(app.threads.composer).toHaveValue('');
});

test('Given an open side thread, when the learner asks there, then the main chat keeps the same replies', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('What is a field?');
  await app.chat.openLastReply();
  const mainReplies = await app.chat.assistants.count();
  await app.threads.ask('Why must it be closed?');
  await expect(app.chat.assistants).toHaveCount(mainReplies);
  await expect(app.threads.panel).toContainText('Why must it be closed?');
});

test('Given a thread with a reply, when the panel is closed, then the message shows a reopen button with the count', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('State a theorem');
  await app.chat.openLastReply();
  await app.threads.ask('Which one?');
  await app.threads.closePanel.click();
  await expect(app.threads.panel).toHaveCount(0);
  await expect(app.threads.count).toContainText('1');
  await app.threads.count.click();
  await expect(app.threads.panel).toBeVisible();
});

test('several side threads open through an anchor hub instead of only the latest one', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Compare two proofs');
  await app.chat.openLastReply();
  await app.threads.ask('First angle');
  await app.threads.closePanel.click();
  await app.chat.assistants.last().getByTestId('message-actions').selectOption('branch');
  await app.threads.ask('Second angle');
  await app.threads.closePanel.click();
  await expect(app.threads.count).toContainText('2');
  await expect(page.getByTestId('chat-unread')).toHaveCount(0);

  await app.threads.count.click();
  const items = page.getByTestId('thread-item');
  await expect(items).toHaveCount(2);
  await expect(page.getByTestId('thread-list')).toBeVisible();
  await expect(page.getByTestId('new-thread')).toBeVisible();
  const unread = page.getByTestId('thread-unread');
  await expect(unread).toHaveCount(2);

  await items.first().getByTestId('thread-open').click();
  await expect(app.threads.panel.locator('.msg.user .reading')).toHaveText('Second angle');
  await page.getByTestId('thread-back').click();
  await expect(page.getByTestId('thread-list')).toBeVisible();

  await items.nth(1).getByTestId('thread-open').click();
  await expect(app.threads.panel.locator('.msg.user .reading')).toHaveText('First angle');
  await expect(page.getByTestId('chat-unread')).toHaveCount(0);
  await page.getByTestId('thread-back').click();
  await page.getByTestId('new-thread').click();
  await expect(app.threads.composer).toBeFocused();
  await expect(app.threads.composer).toHaveValue('');
});

test('side threads can be deleted from the hub and from the thread header', async ({ page }) => {
  const app = new AbrysApp(page);
  page.on('dialog', (dialog) => void dialog.accept());
  await app.startPractice();
  await app.chat.ask('Delete side threads');
  await app.chat.openLastReply();
  await app.threads.ask('Keep me first');
  await app.threads.closePanel.click();
  await app.chat.assistants.last().getByTestId('message-actions').selectOption('branch');
  await app.threads.ask('Delete me second');
  await app.threads.closePanel.click();
  await expect(app.threads.count).toContainText('2');

  await app.threads.count.click();
  const items = page.getByTestId('thread-item');
  await expect(items).toHaveCount(2);
  await items.first().hover();
  await items.first().getByTestId('thread-item-actions').selectOption('delete');
  await expect(items).toHaveCount(1);
  await expect(app.threads.count).toContainText('1');

  await items.first().getByTestId('thread-open').click();
  await expect(app.threads.panel.locator('.msg.user .reading')).toHaveText('Keep me first');
  await page.getByTestId('thread-actions').selectOption('delete');
  await expect(app.threads.panel).toHaveCount(0);
  await expect(app.threads.count).toHaveCount(0);
});

test('side chats keep their conversation when modifier clicks and context menus are used', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Define a module');
  await app.chat.openLastReply();
  await app.threads.ask('Give the axioms');
  const anchor = await app.threads.anchor.textContent();
  await expect(app.threads.messages.last().getByTestId('message-actions')).toHaveCount(1);
  await expect(app.threads.panel.getByTestId('message-actions').locator('option[value="branch"]')).toHaveCount(0);
  await app.threads.composer.fill('Keep this draft');
  await app.threads.messages.last().locator('.reading').click({ modifiers: ['Meta'] });
  await expect(app.threads.composer).toHaveValue('Keep this draft');
  await expect(app.threads.anchor).toHaveText(anchor!);
  const intercepted = await app.threads.messages.last().locator('.reading').evaluate((element) => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(intercepted).toBe(false);
  await app.threads.ask('And a counterexample?');
  await expect(app.threads.panel.locator('.msg.user')).toHaveCount(2);
  await expect(app.threads.breadcrumbs.getByRole('button')).toHaveCount(0);
  await app.threads.closePanel.click();
  await expect(app.threads.count).toHaveText('1');
});

test('the side panel header exposes only close and informational breadcrumbs', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Sketch a lemma');
  await app.chat.openLastReply();
  await expect(app.threads.panel.locator(':scope > .topbar').getByRole('button')).toHaveCount(1);
  await expect(app.threads.closePanel).toBeVisible();
  await expect(app.threads.breadcrumbs.getByRole('button')).toHaveCount(0);
  await expect(app.threads.panel.getByTestId('close-thread')).toHaveCount(0);
  await expect(app.threads.panel.getByTestId('reopen-thread')).toHaveCount(0);
  await app.threads.closePanel.click();
  await expect(app.threads.panel).toHaveCount(0);
});

test('a saved side chat reopens after reload and continues its existing conversation', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Sketch a proof');
  await app.chat.openLastReply();
  await app.threads.ask('Where do I start?');
  await app.threads.closePanel.click();
  await page.reload();
  await app.threads.count.click();
  await expect(app.threads.panel.locator('.msg.user .reading')).toHaveText('Where do I start?');
  await expect(app.threads.panel.locator('.msg.assistant .reading')).toContainText('Where do I start?');
  await app.threads.ask('What comes next?');
  await expect(app.threads.panel.locator('.msg.user')).toHaveCount(2);
  await app.threads.closePanel.click();
  await expect(app.threads.count).toHaveText('1');
});
