# Waresens UI library

Check this list before building or redesigning a page. Reuse a component, or extend it with props. Create a new one only when the need is genuinely different.

## Tokens: `src/design/tokens.css`

All colors, radii, shadows, spacing, control heights and motion durations are defined here, in light and dark mode.

- Use `var(--color-primary)`, `var(--radius-xl)`, `var(--shadow-xs)` and the other tokens.
- Never hard-code a hex value in a component or page stylesheet.
- Filled buttons use `--color-primary-solid`. It stays the same blue in dark mode, so white text keeps its contrast.
- The legacy variables in `styles.css` (`--blue`, `--red`, `--panel`…) are only for pages that are not migrated yet.

## UI components: `components/ui`

Import them from `./components/ui`.

| Component | Use it for |
|---|---|
| `Button`, `ButtonLink`, `IconButton` | Every button. `variant`: primary / secondary / ghost / danger. `size`: sm / md / lg. Props: `icon`, `loading`. |
| `Badge`, `StatusBadge` | Labels and statuses. `tone` picks the color, `dot` adds a status dot, `variant="chip"` gives a chip, `dashed` marks an indirect relation. |
| `IconTile` | The tinted icon square used in KPI cards, signals, modals, empty states and CTAs. |
| `Card`, `CardHeader`, `CardFooter` | Surfaces and section cards. `interactive` adds a hover lift; `tone="primary"` gives the blue CTA surface. `CardHeader` takes an `icon` and `actions`. `CardFooter` is the save bar (status on the left, buttons on the right). |
| `PageHeader` | Eyebrow, h1, description and actions at the top of a page. `aside` adds a decorative illustration, hidden below 1180px. `media` (avatar) and `meta` (badges under the title) build an identity header. |
| `KpiCard` | Every key figure. `value`, `suffix`, `icon` and `tone` set the figure. `trend` with `trendGood` shows a variation. `progress` or `sparkline` adds a bar or a curve. `loading` shows a placeholder. |
| `ProgressBar` | Progress bars. Without `tone` it keeps the learner look. `tone`, `size="md"` and `animate` opt in to the new style. `value={null}` means "no data". |
| `Signal`, `TextLink` | Alerts and recommendations. `variant="card"` is a standalone card, `variant="row"` a list row. |
| `EmptyState` | Empty, no-result and all-clear states. |
| `LoadingState`, `Spinner`, `ErrorNotice` | Loading and errors. `ErrorNotice detail` also shows the server's validation message. |
| `FilterBar`, `FilterGroup`, `SearchInput`, `Segmented` | Search and filter toolbars, and sort toggles. `actions` (for example a reset button) sits next to the count. `FilterGroup` keeps a date range together. |
| `DataTable` + `Column` | Tables. Below 1100px, rows become cards; each column's `mobile` option places its cell. `loading` shows skeleton rows, `onRowClick` makes rows clickable. |
| `ImageUploadField` | Image settings such as logos: preview on a light or dark background, upload or replace, remove, optional URL. |
| `PasswordStrength` (+ `passwordStrength()`) | A live strength meter and rules checklist for any new-password form (profile, reset, account creation). It never uses red. |
| `Pagination` | "1–25 sur 438", page buttons and a page-size select. |
| `Disclosure`, `Skeleton` | Collapsible section (native `<details>`) and loading placeholder. `.ui-code` shows monospace technical data. |
| `Menu` | "•••" action menus. `trigger` (with `triggerClassName`) replaces the icon with custom content, `header` adds a block above the items. |
| `Tabs` (+ `tabPanelProps`) | Page-level tabs (`role="tablist"`, arrow keys, Home/End) with an optional icon and count; render the active panel with `tabPanelProps(idBase, value)`. |
| `Breadcrumb` (+ `Crumb`) | Navigation trail: every level before the last is a link, the last is the current page (`aria-current`). `icon` decorates the first level. |
| `Modal` | Every dialog. `placement="side"` turns it into a right-hand drawer. It has a sticky footer, `busy` locks it, and it focuses the first field on open. |
| `Field`, `FormSection`, `Input`, `Select`, `TextArea`, `PasswordInput`, `Switch`, `ChoiceCards`, `CheckCard`, `Checkbox` | Forms. `CheckCard` takes an optional `description`. `FormSection` is a named region, so tests can target it with `getByRole('region', {name})`. `Field` links its label to the control (`htmlFor`/`id`) and its hint via `aria-describedby`, so `getByLabelText('Nom')` matches the label alone. `Input size="sm"` is used for toolbar dates. Controls carry the `ui-control` class, which the legacy `.management` input styles exclude. |
| `toast`, `Toaster`, `useToast`, `useErrorToast` | **The only feedback system.** Call `toast.success / error / warning / info(title, detail?)` from anywhere; `<Toaster/>` is mounted once in `App`. Toasts appear top-right under the topbar and above open modals, close after about 4.5 s (errors 7 s) or on demand, and pause on hover. `useErrorToast(error, lang)` turns an action failure into an error toast. Form validation errors stay inline (`ErrorNotice`), next to their form. Never add another success banner. |
| `Stat` | A compact label and value for dense cards; group several in `.ui-stats`. |

Layout helpers in `ui.css`: `.ds-page` (page container), `.ui-card-grid`, `.ui-course-grid` (3 / 2 / 1 columns), `.ui-kpi-grid`, `.ui-grid-12`, `.ui-signal-grid`, `.ui-cols-2` / `.ui-cols-3`, `.ui-section-title`, `.ui-inset`, `.ui-details`, `.ui-chips`, `.ui-identity`, `.ui-muted`, `.ui-callout`.

## Domain components: `components/shared`

- `LevelBadge` (alias `CourseLevelBadge`) for training levels: Essentiel, Renforcé, Avancé.
- `RoleBadge`, `AccountStatusBadge`, `TeamBadge` (with `supervised`), `UserAvatar` (sizes sm / md / lg / xl).
- `CourseCard` (+ `CourseCardData`): every course listing, for every role. `mode="admin"` (Studio) shows the catalog status, an "Ouvrir l’éditeur" CTA and a ••• menu from `actions`, without progress. It shows the theme accent, state (À découvrir / En cours / Terminé, Obligatoire, Échéance proche / En retard), modules, level, progress and CTA.
- `AchievementBadge`: a gamified badge (icon, goal, "x / target" progress, locked or unlocked with a pop animation). Lay several out in `.ui-achievement-grid`.
- `NotificationRow`: a compact notification (type icon and tone, title, detail, deadline line, relative date, unread dot and background, "Consulter →", optional ••• menu). Use it inside `ul.ui-notification-list`.
- `CertificateCard`: an earned certificate, with completion date, optional score, "View" and "Download". Lay several out in `.ui-certificate-grid`.
- `LearnerHero`: the learner home banner (greeting, two-line title with a brand-gradient accent, illustration).
- `ShieldIllustration`: the blue/cyan shield brand illustration, used by the sign-in page and the learner home.
- `courseTheme(category)`: icon and accent tone per course category. It never uses red.
- `LearningProgressCard` and `ModuleStepItem` (`state` done / current / upcoming, `kind` content / question / email / result): the module reader sidebar for every course. Lay steps out in `ol.ui-steps`; `.ui-info-note` is the light info line under them.
- `UserMenu`: the account menu (avatar, name, chevron) with Mon profil, Préférences and Déconnexion.
- `LanguageSwitcher` (FR | EN) and `ThemeToggle` (light / dark): the global topbar and the sign-in / reset headers.
- `PeopleList`: avatars and names, with an empty state and an action (for example "Aucun manager · + Ajouter").
- Labels: `levelName`, `roleName`, `LEVELS`, `ROLES`.
- `shared/audit.ts`: the activity-log catalogue (`auditAction`, `auditSummary`, `fieldName`, `targetTypeName`) and `parseServerDate`. The API stores naive UTC timestamps, so always parse them with this helper.

## Animations: `src/animations.ts`

- `useReveal(deps)` reveals `[data-reveal]` elements with a stagger.
- `useStaggerReveal(deps)` does the same for direct children.
- `useEnterAnimation(active, preset)` animates an element in. Presets: modal, popover, drop, rise.
- `useModalAnimation`, `useCountUp(value, suffix)` (it animates React's own text node, so render the value as a single string), `useProgressAnimation(value)`, `useCollapsePanel(open)`.

Presets for `useEnterAnimation`: modal, popover, drawer, drop, rise, toast. All of them respect `prefers-reduced-motion`. The card hover lift is CSS (`Card interactive`), not a GSAP hook.

## Data: `src/hooks/useManagement.ts`

- `useLoader(load, key, onSessionExpired)`: generic loader for any API function (learner or management). It reruns when `key` changes.
- `useResource(path, onSessionExpired)` returns `data`, `error`, `loading`, `reload` and `setData`.
- `useAction(onSessionExpired)` returns `busy`, `error`, `message` and `run()`; `run()` resolves to true on success.

## Shared pages (one component, several roles)

- `Topbar` (`src/Topbar.tsx`): the single global topbar for every role. `topbarCrumbs(route, role, …)` builds the breadcrumb (role space › section › detail).
- `AssignmentsPage`: Échéances et exceptions.
- Course studio editor (`CourseEditor.tsx` + `src/studio/`): `CourseOutline` (numbered modules, drag & drop, ••• menu), `ModuleEditor` + `ModuleDialog` (block cards, palette, save bar, side drawer), `TranslationWorkspace` with `TranslationToolbar` and `TranslationCard`. Block editors and previews live in `studio/blocks.tsx`.

- `LogsPage` (`scope="organization" | "platform"`): the Admin activity log and the SuperAdmin global log.
- `OutboxPanel` (`scope="organization" | "platform"`): the Settings delivery queue and the SuperAdmin global queue.

Roles differ only by data, permissions and available actions. Never build a separate design for a role.

## Already built on the library

- Admin overview (`AdminOverview.tsx`)
- Users (`UsersPage.tsx`)
- Teams (`TeamsPage.tsx`)
- Activity log (`LogsPage.tsx`)
- Settings (`SettingsPage.tsx`)
- Learner home / Mes formations (`LearnerHome.tsx`, rendered by `CourseLibrary`)
- Mes résultats (`ResultsPage.tsx`, exported as `HistoryPage` for the router)
- Mon profil (`ProfilePage.tsx`)
- Mes notifications (`NotificationsPage.tsx`)
- SuperAdmin space (`src/superadmin/`): overview, organizations, course studio, question bank, global log, global queue, operators. The course editor (`CourseEditor.tsx`) is not migrated yet.

The other management and learner pages still use the legacy `m-*` styles. Migrate them page by page, using only the components above.
