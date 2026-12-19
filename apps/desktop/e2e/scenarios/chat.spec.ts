import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('Given a practice chat, when the learner sends a message, then the tutor reply appears', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('What is a group?');
  await expect(app.chat.assistants).toContainText('Echo:');
  await expect(app.chat.assistants).toContainText('What is a group?');
});

test('Given an empty composer, when the learner presses send, then no tutor reply is created', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.send.click();
  await expect(app.chat.assistants).toHaveCount(0);
});

test('a new draft joins the sidebar only after its first message is sent', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('First conversation');
  await app.chat.newChat.click();
  await expect(app.chat.composer).toBeVisible();
  await expect(app.chat.assistants).toHaveCount(0);
  await expect(page.getByTestId('chat-link')).toHaveCount(1);
  await app.chat.ask('Second conversation');
  await expect(page.getByTestId('chat-link')).toHaveCount(2);
});

test('Given a slow reply, when the learner stops generation, then the partial answer is kept as stopped', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('[[slow]] alpha beta gamma delta epsilon zeta');
  await expect(app.chat.stop).toBeVisible();
  await app.chat.stop.click();
  await expect(page.getByTestId('stopped')).toBeVisible();
  await expect(app.chat.assistants).not.toContainText('zeta');
});

test('Given a completed reply, when the learner regenerates it, then the version marker shows 2 / 2', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Say it once');
  await page.getByTestId('regenerate').click();
  await expect(page.getByTestId('version-label')).toContainText('2 / 2');
});

test('sending reveals the user turn and first reply line, then preserves the reading position', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask(`[[slow]] ${Array.from({ length: 45 }, (_, index) => `Line ${index + 1}`).join('\n\n')}`);
  await expect(app.chat.stop).toBeVisible();
  const transcript = page.getByTestId('transcript');
  await expect(app.chat.assistants).toContainText('Echo:');
  await expect.poll(() => transcript.evaluate((element) => {
    const reply = element.querySelector('.msg.assistant .reading')!.getBoundingClientRect();
    return reply.top + 26 - element.getBoundingClientRect().bottom;
  })).toBeLessThan(-5);
  await expect.poll(() => transcript.evaluate((element) => element.scrollTop)).toBeGreaterThan(20);
  const position = await transcript.evaluate((element) => element.scrollTop);
  const firstLength = (await app.chat.assistants.textContent())?.length ?? 0;
  await expect.poll(async () => (await app.chat.assistants.textContent())?.length ?? 0).toBeGreaterThan(firstLength + 20);
  expect(Math.abs(await transcript.evaluate((element) => element.scrollTop) - position)).toBeLessThan(2);
  await expect(page.getByTestId('scroll-latest')).toBeVisible({ timeout: 15000 });
  await page.getByTestId('scroll-latest').click();
  await expect.poll(() => transcript.evaluate((element) => element.scrollTop)).toBeGreaterThan(20);
  await transcript.hover();
  await page.mouse.wheel(0, -10000);
  await expect.poll(() => transcript.evaluate((element) => element.scrollTop)).toBe(0);
  const initial = (await app.chat.assistants.textContent())?.length ?? 0;
  await expect.poll(async () => (await app.chat.assistants.textContent())?.length ?? 0).toBeGreaterThan(initial + 10);
  expect(await transcript.evaluate((element) => element.scrollTop)).toBe(0);
  await app.chat.stop.click();
  await expect(app.chat.stop).toBeHidden();
  expect(await transcript.evaluate((element) => element.scrollTop)).toBe(0);
  await page.reload();
  await expect.poll(() => transcript.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(3);
});

test('the chat title menu renames the conversation and disables deletion', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Explain congruences');
  const menu = page.getByTestId('title-menu');
  await expect(menu.locator('option[value="delete"]')).toBeDisabled();
  await menu.selectOption('rename');
  await page.getByLabel('Chat title').fill('  Congruences review  ');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('chat-title')).toHaveText('Congruences review');
  await expect(page.getByTestId('chat-link')).toHaveText('Congruences review');
  await page.reload();
  await expect(page.getByTestId('chat-title')).toHaveText('Congruences review');
});
