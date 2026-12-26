import { isTauri } from '@tauri-apps/api/core';

const configuredName = (import.meta.env.VITE_APP_NAME as string | undefined)?.trim();
const configuredId = (import.meta.env.VITE_APP_ID as string | undefined)?.trim();

/** User-facing product name. Override at build time with `VITE_APP_NAME`. */
export const APP_NAME = configuredName || (import.meta.env.DEV && isTauri() ? 'Abrys-dev' : 'Abrys');

/** Stable namespace for localStorage and IndexedDB. Never localize it. */
export const APP_ID = configuredId || 'abrys';
