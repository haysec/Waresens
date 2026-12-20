/** End-to-end verification against the isolated local demo only.
 * Install playwright, or set PLAYWRIGHT_MODULE to its absolute index.mjs path.
 * Never run against a production instance: this exercises demo progress writes.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const base = 'http://127.0.0.1:8001';
const output = path.join(project, '.demo', 'qa');
await fs.mkdir(output, { recursive: true });
const fixture = JSON.parse((await fs.readFile(path.join(project, 'content', 'native_examples.json'), 'utf8')).replace(/^\uFEFF/, ''));
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'chrome' });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const browserErrors = [];
page.on('pageerror', error => browserErrors.push(error.message));
async function saveClick(locator) {
  const response = page.waitForResponse(r => r.url().includes('/progress') && r.request().method() === 'PATCH');
  await locator.click();
  assert.equal((await response).status(), 200);
  await page.getByText('Progression enregistrée', { exact: true }).waitFor();
}
async function detail(id) {
  const response = await context.request.get(base + '/api/native/modules/' + id + '?lang=fr');
  assert.equal(response.status(), 200);
  return response.json();
}
async function noOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Horizontal viewport overflow');
}
try {
  await page.goto(base + '/learn/');
  await page.locator('input[name="email"]').fill('demo@sensiapp.local');
  await page.locator('input[name="password"]').fill('SensiDemo!2026');
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
  await page.locator('.module-card').first().waitFor();
  await noOverflow();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: path.join(output, 'catalogue-desktop.png'), fullPage: true });
  const catalogue = await (await context.request.get(base + '/api/native/modules?lang=fr')).json();
  assert.ok(catalogue.modules.length >= fixture.courses.flatMap(course => course.modules).length);
  const passwords = catalogue.modules.find(item => item.category === 'passwords');
  const phishing = catalogue.modules.find(item => item.type === 'phishing_sim');
  for (const selected of [passwords, phishing]) {
    const existing = await detail(selected.id);
    const reset = await context.request.patch(base + '/api/native/modules/' + selected.id + '/progress?lang=fr', {
      headers: { 'X-Sensi-Request': '1' },
      data: { version: existing.version, revision: existing.progress.revision, position: 0, answers: {} },
    });
    assert.equal(reset.status(), 200);
  }
  const definition = fixture.courses.find(item => item.category === 'passwords').modules[0].content;
  await page.goto(base + '/learn/#/modules/' + passwords.id);
  await page.locator('.lesson-content-card,.result-view').waitFor();
  if (await page.getByRole('button', { name: 'Recommencer', exact: true }).count()) {
    await saveClick(page.getByRole('button', { name: 'Recommencer', exact: true }));
  }
  let checkedResume = false;
  async function finishSlides(correct) {
    for (let index = 0; index < definition.slides.length; index++) {
      const slide = definition.slides[index];
      await page.getByRole('heading', { name: slide.title_fr, exact: true }).waitFor();
      if (slide.question) {
        const answer = correct ? slide.question.correct_index : (slide.question.correct_index + 1) % slide.question.choices_fr.length;
        await saveClick(page.locator('.choice').nth(answer));
        if (!checkedResume) {
          await page.reload();
          await page.locator('.choice[aria-pressed="true"]').waitFor();
          assert.equal((await detail(passwords.id)).progress.answers['slide:' + index], answer);
          checkedResume = true;
        }
      }
      if (index < definition.slides.length - 1) await saveClick(page.getByRole('button', { name: 'Continuer', exact: true }));
    }
    const submitted = page.waitForResponse(r => r.url().includes('/submit'));
    await page.getByRole('button', { name: 'Valider le module', exact: true }).click();
    assert.equal((await submitted).status(), 200);
    await page.locator('#result-heading').waitFor();
  }
  await finishSlides(false);
  assert.equal((await detail(passwords.id)).progress.last_result.passed, false);
  await page.getByText('On apprend aussi en se trompant.', { exact: true }).waitFor();
  await saveClick(page.getByRole('button', { name: 'Recommencer', exact: true }));
  await finishSlides(true);
  assert.equal((await detail(passwords.id)).progress.last_result.score, 100);
  assert.equal((await detail(passwords.id)).progress.completion_pct, 100);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: path.join(output, 'resultat-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByRole('heading', { name: 'Understand your answers', exact: true }).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.getByRole('button', { name: 'FR', exact: true }).click();
  await page.goto(base + '/learn/#/modules/' + phishing.id);
  await page.locator('.phishing-card').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: path.join(output, 'phishing-mobile.png'), fullPage: true });
  await page.locator('.mail-clue').first().click();
  await page.getByText('Progression enregistrée', { exact: true }).waitFor();
  await page.reload();
  await page.locator('.mail-clue[aria-pressed="true"]').first().waitFor();
  await context.setOffline(true);
  await page.getByText('Vous êtes hors connexion. Reconnectez-vous pour enregistrer vos réponses.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Valider mes réponses', exact: true }).isDisabled(), true);
  await context.setOffline(false);
  await page.goto(base + '/learn/');
  await page.locator('.module-card').first().waitFor();
  await page.setViewportSize({ width: 360, height: 800 });
  await noOverflow();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: path.join(output, 'catalogue-mobile.png'), fullPage: true });
  assert.deepEqual(browserErrors, []);
  console.log(JSON.stringify({ status: 'passed', checked: ['login', 'catalogue', 'server_scoring_failure_and_pass', 'resume_after_reload', 'language_switch', 'phishing_saved_answer', 'offline_controls', 'desktop_1440', 'mobile_390_and_360', 'no_browser_errors'], screenshots: output }, null, 2));
} finally {
  await browser.close();
}



