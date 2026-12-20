import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './App';
import { api, ApiError } from './api';
import * as platformModule from './platform-api';
import type { User } from './types';

const user:User={id:1,name:'Alice',email:'alice@example.invalid',role:'user',organization_id:1,lang:'fr',appearance:'light'};
function deferred<T>(){
 let resolve!:(value:T)=>void, reject!:(error:unknown)=>void;
 const promise=new Promise<T>((done,fail)=>{resolve=done;reject=fail;});
 return {promise,resolve,reject};
}
let pending:ReturnType<typeof deferred<{user:User}>>;
beforeEach(()=>{
 localStorage.clear();localStorage.setItem('sensi-learning-lang','fr');location.hash='#/profile';
 vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
 vi.spyOn(api,'me').mockResolvedValue({user:{...user}});
 vi.spyOn(platformModule.platform,'profile').mockResolvedValue({
  user:{...user,team_id:null,team_name:null,is_active:true,last_login:null,email_notification_frequency:'all'},
  stats:{assigned_count:0,completed_count:0,average_score:null,certificates_count:0},
 });
 pending=deferred<{user:User}>();
 vi.spyOn(platformModule,'platformRequest').mockImplementation((path,options)=>{
  if(path==='/brand')return Promise.resolve({company_name:'SensiApp',logo_url:null,logo_url_dark:null}) as never;
  if(path==='/profile'&&options?.method==='PATCH')return pending.promise as never;
  return Promise.reject(new Error('Unexpected request: '+path)) as never;
 });
});
afterEach(()=>{cleanup();vi.restoreAllMocks();localStorage.clear();});

// The interface language menu lists every language; each change is persisted once, then applied.
const languageMenu=()=>screen.getByRole('button',{name:/^(Langue de l’interface|Interface language)/});
const chooseLanguage=(label:string)=>{fireEvent.click(languageMenu());fireEvent.click(screen.getByRole('menuitemradio',{name:label}));};

it('waits for persisted language, prevents concurrent changes and preserves an edited profile name',async()=>{
 render(<App/>);
 const name=await screen.findByLabelText('Nom complet');
 fireEvent.change(name,{target:{value:'Alice updated locally'}});
 fireEvent.click(languageMenu());
 expect(screen.getAllByRole('menuitemradio')).toHaveLength(13);
 expect(screen.getByRole('menuitemradio',{name:'Français'}).getAttribute('aria-checked')).toBe('true');
 fireEvent.click(screen.getByRole('menuitemradio',{name:'English'}));
 expect((languageMenu() as HTMLButtonElement).disabled).toBe(true);
 expect(screen.getByText('Vos informations, préférences et la sécurité de votre compte.')).toBeTruthy();
 expect(localStorage.getItem('sensi-learning-lang')).toBe('fr');
 expect(vi.mocked(platformModule.platformRequest).mock.calls.filter(([path])=>path==='/profile')).toHaveLength(1);
 expect(JSON.parse(String(vi.mocked(platformModule.platformRequest).mock.calls.find(([path])=>path==='/profile')![1]!.body))).toEqual({ui_lang:'en'});
 await act(async()=>{pending.resolve({user:{...user,lang:'en',ui_lang:'en'}});});
 await screen.findByText('Your details, preferences and account security.');
 expect(localStorage.getItem('sensi-learning-lang')).toBe('en');
 expect((screen.getByRole('combobox',{name:'Interface language'}) as HTMLSelectElement).value).toBe('en');
 expect((screen.getByLabelText('Full name') as HTMLInputElement).value).toBe('Alice updated locally');
 await waitFor(()=>expect((languageMenu() as HTMLButtonElement).disabled).toBe(false));
 fireEvent.click(languageMenu());
 expect(screen.getByRole('menuitemradio',{name:'English'}).getAttribute('aria-checked')).toBe('true');
});

it('keeps the confirmed language and allows retry when persistence fails',async()=>{
 render(<App/>);
 await screen.findByLabelText('Nom complet');
 chooseLanguage('English');
 await act(async()=>{pending.reject(new ApiError(503,'Unavailable'));});
 await screen.findByRole('alert');
 expect(screen.getByText('Vos informations, préférences et la sécurité de votre compte.')).toBeTruthy();
 expect(screen.queryByText('Your details, preferences and account security.')).toBeNull();
 expect(localStorage.getItem('sensi-learning-lang')).toBe('fr');
 expect((screen.getByRole('combobox',{name:'Langue de l’interface'}) as HTMLSelectElement).value).toBe('fr');
 await waitFor(()=>expect((languageMenu() as HTMLButtonElement).disabled).toBe(false));
});

it('switches the whole interface to Arabic, right to left',async()=>{
 render(<App/>);
 await screen.findByLabelText('Nom complet');
 chooseLanguage('العربية');
 await act(async()=>{pending.resolve({user:{...user,lang:'ar',ui_lang:'ar'}});});
 await waitFor(()=>expect(document.documentElement.dir).toBe('rtl'));
 expect(document.documentElement.lang).toBe('ar');
});

it('offers single sign-on next to the password form and keeps Tab going from the email to the password',async()=>{
 vi.mocked(api.me).mockRejectedValue(new ApiError(401,'Authentication required'));
 location.hash='#/login?sso_error=unknown_account';
 vi.spyOn(window,'fetch').mockImplementation(async input=>String(input).endsWith('/sso/providers')
  ? new Response(JSON.stringify({microsoft:true,google:false}),{status:200,headers:{'Content-Type':'application/json'}})
  : new Response('{}',{status:404}));
 render(<App/>);
 expect(await screen.findByRole('button',{name:'Continuer avec Microsoft'})).toBeTruthy();
 expect(screen.queryByRole('button',{name:'Continuer avec Google'})).toBeNull();
 expect(screen.getByText(/Aucun compte Waresens actif/)).toBeTruthy();
 const focusable=[...document.querySelectorAll('.auth-form input, .auth-form a, .auth-form button')].map(element=>element.id||element.textContent);
 expect(focusable.indexOf('email')+1).toBe(focusable.indexOf('password'));
});
