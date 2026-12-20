import { configure } from '@testing-library/react';
import { completePlurals, i18next, i18nReady } from './i18n';
import enCommon from './locales/en/common.json';

// findBy*/waitFor default to 1 s, which is too tight when the suite runs on a busy machine
// (debounced saves, GSAP ticks, parallel workers). Same assertions, more patience.
configure({ asyncUtilTimeout: 5000 });

// Interface translations: French is bundled; English is registered up front so tests never wait on
// a dynamic import. The suite keeps French as its main language.
await i18nReady;
i18next.addResourceBundle('en', 'common', completePlurals('en', structuredClone(enCommon)), true, true);
