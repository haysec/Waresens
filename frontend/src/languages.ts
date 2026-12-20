/** Interface languages, mirroring api/languages.py UI_LANGUAGES. Adding one = add its code here and a
 *  `locales/<code>/` folder; no component changes. `label` is the language's own name. */
export const UI_LANGUAGES = [
  { code: 'fr', label: 'Français' }, { code: 'en', label: 'English' }, { code: 'es', label: 'Español' },
  { code: 'de', label: 'Deutsch' }, { code: 'it', label: 'Italiano' }, { code: 'pt', label: 'Português' },
  { code: 'nl', label: 'Nederlands' }, { code: 'pl', label: 'Polski' }, { code: 'ro', label: 'Română' },
  { code: 'ar', label: 'العربية', dir: 'rtl' }, { code: 'zh-CN', label: '简体中文' }, { code: 'ja', label: '日本語' },
  { code: 'ru', label: 'Русский' },
] as const satisfies readonly { code: string; label: string; dir?: 'rtl' }[];

export type UiLang = (typeof UI_LANGUAGES)[number]['code'];
export const SOURCE_LANG: UiLang = 'fr';
const CODES = UI_LANGUAGES.map(language => language.code) as readonly string[];

export function isUiLang(code: unknown): code is UiLang { return typeof code === 'string' && CODES.includes(code); }
/** A stored or received code as a supported interface language (legacy "zh" included), else French. */
export function toUiLang(code: unknown): UiLang { const value = code === 'zh' ? 'zh-CN' : code; return isUiLang(value) ? value : SOURCE_LANG; }
export function isRtl(code: string) { return UI_LANGUAGES.some(language => language.code === code && 'dir' in language && language.dir === 'rtl'); }
export const languageLabel = (code: string) => UI_LANGUAGES.find(language => language.code === code)?.label ?? code;
/** Locale for dates and numbers: the interface language, with British English for "en". */
export const dateLocale = (code: string) => code === 'en' ? 'en-GB' : code;
/** Languages courses can be translated into (French is the source). Mirrors the studio's picker. */
export const COURSE_LANGUAGES = UI_LANGUAGES.map(({ code, label }) => ({ code, label }));
