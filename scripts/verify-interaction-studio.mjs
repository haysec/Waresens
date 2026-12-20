import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

// Run only after starting the isolated interaction QA demo on port 18004.
// PLAYWRIGHT_MODULE may point to the bundled Windows Playwright entry file.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const target=new URL(process.env.SENSI_INTERACTION_QA_BASE||'http://127.0.0.1:18004');
assert.ok(['127.0.0.1','localhost'].includes(target.hostname),'Only the isolated local demo is allowed');
assert.equal(target.port,'18004','This verification is restricted to the isolated demo on port 18004; never use live port 8001');
assert.ok(!target.username&&!target.password&&target.pathname==='/'&&!target.search&&!target.hash,'Use the isolated demo origin only');
const base=target.origin;
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const out=path.join(root,'.demo','qa','interaction-studio');
await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,channel:process.env.BROWSER_CHANNEL||'chrome'});
const context=await browser.newContext({viewport:{width:1440,height:1000}});
const page=await context.newPage();
const errors=[],headers={'X-Sensi-Request':'1'},stamp=Date.now().toString();
let courseId,moduleId,authenticated=false,moduleWrites=0;
page.on('pageerror',error=>errors.push(error.message));
page.on('dialog',dialog=>dialog.accept());
page.on('request',request=>{
 const url=new URL(request.url());
 if(['POST','PATCH','DELETE'].includes(request.method())&&
  /\/api\/native\/admin\/(?:modules\/\d+|courses\/\d+\/modules)$/.test(url.pathname))moduleWrites++;
});
async function call(url,method='get',data){
 const response=await context.request[method](base+'/api/native'+url,{headers,...(data?{data}:{})});
 assert.ok(response.ok(),method+' '+url+' -> '+response.status()+' '+await response.text());
 return response.status()===204?null:await response.json();
}
async function shot(name){
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow');
 await page.screenshot({path:path.join(out,name+'.png'),fullPage:true,animations:'disabled'});
}
async function language(lang){
 const button=page.getByRole('button',{name:lang.toUpperCase(),exact:true});
 if(await button.getAttribute('aria-pressed')==='true')return;
 const persisted=page.waitForResponse(response=>
  new URL(response.url()).pathname==='/api/native/profile'&&response.request().method()==='PATCH'&&response.request().postDataJSON()?.lang===lang);
 await button.click();
 const response=await persisted;assert.ok(response.ok(),'Language preference save failed');
 assert.equal((await response.json()).user.lang,lang);
 await page.locator('.language-switch button[lang="'+lang+'"][aria-pressed=true]').waitFor();
}
const titles={
 cards:['Cartes de départ','Starter cards'],
 accordion:['Accordéon atelier','Workshop accordion'],
 copy:['Accordéon indépendant','Independent accordion'],
 tabs:['Comparer les accès','Compare access'],
 carousel:['Agir en étapes','Act step by step'],
};
async function panelFields(fields,index,fr,en,bodyFr,bodyEn){
 const panel=fields.locator('.m-item-editor').nth(index);
 await panel.getByLabel('Titre du panneau · FR',{exact:true}).fill(fr);
 await panel.getByLabel('Titre du panneau · EN',{exact:true}).fill(en);
 await panel.getByLabel('Contenu du panneau · FR',{exact:true}).fill(bodyFr);
 await panel.getByLabel('Contenu du panneau · EN',{exact:true}).fill(bodyEn);
}
async function addPanels(form,label,title,panels){
 await form.getByRole('button',{name:label,exact:true}).click();
 const fields=form.locator('.m-block-fields');
 await fields.getByLabel('Titre · FR',{exact:true}).fill(title[0]);
 await fields.getByLabel('Titre · EN',{exact:true}).fill(title[1]);
 assert.equal(await fields.locator('.m-item-editor').count(),2);
 for(let index=0;index<panels.length;index++)await panelFields(fields,index,...panels[index]);
 return fields;
}
function preview(form,title){
 return form.locator('.m-preview-block').filter({has:page.getByRole('heading',{name:title,exact:true})});
}
try{
 await page.goto(base+'/learn/#/');
 await page.locator('input[name=email]').fill('admin@sensiapp.local');
 await page.locator('input[name=password]').fill('SensiDemo!2026');
 await page.getByRole('button',{name:'Se connecter',exact:true}).click();
 await page.locator('.portal-navigation').waitFor();authenticated=true;
 await language('fr');
 await page.goto(base+'/learn/#/admin/courses');
 await page.getByRole('heading',{name:'Le studio de formation',exact:true}).waitFor();
 await page.locator('.m-course-card').first().waitFor();
 await page.getByRole('button',{name:'Créer un cours',exact:true}).click();
 const dialog=page.getByRole('dialog');
 await dialog.getByLabel('Titre · FR',{exact:true}).fill('QA interactions '+stamp);
 await dialog.getByLabel('Titre · EN',{exact:true}).fill('QA interactions EN '+stamp);
 await dialog.getByLabel('Description · FR',{exact:true}).fill('Vérification isolée des quatre formats interactifs natifs.');
 await dialog.getByLabel('Description · EN',{exact:true}).fill('Isolated verification of the four native interaction formats.');
 await dialog.locator('select').filter({has:page.locator('option[value=passwords]')}).selectOption('passwords');
 await dialog.getByRole('button',{name:'Créer et composer',exact:true}).click();
 await page.getByRole('button',{name:'Ajouter un module',exact:true}).waitFor();
 courseId=Number(new URL(page.url()).hash.split('/').at(-1));assert.ok(courseId);
 await page.getByRole('button',{name:'Ajouter un module',exact:true}).click();
 let form=page.locator('.m-module-form');
 await form.getByLabel('Titre du module · FR',{exact:true}).fill('Quatre façons d’explorer');
 await form.getByLabel('Titre du module · EN',{exact:true}).fill('Four ways to explore');
 // Keep only the interaction formats; the default text block is not required.
 await form.getByRole('button',{name:'Supprimer le bloc',exact:true}).click();
 await form.getByRole('button',{name:'Interactions',exact:true}).click();
 await form.getByRole('button',{name:'Cartes à retourner',exact:true}).click();
 let fields=form.locator('.m-block-fields');
 await fields.getByLabel('Titre · FR',{exact:true}).fill(titles.cards[0]);
 await fields.getByLabel('Titre · EN',{exact:true}).fill(titles.cards[1]);
 for(const [label,value] of [
  ['Recto · FR','Un message demande votre code.'],['Recto · EN','A message asks for your code.'],
  ['Verso · FR','Vérifiez par un canal connu.'],['Verso · EN','Verify through a known channel.'],
 ])await fields.getByLabel(label,{exact:true}).fill(value);
 await fields.getByRole('button',{name:'Ajouter une carte',exact:true}).click();
 const secondCard=fields.locator('.m-flashcard-editor').nth(1);
 for(const [label,value] of [
  ['Recto · FR','Vous quittez votre poste.'],['Recto · EN','You leave your desk.'],
  ['Verso · FR','Verrouillez le poste et le coffre.'],['Verso · EN','Lock the workstation and vault.'],
 ])await secondCard.getByLabel(label,{exact:true}).fill(value);
 fields=await addPanels(form,'Accordéon',titles.accordion,[
  ['Accès individuel','Individual access','Un compte nominatif reste personnel.','A named account stays personal.'],
  ['Accès délégué','Delegated access','Des droits temporaires sont attribués.','Temporary permissions are granted.'],
 ]);
 await fields.locator('.m-item-editor').nth(1).getByRole('button',{name:'Monter le panneau',exact:true}).click();
 assert.equal(await fields.locator('.m-item-editor').nth(0).getByLabel('Titre du panneau · FR',{exact:true}).inputValue(),'Accès délégué');
 await addPanels(form,'Onglets',titles.tabs,[
  ['Demande attendue','Expected request','Je retrouve le contexte connu.','I recognize the known context.'],
  ['Demande inattendue','Unexpected request','Je vérifie par un autre canal.','I verify through another channel.'],
 ]);
 await addPanels(form,'Carrousel',titles.carousel,[
  ['Faire une pause','Pause','Je prends le temps de vérifier.','I take time to verify.'],
  ['Signaler','Report','Je préviens le canal prévu.','I notify the approved channel.'],
 ]);
 // Duplicate through the studio, then edit the copy to prove independence.
 const originalAccordion=form.locator('.m-block').filter({has:page.locator('.m-block-title',{hasText:titles.accordion[0]})});
 await originalAccordion.getByRole('button',{name:'Dupliquer',exact:true}).click();
 fields=form.locator('.m-block-fields');
 await fields.getByLabel('Titre · FR',{exact:true}).fill(titles.copy[0]);
 await fields.getByLabel('Titre · EN',{exact:true}).fill(titles.copy[1]);
 await panelFields(fields,0,'Délégation revue','Reviewed delegation','Une copie peut évoluer seule.','A copy can evolve independently.');
 assert.equal(await form.locator('.m-block').count(),5);
 await shot('01-editor-panels');

 await form.getByRole('button',{name:'Aperçu',exact:true}).click();
 const cards=preview(form,titles.cards[0]);
 await cards.getByRole('button',{name:'Révéler la réponse de la carte 1',exact:true}).click();
 assert.equal(await cards.getByRole('button',{name:'Revoir la question de la carte 1',exact:true}).getAttribute('aria-expanded'),'true');
 const accordion=preview(form,titles.accordion[0]);
 await accordion.getByRole('button',{name:'Accès délégué',exact:true}).click();
 await accordion.getByRole('region',{name:'Accès délégué',exact:true}).waitFor();
 assert.equal(await accordion.getByRole('region',{name:'Accès délégué',exact:true}).innerText(),'Des droits temporaires sont attribués.');
 const tabs=preview(form,titles.tabs[0]);
 await tabs.getByRole('tab',{name:'Demande inattendue',exact:true}).click();
 assert.equal(await tabs.getByRole('tabpanel').innerText(),'Je vérifie par un autre canal.');
 const carousel=preview(form,titles.carousel[0]);
 await carousel.getByRole('button',{name:'Élément suivant',exact:true}).click();
 await carousel.getByRole('group',{name:'Élément 2 sur 2',exact:true}).waitFor();
 assert.ok(await carousel.getByRole('button',{name:'Élément suivant',exact:true}).isDisabled());
 assert.equal(moduleWrites,0,'Preview interaction must not save or submit module content');
 await shot('02-preview-fr');

 await language('en');
 const englishTabs=preview(form,titles.tabs[1]);
 await englishTabs.getByRole('tab',{name:'Unexpected request',exact:true}).click();
 assert.equal(await englishTabs.getByRole('tabpanel').innerText(),'I verify through another channel.');
 const englishAccordion=preview(form,titles.accordion[1]);
 await englishAccordion.getByRole('button',{name:'Delegated access',exact:true}).click();
 assert.equal(await englishAccordion.getByRole('region',{name:'Delegated access',exact:true}).innerText(),'Temporary permissions are granted.');
 await preview(form,titles.cards[1]).getByRole('button',{name:'Reveal the answer on card 1',exact:true}).click();
 await shot('03-preview-en');
 assert.equal(moduleWrites,0,'Language and preview exploration must not write module content');
 await language('fr');
 await form.getByRole('button',{name:'Retour à l’éditeur',exact:true}).click();
 const saved=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/native/admin/courses/'+courseId+'/modules'&&response.request().method()==='POST');
 await form.getByRole('button',{name:'Enregistrer le module',exact:true}).click();
 const saveResponse=await saved;assert.ok(saveResponse.ok(),'Saving interaction module failed: '+await saveResponse.text());
 moduleId=(await saveResponse.json()).module.id;
 await page.getByText('Module enregistré.',{exact:true}).waitFor();
 assert.equal(moduleWrites,1);
 const stored=(await call('/admin/courses/'+courseId)).course;
 assert.equal(stored.modules.length,1);
 const storedBlocks=stored.modules[0].content.blocks;
 assert.deepEqual(new Set(storedBlocks.map(block=>block.kind)),new Set(['flashcards','accordion','tabs','carousel']));
 assert.equal(storedBlocks.length,5);
 const original=storedBlocks.find(block=>block.title_fr===titles.accordion[0]);
 const copy=storedBlocks.find(block=>block.title_fr===titles.copy[0]);
 assert.deepEqual(original.items.map(item=>item.title_fr),['Accès délégué','Accès individuel']);
 assert.deepEqual(original.items.map(item=>item.title_en),['Delegated access','Individual access']);
 assert.deepEqual(original.items.map(item=>item.body_en),['Temporary permissions are granted.','A named account stays personal.']);
 assert.equal(copy.items[0].body_fr,'Une copie peut évoluer seule.');
 assert.equal(copy.items[0].body_en,'A copy can evolve independently.');
 assert.notEqual(original.id,copy.id);
 assert.equal(new Set([...original.items,...copy.items].map(item=>item.id)).size,4,'Copied panels must have independent IDs');

 // Reopen from the server and verify that the editor reads persisted order and text.
 await page.reload();
 await page.getByRole('button',{name:'Ajouter un module',exact:true}).waitFor();
 await page.locator('.m-module-select').filter({hasText:'Quatre façons d’explorer'}).click();
 form=page.locator('.m-module-form');
 await form.locator('.m-block-title').filter({hasText:titles.accordion[0]}).click();
 fields=form.locator('.m-block-fields');
 assert.equal(await fields.locator('.m-item-editor').nth(0).getByLabel('Titre du panneau · FR',{exact:true}).inputValue(),'Accès délégué');
 assert.equal(await fields.locator('.m-item-editor').nth(0).getByLabel('Titre du panneau · EN',{exact:true}).inputValue(),'Delegated access');
 assert.equal(await fields.locator('.m-item-editor').nth(0).getByLabel('Contenu du panneau · EN',{exact:true}).inputValue(),'Temporary permissions are granted.');
 assert.deepEqual((await call('/admin/courses/'+courseId)).course.modules[0].content.blocks,storedBlocks);
 const published=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/native/admin/courses/'+courseId+'/publish'&&response.request().method()==='POST');
 await page.getByRole('button',{name:'Publier le cours',exact:true}).click();
 assert.ok((await published).ok(),'Publishing interaction course failed');
 await page.getByText('Publié',{exact:true}).first().waitFor();
 assert.equal((await call('/admin/courses/'+courseId)).course.status,'published');
 await form.getByRole('button',{name:'Aperçu',exact:true}).click();
 await shot('04-published');
 await page.setViewportSize({width:390,height:844});
 await preview(form,titles.carousel[0]).getByRole('button',{name:'Élément suivant',exact:true}).click();
 await shot('05-preview-mobile');
 assert.deepEqual(errors,[],'No browser errors are expected');
 await fs.writeFile(path.join(out,'report.json'),JSON.stringify({base,courseId,moduleId,formats:4,blocks:5,checks:['visual creation FR/EN','panel order','independent copied IDs','four real previews','English preview','server persistence and reopen','publication','mobile overflow','no browser errors']},null,2));
 console.log('PASS: interaction studio creates four formats in FR/EN, reorders panels, duplicates independent IDs, previews real interactions, saves/reopens and publishes. Artifacts: '+out);
}catch(error){
 await page.screenshot({path:path.join(out,'failure.png'),fullPage:true}).catch(()=>{});
 throw error;
}finally{
 if(authenticated){
  await context.request.patch(base+'/api/native/profile',{headers,data:{lang:'fr'}}).catch(()=>{});
  if(courseId)await context.request.post(base+'/api/native/admin/courses/'+courseId+'/archive',{headers}).catch(()=>{});
 }
 await context.close();await browser.close();
}
