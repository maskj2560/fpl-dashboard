/* global document, window, getComputedStyle */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newContext, withBrowserPreview } from './browser.mjs';
import { isMain } from './session.mjs';
import { previewWorld } from './world.mjs';

if (isMain(import.meta.url)) {
  const [mode, dir] = process.argv.slice(2);
  const cases = {
    recovery: 'live',
    failures: 'frist',
    basic: 'frist',
    compact: 'frist',
    rival: 'frist',
    busy: 'avspark',
    tom: 'tom',
    nede: 'nede',
    delvis: 'delvis',
    'uten-lag': 'uten-lag',
  };
  assert.ok(Object.hasOwn(cases, mode) && dir, 'Velg prøve og egen bevismappe');
  mkdirSync(dir, { recursive: true });
  const dataset = cases[mode];
  await withBrowserPreview({ dataset,
    ...(mode === 'busy' ? { now: Date.parse('2026-09-12T12:00:00Z') } : {}),
  }, async (browser, session) => {
    const run = { recovery, failures, basic, compact, rival, busy, tom: news, nede: news, delvis: news, 'uten-lag': unlinked }[mode];
    const { base, served, cache, world } = session;
    const report = { mode, dataset, chromium: browser.version(), errors: [] };
    async function profile(extra = {}) {
      const context = await newContext(browser, session, {
        serviceWorkers: 'block', reducedMotion: 'reduce', ...extra,
      });
      context.on('page', p => p.on('pageerror', err => report.errors.push(err.message)));
      context.setDefaultTimeout(5500);
      return context;
    }
    const shot = (page, label) => page.screenshot({ path: join(dir, mode + '-' + label + '.png') });
    const getJson = async path => {
      const response = await fetch(base + path);
      assert.equal(response.status, 200);
      return response.json();
    };
    try {
      await run();
      assert.deepEqual(report.errors, []);
      report.passed = true;
    } finally {
      const { outside, blockedSockets, browserBlocked, ai } = served.calls;
      report.outside = [outside.length, blockedSockets, browserBlocked, ai];
      writeFileSync(join(dir, mode + '.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report));
      assert.deepEqual(report.outside, [0, 0, 0, 0]);
    }

    // Langvarig FPL-feil på selve poengkilden. Ingen simulert HTTP-respons i nettleseren.
    async function recovery() {
      const path = '/api/live.json';
      assert.equal((await getJson(path)).totalLive, 44);
      session.advance(601000);
      served.fail('event/2/live/', 503);
      await getJson(path);
      await cache._flush();
      const context = await profile();
      const page = await context.newPage();
      await page.clock.install({ time: session.now - 1000 });
      await page.clock.pauseAt(session.now);
      await page.goto(base + '/live');
      const snapshot = () => page.evaluate(() => ({
        banners: [...document.querySelectorAll('.banner')].filter(b => b.offsetHeight).map(b => b.innerText),
        stamp: document.querySelector('#live-updated').innerText,
        warning: !document.querySelector('#live-source-warning').hidden,
        score: document.querySelector('#live-total').innerText,
      }));
      report.old = await snapshot();
      assert.ok(report.old.warning);
      assert.match(report.old.banners.join(' '), /Viser data fra kl. 14:00/);
      await shot(page, 'gammel');
      served.clearFailures();
      session.advance(30000);
      await page.clock.fastForward(30000);
      await getJson(path);
      await cache._flush();
      session.advance(30000);
      const response = page.waitForResponse('**/api/live.json');
      await page.clock.fastForward(30000);
      const api = await (await response).json();
      report.freshSource = api.sources.find(s => s.family === 'live');
      report.remaining = api.sources.filter(s => s.stale || s.error).map(s => s.label);
      assert.equal(report.freshSource.stale, false);
      await page.waitForFunction(() => !document.querySelector('#live-updated').innerText.includes('14:00'));
      report.new = await snapshot();
      await shot(page, 'frisk');
      assert.equal(report.new.score, '44');
      assert.equal(report.new.warning, report.remaining.length > 0);
      if (report.new.warning) {
        const text = await page.locator('#live-source-warning').innerText();
        assert.ok(report.remaining.every(label => text.includes(label)) && !text.includes('Spillerpoeng'));
      }
      assert.deepEqual(report.new.banners, []);
    }


    async function failures() {
      const context = await profile();
      const page = await context.newPage();
      const load = async (path, expected = 200) => {
        const response = await page.goto(base + path);
        assert.equal(response.status(), expected);
        await cache._flush();
        return page.locator('main').innerText();
      };
      const source = 'bootstrap-static/';
      served.fail(source, 503);
      const html = await load('/', 503);
      assert.match(html, /Vi får ikke hentet FPL-data nå/);
      report.css = await page.locator('main h1').evaluate(el => getComputedStyle(el).fontFamily);
      assert.match(report.css, /Archivo/i);
      await shot(page, '503');
      const api = await fetch(base + '/api/brief.json');
      assert.equal(api.status, 503);
      assert.match(api.headers.get('content-type'), /application\/json/);
      report.api = await api.json();
      assert.match(report.api.error, /ikke hentet FPL-data/);
      served.clearFailures();
      await load('/ukjent-side', 404);
      assert.ok(await page.locator('main a[href="/"]').first().isVisible());
      await load('/');
      const banners = () => page.locator('.banner:visible').allInnerTexts();
      assert.deepEqual(await banners(), []);
      const advance = ms => context.clock.setFixedTime(new Date(session.advance(ms)));
      await advance(3700000);
      served.fail(source, 503);
      await load('/');
      await load('/');
      report.before = await banners();
      assert.match(report.before.join(' '), /Viser data fra kl. 14:00/);
      await shot(page, 'gammel');
      const attempts = served.calls.count(source);
      served.clearFailures();
      await advance(29999);
      await load('/');
      assert.equal(served.calls.count(source), attempts);
      assert.deepEqual(await banners(), report.before);
      await advance(1);
      await load('/');
      assert.equal(served.calls.count(source), attempts + 1);
      await load('/');
      report.after = await banners();
      assert.deepEqual(report.after, []);
      await shot(page, 'frisk');

      await advance(-3730000);
      cache.clear();
      served.fail('/picks/', 503);
      const brief = await load('/brief');
      assert.match(brief, /Kunne ikke gjennomføre lagsjekken/);
      assert.match(brief, /14:15/);
      assert.ok(await page.locator('#lagsjekk a[href="/lag"]').isVisible());
      await shot(page, 'lagsjekk');
      served.clearFailures();
      cache.clear();
      assert.match(await load('/brief'), /Spiller 7/);
      await load('/innsikt');
      await advance(601000);
      await load('/live');
      report.historyAge = (await getJson('/api/live.json')).dataAlder;
      assert.equal(report.historyAge, 601);
      assert.deepEqual(await banners(), []);
      assert.equal(await page.locator('#live-total').innerText(), '44');
    }

    async function basic() {
      const context = await profile({ javaScriptEnabled: false });
      const page = await context.newPage();
      world.bootstrap.teams[0].code = 999991;
      world.bootstrap.elements.filter(p => p.team === 1).forEach(p => { p.team_code = 999991; });
      report.noJS = {};
      for (const path of ['/', '/brief', '/lag', '/spillere', '/overganger', '/live']) {
        await page.goto(base + path);
        const text = await page.locator('main').innerText();
        const buttons = await page.locator('button:visible:enabled').evaluateAll(nodes => nodes.map(n => n.id || n.className));
        report.noJS[path] = { buttons, placeholders: await page.locator('.club-fallback:visible').count() };
        assert.deepEqual(buttons, []);
        if (['/', '/brief', '/lag'].includes(path)) {
          assert.match(text, /14:15/);
          assert.match(text, /Spiller 7/);
        }
        if (path === '/brief') {
          assert.match(text, /50\s*%/);
          assert.match(text, /Spiller 28/);
          const link = page.getByRole('link', { name: 'Abonner på frister og kamper' });
          const rect = await link.boundingBox();
          assert.ok(rect.y + rect.height < 780 && rect.height >= 44);
          report.calendarRect = rect;
          const url = new URL(await link.getAttribute('href'));
          assert.equal(url.protocol, 'webcal:');
          assert.equal(url.host, new URL(base).host);
          const ics = await fetch(base + url.pathname);
          assert.equal(ics.status, 200);
          assert.match(await ics.text(), /20260910T121500Z/);
        }
        if (path === '/lag') {
          assert.ok(report.noJS[path].placeholders > 0);
          assert.match(text, /Spiller 3/);
          assert.equal(await page.locator('img[src*="999991"]').count(), 0);
        }
        if (path === '/overganger') assert.match(text, /Slå på JavaScript/);
        if (path === '/live') {
          assert.match(text, /44/);
          assert.doesNotMatch(text, /Åpne en spiller/);
        }
        await shot(page, 'html-' + (path.slice(1) || 'hjem'));
      }
      const withJS = await profile();
      const live = await withJS.newPage();
      let failed = 0;
      await live.route('**/img/clubs/**', route => {
        failed++;
        return route.fulfill({ status: 404, body: '' });
      });
      for (const path of ['/lag', '/live']) {
        const before = failed;
        await live.goto(base + path);
        const root = live.locator(path === '/lag' ? '.pitch' : '#live-players');
        await root.locator('.club-fallback').first().waitFor();
        await root.locator('img').first().waitFor({ state: 'detached' });
        assert.match(await root.innerText(), /Spiller 3/);
        assert.ok(failed > before);
        report[path] = { missing: failed - before, placeholders: await root.locator('.club-fallback').count() };
        await shot(live, '404-' + path.slice(1));
      }
    }



    async function compact() {
      const context = await profile();
      const page = await context.newPage();
      const find = selector => page.locator(selector);
      const get = path => page.goto(base + path);
      const steps = report.steps = {};
      const record = async (task, name, gesture) => {
        await gesture();
        (steps[task] ??= []).push(name);
      };
      const tap = (task, selector) => record(task, selector, () => find(selector).click());
      const measure = async selector => Math.round((await find(selector).boundingBox()).height);
      await get('/');
      report.chrome = { header: await measure('body > header'), nav: await measure('body > header nav') };
      await tap('sjekk', '[data-preparation]');
      assert.match(await find('.brief-heading').innerText(), /Runde 3.*14:15/);
      report.brief = { heading: await measure('.brief-heading'), basis: await measure('#lagsjekk > .hint:first-of-type') };
      await tap('sjekk', '#lagsjekk a[href="/lag#spiller-7"]');
      await page.waitForURL('**/lag#spiller-7');
      assert.match(await find('#spiller-7').innerText(), /Visekaptein\s+Usikker/);
      const player = await find('#spiller-7').boundingBox();
      report.retainedPlayer = { top: Math.round(player.y), height: Math.round(player.height) };
      await tap('sjekk', 'nav a[href="/spillere"]');
      for (const id of [3, 7]) {
        await record('duell', 'Velg ' + id, () => find('#players-table tr[data-id="' + id + '"] input').check());
      }
      await tap('duell', '#duell-start');
      await find('#duell').waitFor();
      await find('#filter-search').fill('Spiller 28');
      report.afterFilter = await find('#duell-slots .js-spillerkort').allInnerTexts();
      assert.deepEqual(report.afterFilter, ['Spiller 3', 'Spiller 7']);
      await get('/overganger');
      await tap('plan', '#planner-load');
      await record('plan', 'Selg 15', () => find('#planner-out').selectOption('15'));
      await record('plan', 'Søk 23', () => find('#planner-search').fill('Spiller 23'));
      await tap('plan', '#planner-hits button');
      assert.equal(await find('#planner-event').inputValue(), '3');
      const name = 'Kompakt lokal prøve';
      await record('plan', 'Navn', () => find('#planner-name').fill(name));
      const reply = page.waitForResponse('**/api/scenarier');
      await tap('plan', '#planner-save-btn');
      report.saved = (await reply).status();
      assert.equal(report.saved, 201);
      const row = page.getByRole('button', { name: 'Slett ' + name });
      await row.waitFor();
      const confirmation = page.waitForEvent('dialog').then(async d => {
        assert.equal(d.type(), 'confirm');
        await d.dismiss();
        report.cancel = true;
      });
      await Promise.all([row.click(), confirmation]);
      await page.reload();
      assert.ok(await row.isVisible());
      await get('/liga');
      await tap('liga', '#ligatabell a[href*="rival=43"]');
      assert.match(await find('#rival h3').first().innerText(), /Rivalen/);
      await get('/live');
      await tap('live', 'tr[data-player="3"] .live-why');
      report.captain = await find('#live-explanation-3').innerText();
      assert.match(report.captain, /12 spillerpoeng × 2 = 24 rapportert/);
      await get('/brief');
      await tap('hurtig', '#lagsjekk a[href="/overganger?ut=7#planlegger"]');
      await find('#planner-out').waitFor();
      assert.equal(await find('#planner-out').inputValue(), '7');
    }

    async function rival() {
      const { standings, history } = world;
      const rows = standings.standings.results;
      const first = rows.find(r => r.entry === 43);
      const other = { ...first, id: 3, entry: 98765, entry_name: 'Havnebyen', rank: 3, last_rank: 3 };
      history[other.entry] = structuredClone(history[first.entry]);
      rows.push(other);
      const league = '/liga?league=' + standings.league.id;
      const key = 'fpl-rival:' + standings.league.id;
      const context = await profile();
      const page = await context.newPage();
      await page.goto(base + '/');
      await page.evaluate(key => {
        localStorage.setItem(key, '98765');
        localStorage.setItem('fpl-rival', '98765');
        localStorage.setItem('fpl-theme', 'blå');
      }, key);
      report.steps = [];
      const verify = async (tab, who) => {
        const url = new URL(tab.url());
        const selected = await tab.locator('#rival-select').inputValue();
        const row = await tab.locator('#ligatabell tr.row-rival a').innerText();
        const analysis = await tab.locator('#rival h3').first().innerText();
        report.steps.push([url.search, selected, row, analysis]);
        assert.equal(url.searchParams.get('league'), String(standings.league.id));
        assert.equal(url.searchParams.get('rival'), String(who.entry));
        assert.equal(selected, String(who.entry));
        assert.equal(row, who.entry_name);
        assert.equal(analysis, 'Mitt lag mot ' + row);
      };
      await page.goto(base + league);
      const scoped = 'fpl-rival:v2:' + await page.locator('#rival-form').getAttribute('data-scope');
      assert.notEqual(scoped, 'fpl-rival:v2:null');
      assert.equal(await page.evaluate(key => localStorage.getItem(key), scoped), null);
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
      assert.ok(!page.url().includes('98765'));
      const pick = async (tab, who) => {
        await tab.locator('#ligatabell a[href*="rival=' + who.entry + '"]').click();
        await tab.waitForURL(url => url.searchParams.get('rival') === String(who.entry));
        await verify(tab, who);
      };
      for (const blocked of [false, true]) {
        const tab = await context.newPage();
        if (blocked) await tab.addInitScript(() => Object.defineProperty(window, 'localStorage', {
          get() { throw new Error('Lagring blokkert'); },
        }));
        await tab.goto(base + league + '&rival=43');
        await verify(tab, first);
        await pick(tab, other);
        const copy = await context.newPage();
        await copy.goto(tab.url());
        await verify(copy, other);
        await copy.close();
        await tab.goBack();
        await verify(tab, first);
        await tab.close();
      }
      await page.goto(base + league + '&rival=98765');
      await verify(page, other);
      rows.pop();
      cache.clear();
      let redirects = 0;
      page.on('request', req => { if (req.isNavigationRequest()) redirects++; });
      await page.reload();
      await verify(page, first);
      assert.equal(redirects, 1);
      assert.equal(await page.evaluate(key => localStorage.getItem(key), scoped), null);
      await page.getByText('Vis plass og poeng per runde').click();
      const table = page.getByRole('table', { name: 'Plass og poeng bak sesonggrafen' });
      const values = table.locator('tr.row-me');
      report.series = await values.allInnerTexts();
      assert.match(report.series[0], /80$/);
      assert.match(report.series[1], /124$/);
      const graph = page.locator('.league-graph polyline[stroke="var(--accent-text)"]');
      report.points = await graph.getAttribute('points');
      assert.equal(report.points.split(' ').length, 2);
      await page.goto(base + '/innsikt');
      await page.locator('a[href="#kapteinsfasit"]').click();
      report.insight = await page.locator('#kapteinsfasit tbody tr').allInnerTexts();
      assert.ok(report.insight.some(text => /^2\s+L01\s+Spiller 3\s+12 p/.test(text)));
      assert.ok(report.insight.some(text => /^1\s+L01\s+Spiller 3\s+6 p\s+Spiller 7 10 p Bom/.test(text)));
      rows.push(other);
      cache.clear();
      await page.goto(base + league + '&rival=98765');
      assert.equal(await page.evaluate(key => localStorage.getItem(key), scoped), '98765');
      world.bootstrap.season = '2027/28';
      cache.clear();
      await page.goto(base + league);
      assert.equal(await page.locator('#rival-select').inputValue(), '43');
      await pick(page, other);
      delete world.bootstrap.season;
      world.bootstrap.events[0].deadline_time = '2026-01-01T12:00:00Z';
      cache.clear();
      await page.goto(base + league);
      assert.equal(await page.locator('#rival-form').getAttribute('data-scope'), null);
      assert.equal(await page.locator('#rival-select').inputValue(), '43');
      await pick(page, other);
      await page.goto(base + league);
      assert.equal(await page.locator('#rival-select').inputValue(), '43');
      assert.equal(await page.evaluate(() => localStorage.getItem('null')), null);
    }


    // Klokkene flyttes sammen. Første avspark etter 60 s, deretter 30 s sikkerhetsmargin.
    // Svarene går via appen. Ett tidligere svar og ett 503-svar settes inn i nettleseren.
    async function busy() {
      const context = await profile();
      const page = await context.newPage();
      const start = session.now;
      const move = async ms => {
        session.advance(ms);
        await page.clock.fastForward(ms);
        assert.equal(await page.evaluate(() => Date.now()), session.now);
      };
      await page.clock.install({ time: start - 5000 });
      await page.clock.pauseAt(start);
      const calls = report.calls = [];
      const errors = [];
      const find = selector => page.locator(selector);
      const status = find('#live-status');
      const score = find('#live-total');
      const row = id => find('#live-players tr[data-player="' + id + '"]');
      const reason = find('#live-explanation-3');
      const gate = Promise.withResolvers();
      await page.route('**/api/live.json', async route => {
        calls.push(session.now - start);
        if (calls.length === 3) {
          await gate.promise;
          return route.fulfill({ json: earlier });
        }
        if (calls.length === 4) return route.fulfill({ status: 503 });
        return route.continue();
      });
      const expect = async (selector, text) => page.waitForFunction(([selector, text]) =>
        document.querySelector(selector).textContent.includes(text), [selector, text]);
      const snapshot = async label => {
        report[label] = await page.evaluate(() => {
          const rows = [...document.querySelectorAll('#live-players tr[data-player]')];
          const focused = document.activeElement;
          return {
            order: rows.map(r => r.dataset.player),
            focused: focused.closest('tr')?.dataset.player, top: Math.round(window.scrollY),
            y: Math.round(focused.getBoundingClientRect().top),
            stampHeight: Math.round(document.querySelector('#live-updated').getBoundingClientRect().height),
            total: document.querySelector('#live-total').innerText,
            reported: document.querySelector('#live-reported').innerText,
            stamp: document.querySelector('#live-updated').innerText,
            games: document.querySelectorAll('.match-live').length,
            sorted: document.querySelector('#live-players [aria-sort="descending"]')?.innerText,
            expanded: document.querySelector('tr[data-player="3"] .live-why').getAttribute('aria-expanded'),
          };
        });
      };
      const next = async (selector, expected) => {
        cache.clear();
        const count = calls.length;
        await move(59999);
        assert.equal(calls.length, count);
        await move(1);
        await expect(selector, expected);
        assert.equal(calls.length, count + 1);
      };
      await page.goto(base + '/live');
      assert.match(await status.innerText(), /neste avspark/);
      assert.equal(await score.innerText(), '0');
      await shot(page, 'venter');
      await move(89999);
      assert.deepEqual(calls, []);
      const active = previewWorld('live', start);
      world.fixtures = active.fixtures;
      world.live = active.live;
      cache.clear();
      const initial = page.waitForResponse('**/api/live.json');
      await move(1);
      const earlier = await (await initial).json();
      await expect('#live-status', 'Kamper pågår');
      assert.equal(calls.length, 1);
      assert.equal(await score.innerText(), '44');
      assert.equal(await find('#live-reported').innerText(), '40');
      assert.match(await find('.bps-mine').first().innerText(), /Spiller 3/);
      await shot(page, 'lørdag');
      await find('#live-players button').filter({ hasText: /^Bidrag$/ }).click();
      await row(3).locator('button').click();
      assert.match(await reason.innerText(), /20 rapportert \+ 4 anslått bonus = 24/);
      await row(1).locator('button').focus();
      await snapshot('first');
      const bps = world.fixtures.filter(f => f.event === 2).flatMap(f => f.stats).find(s => s.identifier === 'bps');
      bps.a.find(p => p.element === 3).value = 39;
      const changed = world.live[2].elements.find(x => x.id === 7);
      changed.stats.total_points = 27;
      changed.explain[0].stats.push({ identifier: 'goals_scored', value: 5, points: 25 });
      await next('#live-total', '71');
      assert.match(await reason.innerText(), /20 rapportert \+ 6 anslått bonus = 26/);
      await snapshot('second');
      assert.equal(report.second.reported, '65');
      assert.equal(report.second.order[0], '7');
      await shot(page, 'flyttet');
      cache.clear();
      const delayed = page.waitForRequest('**/api/live.json');
      await move(60000);
      await delayed;
      await move(125000);
      assert.equal(calls.length, 3);
      const rejected = page.waitForResponse('**/api/live.json');
      gate.resolve();
      await rejected;
      await expect('#live-updated', 'mislyktes');
      await snapshot('old');
      assert.equal(await score.innerText(), '71');
      await move(59999);
      assert.equal(calls.length, 3);
      const failure = page.waitForResponse('**/api/live.json');
      await move(1);
      assert.equal((await failure).status(), 503);
      await page.waitForFunction(() => document.querySelector('#live-updated').textContent.includes('Prøver igjen'));
      await snapshot('failed');
      assert.equal(await score.innerText(), '71');
      bps.a.find(p => p.element === 3).value = 30;
      await next('#live-total', '69');
      await snapshot('restored');
      assert.doesNotMatch(report.restored.stamp, /mislyktes/);
      assert.match(await reason.innerText(), /20 rapportert \+ 4 anslått bonus = 24/);
      for (const match of world.fixtures.filter(f => f.event === 2)) match.finished_provisional = true;
      await next('#live-status', 'Ingen kamper pågår');
      await snapshot('end');
      assert.equal(report.end.games, 0);
      await move(180000);
      assert.deepEqual(calls, [90000, 150000, 210000, 395000, 455000, 515000]);
      for (const state of ['second', 'old', 'failed', 'restored', 'end']) {
        const observation = report[state];
        // Nettleseren kompenserer for høyere varseltekst over tabellen ved å holde raden i ro.
        const anchored = ['failed', 'old'].includes(state)
          ? Math.abs(observation.y - report.second.y) <= 1 &&
            Math.abs((observation.top - report.first.top) - (observation.stampHeight - report.first.stampHeight)) <= 1
          : Math.abs(observation.top - report.first.top) <= 1;
        if (observation.focused !== '1' || observation.expanded !== 'true' ||
          observation.sorted !== 'Bidrag' || !anchored || observation.y < 0 || observation.y > 730) errors.push(state);
      }
      world.fixtures = world.fixtures.filter(f => f.event !== 2);
      served.fail('/picks/', 503);
      cache.clear();
      await page.goto(base + '/live');
      await shot(page, 'blank');
      assert.equal(await find('#live-matches .match').count(), 0);
      assert.match(await find('#live-matches').innerText(), /Ingen kampdata/);
      assert.equal(await find('#live-no-players').isVisible(), true);
      assert.equal(await find('#live-bonus-guide').isVisible(), false);
      assert.equal(await find('#live-player-scroll').isVisible(), false);
      await move(180000);
      assert.equal(calls.length, 6);
      assert.deepEqual(errors, []);
    }


    async function news() {
      const page = await (await profile()).newPage();
      await page.goto(base + '/nyheter');
      const expected = { tom: [2, /Fant ingen saker/], nede: [0, /Kunne ikke hente nyheter/], delvis: [1, /Haugen/] };
      const [observed, message] = expected[dataset];
      report.coverage = await page.locator('.page-head > p').first().innerText();
      assert.match(report.coverage, new RegExp(observed + ' av 2 kilder svarte'));
      assert.match(await page.locator('.news-stream').innerText(), message);
      report.rss = served.calls.rss;
      assert.equal(served.calls.rss.filter(r => r.status === 200).length, observed);
      assert.equal(await page.locator('.news-list li').count(), dataset === 'delvis' ? 1 : 0);
      if (dataset === 'delvis') {
        assert.equal(await page.locator('.news-list li a').getAttribute('href'), 'https://example.invalid/artikkel/0');
      }
      await shot(page, 'nyheter');
      await page.locator('main a[href="/brief"]').first().click();
      await page.waitForURL(base + '/brief');
    }

    async function unlinked() {
      const page = await (await profile()).newPage();
      await page.goto(base + '/brief');
      const text = await page.locator('main').innerText();
      assert.doesNotMatch(text, /Kunne ikke gjennomføre lagsjekken/);
      await page.getByRole('link', { name: 'Koble til laget ditt' }).first().click();
      await page.waitForURL(base + '/lag');
      assert.match(await page.locator('main').innerText(), /FPL_TEAM_ID/);
      await shot(page, 'oppsett');
      await page.locator('main a[href="/spillere"]').click();
      await page.waitForURL(base + '/spillere');
      assert.ok(await page.locator('#players-table').isVisible());
      report.personalRequests = served.calls.count('entry/');
      assert.equal(report.personalRequests, 0);
    }
  });
}
