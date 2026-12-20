import { createContext, useContext } from 'react';

/** Who is authoring: the SUPERADMIN edits the shared catalog, an Organization ADMIN its own courses.
 *  Both use the same /studio API (the server scopes it); only navigation and a few options differ. */
export type StudioRole = 'superadmin' | 'admin';
export interface StudioScope { role: StudioRole; base: string }

export const studioScope = (role: StudioRole): StudioScope =>
  ({ role, base: role === 'admin' ? '#/admin/studio' : '#/superadmin/courses' });

export const StudioContext = createContext<StudioScope>(studioScope('superadmin'));
export const useStudio = () => useContext(StudioContext);
