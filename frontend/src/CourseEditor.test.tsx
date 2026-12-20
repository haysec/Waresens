import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CourseEditor } from './CourseEditor';
import { managementApi, waitForJob } from './management-api';
import type { Course, LearningBlock, ModuleDraft } from './management-types';

vi.mock('./management-api',()=>({managementApi:{get:vi.fn(),post:vi.fn(),patch:vi.fn(),remove:vi.fn(),upload:vi.fn()},downloadText:vi.fn(),waitForJob:vi.fn()}));
const item=(id:string,title:string)=>({id,title,body:'Contenu '+title});
const retained:LearningBlock={id:'retained',kind:'text',title:'Repère',body:'Un texte conservé.'};
const blankTranslations={lang:'en',counts:{missing:0,generated:0,reviewed:0,outdated:0},entries:[]};
let course:Course;
beforeEach(()=>{
 course={id:7,title:'Cours',description:'',category:'passwords',level:1,status:'draft',modules:[{
  id:19,course_id:7,title:'Module à composer',content_type:'learning_blocks',
  content:{type:'learning_blocks',schema_version:2,blocks:[{id:'compare',kind:'tabs',title:'Comparer les accès',items:[item('personal','Individuel'),item('shared','Partagé')]},retained]},
 }]};
 vi.mocked(managementApi.get).mockImplementation(async(path:string)=>{
  if(path.includes('/translations'))return blankTranslations as never;
  return {course} as never;
 });
 vi.mocked(managementApi.patch).mockImplementation(async(_path,data)=>{
  const module={id:19,course_id:7,...data as ModuleDraft};
  course={...course,modules:[module]};return {module} as never;
 });
 vi.spyOn(window,'confirm').mockReturnValue(true);
});
afterEach(()=>{cleanup();vi.restoreAllMocks();});
async function open(){
 const rendered=render(<CourseEditor courseId={7} lang="fr" onSessionExpired={vi.fn()} onBack={vi.fn()}/>);
 fireEvent.click(await screen.findByText('Module à composer'));
 return rendered;
}

it('preserves content through panel reordering and removal, and gives duplicated content independent identities',async()=>{
 await open();
 fireEvent.change(within(screen.getByRole('group',{name:'Onglet 1'})).getByLabelText('Contenu du panneau'),{target:{value:'Un accès individuel reste personnel.'}});
 fireEvent.click(screen.getByRole('button',{name:'Ajouter un panneau'}));
 const third=screen.getByRole('group',{name:'Onglet 3'});
 fireEvent.change(within(third).getByLabelText('Titre du panneau'),{target:{value:'Délégué'}});
 fireEvent.change(within(third).getByLabelText('Contenu du panneau'),{target:{value:'Des droits temporaires.'}});
 fireEvent.click(within(third).getByRole('button',{name:'Monter le panneau'}));
 fireEvent.click(within(third).getByRole('button',{name:'Monter le panneau'}));
 fireEvent.click(within(screen.getByRole('group',{name:'Onglet 3'})).getByRole('button',{name:'Supprimer le panneau'}));
 fireEvent.click(screen.getByRole('button',{name:'Actions pour le bloc Comparer les accès'}));
 fireEvent.click(screen.getByRole('menuitem',{name:'Dupliquer'}));
 fireEvent.click(screen.getByRole('button',{name:'Enregistrer le module'}));
 await waitFor(()=>expect(managementApi.patch).toHaveBeenCalledTimes(1));
 const submitted=vi.mocked(managementApi.patch).mock.calls[0][1] as ModuleDraft;
 const blocks=submitted.content?.blocks as LearningBlock[];
 expect(blocks).toHaveLength(3);
 const original=blocks[0],copy=blocks[1];
 expect(original.items?.map(panel=>panel.title)).toEqual(['Délégué','Individuel']);
 expect(original.items?.map(panel=>panel.body)).toEqual(['Des droits temporaires.','Un accès individuel reste personnel.']);
 expect(original.items?.[1].id).toBe('personal');
 expect(copy.id).not.toBe(original.id);
 expect(new Set([...original.items!,...copy.items!].map(panel=>panel.id)).size).toBe(4);
 expect(copy.items?.map(({id,...panel})=>panel)).toEqual(original.items?.map(({id,...panel})=>panel));
 expect(blocks[2]).toEqual(retained);
},15000);

it.each([
 {label:'Accordéon',group:'Section',minimum:1},
 {label:'Onglets',group:'Onglet',minimum:2},
 {label:'Carrousel',group:'Étape',minimum:2},
])('offers $label on demand with two blank panels and its minimum size',async({label,group,minimum})=>{
 await open();
 fireEvent.click(screen.getByRole('button',{name:'Interactions'}));
 expect(screen.queryByRole('button',{name:'Question à choix unique'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:label}));
 let panels=screen.getAllByRole('group',{name:new RegExp('^'+group+' [12]$')});
 expect(panels).toHaveLength(2);
 expect((within(panels[0]).getByLabelText('Titre du panneau') as HTMLInputElement).value).toBe('');
 if(minimum===1){
  fireEvent.click(within(panels[1]).getByRole('button',{name:'Supprimer le panneau'}));
  panels=screen.getAllByRole('group',{name:new RegExp('^'+group+' [12]$')});
  expect(panels).toHaveLength(1);
 }
 expect((within(panels[0]).getByRole('button',{name:'Supprimer le panneau'}) as HTMLButtonElement).disabled).toBe(true);
});

it('uses the learner tab interaction in author preview without saving exploration',async()=>{
 await open();
 fireEvent.click(screen.getByRole('button',{name:'Aperçu'}));
 const preview=screen.getByText(/Aperçu auteur/).closest('.ce-preview') as HTMLElement;
 expect(within(preview).getAllByRole('tab')).toHaveLength(2);
 expect(screen.getByRole('tab',{name:'Individuel'})).toBeTruthy();
 const shared=screen.getByRole('tab',{name:'Partagé'});
 fireEvent.click(shared);
 expect(document.getElementById(shared.getAttribute('aria-controls')!)!.textContent).toContain('Contenu Partagé');
 expect(shared.getAttribute('aria-selected')).toBe('true');
 expect(managementApi.patch).not.toHaveBeenCalled();
});

it('uses the shared flip-card controls in author preview without submitting the module',async()=>{
 course.modules![0].content!.blocks=[{id:'cards',kind:'flashcards',title:'Réflexes',cards:[{id:'card1',front:'Une demande pressante ?',back:'Vérifier par un canal connu.'}]}];
 await open();
 fireEvent.click(screen.getByRole('button',{name:'Aperçu'}));
 const flip=screen.getByRole('button',{name:'Révéler la réponse de la carte 1'});
 fireEvent.click(flip);
 expect(screen.getByRole('button',{name:'Revoir la question de la carte 1'}).getAttribute('aria-expanded')).toBe('true');
 expect(screen.getByText('Vérifier par un canal connu.').closest('[aria-hidden]')?.getAttribute('aria-hidden')).toBe('false');
 expect(managementApi.patch).not.toHaveBeenCalled();
});

it('keeps destructive course actions in the ••• menu and shows an empty workspace until a module is chosen',async()=>{
 render(<CourseEditor courseId={7} lang="fr" onSessionExpired={vi.fn()} onBack={vi.fn()}/>);
 expect(await screen.findByText('Construisez votre parcours')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'Supprimer le cours'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Plus d’actions sur le cours'}));
 expect(screen.getByRole('menuitem',{name:'Supprimer le cours'}).className).toContain('is-danger');
 expect(screen.getByRole('menuitem',{name:'Dupliquer'}).className).not.toContain('is-danger');
 fireEvent.keyDown(document,{key:'Escape'});
 fireEvent.click(screen.getByRole('button',{name:'Actions pour le module Module à composer'}));
 expect(screen.getAllByRole('menuitem').map(item=>item.textContent)).toEqual(['Modifier','Dupliquer','Déplacer','Supprimer']);
 fireEvent.click(screen.getByText('Module à composer'));
 expect(screen.getByText('Module à composer',{selector:'strong'}).closest('button')?.getAttribute('aria-current')).toBe('true');
});

it('creates a module from the shared drawer',async()=>{
 vi.mocked(managementApi.post).mockResolvedValue({module:{id:20,course_id:7,title:'Nouveau',content_type:'learning_blocks',content:{type:'learning_blocks',schema_version:2,blocks:[]}}} as never);
 Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
 Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
 render(<CourseEditor courseId={7} lang="fr" onSessionExpired={vi.fn()} onBack={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Créer un module'}));
 const dialog=screen.getByRole('dialog');
 fireEvent.change(within(dialog).getByLabelText('Titre du module'),{target:{value:'Nouveau'}});
 fireEvent.click(within(dialog).getByRole('button',{name:'Créer le module'}));
 await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/studio/courses/7/modules',expect.objectContaining({title:'Nouveau',content_type:'learning_blocks'})));
});

it('shows translations as status KPIs and compact cards, filtered by status and saved as reviewed',async()=>{
 const entries=[
  {scope:'course',scope_id:7,block_id:'',field:'title',canonical:'Cours',value:'Course',status:'reviewed'},
  {scope:'module',scope_id:19,block_id:'',field:'title',canonical:'Module à composer',value:null,status:'missing'},
  {scope:'block',scope_id:19,block_id:'retained',field:'body',canonical:'Un texte conservé.',value:'A kept text',status:'outdated'},
 ];
 vi.mocked(managementApi.get).mockImplementation(async(path:string)=>{
  if(path.includes('/translations'))return {lang:'en',counts:{missing:1,generated:0,reviewed:1,outdated:1},entries} as never;
  return {course} as never;
 });
 vi.mocked(managementApi.patch).mockResolvedValue({ok:true} as never);
 render(<CourseEditor courseId={7} lang="fr" onSessionExpired={vi.fn()} onBack={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('tab',{name:/Traductions/}));
 expect(await screen.findByText('Un texte conservé.')).toBeTruthy();
 expect(screen.getByText('Traduction obsolète')).toBeTruthy();
 expect(screen.getByRole('button',{name:'Régénérer'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:/^Manquantes/}));
 expect(screen.queryByText('Un texte conservé.')).toBeNull();
 fireEvent.change(screen.getByLabelText('Traduction — English'),{target:{value:'Module to compose'}});
 fireEvent.click(screen.getByRole('button',{name:'Enregistrer'}));
 await waitFor(()=>expect(managementApi.patch).toHaveBeenCalledWith('/studio/translations',{scope:'module',scope_id:19,block_id:'',field:'title',lang:'en',value:'Module to compose'}));
 fireEvent.click(screen.getByRole('button',{name:/^Toutes ·/}));
 fireEvent.change(screen.getByLabelText('Filtrer par partie du cours'),{target:{value:'course'}});
 expect(screen.getAllByText('Cours').length).toBeGreaterThan(0);
 expect(screen.queryByText('Un texte conservé.')).toBeNull();
});

it('translates every chosen language through one AI job',async()=>{
 vi.mocked(managementApi.get).mockImplementation(async(path:string)=>{
  if(path.includes('/translations'))return blankTranslations as never;
  if(path==='/integration')return {integration:{configured:true}} as never;
  return {course} as never;
 });
 vi.mocked(managementApi.post).mockResolvedValue({job:{id:'batch1'}} as never);
 vi.mocked(waitForJob).mockResolvedValue({done:['en'],failed:{}} as never);
 Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
 Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
 render(<CourseEditor courseId={7} lang="fr" onSessionExpired={vi.fn()} onBack={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('tab',{name:/Traductions/}));
 const all=await screen.findByRole('button',{name:'Toutes les langues'});
 await waitFor(()=>expect((all as HTMLButtonElement).disabled).toBe(false));
 fireEvent.click(all);
 const dialog=screen.getByRole('dialog');
 fireEvent.click(within(dialog).getByRole('button',{name:'Tout désélectionner'}));
 fireEvent.click(within(dialog).getByRole('checkbox',{name:/English/}));
 fireEvent.click(within(dialog).getByRole('checkbox',{name:/Deutsch/}));
 fireEvent.click(within(dialog).getByRole('button',{name:'Traduire en 2 langues'}));
 await waitFor(()=>expect(managementApi.post).toHaveBeenCalledWith('/integration/translations/generate-all',{scope_id:7,langs:['en','de']}));
 await waitFor(()=>expect(waitForJob).toHaveBeenCalledWith('batch1',undefined,expect.objectContaining({onProgress:expect.any(Function)})));
});
