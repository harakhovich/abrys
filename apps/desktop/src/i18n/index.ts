import type { Locale } from '@abrys/core';
import { APP_NAME } from '../brand';
import cs from './cs.json';
import en from './en.json';
import ru from './ru.json';

const catalogs: Record<Locale, Record<string, string>> = { en, ru, cs };

export const locales: readonly Locale[] = ['ru', 'en', 'cs'];

/** Use the system language when it is supported; otherwise fall back to English. */
export function systemLocale(language = globalThis.navigator?.language): Locale {
  const code = (language ?? '').toLowerCase().split('-')[0];
  return code === 'ru' || code === 'cs' || code === 'en' ? code : 'en';
}

/** Language names are always shown in their own language. */
export const localeNames: Record<Locale, string> = {
  ru: 'Русский',
  en: 'English',
  cs: 'Čeština',
};

export function translate(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  const catalog = catalogs[locale] ?? catalogs.en;
  let text = catalog[key] ?? catalogs.en[key] ?? key;
  for (const [name, value] of Object.entries({ appName: APP_NAME, ...vars })) {
    text = text.replaceAll(`{{${name}}}`, String(value));
  }
  return text;
}

export function catalogKeys(): string[] {
  return Object.keys(en).sort();
}

export function catalogsMatch(): boolean {
  const keys = catalogKeys();
  return (['ru', 'cs'] as const).every((locale) => {
    const local = Object.keys(catalogs[locale]).sort();
    return local.length === keys.length && local.every((key, i) => key === keys[i]);
  });
}
