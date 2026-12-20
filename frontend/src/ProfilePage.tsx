import { useEffect, useRef, useState } from 'react';
import { Award, BarChart3, Check, CheckCheck, Gauge, KeyRound, Network, RotateCcw, Sparkles, Target, Trophy, UserRound } from 'lucide-react';
import type { Lang, User } from './types';
import { platform, platformRequest, post, type ProfileData } from './platform-api';
import { useLoader } from './hooks/useManagement';
import { useReveal } from './animations';
import {
  Badge, Button, Card, CardFooter, CardHeader, ChoiceCards, ErrorNotice, Field, Input, KpiCard, LoadingState, PageHeader, PasswordInput, PasswordStrength, Select, toast,
} from './components/ui';
import { AchievementBadge, RoleBadge, UserAvatar, courseTheme } from './components/shared';
import './profile.css';
import { t } from './i18n';
import { COURSE_LANGUAGES, UI_LANGUAGES, languageLabel } from './languages';
import { useContentLang } from './contentLanguage';

type Frequency = 'all' | 'urgent_only' | 'none';
const MIN_PASSWORD = 12, MAX_PASSWORD_BYTES = 72;

/** "Mon profil": identity, personal KPIs, achievements, personal details and security.
 * Same API calls as before (PATCH /profile, POST /profile/password). */
/** `focus="preferences"` (route #/profile/preferences, from the user menu) scrolls to the preferences card. */
export function ProfilePage({ lang, onSessionExpired, onUserUpdate, focus }: { lang: Lang; onSessionExpired: () => void; onUserUpdate: (user: User) => void; focus?: 'preferences' }) {
  const profile = useLoader<ProfileData>(signal => platform.profile(signal), 'profile', onSessionExpired);
  const loaded = !!profile.data;
  useEffect(() => {
    if (focus !== 'preferences' || !loaded) return;
    const card = document.getElementById('profile-details')?.closest('section, article, div');
    card?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    card?.querySelector<HTMLElement>('select')?.focus({ preventScroll: true });
  }, [focus, loaded]);
  const contentLang = useContentLang();
  const courses = useLoader(signal => platform.courses(contentLang, signal), 'courses:' + contentLang, onSessionExpired);
  const page = useReveal<HTMLDivElement>([profile.data]);

  if (profile.loading && !profile.data) return <div className="ds-page"><LoadingState label={t(lang, 'profile.loading')} /></div>;
  if (profile.error != null || !profile.data) return <div className="ds-page"><ErrorNotice error={profile.error} lang={lang}><Button size="sm" onClick={profile.reload}>{t(lang, 'profile.retry')}</Button></ErrorNotice></div>;

  const { user, stats } = profile.data, simulationBadges = profile.data.simulation_badges ?? [];
  const list = (courses.data?.courses || []).filter(c => (c.kind ?? 'course') === 'course');
  const overall = list.length ? Math.round(list.reduce((sum, c) => sum + c.completion_pct, 0) / list.length) : 0;
  const average = stats.average_score == null ? null : Math.round(stats.average_score);
  const unlocked = [stats.completed_count >= 1, (average ?? 0) >= 80, stats.completed_count >= 3].filter(Boolean).length;

  return <div className="ds-page profile-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'profile.yourAccount')} title={user.name}
      media={<UserAvatar name={user.name} seed={user.id} size="xl" />}
      meta={<>
        <span className="profile-email">{user.email}</span>
        <RoleBadge role={user.role} lang={lang} />
        <Badge variant="chip">{languageLabel(user.lang)}</Badge>
        {user.team_name && <Badge variant="chip" icon={Network}>{user.team_name}</Badge>}
      </>}
      description={t(lang, 'profile.yourDetailsPreferencesAndAccountSecurity')} />

    <section className="ui-kpi-grid" aria-label={t(lang, 'profile.myIndicators')}>
      <KpiCard title={t(lang, 'profile.completedCourses')} icon={CheckCheck} tone="success" value={stats.completed_count}
        meta={t(lang, 'profile.outOfAssignedCourses', { assignedcount: stats.assigned_count })}
        progress={{ value: stats.assigned_count ? Math.min(100, stats.completed_count / stats.assigned_count * 100) : 0, tone: 'success', label: t(lang, 'profile.completedCourses') }} />
      <KpiCard title={t(lang, 'profile.averageScore')} icon={BarChart3} value={average} suffix="%"
        meta={average == null ? t(lang, 'profile.noAssessmentYet') : t(lang, 'profile.acrossYourGradedAssessments')}
        progress={average == null ? undefined : { value: average, tone: 'primary', label: t(lang, 'profile.averageScore') }} />
      <KpiCard title={t(lang, 'profile.certificates')} icon={Award} tone="success" value={stats.certificates_count}
        meta={stats.certificates_count ? t(lang, 'profile.inMyResults') : t(lang, 'profile.completeACourseToEarnOne')} />
      <KpiCard loading={courses.loading && !courses.data} title={t(lang, 'profile.overallProgress')} icon={Gauge} value={overall} suffix="%"
        meta={t(lang, 'profile.averageAcrossYourCourses')}
        progress={{ value: overall, tone: overall >= 100 ? 'success' : 'primary', label: t(lang, 'profile.overallProgress') }} />
    </section>

    <section aria-labelledby="profile-badges" data-reveal>
      <div className="profile-section-head"><h2 id="profile-badges" className="ui-section-title">{t(lang, 'profile.myBadges')}</h2>
        <span className="ui-muted">{t(lang, 'profile.of3Unlocked', { unlocked })}</span></div>
      <div className="ui-achievement-grid">
        <AchievementBadge lang={lang} icon={Sparkles} tone="primary" title={t(lang, 'profile.firstCourse')} goal={t(lang, 'profile.completeAFirstCourse')} current={stats.completed_count} target={1} />
        <AchievementBadge lang={lang} icon={Target} tone="cyan" title={t(lang, 'profile.strongHabits')} goal={t(lang, 'profile.reachAn80AverageScore')} current={average ?? 0} target={80} unit="%" />
        <AchievementBadge lang={lang} icon={Trophy} tone="success" title={t(lang, 'profile.keepLearning')} goal={t(lang, 'profile.completeThreeCourses')} current={stats.completed_count} target={3} />
      </div>
    </section>

    {simulationBadges.length > 0 && <section aria-labelledby="profile-sim-badges" data-reveal>
      <div className="profile-section-head"><h2 id="profile-sim-badges" className="ui-section-title">{t(lang, 'profile.simulationBadges')}</h2>
        <span className="ui-muted">{t(lang, 'profile.badgesEarned', { earned: simulationBadges.filter(badge => badge.earned).length, total: simulationBadges.length })}</span></div>
      <div className="ui-achievement-grid">{simulationBadges.map(badge => <AchievementBadge key={badge.course_id} lang={lang} icon={courseTheme(badge.category).icon}
        tone={courseTheme(badge.category).tone} title={badge.title} goal={t(lang, 'profile.passTheSimulation')} current={badge.completion_pct} target={100} unit="%" />)}</div>
    </section>}

    <div className="profile-columns">
      <DetailsCard lang={lang} user={user} onSaved={updated => { onUserUpdate(updated); profile.reload(); }} />
      <SecurityCard lang={lang} onChanged={onSessionExpired} />
    </div>
  </div>;
}

function DetailsCard({ lang, user, onSaved }: { lang: Lang; user: ProfileData['user']; onSaved: (user: User) => void }) {
  // The app language is the saved one (the topbar switch persists it), so it is the baseline here.
  const initial = { name: user.name, lang, courseLang: user.course_lang ?? '', frequency: user.email_notification_frequency as Frequency };
  const [draft, setDraft] = useState(initial), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null);
  // Follow a language change made from the topbar without losing what is being typed elsewhere.
  useEffect(() => { setDraft(current => ({ ...current, lang })); }, [lang]);
  // After a save (or reload), take the stored values — only when they actually change, never on mount,
  // so typing right after the card appears is not overwritten by a late effect.
  const stored = useRef({ name: user.name, frequency: user.email_notification_frequency });
  useEffect(() => {
    if (stored.current.name === user.name && stored.current.frequency === user.email_notification_frequency) return;
    stored.current = { name: user.name, frequency: user.email_notification_frequency };
    setDraft(current => ({ ...current, name: user.name, frequency: user.email_notification_frequency as Frequency }));
  }, [user.name, user.email_notification_frequency]);
  const dirty = draft.name.trim() !== initial.name || draft.lang !== initial.lang || draft.courseLang !== initial.courseLang || draft.frequency !== initial.frequency;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft.name.trim() || !dirty) return;
    setBusy(true); setError(null);
    try {
      const { user: updated } = await platformRequest<{ user: User }>('/profile', { method: 'PATCH', body: JSON.stringify({ name: draft.name.trim(), ui_lang: draft.lang, course_lang: draft.courseLang || null, email_notification_frequency: draft.frequency }) });
      onSaved(updated);
      toast.success(t(draft.lang, 'profile.profileUpdated'), t(draft.lang, 'profile.yourChangesHaveBeenSaved'));
    } catch (e) { setError(e); } finally { setBusy(false); }
  }

  return <Card as="section" aria-labelledby="profile-details" className="profile-card">
    <CardHeader id="profile-details" icon={UserRound} title={t(lang, 'profile.personalDetails')} description={t(lang, 'profile.manageYourDetailsAndPreferences')} />
    <form className="ui-form profile-form" onSubmit={save} noValidate>
      {error != null && <ErrorNotice error={error} lang={lang} detail />}
      <div className="ui-cols-2">
        <Field label={t(lang, 'profile.fullName')} error={!draft.name.trim() ? t(lang, 'profile.nameIsRequired') : undefined}>
          <Input required maxLength={150} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} autoComplete="name" /></Field>
        <Field label={t(lang, 'profile.language')} hint={t(lang, 'profile.interfaceLanguageHint')}>
          <Select value={draft.lang} onChange={e => setDraft({ ...draft, lang: e.target.value as Lang })} options={UI_LANGUAGES.map(l => ({ value: l.code, label: l.label }))} /></Field>
        <Field label={t(lang, 'profile.courseLanguage')} hint={t(lang, 'profile.courseLanguageHint')}>
          <Select value={draft.courseLang} onChange={e => setDraft({ ...draft, courseLang: e.target.value })}
            options={[{ value: '', label: t(lang, 'profile.sameAsInterface') }, ...COURSE_LANGUAGES.map(l => ({ value: l.code, label: l.label }))]} /></Field>
      </div>
      <Field label={t(lang, 'profile.emailAddress')} hint={t(lang, 'profile.managedByYourOrganization')}>
        <Input type="email" value={user.email} readOnly /></Field>
      <div className="profile-team">
        <span className="profile-team-icon" aria-hidden="true"><Network size={18} /></span>
        <div><span>{t(lang, 'profile.team')}</span><strong>{user.team_name ?? t(lang, 'profile.notAssigned')}</strong></div>
        <small>{t(lang, 'profile.setByYourAdministrator')}</small>
      </div>
      <div className="ui-field">
        <span className="ui-label">{t(lang, 'profile.emailNotifications')}</span>
        <ChoiceCards name="email_notification_frequency" columns={1} label={t(lang, 'profile.emailNotifications')} value={draft.frequency} onChange={frequency => setDraft({ ...draft, frequency })} options={[
          { value: 'all', title: t(lang, 'profile.all'), description: t(lang, 'profile.n7Day1DayAndOverdue') },
          { value: 'urgent_only', title: t(lang, 'profile.essentialOnly'), description: t(lang, 'profile.dayBeforeAndOverdueReminders') },
          { value: 'none', title: t(lang, 'profile.off'), description: t(lang, 'profile.noEmailReminders') },
        ]} />
      </div>
      <CardFooter status={dirty ? t(lang, 'profile.unsavedChanges') : t(lang, 'profile.everythingIsSaved')}>
        <Button icon={RotateCcw} disabled={!dirty || busy} onClick={() => { setDraft(initial); setError(null); }}>{t(lang, 'profile.discard')}</Button>
        <Button type="submit" variant="primary" icon={Check} loading={busy} disabled={!dirty || !draft.name.trim()}>{t(lang, 'profile.save')}</Button>
      </CardFooter>
    </form>
  </Card>;
}

function SecurityCard({ lang, onChanged }: { lang: Lang; onChanged: () => void }) {
  const [current, setCurrent] = useState(''), [next, setNext] = useState(''), [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null);
  const longEnough = next.length >= MIN_PASSWORD, notTooLong = new TextEncoder().encode(next).length <= MAX_PASSWORD_BYTES;
  const matches = !!confirm && next === confirm, different = !!next && next !== current;
  const valid = !!current && longEnough && notTooLong && matches;
  const labels = { show: t(lang, 'profile.showPassword'), hide: t(lang, 'profile.hidePassword') };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return;
    setBusy(true); setError(null);
    try {
      await post('/profile/password', { current_password: current, new_password: next });
      toast.success(t(lang, 'profile.passwordChanged'), t(lang, 'profile.signInAgainWithYourNew'));
      onChanged();  // the server revoked every session: back to the sign-in screen
    } catch (e) { setError(e); setBusy(false); }
  }

  return <Card as="section" aria-labelledby="profile-security" className="profile-card">
    <CardHeader id="profile-security" icon={KeyRound} title={t(lang, 'profile.security')} description={t(lang, 'profile.changeYourPasswordYouWillThen')} />
    <form className="ui-form profile-form" onSubmit={submit} noValidate>
      {error != null && <ErrorNotice error={error} lang={lang} detail />}
      <Field label={t(lang, 'profile.currentPassword')}>
        <PasswordInput required autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} showLabel={labels.show} hideLabel={labels.hide} /></Field>
      <Field label={t(lang, 'profile.newPassword')}>
        <PasswordInput required autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} showLabel={labels.show} hideLabel={labels.hide} /></Field>
      <Field label={t(lang, 'profile.confirmPassword')} error={confirm && !matches ? t(lang, 'profile.passwordsDoNotMatch') : undefined}>
        <PasswordInput required autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} showLabel={labels.show} hideLabel={labels.hide} /></Field>
      <PasswordStrength value={next} labels={[t(lang, 'profile.weak'), t(lang, 'profile.fair'), t(lang, 'profile.good'), t(lang, 'profile.strong')]} rules={[
        { label: t(lang, 'profile.atLeastCharacters', { MINPASSWORD: MIN_PASSWORD }), met: longEnough },
        ...(notTooLong ? [] : [{ label: t(lang, 'profile.tooLong72BytesMaximum'), met: false }]),
        { label: t(lang, 'profile.confirmationMatches'), met: matches },
        { label: t(lang, 'profile.differentFromTheCurrentOneRecommended'), met: different, optional: true },
      ]} />
      <CardFooter>
        <Button type="submit" icon={KeyRound} loading={busy} disabled={!valid}>{t(lang, 'profile.changePassword')}</Button>
      </CardFooter>
    </form>
  </Card>;
}
