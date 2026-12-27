import { createInstance } from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Each webview starts with a new i18next instance and the same app settings.
async function boot(language: string) {
  localStorage.setItem('app-settings', JSON.stringify({ language }));
  const { default: i18n } = await import('../index');
  if (!i18n.isInitialized) {
    await new Promise<void>(resolve => i18n.on('initialized', () => resolve()));
  }
  return i18n;
}

beforeEach(() => {
  vi.resetModules();
  vi.doMock('i18next', () => ({ default: createInstance() }));
});

afterEach(() => {
  vi.doUnmock('i18next');
  vi.doUnmock('../locales/es.json');
  localStorage.removeItem('app-settings');
  vi.unstubAllGlobals();
});

describe('on-demand locale dictionaries', () => {
  it('starts in English without loading other dictionaries for an invalid setting', async () => {
    const i18n = await boot('unknown');
    expect(i18n.language).toBe('en');
    expect(Object.keys(i18n.store.data)).toEqual(['en']);
    expect(i18n.t('common:close')).toBe('Close');
  });

  it('loads the saved regional locale and every namespace, then switches live', async () => {
    const setAttribute = vi.fn();
    vi.stubGlobal('document', { documentElement: { setAttribute } });
    const i18n = await boot('pt-BR');
    expect(Object.keys(i18n.store.data).sort()).toEqual(['en', 'pt-BR']);
    expect(Object.keys(i18n.store.data['pt-BR']).sort()).toEqual(Object.keys(i18n.store.data.en).sort());
    expect(i18n.t('common:close')).toBe('Fechar');
    expect(setAttribute).toHaveBeenCalledWith('lang', 'pt-BR');

    await i18n.changeLanguage('fr');
    expect(i18n.t('common:close')).toBe('Fermer');
    expect(setAttribute).toHaveBeenLastCalledWith('lang', 'fr');
    await i18n.changeLanguage('pt-BR');
    expect(i18n.t('common:close')).toBe('Fechar');
  });

  it('keeps the most recent selection when an earlier import completes later', async () => {
    const i18n = await boot('en');
    const pending = i18n.changeLanguage('zh-TW');
    await i18n.changeLanguage('en');
    await pending;
    expect(i18n.language).toBe('en');
    expect(i18n.t('common:close')).toBe('Close');
  });

  it('finishes startup with English translations if a locale chunk cannot load', async () => {
    vi.doMock('../locales/es.json', () => { throw new Error('Missing chunk'); });
    const i18n = await boot('es');
    expect(i18n.hasLoadedNamespace('common')).toBe(true);
    expect(i18n.t('common:close')).toBe('Close');
  });
});
