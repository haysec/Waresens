import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Management } from './Management';
import { CourseEditor } from './CourseEditor';
import { managementApi } from './management-api';
import { Toaster, toast } from './components/ui';
import type { User } from './types';

vi.mock('./management-api',()=>({managementApi:{get:vi.fn(),post:vi.fn(),patch:vi.fn(),put:vi.fn(),remove:vi.fn(),upload:vi.fn()},downloadText:vi.fn(),downloadReport:vi.fn()}));
const admin:User={id:1,name:'Admin',email:'admin@example.invalid',role:'admin',organization_id:1,lang:'fr',appearance:'light'};
const superadmin:User={id:9,name:'Superadmin',email:'superadmin@example.invalid',role:'superadmin',organization_id:null,lang:'fr',appearance:'light'};
let responses:Record<string,unknown>;
beforeEach(()=>{
  responses={'/admin/config':{config:{id:99,updated_at:'2026-01-01',company_name:'SensiApp',logo_url:null,default_lang:'fr',min_pass_score:80,session_duration:24}},'/admin/outbox':{messages:[],mail_enabled:false,mail_provider:null},'/admin/email-templates':{templates:[]},'/ai/status':{enabled:false},'/admin/courses':{courses:[]},'/studio/courses':{courses:[]},'/integrations':{integrations:[]}};
  vi.mocked(managementApi.get).mockImplementation(async path=>responses[path] as never);
  vi.mocked(managementApi.patch).mockResolvedValue({});
  vi.mocked(managementApi.put).mockResolvedValue({});
  vi.mocked(managementApi.post).mockResolvedValue({});
  vi.spyOn(window,'confirm').mockReturnValue(true);
  Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
  Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
});
afterEach(()=>{cleanup();toast.clear();vi.restoreAllMocks();});
const page=(section:string,user=admin)=>render(<><Management section={section} lang="fr" user={user} onSessionExpired={vi.fn()}/><Toaster/></>);

it('saves editable settings only and makes local invitation links available as plain text',async()=>{
  responses['/admin/outbox']={mail_enabled:false,mail_provider:null,messages:[{id:1,recipient:'new@example.invalid',subject:'Bienvenue',body:'Ouvrir http://localhost/learn/#/reset?token=demo',status:'queued'}]};
  page('admin/settings');
  await screen.findByDisplayValue('SensiApp');
  expect((screen.getByRole('button',{name:'Enregistrer la configuration'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Nom'),{target:{value:'Acme'}});
  fireEvent.click(screen.getByRole('button',{name:'Enregistrer la configuration'}));
  await waitFor(()=>expect(managementApi.patch).toHaveBeenCalledWith('/admin/config',{company_name:'Acme',logo_url:null,default_lang:'fr',min_pass_score:80,session_duration:24}));
  expect(await screen.findByText('Configuration enregistrée avec succès')).toBeTruthy();
  expect(screen.getByText(/Aucun fournisseur d’envoi configuré/)).toBeTruthy();
  expect((screen.getByRole('button',{name:'Envoyer la file'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('Voir le message'));
  expect(screen.getByText('Bienvenue')).toBeTruthy();
  expect(screen.getByText('Ouvrir http://localhost/learn/#/reset?token=demo')).toBeTruthy();
});

it('sets a team level and its managers without counting managers as members',async()=>{
  responses['/admin/teams']={teams:[{id:8,name:'Finance',level:1,manager_ids:[5],members_count:3,courses_count:4}]};
  responses['/admin/users']={users:[{id:5,name:'Sophie',email:'sophie@example.invalid',role:'manager',is_active:true,team_id:null,lang:'fr'}]};
  page('admin/teams');
  const card=await screen.findByRole('article',{name:'Finance'});
  expect(within(card).getByText('Essentiel')).toBeTruthy();
  expect(within(card).getByText('Collaborateurs').nextSibling?.textContent).toBe('3');
  expect(within(card).getByText('Cours attribués').nextSibling?.textContent).toBe('4');
  expect(within(card).getByText('Sophie')).toBeTruthy();
  fireEvent.click(within(card).getByRole('button',{name:'Actions pour Finance'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Modifier'}));
  const dialog=screen.getByRole('dialog');
  expect((within(within(dialog).getByRole('region',{name:'Supervision'})).getByRole('checkbox',{name:/Sophie/}) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(within(dialog).getByRole('radio',{name:/^Renforcé/}));
  fireEvent.click(within(dialog).getByRole('button',{name:'Enregistrer'}));
  await waitFor(()=>expect(managementApi.patch).toHaveBeenCalledWith('/admin/teams/8',{name:'Finance',level:2,manager_ids:[5]}));
  expect(managementApi.patch).toHaveBeenCalledTimes(1);
});

it('distinguishes absence of scored attempts from a measured zero score',async()=>{
  responses['/admin/dashboard']={completion_rate:0,average_score:null,overdue_count:0,users_count:2,teams:[{id:1,name:'Finance',level:2,members_count:2,courses_count:0,completion_rate:0,average_score:null}],weak_modules:[]};
  page('admin/dashboard');
  const label=await screen.findByText('Score moyen');
  expect(label.closest('article')?.querySelector('strong')?.textContent).toBe('—');
  const team=screen.getByText('Finance').closest('li') as HTMLElement;
  expect(within(team).getByText('—')).toBeTruthy();
  expect(within(team).queryByText('0%',{selector:'b'})?.parentElement?.textContent).not.toContain('Score');
  expect(screen.queryByRole('navigation',{name:'Navigation de gestion'})).toBeNull();
});

it('refuses an invitation template that loses its account access placeholder',async()=>{
  responses['/admin/email-templates']={templates:[{type:'invitation',subject_fr:'Invitation',subject_en:'Invitation',body_fr:'Bonjour {{login_url}}',body_en:'Hello {{login_url}}'}]};
  page('admin/settings');
  fireEvent.click(await screen.findByRole('button',{name:'Modifier Invitation'}));
  const dialog=screen.getByRole('dialog');
  const english=within(within(dialog).getByRole('region',{name:'English'}));
  fireEvent.change(english.getByLabelText(/^Message/),{target:{value:'Hello without a link'}});
  expect(english.getByText('Doit contenir {{login_url}}.')).toBeTruthy();
  const save=within(dialog).getByRole('button',{name:'Enregistrer le modèle'}) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  expect(managementApi.put).not.toHaveBeenCalled();
  fireEvent.change(english.getByLabelText(/^Message/),{target:{value:'Welcome {{login_url}}'}});
  fireEvent.click(save);
  await waitFor(()=>expect(managementApi.put).toHaveBeenCalledWith('/admin/email-templates/invitation',{subject_fr:'Invitation',subject_en:'Invitation',body_fr:'Bonjour {{login_url}}',body_en:'Welcome {{login_url}}'}));
});

it('requires review before importing and preserves attached classic quiz questions',async()=>{
  const courses=[{title:'Cours',modules:[{title:'Article',content_type:'article',article_fr:'Texte',article_en:'Text',questions:[{question_text:'Question',correct_answer:'0'}]}]}];
  page('superadmin/courses',superadmin);
  fireEvent.click(await screen.findByRole('button',{name:'IA / Import'}));
  const dialog=screen.getByRole('dialog');
  await within(dialog).findByText(/Aucune connexion IA/);
  expect((within(dialog).getByRole('button',{name:'Brouillon local'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(within(dialog).getByText('Importer un fichier ou coller le JSON généré'));
  fireEvent.change(within(dialog).getByLabelText('Document généré'),{target:{value:JSON.stringify({schema_version:2,courses})}});
  expect(within(dialog).queryByRole('button',{name:'Importer les brouillons relus'})).toBeNull();
  fireEvent.click(within(dialog).getByRole('button',{name:'Vérifier le contenu'}));
  fireEvent.click(within(dialog).getByRole('button',{name:'Importer les brouillons relus'}));
  await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/studio/courses/import',{courses}));
});

it('requires explicit conversion of a legacy export and keeps the existing module id on save',async()=>{
  const course={id:7,title:'Ancien cours',description:'',category:'phishing',level:1,status:'draft',requires_conversion:true,modules:[{id:19,course_id:7,title:'Export ancien',content_type:'html5_embed',content_url_fr:'/exports/old/index.html'}]};
  responses['/studio/courses/7']={course};
  vi.mocked(managementApi.patch).mockImplementation(async(_path,data)=>({module:{id:19,course_id:7,...data as object}}) as never);
  render(<CourseEditor courseId={7} lang="fr" onSessionExpired={vi.fn()} onBack={vi.fn()}/>);
  fireEvent.click(await screen.findByText('Export ancien'));
  expect((screen.getByRole('button',{name:'Enregistrer le module'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Recréer en blocs natifs'}));
  expect(window.confirm).toHaveBeenCalled();
  expect(managementApi.patch).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Titre'),{target:{value:'Vérifier'}});
  fireEvent.change(screen.getByLabelText('Contenu'),{target:{value:'Vérifiez par un canal indépendant.'}});
  fireEvent.click(screen.getByRole('button',{name:'Enregistrer le module'}));
  await waitFor(()=>expect(managementApi.patch).toHaveBeenCalledWith('/studio/modules/19',expect.objectContaining({content_type:'learning_blocks',title:'Export ancien',content:expect.objectContaining({blocks:[expect.objectContaining({kind:'text',body:'Vérifiez par un canal indépendant.'})]})})));
});


it('creates a manager and saves supervised teams through the existing team API',async()=>{
  responses['/admin/users']={users:[]};
  responses['/admin/teams']={teams:[{id:8,name:'Finance',level:1,manager_ids:[5]},{id:9,name:'RH',level:2,manager_ids:[]}]};
  vi.mocked(managementApi.post).mockResolvedValue({user:{id:12,name:'Nora',email:'nora@example.invalid',role:'manager',team_id:9,is_active:true,lang:'fr'}});
  page('admin/users');
  expect(await screen.findByText('Aucun utilisateur')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button',{name:'Créer un compte'})[0]);
  const dialog=screen.getByRole('dialog');
  const submit=within(dialog).getByRole('button',{name:'Créer le compte'}) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.change(within(dialog).getByLabelText('Nom complet'),{target:{value:'Nora'}});
  fireEvent.change(within(dialog).getByLabelText('Email professionnel'),{target:{value:'nora@example.invalid'}});
  expect(within(dialog).queryByText('Équipes supervisées')).toBeNull();
  fireEvent.click(within(dialog).getByRole('radio',{name:/^Manager/}));
  fireEvent.change(within(dialog).getByLabelText(/Équipe d’appartenance/),{target:{value:'9'}});
  fireEvent.click(within(dialog).getByRole('checkbox',{name:/Finance/}));
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/admin/users',{name:'Nora',email:'nora@example.invalid',role:'manager',team_id:9,is_active:true}));
  await waitFor(()=>expect(managementApi.patch).toHaveBeenCalledWith('/admin/teams/8',{name:'Finance',level:1,manager_ids:[5,12]}));
  expect(managementApi.patch).toHaveBeenCalledTimes(1);
  expect(await screen.findByText('Compte créé avec succès')).toBeTruthy();
  expect(screen.getByText('Invitation envoyée à nora@example.invalid')).toBeTruthy();
});

it('filters users and explains an empty search result',async()=>{
  responses['/admin/users']={users:[{id:5,name:'Sophie Martin',email:'sophie@example.invalid',role:'manager',is_active:true,team_id:8,lang:'fr'},{id:6,name:'Léo',email:'leo@example.invalid',role:'user',is_active:false,team_id:null,lang:'en'}]};
  responses['/admin/teams']={teams:[{id:8,name:'Finance',level:1,manager_ids:[]}]};
  page('admin/users');
  expect(await screen.findByText('Sophie Martin')).toBeTruthy();
  expect(screen.getByText('2 utilisateurs')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Filtrer par rôle'),{target:{value:'user'}});
  expect(screen.queryByText('Sophie Martin')).toBeNull();
  expect(screen.getByText('Désactivé')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Rechercher un utilisateur'),{target:{value:'zzz'}});
  expect(screen.getByText('Aucun résultat')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Réinitialiser les filtres'}));
  expect(screen.getByText('Sophie Martin')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Actions pour Sophie Martin'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Désactiver'}));
  await waitFor(()=>expect(managementApi.patch).toHaveBeenCalledWith('/admin/users/5',{is_active:false}));
});

it('creates a team with its members through the existing team and user APIs',async()=>{
  responses['/admin/teams']={teams:[{id:8,name:'Finance',level:1,manager_ids:[],members_count:0,courses_count:4}]};
  responses['/admin/users']={users:[{id:6,name:'Léo',email:'leo@example.invalid',role:'user',is_active:true,team_id:null,lang:'fr'}]};
  vi.mocked(managementApi.post).mockResolvedValue({team:{id:11,name:'Dev',level:3,manager_ids:[]}});
  page('admin/teams');
  const card=await screen.findByRole('article',{name:'Finance'});
  expect(within(card).getByText('Aucun manager')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Créer une équipe'}));
  const dialog=screen.getByRole('dialog');
  const submit=within(dialog).getByRole('button',{name:'Créer l’équipe'}) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.change(within(dialog).getByLabelText('Nom de l’équipe'),{target:{value:'Dev'}});
  fireEvent.click(within(dialog).getByRole('radio',{name:/^Avancé/}));
  fireEvent.click(within(dialog).getByRole('checkbox',{name:/Léo/}));
  fireEvent.click(submit);
  await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/admin/teams',{name:'Dev',level:3,manager_ids:[]}));
  await waitFor(()=>expect(managementApi.patch).toHaveBeenCalledWith('/admin/users/6',{team_id:11}));
  expect(await screen.findByText('Équipe créée')).toBeTruthy();
});

it('turns technical log entries into readable events with details on demand',async()=>{
  responses['/admin/users']={users:[{id:1,name:'Yassine NG',email:'yassine@example.invalid',role:'admin',is_active:true,team_id:null,lang:'fr'},{id:16,name:'Abdelhakim H',email:'ah@example.invalid',role:'user',is_active:true,team_id:7,lang:'fr'}]};
  responses['/admin/teams']={teams:[{id:7,name:'Offensive Security',level:3,manager_ids:[]}]};
  responses['/admin/assignments']={assignments:[]};
  responses['/admin/logs']={logs:[
    {id:3,user_id:1,action:'admin.user.update',target_type:'user',target_id:16,details:{fields:['role']},created_at:'2026-09-29T19:25:00'},
    {id:2,user_id:1,action:'admin.team.update',target_type:'team',target_id:7,details:null,created_at:'2026-09-29T19:20:00'},
    {id:1,user_id:null,action:'admin.profile.create',target_type:'profile',target_id:2,details:null,created_at:'2026-09-28T08:00:00'},
  ]};
  page('admin/logs');
  expect(await screen.findByText('Rôle de Abdelhakim H modifié')).toBeTruthy();
  expect(screen.getByText('Équipe “Offensive Security” modifiée')).toBeTruthy();
  expect(screen.getAllByText('Modification d’utilisateur').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Création · Profil de formation').length).toBeGreaterThan(0);
  expect(screen.getByText('Système')).toBeTruthy();
  expect(screen.queryByText('admin.team.update')).toBeNull();
  expect(screen.queryByText(/fields/)).toBeNull();
  expect(screen.getByText('1–3 sur 3 événements')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Filtrer par cible'),{target:{value:'team'}});
  expect(screen.queryByText('Rôle de Abdelhakim H modifié')).toBeNull();
  fireEvent.change(screen.getByLabelText('Filtrer par cible'),{target:{value:'all'}});
  fireEvent.click(screen.getByRole('button',{name:'Voir les détails : Rôle de Abdelhakim H modifié'}));
  const drawer=screen.getByRole('dialog');
  expect(within(drawer).getByText('Champs modifiés')).toBeTruthy();
  expect(within(drawer).getByText('Rôle')).toBeTruthy();
  expect(within(drawer).getByText('Données techniques')).toBeTruthy();
  expect(within(drawer).getByText(/"action": "admin.user.update"/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Filtrer par utilisateur'),{target:{value:'1'}});
  await waitFor(()=>expect(managementApi.get).toHaveBeenCalledWith('/admin/logs?user_id=1',expect.anything()));
});

it('edits a deadline from the ••• menu and confirms with a compact toast instead of a full-width banner',async()=>{
  responses['/admin/assignments']={assignments:[{id:4,course_id:2,team_id:8,is_mandatory:true,deadline:'2026-10-10',course_title:'Phishing',team_name:'Finance'}]};
  responses['/admin/courses']={courses:[{id:2,title:'Phishing',status:'published',level:1,category:'phishing'}]};
  responses['/admin/teams']={teams:[{id:8,name:'Finance',level:1,manager_ids:[]}]};
  responses['/admin/exceptions']={exceptions:[]};responses['/admin/users']={users:[]};
  const {container}=page('admin/assignments');
  fireEvent.click(await screen.findByRole('button',{name:'Actions pour Phishing · Finance'}));
  expect(screen.getByRole('menuitem',{name:'Retirer l’affectation'}).className).toContain('is-danger');
  expect(screen.getByRole('menuitem',{name:'Modifier l’échéance'}).className).not.toContain('is-danger');
  fireEvent.click(screen.getByRole('menuitem',{name:'Modifier l’échéance'}));
  const dialog=screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/Date limite/),{target:{value:'2026-11-20'}});
  fireEvent.click(within(dialog).getByRole('button',{name:'Enregistrer'}));
  await waitFor(()=>expect(managementApi.patch).toHaveBeenCalledWith('/admin/assignments/4',{course_id:2,deadline:'2026-11-20',is_mandatory:true,team_id:8}));
  const title=await screen.findByText('Affectation mise à jour');
  expect(title.closest('.ui-toast')?.className).toContain('is-success');
  expect(screen.getAllByText('Affectation mise à jour')).toHaveLength(1);
  expect(container.querySelector('.m-success')).toBeNull();
});

it('separates standard assignments from exceptions and filters assignments',async()=>{
  responses['/admin/assignments']={assignments:[
    {id:4,course_id:2,team_id:8,is_mandatory:true,deadline:'2020-01-10',course_title:'Phishing',team_name:'Finance'},
    {id:5,course_id:3,team_id:9,is_mandatory:false,deadline:null,course_title:'Ransomware',team_name:'RH'}]};
  responses['/admin/courses']={courses:[{id:2,title:'Phishing',status:'published',level:1,category:'phishing'},{id:3,title:'Ransomware',status:'published',level:2,category:'ransomware'}]};
  responses['/admin/teams']={teams:[{id:8,name:'Finance',level:1,manager_ids:[]},{id:9,name:'RH',level:2,manager_ids:[]}]};
  responses['/admin/exceptions']={exceptions:[{id:1,course_id:2,team_id:9,user_id:null,mode:'include',course_title:'Phishing',course_level:1,team_name:'RH',created_at:'2026-09-01T10:00:00'},
    {id:2,course_id:3,team_id:null,user_id:16,mode:'exclude',course_title:'Ransomware',course_level:2,user_name:'Sophie Martin',created_at:'2026-09-02T10:00:00'}]};
  responses['/admin/users']={users:[]};
  page('admin/assignments');
  const exceptions=(await screen.findByRole('heading',{name:/^Exceptions/})).closest('section')!;
  await within(exceptions).findByText('Sophie Martin');
  expect(within(exceptions).getByText('Ajouté').closest('.ui-badge')?.className).toContain('success');
  expect(within(exceptions).getByText('Retiré').closest('.ui-badge')?.className).toContain('danger');
  expect(screen.getByText('Règle standard')).toBeTruthy();
  expect(screen.getByText('Ponctuel')).toBeTruthy();
  const assignments=screen.getByRole('heading',{name:/Affectations et échéances/}).closest('section')!;
  expect(within(assignments).getByText('Dépassée')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Filtrer par type'),{target:{value:'optional'}});
  expect(within(assignments).queryByText('Phishing')).toBeNull();
  expect(within(assignments).getAllByText('Ransomware').length).toBeGreaterThan(0);
});

it('shows the shared empty state when there is no exception and saves one with a toast',async()=>{
  responses['/admin/assignments']={assignments:[]};
  responses['/admin/courses']={courses:[{id:2,title:'Phishing',status:'published',level:1,category:'phishing'}]};
  responses['/admin/teams']={teams:[{id:8,name:'Finance',level:1,manager_ids:[]}]};
  responses['/admin/exceptions']={exceptions:[]};responses['/admin/users']={users:[]};
  page('admin/assignments');
  expect(await screen.findByText('Les équipes suivent actuellement les règles de formation standards.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Ajouter une exception'}));
  const dialog=screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Équipe'),{target:{value:'8'}});
  fireEvent.change(within(dialog).getByLabelText('Cours publié'),{target:{value:'2'}});
  fireEvent.click(within(dialog).getByLabelText(/Retirer ce cours/));
  fireEvent.click(within(dialog).getByRole('button',{name:'Enregistrer l’exception'}));
  await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/admin/exceptions',{course_id:2,mode:'exclude',team_id:8}));
  expect(await screen.findByText('Exception enregistrée')).toBeTruthy();
});

it('gives an organisation admin its own studio and a read-only shared catalogue to duplicate from',async()=>{
  const own={id:40,title:'Notre procédure',description:'',category:'phishing',level:1,status:'draft',kind:'course',modules_count:1};
  const shared={id:1,title:'Repérer le phishing',description:'',category:'phishing',level:1,status:'published',kind:'course',modules_count:3};
  responses['/studio/courses']={courses:[own]};
  responses['/studio/catalog']={courses:[shared]};
  vi.mocked(managementApi.post).mockResolvedValue({course:{...shared,id:41,status:'draft'}} as never);
  page('admin/studio');
  const mine=await screen.findByRole('article',{name:'Notre procédure'});
  expect(within(mine).getByRole('link',{name:/Ouvrir l’éditeur/}).getAttribute('href')).toBe('#/admin/studio/40');
  expect(screen.queryByRole('button',{name:/Catalogue/})).toBeNull();  // the catalogue sync stays with the superadmin
  fireEvent.click(screen.getByRole('tab',{name:/Catalogue partagé/}));
  const card=await screen.findByRole('article',{name:'Repérer le phishing'});
  expect(screen.queryByRole('button',{name:/Créer un cours/})).toBeNull();
  fireEvent.click(within(card).getByRole('button',{name:'Actions pour Repérer le phishing'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Dupliquer dans mes cours'}));
  await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/studio/courses/1/duplicate'));
  await waitFor(()=>expect(location.hash).toBe('#/admin/studio/41'));
});

it('lets an organisation admin write a capsule with a live email preview and send a library one to some teams',async()=>{
  const shared={id:3,organization_id:9,kind:'tip',title:'Survolez les liens',body:'Les fraudeurs imitent l’urgence.',reflex:'Vérifiez.',course_id:null,link_url:null,status:'published',minutes:1};
  responses['/brand']={can_author_courses:true};
  responses['/studio/capsules']={capsules:[]};
  responses['/studio/capsules/library']={capsules:[shared]};
  responses['/integration']={integration:{configured:false}};
  responses['/admin/courses']={courses:[]};
  responses['/admin/teams']={teams:[{id:10,name:'Compta',members_count:4},{id:11,name:'IT',members_count:6}]};
  vi.mocked(managementApi.post).mockImplementation(async path=>(path==='/studio/capsules/preview'?{html:'<p>email</p>',subject:'Astuce · x'}
    :{delivery:{id:1,title:shared.title,kind:'tip',team_ids:[10],scheduled:false,recipients:4,emails:3,sent_at:'2026-11-20T09:00:00'},email_enabled:true}) as never);
  page('admin/capsules');
  fireEvent.click((await screen.findAllByRole('button',{name:'Nouvelle capsule'}))[0]);
  const editor=screen.getByRole('dialog');
  fireEvent.change(within(editor).getByLabelText('Titre'),{target:{value:'Alerte faux colis'}});
  fireEvent.change(within(editor).getByLabelText(/^Texte/),{target:{value:'Un SMS annonce un colis bloqué.'}});
  await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/studio/capsules/preview',expect.objectContaining({title:'Alerte faux colis',reflex:null,link_url:null})),{timeout:2000});
  expect(await within(editor).findByTitle(/Aperçu de l/)).toBeTruthy();
  fireEvent.click(within(editor).getByRole('button',{name:'Annuler'}));
  fireEvent.click(screen.getByRole('tab',{name:/Bibliothèque partagée/}));
  fireEvent.click(await screen.findByRole('button',{name:'Envoyer'}));
  const send=screen.getByRole('dialog');
  fireEvent.click(within(send).getByRole('button',{name:'Certaines équipes'}));
  fireEvent.click(await within(send).findByText('Compta'));
  fireEvent.click(within(send).getByRole('button',{name:'Envoyer maintenant'}));
  await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/admin/capsules/3/send',{team_ids:[10]}));
  expect(await screen.findByText('Capsule envoyée à 4 personnes')).toBeTruthy();
});

it('schedules a phishing campaign from the library only once people were informed',async()=>{
  const template={id:4,organization_id:9,name:'Colis en attente',category:'delivery',difficulty:1,sender_name:'Service Livraison',sender_local:'suivi',subject:'Votre colis',body_html:'<p>{{link}}</p>',landing:'credentials',landing_title:null,clues:['Urgence'],status:'published'};
  responses['/brand']={can_author_courses:true};
  responses['/admin/phishing/campaigns']={campaigns:[]};
  responses['/studio/phishing/templates']={templates:[]};
  responses['/studio/phishing/templates/library']={templates:[template]};
  responses['/admin/phishing/domains']={domains:[{id:2,domain:'suivi-colis.test'}],sender_configured:true};
  responses['/admin/teams']={teams:[{id:10,name:'Compta',members_count:4}]};
  responses['/admin/courses']={courses:[{id:1,title:'Phishing',status:'published',kind:'course'}]};
  responses['/admin/phishing/audience']={recipients:12};
  vi.mocked(managementApi.post).mockImplementation(async path=>(String(path).startsWith('/studio/phishing/templates/preview')?{html:'<p>x</p>',subject:'Votre colis',from:'Service Livraison <suivi@suivi-colis.test>'}:{campaign:{id:1}}) as never);
  page('admin/phishing');
  fireEvent.click(await screen.findByRole('button',{name:'Nouvelle campagne'}));
  const dialog=screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Nom de la campagne'),{target:{value:'Pilote Compta'}});
  await within(dialog).findByText(/Service Livraison/);
  expect(managementApi.post).toHaveBeenCalledWith('/studio/phishing/templates/preview?domain_id=2',expect.anything());  // the chosen domain completes the sender
  fireEvent.click(within(dialog).getByRole('button',{name:'Envoyer un email de test'}));  // a copy to the admin, before launch
  await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/admin/phishing/campaigns/test',{template_id:4,domain_id:2,remediation_course_id:null}));
  const review=within(dialog).getByRole('button',{name:'Vérifier et programmer'}) as HTMLButtonElement;
  expect(review.disabled).toBe(true);  // people must have been informed first
  fireEvent.click(within(dialog).getByLabelText(/Les collaborateurs ont été informés/));
  await waitFor(()=>expect(review.disabled).toBe(false));
  fireEvent.change(within(dialog).getByLabelText('Début'),{target:{value:'2030-01-15T09:30'}});
  expect(review.disabled).toBe(true);  // a changed date only counts once confirmed with OK
  fireEvent.click(within(dialog).getByRole('button',{name:'OK'}));
  await waitFor(()=>expect(review.disabled).toBe(false));
  fireEvent.click(review);
  expect(await within(dialog).findByText('12 personnes')).toBeTruthy();  // recap before launch
  expect(within(dialog).getByText('Pilote Compta')).toBeTruthy();
  expect(managementApi.post).not.toHaveBeenCalledWith('/admin/phishing/campaigns',expect.anything());
  fireEvent.click(within(dialog).getByRole('button',{name:'Programmer la campagne'}));
  await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/admin/phishing/campaigns',expect.objectContaining({
    name:'Pilote Compta',template_id:4,domain_id:2,team_ids:null,spread_hours:48,remediation_course_id:null,acknowledged:true,
    starts_at:new Date('2030-01-15T09:30').toISOString()})));
});

it('explains what blocks a phishing template and keeps only the part before @ of a pasted address',async()=>{
  responses['/brand']={can_author_courses:true};
  responses['/studio/phishing/templates']={templates:[]};
  responses['/admin/phishing/campaigns']={campaigns:[]};
  vi.mocked(managementApi.post).mockResolvedValue({html:'<p>x</p>',subject:'Mutuelle',from:'Service RH <rh@simulation.example>'} as never);
  page('admin/phishing');
  fireEvent.click(await screen.findByRole('tab',{name:/Mes modèles/}));
  fireEvent.click(await screen.findByRole('button',{name:'Nouveau modèle'}));
  const dialog=screen.getByRole('dialog');
  expect(within(dialog).getByText(/Pour voir l'aperçu et enregistrer, complétez/)).toBeTruthy();
  fireEvent.change(within(dialog).getByLabelText('Nom du modèle'),{target:{value:'RH mutuelle'}});
  fireEvent.change(within(dialog).getByLabelText("Nom de l'expéditeur"),{target:{value:'Service RH'}});
  fireEvent.change(within(dialog).getByLabelText("Adresse d'envoi"),{target:{value:'rh@portail-documents.com'}});
  expect((within(dialog).getByLabelText("Adresse d'envoi") as HTMLInputElement).value).toBe('rh');
  fireEvent.change(within(dialog).getByLabelText('Objet'),{target:{value:'Mutuelle'}});
  await waitFor(()=>expect((within(dialog).getByRole('button',{name:'Publier'}) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(within(dialog).getByLabelText("Adresse d'envoi"),{target:{value:'ressources humaines'}});
  expect(within(dialog).getByText(/sans espace ni @/)).toBeTruthy();
  expect((within(dialog).getByRole('button',{name:'Publier'}) as HTMLButtonElement).disabled).toBe(true);
});

it('derives the phishing key figures, attention list and table from real campaign results',async()=>{
  const day=86400000, iso=(ago:number)=>new Date(Date.now()-ago*day).toISOString().slice(0,19);
  const stats=(sent:number,opened:number,clicked:number,submitted:number,failed=0)=>({targets:sent+failed,sent,failed,opened,clicked,submitted,
    open_rate:sent?Math.round(opened/sent*1000)/10:null,click_rate:sent?Math.round(clicked/sent*1000)/10:null,submit_rate:sent?Math.round(submitted/sent*1000)/10:null});
  responses['/brand']={can_author_courses:true};
  responses['/admin/phishing/campaigns']={campaigns:[
    {id:1,name:'Colis — compta',subject:'s',domain:'d.test',status:'sent',starts_at:iso(10),spread_hours:0,difficulty:1,landing:'credentials',category:'delivery',stats:stats(10,6,4,2)},
    {id:2,name:'Facture — direction',subject:'s',domain:'d.test',status:'sent',starts_at:iso(40),spread_hours:0,difficulty:2,landing:'click',category:'invoice',stats:stats(10,3,1,0,1)},
    {id:3,name:'Ancienne campagne',subject:'s',domain:'d.test',status:'sent',starts_at:iso(150),spread_hours:0,difficulty:1,landing:'click',category:'share',stats:stats(20,10,10,5)},
  ]};
  page('admin/phishing');
  expect(await screen.findByText('Campagnes lancées')).toBeTruthy();
  const kpi=(title:string)=>screen.getByText(title).closest('article') as HTMLElement;
  await waitFor(()=>expect(within(kpi('Emails envoyés')).getByText('20')).toBeTruthy());  // 90 days: campaigns 1 and 2 only
  await waitFor(()=>expect(within(kpi('Campagnes lancées')).getByText('2')).toBeTruthy());
  await waitFor(()=>expect(within(kpi('Taux de clic moyen')).getByText(/25\s?%/)).toBeTruthy());  // 5 clicks / 20 sent (counted up)
  const watch=screen.getByText('À surveiller').closest('section') as HTMLElement;
  expect(within(watch).getByText('Colis — compta')).toBeTruthy();
  expect(within(watch).getByText('1 non délivré')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Ancienne campagne'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Tout'}));
  expect(await screen.findByRole('button',{name:'Ancienne campagne'})).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Scénario'),{target:{value:'invoice'}});
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Colis — compta'})).toBeNull());
  expect(screen.getByRole('button',{name:'Facture — direction'})).toBeTruthy();
  expect(screen.getByText(/signalements d'emails suspects seront mesurés/)).toBeTruthy();
});

it('previews and edits a phishing template with its editable fields only',async()=>{
  const template={id:4,organization_id:1,name:'Colis',category:'delivery',difficulty:1,sender_name:'Livraison',sender_local:'suivi',subject:'Votre colis',
    body_html:'<p>{{link}}</p>',landing:'click',landing_title:null,clues:['Urgence'],status:'published',created_at:'2026-11-20T10:00:00',updated_at:'2026-11-20T10:00:00',created_by:1,shared:false};
  responses['/brand']={can_author_courses:true};
  responses['/admin/phishing/campaigns']={campaigns:[]};
  responses['/studio/phishing/templates']={templates:[template]};
  vi.mocked(managementApi.post).mockResolvedValue({html:'<p>x</p>',subject:'Votre colis',from:'Livraison <suivi@simulation.example>'} as never);
  vi.mocked(managementApi.patch).mockResolvedValue({template} as never);
  page('admin/phishing');
  fireEvent.click(await screen.findByRole('tab',{name:/Mes modèles/}));
  fireEvent.click(await screen.findByRole('button',{name:'Aperçu'}));
  await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/studio/phishing/templates/preview',expect.anything()));
  const sent=vi.mocked(managementApi.post).mock.calls[0][1] as Record<string,unknown>;
  expect(Object.keys(sent).sort()).toEqual(['body_html','category','clues','difficulty','landing','landing_title','name','sender_local','sender_name','status','subject']);
  expect(await screen.findByText(/suivi@simulation.example/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Fermer'}));
  fireEvent.click(screen.getByRole('button',{name:'Modifier'}));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Publier'}));
  await waitFor(()=>expect(managementApi.patch).toHaveBeenCalledWith('/studio/phishing/templates/4',expect.not.objectContaining({id:4})));
});
