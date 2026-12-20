/** Interface translations. i18next loads each language's JSON on demand (one chunk per language and
 *  namespace, cached once loaded); French is bundled as the fallback. `t(lang, key, values)` is the
 *  historical helper, kept as a thin wrapper so existing components keep working during migration. */
import i18next, { type ParseKeys } from 'i18next';
import { initReactI18next } from 'react-i18next';
import resourcesToBackend from 'i18next-resources-to-backend';
import frCommon from './locales/fr/common.json';
import type { Lang } from './types';
import { SOURCE_LANG, UI_LANGUAGES, isRtl, toUiLang } from './languages';

export const NAMESPACES = ['common'] as const;
/** Every key of the French reference file, nested keys as dotted paths ("users.createAccount"). */
export type TextKey = ParseKeys<'common'>;

declare module 'i18next' {
  interface CustomTypeOptions { defaultNS: 'common'; resources: { common: typeof frCommon }; }
}

/** Every plural category a language uses (Intl.PluralRules) gets a value: a form missing from the file
 *  (e.g. Russian "few", French "many" for 1 000 000) reuses the language's own "_other" text, so a count
 *  never falls back to French or to the raw key. Runs once per loaded file. */
export function completePlurals(lang: string, resources: Record<string, unknown>): Record<string, unknown> {
  const categories = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
  const walk = (node: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === 'object') walk(value as Record<string, unknown>);
      else if (key.endsWith('_other')) {
        const base = key.slice(0, -'_other'.length);
        for (const category of categories) if (node[base + '_' + category] === undefined) node[base + '_' + category] = value;
      }
    }
  };
  walk(resources);
  return resources;
}

// One lazily loaded chunk per language and namespace; French is bundled above, so it is excluded here.
const LOADERS = import.meta.glob<{ default: Record<string, string> }>(['./locales/*/*.json', '!./locales/fr/*.json']);

const ready = i18next
  .use(initReactI18next)
  .use(resourcesToBackend((lng: string, ns: string) => {
    const loader = LOADERS[`./locales/${lng}/${ns}.json`];
    return loader ? loader().then(module => completePlurals(lng, structuredClone(module.default))) : Promise.resolve({});
  }))
  .init({
    lng: SOURCE_LANG, fallbackLng: SOURCE_LANG, supportedLngs: UI_LANGUAGES.map(l => l.code), load: 'currentOnly',
    ns: [...NAMESPACES], defaultNS: 'common', partialBundledLanguages: true, resources: { fr: { common: completePlurals('fr', structuredClone(frCommon)) } },
    interpolation: { escapeValue: false }, returnEmptyString: false, react: { useSuspense: false },
  });

function applyDocumentLanguage(code: string) {
  document.documentElement.lang = code;
  document.documentElement.dir = isRtl(code) ? 'rtl' : 'ltr';
}
i18next.on('languageChanged', applyDocumentLanguage);

/** Load a language (its JSON chunks) and make it current; resolves once it can be rendered. */
export async function setUiLanguage(code: string) {
  await ready;
  const lang = toUiLang(code);
  await i18next.loadLanguages(lang);
  await i18next.changeLanguage(lang);
  applyDocumentLanguage(lang);
  return lang;
}
export const i18nReady = ready;

export function t(lang: Lang, key: TextKey, values?: Record<string, string | number | null | undefined>): string {
  return i18next.getFixedT(lang)(key, values ?? {}) as string;
}

/** Translation of a key built from data (a type, status or category id), or `fallback` when no
 *  language defines it — e.g. an id the interface does not know yet. */
export function tOr(lang: Lang, key: string, fallback: string): string {
  return i18next.exists(key, { lng: lang }) ? i18next.getFixedT(lang)(key as TextKey) as string : fallback;
}

export { i18next };

/** Course category (topic) label, shared by the learner pages and the studio. */
export function categoryLabel(category: string, lang: Lang) {
  const id = category === 'social-engineering' ? 'social_engineering' : category;
  return tOr(lang, `categories.${id}`, t(lang, 'categories.other'));
}

