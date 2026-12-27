/// <reference types="vite/client" />
import i18n, { type BackendModule, type ResourceLanguage } from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';

/** All locales ship with the app, including the on-demand dictionaries. */
export const SUPPORTED_LOCALES: { code: string; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'fr', label: 'Français' },
  { code: 'ar', label: 'العربية' },
  { code: 'tr', label: 'Türkçe' },
  { code: 'es', label: 'Español' },
  { code: 'pt-BR', label: 'Português (Brasil)' },
  { code: 'it', label: 'Italiano' },
  { code: 'de', label: 'Deutsch' },
  { code: 'pl', label: 'Polski' },
  { code: 'sr', label: 'Srpski' },
  { code: 'hr', label: 'Hrvatski' },
  { code: 'bs', label: 'Bosanski' },
  { code: 'sq', label: 'Shqip' },
  { code: 'ru', label: 'Русский' },
  { code: 'el', label: 'Ελληνικά' },
  { code: 'nl', label: 'Nederlands' },
  { code: 'fa', label: 'فارسی' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'ur', label: 'اردو' },
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'hu', label: 'Magyar' },
  { code: 'uk', label: 'Українська' },
];

// NOTE: Full RTL mirroring for Arabic is intentionally disabled. Setting
// dir="rtl" flipped the entire UI, and several surfaces compute positions with
// physical pixel math in JS (EPG timeline blocks, drag/resize handles, hover
// cards), which broke under the mirror. The app stays LTR; Arabic text renders
// correctly inside the LTR container (lang is still synced for fonts/spellcheck).
// Re-enable RTL only after verifying every JS-positioned surface under dir="rtl".
function applyDocumentDirection(lng: string): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('dir', 'ltr');
  document.documentElement.setAttribute('lang', lng);
}

export function isSupportedLocale(code: string): boolean {
  return SUPPORTED_LOCALES.some((l) => l.code === code);
}

function getInitialLanguage(): string {
  try {
    const localData = typeof localStorage !== 'undefined' ? localStorage.getItem('app-settings') : null;
    if (localData) {
      const parsed = JSON.parse(localData);
      if (typeof parsed.language === 'string' && isSupportedLocale(parsed.language)) {
        return parsed.language;
      }
    }
  } catch (e) {
    // fall through to default
  }
  return 'en';
}

// i18next reads each namespace separately. Share a single local import across
// all of them, including when settings hydration and startup request it together.
const dictionaries = import.meta.glob<ResourceLanguage>(
  ['./locales/*.json', '!./locales/en.json'],
  { import: 'default' },
);
const imports = new Map<string, Promise<ResourceLanguage>>();
const localeBackend: BackendModule = {
  type: 'backend',
  init() {},
  read(language, namespace, callback) {
    const load = dictionaries[`./locales/${language}.json`];
    if (!load) return callback(null, {});
    let dictionary = imports.get(language);
    if (!dictionary) {
      dictionary = load();
      imports.set(language, dictionary);
    }
    dictionary.then(
      data => callback(null, data[namespace]),
      error => callback(error, false), // Use the bundled English fallback without delaying startup.
    );
  },
};

const initialLanguage = getInitialLanguage();
i18n.use(localeBackend).use(initReactI18next).init({
  resources: { en },
  partialBundledLanguages: true,
  supportedLngs: SUPPORTED_LOCALES.map(({ code }) => code),
  load: 'currentOnly',
  lng: initialLanguage,
  fallbackLng: 'en',
  defaultNS: 'common',
  ns: Object.keys(en),
  interpolation: {
    escapeValue: false,
  },
  returnNull: false,
  missingKeyHandler: (lngs, ns, key, fallbackValue) => {
    if (import.meta.env.DEV) {
      console.warn(`[i18n:missing] Key "${ns}:${key}" missing for locale "${lngs.join(',')}". Fallback: "${fallbackValue}"`);
    }
  },
  react: {
    useSuspense: false,
  },
});

// Keep the document lang (and an explicit LTR direction) in sync with the active locale.
i18n.on('languageChanged', applyDocumentDirection);
applyDocumentDirection(initialLanguage);

export default i18n;

export const changeLanguage = (lang: string): ReturnType<typeof i18n.changeLanguage> => i18n.changeLanguage(lang);

/**
 * Translate known backend/native error strings (Rust commands, local-adapter clients)
 * that surface raw via `res.error` / `result.error` / `err.message` at display sites.
 * Unknown strings (dynamic network details, HTTP text, plugin internals) pass through.
 */
export function translateNativeError(msg: string | null | undefined): string {
  if (!msg) return '';
  // Prefix matches for Rust command wrappers with dynamic detail ("Failed to …: {cause}")
  if (msg.startsWith('Failed to schedule recording:')) return i18n.t('contextMenu.failedScheduleRecording');
  if (msg.startsWith('Failed to start instant recording:')) return i18n.t('dvr:failedToStartRecording');
  if (msg.startsWith('Failed to convert recording:')) return i18n.t('dvr:failedToConvertRecording');
  if (msg.startsWith('Failed to resolve stream URL:')) return i18n.t('contextMenu.failedResolveStreamUrl');
  if (msg.startsWith('Download interrupted by network error:')) return i18n.t('common:epgDownloadInterrupted');
  if (msg.startsWith('Download interrupted:')) return i18n.t('common:epgDownloadInterrupted');
  if (msg.startsWith('Stream parse EPG failed:')) return i18n.t('common:epgParseFailed');
  if (msg.startsWith('Stream parse EPG multi failed:')) return i18n.t('common:epgParseFailed');
  if (msg.startsWith('mpv process (pid=')) return i18n.t('player:mpvDiedStartup');
  if (msg.startsWith('Failed to launch media receiver:')) return i18n.t('cast:failedToLaunchReceiver');
  if (msg.startsWith('Reconnect receiver channel failed:')) return i18n.t('cast:failedToConnect');
  if (msg.startsWith('Reconnect heartbeat failed:')) return i18n.t('cast:failedToConnect');
  if (msg.startsWith('Reconnect to ')) return i18n.t('cast:failedToConnect');
  switch (msg) {
    case 'Authentication failed':
      return i18n.t('common:authenticationFailed');
    case 'Proxy is not enabled or proxy server field is empty':
      return i18n.t('settings:proxy.notEnabled');
    case 'Download not found or already finished':
      return i18n.t('common:downloadNotFoundOrFinished');
    case 'Recording not found':
      return i18n.t('common:recordingNotFound');
    case 'Interrupted by app restart':
      return i18n.t('common:interruptedRestart');
    case 'No media session':
      return i18n.t('player:noMediaSession');
    case 'Max retries exceeded for database operation':
      return i18n.t('common:epgMaxRetriesExceeded');
    case 'Main window not found':
      return i18n.t('player:mainWindowNotFound');
    case 'IPC not connected':
      return i18n.t('player:mpvNotConnected');
    case 'Timeout':
      return i18n.t('player:mpvTimeout');
    case 'Channel closed':
      return i18n.t('player:mpvChannelClosed');
    default:
      return msg;
  }
}
