import { completeOnboarding, ensureProfile, type Locale } from '@abrys/core';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import appIcon from '../../src-tauri/icons/128x128@2x.png';
import { ctx } from '../app';
import { localeNames, locales, systemLocale } from '../i18n';
import { useSession } from '../session';
import { newChatLocation } from '../lib/newChat';
import { AppIcon } from './AppIcon';
import { Button } from './ui/button';

export function Onboarding() {
  const { t, setProfile, setLocale } = useSession();
  const navigate = useNavigate();
  const [step, setStep] = useState<'welcome' | 'profile'>('welcome');
  const [name, setName] = useState('');
  const [locale, setLoc] = useState<Locale>(systemLocale());
  const [nameError, setNameError] = useState(false);

  async function finish() {
    if (!name.trim()) {
      setNameError(true);
      return;
    }
    const profile = await ensureProfile(ctx, {
      displayName: name.trim(),
      uiLocale: locale,
    });
    await completeOnboarding(ctx);
    setProfile(profile);
    setLocale(locale);
    await navigate(newChatLocation());
  }

  if (step === 'welcome') {
    return (
      <main className="onboarding">
        <div className="onboarding-form">
          <div className="onboarding-hero">
            <img className="onboarding-icon" src={appIcon} alt="" aria-hidden="true" />
            <h1 className="onboarding-title">{t('onboarding.title')}</h1>
            <p className="onboarding-slogan" data-testid="onboarding-slogan">
              <span>{t('onboarding.sloganTitle')}</span>
              <span>{t('onboarding.sloganBody')}</span>
            </p>
          </div>
          <div className="onboarding-action">
            <Button data-testid="onboarding-get-started" onClick={() => setStep('profile')}>
              {t('onboarding.getStarted')}
            </Button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="onboarding">
      <form
        className="onboarding-form"
        onSubmit={(event) => {
          event.preventDefault();
          void finish();
        }}
      >
        <div className="onboarding-profile-head">
          <button type="button" className="onboarding-back" data-testid="onboarding-back" onClick={() => { setNameError(false); setStep('welcome'); }}>
            <AppIcon name="back" size={18} />
            {t('onboarding.back')}
          </button>
        </div>
        <div className="onboarding-profile-body">
          <h1 className="onboarding-title onboarding-title-sm">{t('onboarding.profileTitle')}</h1>
          <p className="onboarding-profile-hint">{t('onboarding.profileHint')}</p>
          <div className="onboarding-fields">
            <label>
              {t('onboarding.name')}
              <input
                data-testid="onboarding-name"
                value={name}
                placeholder={t('onboarding.namePlaceholder')}
                aria-invalid={nameError || undefined}
                onChange={(event) => { setName(event.target.value); if (nameError) setNameError(false); }}
              />
            </label>
            <label>
              {t('onboarding.language')}
              <select value={locale} data-testid="onboarding-locale"
                onChange={(event) => {
                  const next = event.target.value as Locale;
                  setLoc(next);
                  setLocale(next);
                }}>
                {locales.map((value) => <option key={value} value={value}>{localeNames[value]}</option>)}
              </select>
            </label>
          </div>
        </div>
        <div className="onboarding-action">
          <Button type="submit" data-testid="onboarding-finish">
            {t('onboarding.finish')}
          </Button>
        </div>
      </form>
    </main>
  );
}
