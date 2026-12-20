import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const base=process.env.SENSI_TEST_BASE||'http://127.0.0.1:8001';
assert.ok(['127.0.0.1','localhost'].includes(new URL(base).hostname),'Only run against the isolated local demo');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const browser=await chromium.launch({headless:true,channel:process.env.BROWSER_CHANNEL||'chrome'});
const out=path.join(root,'.demo','qa');await fs.mkdir(out,{recursive:true});
const errors=[],contexts=[];let admin,createdCourse;
const headers={'X-Sensi-Request':'1'};
const unique=Date.now().toString();
async function ctx(){const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',dialog=>dialog.accept());return{context,page};}
async function login(page,email,password='SensiDemo!2026'){
 await page.goto(base+'/learn/#/');await page.locator('input[name=email]').fill(email);
 await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:'Se connecter',exact:true}).click();await page.locator('.portal-navigation').waitFor();
}
async function overflow(page){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow at '+page.url());}
async function route(page,hash){await page.goto(base+'/learn/#/'+hash);await page.locator('main h1').first().waitFor();await page.waitForTimeout(200);await overflow(page);}
async function shot(page,name){await page.locator('.loading-state').first().waitFor({state:'hidden'});await page.screenshot({path:path.join(out,name+'.png'),fullPage:true,animations:'disabled'});}
async function call(context,url,method='get',data){const result=await context.request[method](base+'/api/native'+url,{headers,...(data?{data}:{})});assert.ok(result.ok(),method+' '+url+' -> '+result.status()+' '+await result.text());return result;}
try{
 admin=await ctx();await login(admin.page,'admin@sensiapp.local');
 await admin.page.getByRole('heading',{name:'Piloter la sensibilisation',exact:true}).waitFor();
 await shot(admin.page,'admin-dashboard');
 for(const section of ['users','teams','profiles','assignments','questions','logs','settings','courses']){
  await route(admin.page,'admin/'+section);assert.equal(await admin.page.locator('.notice-error').count(),0,'page load failed '+section);
 }
 const courses=(await (await call(admin.context,'/admin/courses')).json()).courses;
 assert.ok(courses.length>=5);
 await admin.page.locator('.m-course-card').first().waitFor();
 await shot(admin.page,'admin-studio');console.log('Admin navigation verified');
 await admin.page.getByRole('button',{name:'Créer un cours',exact:true}).click();
 const dialog=admin.page.getByRole('dialog');
 await dialog.getByLabel('Titre · FR',{exact:true}).fill('QA parcours '+unique);
 await dialog.getByLabel('Titre · EN',{exact:true}).fill('QA course '+unique);
 await dialog.getByLabel('Description · FR',{exact:true}).fill('Un cours créé directement dans le studio visuel.');
 await dialog.getByLabel('Description · EN',{exact:true}).fill('A course created directly in the visual studio.');
 await dialog.getByRole('button',{name:'Créer et composer',exact:true}).click();
 await admin.page.getByRole('button',{name:'Ajouter un module',exact:true}).waitFor();
 createdCourse=Number(new URL(admin.page.url()).hash.split('/').at(-1));assert.ok(createdCourse);
 await admin.page.getByRole('button',{name:'Ajouter un module',exact:true}).click();
 const form=admin.page.locator('.m-module-form');
 await form.getByLabel('Titre du module · FR',{exact:true}).fill('Vérifier une demande');
 await form.getByLabel('Titre du module · EN',{exact:true}).fill('Verify a request');
 let block=form.locator('.m-block-fields');
 await block.getByLabel('Titre · FR',{exact:true}).fill('Un canal connu');
 await block.getByLabel('Titre · EN',{exact:true}).fill('A known channel');
 await block.getByLabel('Contenu · FR',{exact:true}).fill('**Vérifiez** une demande inhabituelle par un canal déjà connu.');
 await block.getByLabel('Contenu · EN',{exact:true}).fill('**Verify** an unusual request through a channel you already know.');
 await form.getByRole('button',{name:'Vidéo',exact:true}).click();
 block=form.locator('.m-block-fields');
 await block.getByLabel('Titre · FR',{exact:true}).fill('Observer la situation');
 await block.getByLabel('Titre · EN',{exact:true}).fill('Observe the situation');
 await block.locator('.m-field').filter({hasText:'Fichier ou URL · FR'}).locator('input:not([type=file])').fill('/media/native/reflexes-fr.mp4');
 await block.locator('.m-field').filter({hasText:'Fichier ou URL · EN'}).locator('input:not([type=file])').fill('/media/native/reflexes-en.mp4');
 await block.getByLabel('Transcription accessible · FR',{exact:true}).fill('Faites une pause, vérifiez la demande par un canal connu et signalez le message suspect.');
 await block.getByLabel('Transcription accessible · EN',{exact:true}).fill('Pause, verify the request through a known channel and report the suspicious message.');

 await form.getByRole('button',{name:'Question à choix unique',exact:true}).click();
 block=form.locator('.m-block-fields');
 await block.getByLabel('Titre · FR',{exact:true}).fill('Que faire ?');
 await block.getByLabel('Titre · EN',{exact:true}).fill('What should you do?');
 await block.getByLabel('Énoncé · FR',{exact:true}).fill('Un message urgent vous demande un code de connexion. Quelle action choisissez-vous ?');
 await block.getByLabel('Énoncé · EN',{exact:true}).fill('An urgent message asks for a login code. What do you do?');
 await block.getByLabel('Choix FR 1',{exact:true}).fill('Vérifier par l’annuaire interne');
 await block.getByLabel('Choice EN 1',{exact:true}).fill('Verify through the internal directory');
 await block.getByLabel('Choix FR 2',{exact:true}).fill('Envoyer immédiatement le code');
 await block.getByLabel('Choice EN 2',{exact:true}).fill('Send the code immediately');
 await block.getByLabel('Explication après réponse · FR',{exact:true}).fill('Un canal connu permet de vérifier la demande. Ne communiquez pas de code.');
 await block.getByLabel('Explication après réponse · EN',{exact:true}).fill('A known channel lets you verify the request. Do not share codes.');
 await form.getByRole('button',{name:'Aperçu',exact:true}).click();await form.locator('.m-preview').waitFor();await shot(admin.page,'admin-course-preview');
 await form.getByRole('button',{name:'Retour à l’éditeur',exact:true}).click();
 await form.getByRole('button',{name:'Enregistrer le module',exact:true}).click();
 await admin.page.getByText('Module enregistré.',{exact:true}).waitFor();console.log('Course and native module saved through UI');
 let dto=(await(await call(admin.context,'/admin/courses/'+createdCourse)).json()).course;
 assert.equal(dto.modules.length,1);const moduleId=dto.modules[0].id;
 const videoBlockId=dto.modules[0].content.blocks.find(item=>item.kind==='video')?.id;assert.ok(videoBlockId);
 await admin.page.getByRole('button',{name:'Publier le cours',exact:true}).click();
 await admin.page.getByText('Publié',{exact:true}).first().waitFor();
 const allteams=(await(await call(admin.context,'/admin/teams')).json()).teams;
 const team=allteams.find(t=>t.name.includes('demonstration'))||allteams[0];
 await call(admin.context,'/admin/assignments','post',{course_id:createdCourse,team_id:team.id,is_mandatory:true,deadline:'2026-12-31'});
 const email='qa-'+unique+'@sensiapp.local';
 await call(admin.context,'/admin/users','post',{name:'QA Apprenant',email,password:'SensiDemo!2026',team_id:team.id,role:'user',lang:'fr'});
 console.log('Course published and assigned');const learner=await ctx();await login(learner.page,email);
 await learner.page.locator('.module-card').first().waitFor();await shot(learner.page,'learner-catalogue');
 await route(learner.page,'courses/'+createdCourse);await learner.page.getByRole('link',{name:'Commencer',exact:true}).click();
 await learner.page.getByRole('heading',{name:'Un canal connu',exact:true}).waitFor();
 await shot(learner.page,'learner-text');
 
 // The learner explicitly acknowledges the informational block before advancing.
 await learner.page.getByRole('button',{name:'Je confirme avoir consulté cette étape',exact:true}).click();
 await learner.page.getByRole('button',{name:'Continuer',exact:true}).click();
 await learner.page.getByRole('heading',{name:'Observer la situation',exact:true}).waitFor();
 const video=learner.page.getByLabel('Observer la situation',{exact:true});
 await video.waitFor();
 // readyState >= HAVE_METADATA proves the real asset loaded; controls become
 // available only after the saved bookmark has been read from the backend.
 await learner.page.waitForFunction(()=>{
  const element=document.querySelector('video');
  return element&&element.readyState>=1&&element.controls&&Number.isFinite(element.duration)&&element.duration>12;
 });
 const savedBookmark=learner.page.waitForResponse(response=>
  response.url().includes('/api/native/modules/'+moduleId+'/media-progress')&&
  response.request().method()==='PATCH'&&response.request().postDataJSON()?.seconds===12);
 await video.evaluate(element=>{element.currentTime=12;element.dispatchEvent(new Event('pause'));});
 const savedResponse=await savedBookmark;
 assert.ok(savedResponse.ok(),'video bookmark PATCH failed');
 assert.ok(Math.abs((await savedResponse.json()).seconds-12)<0.2,'video bookmark not stored at twelve seconds');
 const restoredBookmark=learner.page.waitForResponse(response=>
  response.url().includes('/api/native/modules/'+moduleId+'/media-progress')&&response.request().method()==='GET');
 await learner.page.reload();
 const restoredResponse=await restoredBookmark;
 assert.ok(restoredResponse.ok(),'video bookmark GET failed after reload');
 const restoredData=await restoredResponse.json();
 assert.ok(restoredData.bookmarks.some(item=>item.block_id===videoBlockId&&Math.abs(item.seconds-12)<0.2),'saved bookmark absent after reload');
 await learner.page.getByRole('heading',{name:'Observer la situation',exact:true}).waitFor();
 await learner.page.waitForFunction(()=>{
  const element=document.querySelector('video');
  return element&&element.readyState>=2&&!element.seeking&&element.controls&&Math.abs(element.currentTime-12)<0.5;
 });
 assert.ok(Math.abs(await video.evaluate(element=>element.currentTime)-12)<0.5,'video playback position not restored');
 await shot(learner.page,'learner-video-resumed');
 console.log('Video metadata, persisted pause at twelve seconds and playback resume after reload verified');
 await learner.page.getByRole('button',{name:'Je confirme avoir consulté cette étape',exact:true}).click();
 await learner.page.getByRole('button',{name:'Continuer',exact:true}).click();

 await learner.page.getByRole('heading',{name:'Que faire ?',exact:true}).waitFor();
 await learner.page.getByRole('button',{name:'Vérifier par l’annuaire interne',exact:false}).click();
 await learner.page.reload();await learner.page.locator('.choice[aria-pressed=true]').waitFor();
 await learner.page.getByRole('button',{name:'Valider le module',exact:true}).click();
 await learner.page.locator('#result-heading').waitFor();console.log('Learner finished native assessment');await shot(learner.page,'learner-result');
 const result=await(await call(learner.context,'/modules/'+moduleId)).json();assert.equal(result.progress.last_result.score,100);
 assert.equal((await call(learner.context,'/courses/'+createdCourse+'/certificate')).headers()['content-type'],'application/pdf');
 await route(learner.page,'history');await learner.page.locator('.certificate-card').waitFor();
 await route(learner.page,'notifications');await route(learner.page,'profile');
 const languageSaved=learner.page.waitForResponse(response=>new URL(response.url()).pathname==='/api/native/profile'&&response.request().method()==='PATCH'&&response.request().postDataJSON()?.lang==='en');
 await learner.page.getByRole('button',{name:'EN',exact:true}).click();
 const languageResponse=await languageSaved;assert.ok(languageResponse.ok(),'language preference not saved');
 assert.equal((await languageResponse.json()).user.lang,'en');
 await learner.page.getByRole('heading',{name:'My profile',exact:true}).waitFor();
 await learner.page.reload();await learner.page.getByRole('heading',{name:'My profile',exact:true}).waitFor();
 assert.equal((await learner.context.request.get(base+'/api/native/admin/users')).status(),403);
 await learner.page.getByRole('button',{name:'FR',exact:true}).click();
 await learner.page.setViewportSize({width:390,height:844});await route(learner.page,'courses');await shot(learner.page,'learner-mobile');
 await learner.page.getByRole('button',{name:'Ouvrir le menu',exact:true}).click();await learner.page.getByRole('link',{name:'Mes résultats',exact:true}).click();await learner.page.getByRole('heading',{name:'Mes résultats',exact:true}).waitFor();await overflow(learner.page);
 const manager=await ctx();await login(manager.page,'manager@sensiapp.local');await manager.page.getByRole('heading',{name:'Votre équipe, en un regard',exact:true}).waitFor();await shot(manager.page,'manager-dashboard');
 await route(manager.page,'manager/members');const members=(await(await call(manager.context,'/manager/members')).json()).members;assert.ok(members.some(m=>m.email===email));await call(manager.context,'/manager/report.csv');
 const media=await learner.context.request.get(base+'/media/native/reflexes-fr.mp4',{headers:{Range:'bytes=0-1023'}});assert.equal(media.status(),206);assert.equal((await media.body()).length,1024);
 const pdf=await learner.context.request.get(base+'/media/native/memo-fr.pdf');assert.ok((await pdf.body()).subarray(0,4).equals(Buffer.from('%PDF')));
 assert.deepEqual(errors,[]);
 console.log('PASS: admin UI creates and publishes a course, assignment, learner answers and video position resume/pass/certificate, FR/EN persistence, manager scope/report, local media range, desktop/mobile and no browser errors.');
}finally{
 if(admin&&createdCourse)await admin.context.request.post(base+'/api/native/admin/courses/'+createdCourse+'/archive',{headers}).catch(()=>{});
 for(const context of contexts)await context.close();await browser.close();
}



