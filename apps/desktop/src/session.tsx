import type { LearnerProfile, Locale } from '@abrys/core';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { systemLocale, translate } from './i18n';

export type ThemeName = 'light' | 'dark' | 'system';

interface SessionValue {
  profile: LearnerProfile | null;
  setProfile: (profile: LearnerProfile | null) => void;
  ready: boolean;
  locale: Locale;
  setLocale: (locale: Locale) => void;
  theme: ThemeName;
  setTheme: (theme: ThemeName) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
  revision: number;
  bump: () => void;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({
  ready,
  initialProfile,
  children,
}: {
  ready: boolean;
  initialProfile: LearnerProfile | null;
  children: ReactNode;
}) {
  const [profile, setProfile] = useState(initialProfile);
  useEffect(() => {
    setProfile(initialProfile);
  }, [initialProfile]);
  const [locale, setLocale] = useState<Locale>(initialProfile?.uiLocale ?? systemLocale());
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const [theme, setTheme] = useState<ThemeName>('system');
  const [revision, setRevision] = useState(0);
  const value = useMemo<SessionValue>(
    () => ({
      profile,
      setProfile,
      ready,
      locale,
      setLocale,
      theme,
      setTheme,
      t: (key, vars) => translate(locale, key, vars),
      revision,
      bump: () => setRevision((n) => n + 1),
    }),
    [profile, ready, locale, theme, revision],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('session missing');
  return value;
}
