import { ChevronDown, Languages, Moon, Sun } from 'lucide-react';
import type { Appearance, Lang } from '../../types';
import { t } from '../../i18n';
import { IconButton, Menu } from '../ui';
import { UI_LANGUAGES, languageLabel } from '../../languages';

/** Interface language picker (every language of languages.ts), used by the topbar and the sign-in /
 *  reset headers. The trigger shows the current code; items show each language in its own name. */
export function LanguageSwitcher({ lang, onChange, disabled = false }: { lang: Lang; onChange: (lang: Lang) => void; disabled?: boolean }) {
  return <div className="language-switch">
    <Menu label={t(lang, 'interfaceLanguage', { language: languageLabel(lang) })} disabled={disabled} triggerClassName="language-trigger"
      trigger={<><Languages size={16} aria-hidden="true" /><span>{lang === 'zh-CN' ? '中文' : lang.toUpperCase()}</span><ChevronDown size={14} aria-hidden="true" /></>}
      items={UI_LANGUAGES.map(language => ({ label: language.label, lang: language.code, checked: language.code === lang, onSelect: () => { if (language.code !== lang) onChange(language.code); } }))} />
  </div>;
}

/** Light / dark theme toggle. */
export function ThemeToggle({ appearance, lang, onChange, disabled = false }: { appearance: Appearance; lang: Lang; onChange: (appearance: Appearance) => void; disabled?: boolean }) {
  const label = t(lang, appearance === 'light' ? 'switchToDarkTheme' : 'switchToLightTheme');
  return <IconButton icon={appearance === 'light' ? Moon : Sun} label={label} title={label} className="appearance-switch" disabled={disabled}
    onClick={() => onChange(appearance === 'light' ? 'dark' : 'light')} />;
}
