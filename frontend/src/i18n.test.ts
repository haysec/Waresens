import { afterAll, describe, expect, it } from 'vitest';
import { i18next, setUiLanguage, t } from './i18n';
import { UI_LANGUAGES } from './languages';

const FILES = import.meta.glob<Record<string, string>>('./locales/*/*.json', { eager: true, import: 'default' });
const load = (lang: string, ns: string) => FILES[`./locales/${lang}/${ns}.json`] ?? {};
const base = (key: string) => key.replace(/_(zero|one|two|few|many|other)$/, '');
const namespaces = Object.keys(FILES).filter(path => path.startsWith('./locales/fr/')).map(path => path.slice('./locales/fr/'.length, -'.json'.length));

describe('interface translations', () => {
  afterAll(async () => { await setUiLanguage('fr'); });

  it('translates, interpolates and pluralizes', () => {
    expect(t('fr', 'progress')).toBe('Progression');
    expect(t('en', 'progress')).toBe('Progress');
    expect(t('fr', 'requiredScore', { score: 70 })).toBe('70 % requis pour valider');
    expect(i18next.t('stepsCompleted', { lng: 'fr', count: 1, total: 3 })).toBe('1 étape sur 3 complétée');
    expect(i18next.t('stepsCompleted', { lng: 'fr', count: 2, total: 3 })).toBe('2 étapes sur 3 complétées');
    expect(i18next.t('stepsCompleted', { lng: 'en', count: 1, total: 3 })).toBe('1 of 3 step completed');
  });

  it('loads a language on demand and falls back to French for missing keys', async () => {
    expect(i18next.hasResourceBundle('es', 'common')).toBe(false);
    await setUiLanguage('es');
    expect(i18next.hasResourceBundle('es', 'common')).toBe(true);
    expect(t('es', 'progress')).toBe(load('es', 'common').progress ?? 'Progression');
  });

  it('gives every plural category a value in the language itself', async () => {
    await setUiLanguage('ru');
    const resources = i18next.getResourceBundle('ru', 'common') as Record<string, Record<string, string>>;
    if (resources.users?.count_other) {
      expect(i18next.t('users.count', { lng: 'ru', count: 3 })).not.toMatch(/utilisateur/);
      expect(i18next.t('users.count', { lng: 'ru', count: 5 })).not.toMatch(/utilisateur/);
    }
    expect(i18next.t('users.count', { lng: 'fr', count: 1000000 })).toBe('1000000 utilisateurs');
  });

  it('switches the document to right-to-left for Arabic and back', async () => {
    await setUiLanguage('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
    await setUiLanguage('fr');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('has a locale folder for every interface language and no key unknown to French', () => {
    for (const { code } of UI_LANGUAGES) {
      expect(FILES[`./locales/${code}/common.json`], `locales/${code}/common.json`).toBeDefined();
      for (const ns of namespaces) {
        const reference = new Set(Object.keys(load('fr', ns)).map(base));
        const orphans = Object.keys(load(code, ns)).filter(key => !reference.has(base(key)));
        expect(orphans, `${code}/${ns}.json keys missing from French`).toEqual([]);
      }
    }
  });

  it('keeps English complete', () => {
    for (const ns of namespaces) {
      const english = new Set(Object.keys(load('en', ns)).map(base));
      const missing = Object.keys(load('fr', ns)).map(base).filter(key => !english.has(key));
      expect(missing, `en/${ns}.json is missing keys`).toEqual([]);
    }
  });
});
