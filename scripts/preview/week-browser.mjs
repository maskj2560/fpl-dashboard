/* global caches, location */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { chromium, newContext } from './browser.mjs';
import { startWeek, saved, plans, json } from './week.mjs';

const profiles = {
  mobil: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  bred: { viewport: { width: 1440, height: 900 }, colorScheme: 'light' },
  avvik: { viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true },
};

async function plan(page, s) {
  const before = structuredClone(s.world.picks);
  let other;
  for (const [name, id] of plans) {
    if (id === 35) {
      await page.locator('.scenario').filter({ hasText: 'Hjemme' }).getByRole('button', { name: 'Lag ny versjon' }).click();
      assert.equal(await page.locator('#planner-out').inputValue(), '15');
      assert.equal(await page.locator('#planner-search').inputValue(), 'Spiller 23');
    } else {
      await page.locator('#planner-load').click();
      await page.locator('#planner-out').selectOption('15');
    }
    await page.locator('#planner-search').fill('Spiller ' + id);
    await page.locator('#planner-hits button').first().click();
    await page.locator('#planner-name').fill(name);
    const result = page.waitForResponse(r => r.url().endsWith('/api/scenarier') && r.request().method() === 'POST');
    await page.locator('#planner-save-btn').click();
    assert.equal((await result).status(), 201);
    await page.getByText(name, { exact: true }).first().waitFor();
    if (id === 31) other = saved(s)[1];
  }
  const [first, second, revision] = saved(s);
  assert.deepEqual(second, other);
  assert.deepEqual(first.moves, [{ out: 15, in: 23 }]);
  assert.equal(await page.locator('.scenario').count(), 3);
  assert.deepEqual(revision.moves, [{ out: 15, in: 35 }]);
  let confirmed = false;
  page.once('dialog', async d => {
    confirmed = d.type() === 'confirm';
    await d.accept();
  });
  const del = page.locator('[data-scenario-delete="' + first.id + '"]');
  const result = page.waitForResponse(r => r.url().endsWith('/' + first.id) && r.request().method() === 'DELETE');
  await del.click();
  const confirm = page.getByRole('button', { name: /bekreft sletting|ja, slett/i });
  if (await confirm.isVisible()) {
    confirmed = true;
    await confirm.click();
  }
  assert.equal((await result).status(), 204);
  await page.reload();
  assert.equal(await del.count(), 0);
  assert.deepEqual(saved(s), [other, revision]);
  assert.deepEqual(s.world.picks, before);
  return confirmed;
}

// Kjør klientens egne minuttjobber. Et ekte gammelt svar holdes til neste tick er prøvd.
// Bruk bare på livesiden. Øvrige tidtakere og all produksjonskode forblir uendret.
function controlMinute() {
  if (location.pathname !== '/live') return;
  const pending = new Map();
  const release = Promise.withResolvers();
  const state = globalThis.testMinute = { calls: 0, held: false };
  for (const type of ['Interval', 'Timeout']) {
    const schedule = globalThis['set' + type];
    const clear = globalThis['clear' + type];
    globalThis['set' + type] = (job, ms, ...args) => {
      if (ms !== 60000) return schedule(job, ms, ...args);
      const id = schedule(() => {}, 60000);
      pending.set(id, () => {
        if (type === 'Timeout') {
          clear(id);
          pending.delete(id);
        }
        return job(...args);
      });
      return id;
    };
    globalThis['clear' + type] = id => {
      pending.delete(id);
      return clear(id);
    };
  }
  const original = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    if (!String(args[0]).endsWith('/api/live.json')) return original(...args);
    const n = ++state.calls;
    const response = await original(...args);
    if (n === 1) {
      state.held = true;
      await release.promise;
    }
    return response;
  };
  state.tick = () => Promise.all([...pending.values()].map(job => job()));
  state.release = release.resolve;
}

async function slowLive(page, jump) {
  await page.evaluate(() => { globalThis.testMinute.first = globalThis.testMinute.tick(); });
  await page.waitForFunction(() => globalThis.testMinute.held === true);
  await jump('U07');
  return page.evaluate(async () => {
    const state = globalThis.testMinute;
    await state.tick();
    const overlap = state.calls > 1;
    state.release();
    await state.first;
    if (!overlap) await state.tick();
    return { overlap, calls: state.calls };
  });
}

async function offline(browser, context, s, profile) {
  await context.setOffline(true);
  const tab = await context.newPage();
  const response = await tab.goto(s.base + '/lag?nytt=1');
  assert.ok(response.fromServiceWorker());
  assert.match(await tab.locator('h1').innerText(), /frakoblet/i);
  const paths = await tab.evaluate(async () => {
    const results = [];
    for (const key of await caches.keys()) {
      const cache = await caches.open(key);
      for (const request of await cache.keys()) results.push(new URL(request.url).pathname);
    }
    return results;
  });
  assert.ok(paths.includes('/offline'));
  assert.ok(!paths.some(p => ['/lag', '/live', '/brief', '/spillere', '/', '/sw.js'].includes(p) || p.startsWith('/api/')));
  await context.setOffline(false);
  await tab.locator('[data-retry]').click();
  await tab.locator('[data-retry]').waitFor({ state: 'detached' });
  assert.equal(new URL(tab.url()).pathname, '/lag');
  assert.match(await tab.locator('main').innerText(), /Spiller 39/);
  const clean = await newContext(browser, s, profiles[profile]);
  try {
    await clean.setOffline(true);
    const empty = await clean.newPage();
    await assert.rejects(empty.goto(s.base + '/lag'), /INTERNET_DISCONNECTED|NETWORK_CHANGED|ERR_FAILED/);
    await clean.setOffline(false);
    assert.equal((await empty.goto(s.base + '/lag')).status(), 200);
  } finally { await clean.close(); }
}

async function journey(browser, s, profile, anonymous) {
  const context = await newContext(browser, s, profiles[profile]);
  context.setDefaultTimeout(8000);
  const errors = [];
  context.on('weberror', event => errors.push(event.error().message));
  const page = await context.newPage();
  const visit = async (path, status = 200) => {
    assert.equal((await page.goto(s.base + path)).status(), status, path);
    assert.equal(await page.evaluate(() => Date.now()), s.now);
    return page.locator('main').innerText();
  };
  const jump = async (key, options) => {
    await s.jump(key, options);
    await context.clock.setFixedTime(new Date(s.now));
  };
  const home = await visit('/');
  assert.match(home, /14:00/);
  if (anonymous) {
    assert.doesNotMatch(home, /Testlaget|Rivalen/);
    assert.match(await visit('/spillere'), /Spiller 15/);
    assert.match(await visit('/brief'), /14:00/);
    assert.equal(s.served.calls.count('entry/'), 0);
    assert.deepEqual(errors, []);
    console.log(profile, 'U01 offentlig, ingen lagoppslag');
    return;
  }
  assert.match(home, /Spiller 7/);
  assert.match(await visit('/lag'), /Spiller 7/);
  assert.match(await visit('/brief'), /Spiller 28/);
  await visit('/nyheter');
  await visit('/spillere');
  await page.locator('#filter-search').fill('Spiller 15');
  const row = page.locator('#players-table tbody tr:visible').first();
  assert.match(await row.innerText(), /7[.,]1/);
  const gaps = profile === 'avvik';
  if (gaps) {
    const p = await json(s, '/api/planlegger.json');
    assert.equal(p.players.find(r => r.id === 15).form, null);
    await page.locator('#filter-search').fill('Spiller 7');
    const answer = page.waitForResponse(r => r.url().endsWith('/api/spiller/7'));
    await page.locator('#players-table [data-id="7"].js-spillerkort').click();
    assert.equal((await answer).status(), 503);
    await page.keyboard.press('Escape');
    await page.locator('#theme-toggle').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  }
  // Hold et ekte svar igjen mens brukeren forlater siden.
  const pending = Promise.withResolvers();
  const release = Promise.withResolvers();
  const done = Promise.withResolvers();
  await page.route('**/api/spiller/15', async route => {
    let response;
    try {
      response = await route.fetch({ timeout: 8000, maxRedirects: 0 });
    } catch (error) {
      pending.reject(error);
      return;
    }
    pending.resolve(response.status());
    await release.promise;
    try { await route.fulfill({ response }); } finally { done.resolve(); }
  });
  await page.locator('#filter-search').fill('Spiller 15');
  const [, , status] = await Promise.all([
    page.waitForRequest('**/api/spiller/15'),
    page.locator('#players-table [data-id="15"].js-spillerkort').click(),
    pending.promise,
  ]);
  assert.equal(status, 200);
  await visit('/lag');
  release.resolve();
  await done.promise;
  assert.equal(new URL(page.url()).pathname, '/lag');
  if (gaps) assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  console.log(profile, 'U02 varsel, pris og sent svar etter navigering', gaps ? '+ manglende svar, ukjent form og tema' : '');

  await jump('U03');
  await visit('/overganger');
  const confirmed = await plan(page, s);
  const kept = saved(s);
  console.log(profile, 'U03 tre POST 201, én DELETE 204. Bekreftet', confirmed);
  await jump('U04');
  await visit('/');
  const banner = page.locator('.banner').first();
  assert.ok(await banner.isVisible());
  assert.ok((await banner.boundingBox()).y < profiles[profile].viewport.height);
  await page.locator('[data-preparation]').click();
  await page.waitForURL(s.base + '/brief');
  assert.match(await page.locator('main').innerText(), /18:30/);
  await page.goBack();
  assert.ok(await banner.isVisible());
  console.log(profile, 'U04 varsel og flyttet kamp 18:30');

  await jump('U05-');
  await visit('/');
  const countdown = page.locator('[data-deadline]');
  assert.match(await countdown.innerText(), /1 sek/);
  await jump('U05');
  await page.getByText('Fristen er passert').first().waitFor();
  await jump('U05+');
  await visit('/lag');
  assert.equal((await json(s, '/api/planlegger.json')).basis.sourceGw, 2);
  await jump('U06');
  assert.match(await visit('/live'), /39/);
  await jump('U06', { cold: true });
  await visit('/', 503);
  assert.deepEqual(saved(s), kept);
  console.log(profile, 'U05–06 avsluttet nedtelling, R2, varm 39 og kald 503');

  await page.addInitScript(controlMinute);
  await jump('U07-');
  await visit('/live');
  const data = async () => JSON.parse(await page.locator('#live-data').textContent());
  assert.equal((await data()).totalLive, null);
  const delayed = await slowLive(page, jump);
  const afterDelay = await page.locator('#live-total').innerText();
  console.log(profile, 'U07 forsinket svar', delayed, 'siste visning', afterDelay);
  if (delayed.overlap) await visit('/live');
  assert.equal(await page.locator('#live-total').innerText(), '44');
  const captain = page.locator('#live-players tr[data-player="3"]');
  assert.equal(await captain.locator('.live-why strong').innerText(), 'Spiller 3');
  await captain.locator('.live-why').click();
  assert.match(await page.locator('#live-explanation-3').innerText(), /Mål/);
  await jump('U08');
  await visit('/live');
  assert.equal((await data()).totalReported, 44);
  await jump('U09');
  await visit('/live');
  assert.equal((await data()).bookedNet, null);
  assert.match(await page.locator('#live-total-label').innerText(), /Anslåtte lagpoeng/);
  assert.match(await page.locator('#live-status').innerText(), /Oppgjøret pågår/);
  await visit('/liga?league=777&rival=43');
  await visit('/innsikt');
  console.log(profile, 'U07–09 ufullstendig, anslag 44, rapportert 44 og uavstemt 66');
  await jump('U10');
  await visit('/live');
  assert.equal((await data()).bookedNet, 68);
  assert.match(await visit('/liga?league=777&rival=43'), /Rivalen/);
  const transfers = await visit('/overganger#scenarier');
  assert.match(transfers.replace(/\s+/g, ' '), /Hjemme revidert.*\+6.*\+3/);
  const bookmark = page.url();
  const older = await context.newPage();
  await older.goto(s.base + '/live');
  await jump('U11');
  assert.match(await visit('/'), /[Rr]unde 5/);
  await older.reload();
  assert.match(await older.locator('main').innerText(), /[Rr]unde 4/);
  await page.goto(bookmark);
  assert.match(await page.locator('#scenarier').innerText(), /[Rr]unde 3/);
  await visit('/innsikt');
  await jump('U12');
  await page.waitForFunction(() => navigator.serviceWorker.controller != null);
  await offline(browser, context, s, profile);
  assert.deepEqual(saved(s), kept);
  console.log(profile, 'U10–12 avregnet 68, historisk R3, aktiv R4, frist R5, frakoblet og tilbake');
  assert.deepEqual(errors, []);
  assert.deepEqual({ confirmed, ...delayed, afterDelay }, {
    confirmed: true, overlap: false, calls: 2, afterDelay: '44',
  }, 'U03 krever bekreftelse. U07 må avvise overlapp og vise siste oppdatering.');
}

async function main() {
  const profile = process.argv[2] ?? 'mobil';
  if (!Object.hasOwn(profiles, profile)) throw Error('Velg mobil, bred eller avvik');
  const anonymous = process.argv.includes('--anonymous');
  if (!anonymous) execFileSync(process.execPath, [fileURLToPath(import.meta.url), profile, '--anonymous'], { stdio: 'inherit' });
  const s = await startWeek(anonymous ? 'U01' : 'U02', { gaps: profile === 'avvik' });
  let browser;
  try {
    browser = await chromium.launch();
    await journey(browser, s, profile, anonymous);
  } finally {
    try { await browser?.close(); }
    finally { await s.close(); }
    const c = s.served.calls;
    assert.equal(c.browserBlocked + c.outside.length + c.blockedSockets + c.ai, 0);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
