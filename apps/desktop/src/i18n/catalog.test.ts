import { describe, expect, it } from 'vitest';
import { APP_NAME } from '../brand';
import { catalogsMatch, systemLocale, translate } from './index';

describe('i18n catalogs', () => {
  it('keeps ru, en, and cs keys aligned', () => {
    expect(catalogsMatch()).toBe(true);
  });

  it('fills the product name from configuration', () => {
    expect(translate('en', 'app.name')).toBe(APP_NAME);
    expect(translate('ru', 'onboarding.title')).toBe(APP_NAME);
    expect(translate('en', 'app.name', { appName: 'Custom' })).toBe('Custom');
  });

  it('uses the system language with an English fallback', () => {
    expect(systemLocale('ru-RU')).toBe('ru');
    expect(systemLocale('en-US')).toBe('en');
    expect(systemLocale('cs-CZ')).toBe('cs');
    expect(systemLocale('de-DE')).toBe('en');
    expect(systemLocale()).toBe('en');
  });
});
