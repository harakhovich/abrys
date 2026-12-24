import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('Given a fresh install, when the learner enters a name and skips the model, then a local practice chat opens', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice('Ada');
  await expect(app.chat.banner).toContainText('Practice mode');
  await expect(page.getByTestId('chat-title')).toBeVisible();
});

test('Given the first launch, when Get started is clicked, then the profile screen opens and can go back', async ({ page }) => {
  const app = new AbrysApp(page);
  await page.goto('/');
  await expect(page.getByTestId('onboarding-slogan')).toBeVisible();
  await expect(app.onboarding.name).toHaveCount(0);
  await app.onboarding.start();
  await expect(app.onboarding.name).toBeVisible();
  await expect(page.getByTestId('onboarding-slogan')).toHaveCount(0);
  await app.onboarding.back();
  await expect(page.getByTestId('onboarding-slogan')).toBeVisible();
});

test('Given the first launch, when the learner continues without a name, then they stay on onboarding', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await page.goto('/');
  await app.onboarding.start();
  await app.onboarding.finish();
  await expect(app.onboarding.name).toBeVisible();
  await expect(app.onboarding.name).toHaveAttribute('aria-invalid', 'true');
  await expect(app.chat.composer).toHaveCount(0);
});

test('Given a local profile, when the learner deletes the account, then onboarding is shown again', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice('Ada');
  await page.getByTestId('new-project').click();
  await page.getByTestId('project-name').fill('Project to erase');
  await page.getByTestId('project-submit').click();
  await page.getByTestId('project-tab-materials').click();
  await page.getByTestId('material-file').setInputFiles({
    name: 'notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Notes\n\nA source to erase.'),
  });
  await expect(page.getByTestId('material-status')).toHaveText('Ready');
  await app.settings.open('profile');
  await expect(app.settings.profileName).toHaveText('Ada');
  await app.settings.deleteAccount.click();
  await page.getByRole('dialog', { name: 'Delete account' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(app.settings.profileName).toHaveText('Ada');
  await app.settings.deleteAccount.click();
  await expect(app.settings.confirmDeleteAccount).toBeVisible();
  await app.settings.confirmDeleteAccount.click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByTestId('onboarding-slogan')).toBeVisible();
  await app.startPractice('Grace');
  await expect(page.getByRole('link', { name: 'Project to erase' })).toHaveCount(0);
  await app.settings.open('profile');
  await expect(app.settings.profileName).toHaveText('Grace');
});

test('a long profile name keeps the edit action in the narrow Settings panel', async ({ page }) => {
  const app = new AbrysApp(page);
  const name = 'A'.repeat(57);
  await app.startPractice(name);
  await app.settings.open('profile');
  await page.setViewportSize({ width: 375, height: 820 });
  await expect(app.settings.profileName).toHaveText(name);
  await expect.poll(() => page.getByRole('tabpanel').evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
  await expect(app.settings.editName).toBeInViewport();
  await app.settings.editName.click();
  await expect(app.settings.profileNameInput).toHaveValue(name);
});

test('Given a local profile, when the learner edits the name, then it updates and survives a reload', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice('Ada');
  await app.settings.open('profile');
  await expect(app.settings.profileName).toHaveText('Ada');
  await app.settings.editName.click();
  await app.settings.profileNameInput.fill('Grace');
  await app.settings.saveProfileName.click();
  await expect(app.settings.profileName).toHaveText('Grace');
  await page.reload();
  await app.settings.open('profile');
  await expect(app.settings.profileName).toHaveText('Grace');
});

test('Given a saved profile, when the page is reloaded, then the learner is not sent through onboarding again', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice('Ada');
  await page.reload();
  await expect(app.chat.composer).toBeVisible();
  await expect(app.onboarding.name).toHaveCount(0);
});

test('Given a profile, when the interface language changes, then labels update and the choice survives a reload', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice('Ada');
  await app.settings.open('appearance');
  await app.settings.language.selectOption('ru');
  await expect(page.getByRole('heading', { level: 1, name: 'Настройки' })).toBeVisible();
  await page.reload();
  await app.settings.open('appearance');
  await expect(app.settings.language).toHaveValue('ru');
});
