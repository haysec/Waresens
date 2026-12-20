import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const base=process.env.SENSI_INTERACTION_QA_BASE||'http://127.0.0.1:18004';
const origin=new URL(base);
assert.ok(['localhost','127.0.0.1'].includes(origin.hostname)&&origin.port==='18004','Use only the isolated interaction demo at port 18004');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const pack=JSON.parse((await fs.readFile(path.join(root,'content/dynamic_interactions.json'),'utf8')).replace(/^\uFEFF/,''));
const course=pack.courses[0],blocks=course.modules[0].content.blocks;
const out=path.join(root,'.demo','interaction-qa');await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,channel:'chrome'});
const context=await browser.newContext({viewport:{width:1440,height:1080}}),page=await context.newPage(),errors=[];
page.on('pageerror',e=>errors.push(e.message));
async function call(url){const r=await context.request.get(base+'/api/native'+url);assert.ok(r.ok(),url+' '+r.status());return r.json();}
async function overflow(){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal page overflow');}
async function shot(name){await page.screenshot({path:path.join(out,name+'.png'),fullPage:true,animations:'disabled'});}
try{
 await page.goto(base+'/learn/');await page.locator('input[name=email]').fill('demo@sensiapp.local');await page.locator('input[name=password]').fill('SensiDemo!2026');await page.getByRole('button',{name:'Se connecter',exact:true}).click();await page.locator('.module-card').first().waitFor();
 const catalog=(await call('/courses')).courses,entry=catalog.find(c=>c.title_fr===course.title_fr);assert.ok(entry);assert.equal(entry.is_mandatory,false);assert.equal(entry.deadline,null);
 const moduleId=entry.modules[0].id,english=await call('/modules/'+moduleId+'?lang=en');assert.deepEqual(english.content.blocks.map(b=>b.title),blocks.map(b=>b.title_en));
 let mutations=0;page.on('request',r=>{if(r.url().includes('/modules/'+moduleId)&&['POST','PATCH','PUT'].includes(r.method()))mutations++;});
 await page.goto(base+'/learn/#/modules/'+moduleId);
 for(let bi=0;bi<blocks.length;bi++){
  const block=blocks[bi];await page.getByRole('heading',{name:block.title_fr,exact:true}).waitFor();const before=mutations;
  if(block.kind==='flashcards'){
   const toggles=page.locator('.ib-flip-toggle');assert.equal(await toggles.count(),3);
   await toggles.nth(0).click();assert.equal(await toggles.nth(0).getAttribute('aria-expanded'),'true');
   await toggles.nth(1).focus();await page.keyboard.press('Space');assert.equal(await toggles.nth(1).getAttribute('aria-expanded'),'true');
   await page.locator('.ib-flip-front').nth(2).click();assert.equal(await toggles.nth(2).getAttribute('aria-expanded'),'true');
   assert.equal(await page.locator('.ib-flip-front[aria-hidden=true]').count(),3);await shot('01-flip-cards-desktop');
   await page.setViewportSize({width:390,height:844});await overflow();await shot('02-flip-cards-mobile');
   await page.emulateMedia({reducedMotion:'reduce'});
   assert.equal(await page.locator('.ib-flip-rotor').first().evaluate(n=>getComputedStyle(n).transitionDuration),'0s');
   await toggles.nth(0).click();assert.equal(await toggles.nth(0).getAttribute('aria-expanded'),'false');
   await page.emulateMedia({reducedMotion:'no-preference'});await page.setViewportSize({width:1440,height:1080});
  }
  if(block.kind==='accordion'){
   const buttons=page.locator('.ib-accordion-item h3 button');assert.equal(await buttons.count(),3);
   await buttons.nth(0).click();await buttons.nth(1).focus();await page.keyboard.press('Enter');
   assert.equal(await page.locator('.ib-accordion-item.is-open').count(),2);assert.equal(await page.getByRole('region').count()>=2,true);
   await shot('03-accordion-desktop');await buttons.nth(0).click();assert.equal(await buttons.nth(0).getAttribute('aria-expanded'),'false');
  }
  if(block.kind==='tabs'){
   const tabs=page.getByRole('tab');await tabs.first().focus();await page.keyboard.press('ArrowRight');assert.equal(await tabs.nth(1).getAttribute('aria-selected'),'true');
   await page.keyboard.press('End');assert.equal(await tabs.nth(2).getAttribute('aria-selected'),'true');
   await page.keyboard.press('Home');assert.equal(await tabs.nth(0).getAttribute('aria-selected'),'true');
   await tabs.nth(1).click();assert.equal(await page.getByRole('tabpanel').count(),1);await shot('04-tabs-desktop');
   await page.setViewportSize({width:390,height:844});await overflow();await shot('05-tabs-mobile');await page.setViewportSize({width:1440,height:1080});
  }
  if(block.kind==='carousel'){
   const next=page.getByRole('button',{name:'Élément suivant',exact:true}),prev=page.getByRole('button',{name:'Élément précédent',exact:true});
   assert.equal(await prev.isDisabled(),true);await next.click();await page.getByRole('heading',{name:block.items[1].title_fr,exact:true}).waitFor();
   await next.focus();await page.keyboard.press('End');await page.getByRole('heading',{name:block.items[3].title_fr,exact:true}).waitFor();assert.equal(await next.isDisabled(),true);
   await prev.focus();await page.keyboard.press('Home');await page.getByRole('heading',{name:block.items[0].title_fr,exact:true}).waitFor();
   await page.getByRole('button',{name:'Afficher l’élément 3',exact:true}).click();await shot('06-carousel-desktop');
   await page.setViewportSize({width:390,height:844});await overflow();
   const stage=page.locator('.ib-carousel-stage');await stage.dispatchEvent('pointerdown',{pointerId:1,isPrimary:true,button:0,clientX:280,clientY:200});await stage.dispatchEvent('pointerup',{pointerId:1,isPrimary:true,button:0,clientX:130,clientY:208});
   await page.getByRole('heading',{name:block.items[3].title_fr,exact:true}).waitFor();await shot('07-carousel-mobile');await page.setViewportSize({width:1440,height:1080});
  }
  assert.equal(mutations,before,'Exploration must not save or submit '+block.kind);await overflow();
  if(block.correct_answer!==undefined&&block.correct_answer!==null){
   const indices=Array.isArray(block.correct_answer)?block.correct_answer:[block.correct_answer];
   for(const index of indices)await page.locator('.choice').nth(index).click();
  }else{
   assert.equal(await page.getByRole('button',{name:'Continuer',exact:true}).isDisabled(),true);
   await page.getByRole('button',{name:'Je confirme avoir consulté cette étape',exact:true}).click();
   await page.getByRole('button',{name:'Étape consultée et confirmée',exact:true}).waitFor();
   if(block.kind==='tabs'){
    const saves=mutations;await page.getByRole('tabpanel').focus();await page.keyboard.press('ArrowRight');
    assert.equal(mutations,saves);await page.getByRole('heading',{name:block.title_fr,exact:true}).waitFor();
   }
  }
  await page.getByRole('button',{name:bi<blocks.length-1?'Continuer':'Valider le module',exact:true}).click();
 }
 await page.locator('#result-heading').waitFor();await shot('08-workshop-complete');
 const completed=await call('/modules/'+moduleId);assert.equal(completed.progress.last_result.score,100);assert.equal(completed.progress.completion_pct,100);
 const certificate=await context.request.get(base+'/api/native/courses/'+entry.id+'/certificate');assert.equal(certificate.status(),200);assert.equal(certificate.headers()['content-type'],'application/pdf');
 // Render maximum-length authored material through the real reader without altering stored content.
 const payload=structuredClone(completed);payload.progress={position:0,completion_pct:0,revision:0,answers:{},last_result:null};
 const long='Un contenu long doit rester lisible, sans couper le texte. '.repeat(120)+'FIN DU CONTENU';
 payload.content.blocks=[{id:'qa-long-card',kind:'flashcards',title:'Carte longue',body:'',ack_id:'ack:qa-long-card',cards:[{front:'Une question courte.',back:long}]}];
 await page.route('**/api/native/modules/'+moduleId+'?*',async route=>{if(route.request().method()==='GET')await route.fulfill({json:payload});else await route.continue();});
 await page.setViewportSize({width:390,height:844});await page.goto(base+'/learn/#/courses');await page.goto(base+'/learn/#/modules/'+moduleId);await page.getByRole('heading',{name:'Carte longue',exact:true}).waitFor();
 await page.locator('.ib-flip-toggle').click();await page.waitForTimeout(550);await overflow();
 const dimensions=await page.locator('.ib-flip-back').evaluate(n=>({scroll:n.scrollHeight,height:n.clientHeight,text:n.textContent}));assert.ok(dimensions.scroll<=dimensions.height+1,'Long back is clipped');assert.ok(dimensions.text.endsWith('FIN DU CONTENU'));
 await page.locator('.ib-flip-toggle').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'09-long-card-mobile.png'),animations:'disabled'});
 assert.deepEqual(errors,[]);console.log('PASS: four interactions, mouse/keyboard/swipe, independent state, FR/EN, no auto-progress, explicit acknowledgement, 100% result, certificate, reduced motion, long card and mobile layouts.');
}finally{await context.close();await browser.close();}
