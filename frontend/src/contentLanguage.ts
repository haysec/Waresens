import { createContext, useContext } from 'react';

/** Language of course content (modules, course titles, certificates): the user's course_lang, or
 *  their interface language when they did not choose one. The API still falls back field by field to
 *  the organization default and then French. Distinct from the interface language (`lang`). */
export const ContentLanguageContext = createContext<string>('fr');
export const useContentLang = () => useContext(ContentLanguageContext);
