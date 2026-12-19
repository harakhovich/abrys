import { httpUrl, type Locale } from '@abrys/core';
import { isTauri } from '@tauri-apps/api/core';
import { useState, type ReactNode } from 'react';
import { translate } from '../i18n';

export function ExternalLink({ href, children, locale = 'en', allowedUrls }: { href?: string; children: ReactNode; locale?: Locale; allowedUrls?: ReadonlySet<string> }) {
  const [failed, setFailed] = useState(false);
  const url = href ? httpUrl(href) : null;
  if (!url || (allowedUrls && !allowedUrls.has(url))) return <span>{children}</span>;
  return <><a href={url} target="_blank" rel="noopener noreferrer" onClick={(event) => {
    if (!isTauri()) return;
    event.preventDefault();
    setFailed(false);
    void import('@tauri-apps/plugin-opener').then(({ openUrl }) => openUrl(url)).catch(() => setFailed(true));
  }}>{children}</a>{failed ? <span role="alert"> {translate(locale, 'search.linkFailed')}</span> : null}</>;
}
