import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const base=process.env.SENSI_PASSWORD_QA_BASE||'http://127.0.0.1:18003';
const origin=new URL(base);
assert.ok(['localhost','127.0.0.1'].includes(origin.hostname)&&origin.port==='18003','Only run on the isolated password QA demo at port 18003');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const pack=JSON.parse((await fs.readFile(path.join(root,'content/password_management.json'),'utf8')).replace(/^\uFEFF/,''));
const out=path.join(root,'.demo','password-media-qa');await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,channel:'chrome'});
const context=await browser.newContext({viewport:{width:1440,height:1080}});const page=await context.newPage();const errors=[];
page.on('pageerror',e=>errors.push(e.message));
async function call(url){const r=await context.request.get(base+'/api/native'+url);assert.ok(r.ok(),url+' '+r.status());return r.json();}
async function shot(name){await page.locator('.loading-state').first().waitFor({state:'hidden'});await page.screenshot({path:path.join(out,name+'.png'),fullPage:true,animations:'disabled'});}
try{
 await page.goto(base+'/learn/');await page.locator('input[name=email]').fill('demo@sensiapp.local');await page.locator('input[name=password]').fill('SensiDemo!2026');await page.getByRole('button',{name:'Se connecter',exact:true}).click();await page.locator('.module-card').first().waitFor();
 const catalog=(await call('/courses')).courses;assert.ok(catalog.length>=9);
 for(let ci=0;ci<pack.courses.length;ci++){
  const course=pack.courses[ci],entry=catalog.find(c=>c.title_fr===course.title_fr);assert.ok(entry,'Course missing '+course.title_fr);assert.equal(entry.is_mandatory,false);assert.equal(entry.deadline,null);
  const moduleId=entry.modules[0].id,blocks=course.modules[0].content.blocks;
  const english=await call('/modules/'+moduleId+'?lang=en');assert.ok(english.content.blocks.some(b=>b.title===blocks[0].title_en));
  await page.goto(base+'/learn/#/modules/'+moduleId);
  for(let bi=0;bi<blocks.length;bi++){
   const block=blocks[bi];await page.getByRole('heading',{name:block.title_fr,exact:true}).waitFor();
   if(block.kind==='video'){
    await page.waitForFunction(()=>{const v=document.querySelector('video');return v&&v.readyState>=2&&v.controls&&v.duration>120;});
    await page.locator('video').evaluate(async v=>{v.muted=true;await v.play();});
    await page.waitForFunction(()=>document.querySelector('video').currentTime>1);
    await page.locator('video').evaluate(v=>v.pause());
    const save=page.waitForResponse(r=>r.url().includes('/media-progress')&&r.request().method()==='PATCH'&&r.request().postDataJSON()?.seconds===40);
    await page.locator('video').evaluate(v=>{v.currentTime=40;v.dispatchEvent(new Event('pause'));});assert.ok((await save).ok());
    await page.reload();await page.waitForFunction(()=>{const v=document.querySelector('video');return v&&v.readyState>=2&&!v.seeking&&Math.abs(v.currentTime-40)<.5;});
    await shot('course-video-resume');
   }
   if(block.kind==='flashcards'){
    const cards=page.locator('.ib-flip-toggle');for(let i=0;i<await cards.count();i++)await cards.nth(i).click();
    assert.equal(await page.locator('.ib-flip-toggle[aria-expanded=true]').count(),block.cards.length);await shot('course-'+ci+'-cards-'+bi);
   }
   if(block.correct_answer!==undefined&&block.correct_answer!==null){
    const indices=Array.isArray(block.correct_answer)?block.correct_answer:[typeof block.correct_answer==='boolean'?(block.correct_answer?0:1):block.correct_answer];
    for(const index of indices)await page.locator('.choice').nth(index).click();
    if(bi===1)await shot('course-'+ci+'-question');
   }else await page.getByRole('button',{name:'Je confirme avoir consulté cette étape',exact:true}).click();
   if(bi<blocks.length-1)await page.getByRole('button',{name:'Continuer',exact:true}).click();
   else await page.getByRole('button',{name:'Valider le module',exact:true}).click();
  }
  await page.locator('#result-heading').waitFor();const completed=await call('/modules/'+moduleId);assert.equal(completed.progress.last_result.score,100);assert.equal(completed.progress.completion_pct,100);
  const certificate=await context.request.get(base+'/api/native/courses/'+entry.id+'/certificate');assert.equal(certificate.status(),200);assert.equal(certificate.headers()['content-type'],'application/pdf');
  console.log('PASS:',course.title_fr,'— 100%, completion and certificate');
 }
 await page.goto(base+'/learn/#/courses');await page.locator('.module-card').first().waitFor();await page.locator('select').selectOption('passwords');assert.equal(await page.locator('.module-card').count(),catalog.filter(c=>c.category==='passwords').length);
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);await shot('password-catalogue-mobile');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 for(const lang of ['fr','en']){const media=await context.request.get(base+'/media/native/password-manager-'+lang+'.mp4',{headers:{Range:'bytes=0-1023'}});assert.equal(media.status(),206);assert.equal((await media.body()).length,1024);}
 assert.deepEqual(errors,[]);console.log('PASS: 4 courses / 20 questions, cards, narrated video playback/resume, FR/EN data, certificates, mobile catalogue, range requests and no JavaScript page errors.');
}finally{await context.close();await browser.close();}
