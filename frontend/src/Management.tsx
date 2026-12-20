import { ShieldCheck } from 'lucide-react';
import type { Lang, User } from './types';
import { CourseEditor } from './CourseEditor';
import { AdminOverview } from './AdminOverview';
import { UsersPage } from './UsersPage';
import { TeamsPage } from './TeamsPage';
import { LogsPage } from './LogsPage';
import { SettingsPage } from './SettingsPage';
import { AssignmentsPage } from './AssignmentsPage';
import { ManagerDashboard, ManagerMembers } from './ManagerPages';
import { Card as UiCard, EmptyState, PageHeader } from './components/ui';
import { GlobalLogsPage, GlobalOutboxPage, IntegrationsCard, OperatorsPage, OrganizationsPage, QuestionBankPage, StudioPage, SuperadminOverview } from './superadmin';
import { StudioContext, studioScope } from './studio/context';
import { CapsulesPage } from './capsules/CapsulesPage';
import { PhishingPage } from './phishing/PhishingPage';
import './management.css';
import { t } from './i18n';

/** Routes the admin, manager and superadmin sections to their pages. */
export function Management({section,lang,user,onSessionExpired}:{section:string;lang:Lang;user:User;onSessionExpired:()=>void}){
  const parts=section.replace(/^#?\//,'').split('/').filter(Boolean);const manager=parts[0]==='manager';const superadmin=parts[0]==='superadmin';const current=parts[1]||(superadmin?'organizations':'dashboard');const props={lang,onSessionExpired};
  if(superadmin?user.role!=='superadmin':manager&&!['manager','admin'].includes(user.role)||!manager&&user.role!=='admin')return <div className="ds-page"><UiCard padding="none"><EmptyState icon={ShieldCheck} title={t(lang, 'management.restrictedAccess')} description={t(lang, 'management.yourAccountDoesNotHaveAccess')}/></UiCard></div>;
  return <div className="management">
    {superadmin?(current==='dashboard'?<SuperadminOverview {...props}/>:current==='logs'?<GlobalLogsPage {...props}/>:current==='outbox'?<GlobalOutboxPage {...props}/>:current==='superadmins'?<OperatorsPage {...props} user={user}/>:current==='courses'&&Number(parts[2])>0?<CourseEditor key={Number(parts[2])} courseId={Number(parts[2])} {...props} onBack={()=>{location.hash='#/superadmin/courses';}}/>:current==='courses'?<StudioPage {...props}/>:current==='questions'?<QuestionBankPage {...props}/>:current==='settings'?<SuperadminSettings {...props}/>:current==='capsules'?<CapsulesPage {...props} role="superadmin"/>:current==='phishing'?<PhishingPage {...props} role="superadmin"/>:<OrganizationsPage {...props}/>)
    :manager?current==='members'?<ManagerMembers key={parts[2]||'all'} teamId={Number(parts[2])||undefined} {...props}/>:<ManagerDashboard {...props}/>:current==='users'?<UsersPage {...props}/>:current==='teams'?<TeamsPage {...props}/>:current==='assignments'?<AssignmentsPage {...props}/>:current==='studio'&&Number(parts[2])>0?<StudioContext.Provider value={studioScope('admin')}><CourseEditor key={Number(parts[2])} courseId={Number(parts[2])} {...props} onBack={()=>{location.hash='#/admin/studio';}}/></StudioContext.Provider>:current==='studio'?<StudioPage {...props} role="admin"/>:current==='capsules'?<CapsulesPage {...props} role="admin"/>:current==='phishing'?<PhishingPage {...props} role="admin"/>:current==='logs'?<LogsPage {...props}/>:current==='settings'?<SettingsPage {...props}/>:<AdminOverview {...props}/>}
  </div>;
}

/** The SUPERADMIN's own settings: today, the AI connection used for the shared catalogue. */
function SuperadminSettings({lang,onSessionExpired}:{lang:Lang;onSessionExpired:()=>void}){
  return <div className="ds-page">
    <PageHeader eyebrow={t(lang,'eyebrow.platformSettings')} title={t(lang,'settings.settings')} description={t(lang,'superadmin.platformSettingsDescription')}/>
    <IntegrationsCard lang={lang} onSessionExpired={onSessionExpired}/>
  </div>;
}
