import { expect, type Locator, type Page } from '@playwright/test';

/** Open every collapsed message source tray in the current scope. */
export async function openMessageSources(scope: Page | Locator) {
  const trays = scope.getByTestId('message-sources');
  await expect(trays.last()).toBeVisible();
  for (const tray of await trays.all()) {
    if ((await tray.getAttribute('open')) === null) await tray.locator('summary').click();
  }
}

/** Shared steps for the browser mock (Vite, VITE_MOCK=1, wasm SQLite). */
export class AbrysApp {
  readonly onboarding: OnboardingPage;
  readonly chat: ChatPage;
  readonly threads: ThreadPanelPage;
  readonly settings: SettingsPage;

  constructor(readonly page: Page) {
    this.onboarding = new OnboardingPage(page);
    this.chat = new ChatPage(page);
    this.threads = new ThreadPanelPage(page);
    this.settings = new SettingsPage(page);
  }

  async startPractice(name = 'Ada') {
    await this.page.goto('/');
    await this.onboarding.start();
    await this.onboarding.locale.waitFor({ state: 'visible' });
    await this.onboarding.chooseEnglish();
    await this.onboarding.enterName(name);
    await this.onboarding.finish();
    await expect(this.chat.banner).toBeVisible();
    await expect(this.chat.composer).toBeVisible();
  }

  async createProject(name: string) {
    await this.page.getByTestId('new-project').click();
    await this.page.getByTestId('project-name').fill(name);
    await this.page.getByTestId('project-submit').click();
    await expect(this.page.getByTestId('project-page').getByRole('heading', { level: 1 })).toHaveText(name);
  }
}

export class OnboardingPage {
  readonly name: Locator;
  readonly locale: Locator;
  readonly startButton: Locator;
  readonly backButton: Locator;
  readonly finishButton: Locator;

  constructor(private readonly page: Page) {
    this.name = page.getByTestId('onboarding-name');
    this.locale = page.getByTestId('onboarding-locale');
    this.startButton = page.getByTestId('onboarding-get-started');
    this.backButton = page.getByTestId('onboarding-back');
    this.finishButton = page.getByTestId('onboarding-finish');
  }

  async start() {
    await this.startButton.click();
  }

  async back() {
    await this.backButton.click();
  }

  async chooseEnglish() {
    await this.locale.selectOption('en');
  }

  async enterName(name: string) {
    await this.name.fill(name);
  }

  async finish() {
    await this.finishButton.click();
  }
}

export class ChatPage {
  readonly composer: Locator;
  readonly send: Locator;
  readonly stop: Locator;
  readonly banner: Locator;
  readonly assistants: Locator;
  readonly newChat: Locator;

  constructor(private readonly page: Page) {
    this.composer = page.getByTestId('composer');
    this.send = page.getByTestId('send');
    this.stop = page.getByTestId('stop');
    this.banner = page.getByTestId('banner');
    this.assistants = page.getByTestId('assistant-message');
    this.newChat = page.getByTestId('new-chat');
  }

  async ask(text: string) {
    const users = this.page.getByTestId('user-message');
    const previous = await users.count();
    await this.composer.fill(text);
    await this.send.click();
    await expect.poll(async () => await users.count()).toBe(previous + 1);
  }

  async selectInLastReply(needle: string) {
    await expect(this.stop).toHaveCount(0);
    const message = this.assistants.last();
    await message.evaluate((el, word) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const value = node.textContent ?? '';
        const at = value.indexOf(word);
        if (at >= 0) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + word.length);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
          el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
          return;
        }
        node = walker.nextNode();
      }
      throw new Error(`could not select ${word}`);
    }, needle);
  }

  async openLastReply() {
    await expect(this.stop).toHaveCount(0);
    await this.assistants.last().locator('.reading').click({ modifiers: ['Meta'] });
  }
}

export class ThreadPanelPage {
  readonly panel: Locator;
  readonly composer: Locator;
  readonly send: Locator;
  readonly closePanel: Locator;
  readonly anchor: Locator;
  readonly count: Locator;
  readonly messages: Locator;
  readonly breadcrumbs: Locator;

  constructor(private readonly page: Page) {
    this.panel = page.getByTestId('thread-panel');
    this.composer = page.getByTestId('thread-composer');
    this.send = page.getByTestId('thread-send');
    this.closePanel = page.getByTestId('thread-close');
    this.anchor = page.getByTestId('thread-anchor');
    this.count = page.getByTestId('thread-count');
    this.messages = page.getByTestId('thread-message');
    this.breadcrumbs = page.getByTestId('breadcrumbs');
  }

  async ask(text: string) {
    const replies = this.panel.locator('.msg.assistant');
    const previous = await replies.count();
    await this.composer.fill(text);
    await this.send.click();
    await expect(replies).toHaveCount(previous + 1);
    await expect(replies.last()).toContainText('Echo:');
    await expect(this.page.getByTestId('thread-stop')).toHaveCount(0);
  }
}

export class SettingsPage {
  readonly endpoint: Locator;
  readonly deployment: Locator;
  readonly save: Locator;
  readonly message: Locator;
  readonly savedRole: Locator;
  readonly providers: Locator;
  readonly profileName: Locator;
  readonly editName: Locator;
  readonly profileNameInput: Locator;
  readonly saveProfileName: Locator;
  readonly deleteAccount: Locator;
  readonly confirmDeleteAccount: Locator;
  readonly language: Locator;
  readonly theme: Locator;

  constructor(private readonly page: Page) {
    this.endpoint = page.getByTestId('provider-endpoint');
    this.deployment = page.getByTestId('provider-deployment');
    this.save = page.getByTestId('provider-save');
    this.message = page.getByTestId('settings-message');
    this.savedRole = page.getByTestId('saved-role');
    this.providers = page.getByTestId('provider-row');
    this.profileName = page.getByTestId('profile-name');
    this.editName = page.getByTestId('edit-name');
    this.profileNameInput = page.getByTestId('profile-name-input');
    this.saveProfileName = page.getByTestId('save-profile-name');
    this.deleteAccount = page.getByTestId('delete-account');
    this.confirmDeleteAccount = page.getByTestId('confirm-delete-account');
    this.language = page.getByTestId('settings-locale');
    this.theme = page.getByTestId('theme-picker');
  }

  async open(tab: 'profile' | 'memory' | 'models' | 'search' | 'appearance' | 'updates' = 'models') {
    if (new URL(this.page.url()).pathname !== '/settings') {
      await this.page.getByTestId('profile-menu-trigger').click();
      await this.page.getByTestId('open-settings').click();
    }
    await expect(this.page.getByTestId('settings')).toBeVisible();
    await this.page.getByTestId(`tab-${tab}`).click();
  }

  async backToChat() {
    if (await this.page.getByTestId('settings').isVisible()) await this.page.getByTestId('close-settings').click();
    if (!await this.page.getByTestId('composer').isVisible()) await this.page.getByTestId('new-chat').click();
    await expect(this.page.getByTestId('composer')).toBeVisible();
  }
}
