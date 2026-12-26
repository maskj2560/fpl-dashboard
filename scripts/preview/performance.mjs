/* global window, document, caches, MutationObserver, requestAnimationFrame */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { cpus, release } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, newContext } from './browser.mjs';
import { startPreview } from './session.mjs';

const repetitions = 5;
const selectors = {
  count: '#filter-count',
  search: '#filter-search',
  modal: '#spillerkort',
  card: '#spillerkort-body .kort-topp',
  liveRows: '#live-players tbody',
};
export async function runPerformance([dataset = 'standard', source = '.', output = '-'] = process.argv.slice(2)) {
  const session = await startPreview({ dataset, root: resolve(source) });
  let browser;
  const allRequests = [];
  const pageErrors = [];
  const blockedRequests = new Set();

  function observePerformance() {
    const entries = { longtask: [], 'layout-shift': [] };
    const observers = Object.keys(entries).map((type) => {
      const observer = new PerformanceObserver((list) => entries[type].push(...list.getEntries()));
      observer.observe({ type, buffered: true });
      return [type, observer];
    });

    // Element Timing viser når overskriften tegnes, også om FCP er et ikon.
    const headings = new MutationObserver(() => {
      const h1 = document.querySelector('main h1');
      if (h1) {
        h1.setAttribute('elementtiming', 'title');
        headings.disconnect();
      }
    });
    headings.observe(document, { childList: true, subtree: true });
    const titles = new PerformanceObserver(list => {
      const title = list.getEntries().find(entry => entry.identifier === 'title');
      if (title) window.previewPerf.titleMs = title.startTime;
    });
    titles.observe({ type: 'element', buffered: true });
    window.previewPerf = {
      segment(start = 0) {
        for (const [type, observer] of observers) entries[type].push(...observer.takeRecords());
        const tasks = entries.longtask.filter((entry) => entry.startTime >= start);
        const shifts = entries['layout-shift'].filter((entry) => entry.startTime >= start);
        return {
          longTasks: tasks.length,
          longestTaskMs: Math.max(0, ...tasks.map((entry) => entry.duration)),
          cumulativeLayoutShift: shifts
            .filter((entry) => !entry.hadRecentInput)
            .reduce((total, entry) => total + entry.value, 0),
          shiftsIncludingInput: shifts.reduce((total, entry) => total + entry.value, 0),
        };
      },
    };
  }

  async function openPage(worker = 'block', trackLive = false) {
    const context = await newContext(browser, session, { nativePerformance: true, serviceWorkers: worker });
    context.on('request', (request) => {
      const url = new URL(request.url());
      if (url.origin !== session.base) blockedRequests.add(url.origin);
      else allRequests.push({ path: url.pathname, method: request.method() });
    });
    await context.addInitScript(observePerformance);
    if (trackLive) {
      await context.addInitScript(() => {
        // Gammel klient bruker intervall, ny klient planlegger på nytt etter svar.
        const pending = new Map();
        for (const kind of ['Interval', 'Timeout']) {
          const start = window['set' + kind];
          const stop = window['clear' + kind];
          window['set' + kind] = (callback, delay, ...args) => {
            if (delay !== 60_000) return start(callback, delay, ...args);
            const fire = () => {
              if (kind === 'Timeout') {
                stop(id);
                pending.delete(id);
              }
              return callback(...args);
            };
            const id = start(fire, delay);
            pending.set(id, fire);
            return id;
          };
          window['clear' + kind] = id => {
            pending.delete(id);
            return stop(id);
          };
        }
        window.previewLiveIntervals = pending;
      });
    }

    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror', (error) => pageErrors.push(error.message));
    return { context, page };
  }

  async function navigate(page, route, readySelector) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const baseline = new Map((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
    const response = await page.goto(session.base + route);
    assert.equal(response.status(), 200);
    await page.locator('main h1').waitFor({ state: 'visible' });
    await page.locator(readySelector).first().waitFor({ state: 'visible' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0);
    await page.waitForFunction(() => window.previewPerf.titleMs > 0);
    // Drakter og klubbmerker kan starte etter FCP. Ta med ferdige bildeoverføringer.
    if (route === '/spillere') {
      await page.waitForFunction(() => {
        const table = document.getElementById('players-table');
        if (!table.querySelector('[data-row-shirt]')) return true;
        const edge = table.parentElement.getBoundingClientRect().bottom;
        return [...table.querySelectorAll('tr:not([hidden]) [data-row-shirt]')].every(slot =>
          slot.getBoundingClientRect().top >= edge) &&
          [...table.querySelectorAll('img.shirt-img, img.club-img')].every(img => img.complete);
      });
    }
    const observed = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const resources = performance.getEntriesByType('resource');
      const font = resources.find((entry) => entry.name.includes('.woff2'));
      const timings = [nav, ...resources];
      return {
        firstContentfulPaintMs: performance.getEntriesByName('first-contentful-paint')[0].startTime,
        headingPaintMs: window.previewPerf.titleMs,
        responseStartMs: nav.responseStart,
        requestToFirstByteMs: nav.responseStart - nav.requestStart,
        documentDownloadMs: nav.responseEnd - nav.responseStart,
        responseEndToDomInteractiveMs: nav.domInteractive - nav.responseEnd,
        documentTransferBytes: nav.transferSize,
        resourceTimingTransferBytes: timings.reduce((total, entry) => total + entry.transferSize, 0),
        resourceTimingEncodedBodyBytes: timings.reduce((total, entry) => total + entry.encodedBodySize, 0),
        serviceWorkerEntries: timings.filter((entry) => entry.workerStart > 0).length,
        domElements: document.querySelectorAll('*').length,
        playerTableRows: document.querySelectorAll('#players-table tbody tr').length,
        visiblePlayerRows: document.querySelectorAll('#players-table tbody tr:not([hidden])').length,
        fontResponseEndMs: font?.responseEnd ?? null,
        ...window.previewPerf.segment(),
      };
    });
    const end = new Map((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
    await cdp.detach();
    const durationMs = (name) => (end.get(name) - baseline.get(name)) * 1000;
    return {
      ...observed,
      chromiumScriptDurationMs: durationMs('ScriptDuration'),
      chromiumStyleDurationMs: durationMs('RecalcStyleDuration'),
      chromiumLayoutDurationMs: durationMs('LayoutDuration'),
    };
  }

  async function action(page, { event, trigger, ready, fire }) {
    await page.evaluate(({ event, trigger }) => {
      window.previewActionStart = undefined;
      const mark = (input) => {
        if (!input.target.closest(trigger)) return;
        window.previewActionStart = performance.now();
        window.removeEventListener(event, mark, true);
      };
      window.addEventListener(event, mark, true);
    }, { event, trigger });

    await fire();
    await page.waitForFunction(ready);
    return page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const start = window.previewActionStart;
        if (start == null) throw new Error('Mangler starthendelse');
        resolve({
          elapsedMs: performance.now() - start,
          ...window.previewPerf.segment(start),
        });
      }));
    }));
  }

  async function playerActions(page) {
    const search = page.locator(selectors.search);
    await search.fill('spiller ');
    const filter = await action(page, {
      event: 'input',
      trigger: selectors.search,
      fire: () => search.press('1'),
      ready: () => {
        const rows = [...document.querySelectorAll('#players-table tbody tr:not([hidden])')];
        return rows.length > 0 && rows.every((row) => row.dataset.name.includes('spiller 1'));
      },
    });
    await search.fill('');
    const header = page.getByRole('columnheader', { name: 'Form', exact: true });
    const button = header.getByRole('button');
    const form = await button.count() ? button : header;
    const sort = await action(page, {
      event: 'keydown',
      trigger: 'th[data-type]',
      fire: () => form.press('Enter'),
      ready: () => document.querySelector('#players-table th[aria-sort="descending"]')?.textContent === 'Form',
    });
    const first = page.locator('#players-table tbody tr:not([hidden]) .js-spillerkort').first();
    const record = {
      sortedFirstId: Number(await first.getAttribute('data-id')),
      filter, sort,
    };

    async function openCard() {
      return action(page, {
        event: 'click',
        trigger: '.js-spillerkort',
        fire: () => first.click(),
        ready: () => !document.querySelector('#spillerkort').hidden &&
          document.querySelector('#spillerkort-body .kort-topp'),
      });
    }
    const bestForm = Math.max(...session.world.bootstrap.elements.map((player) => Number(player.form)));
    const sortedPlayer = session.world.bootstrap.elements.find((player) => player.id === record.sortedFirstId);
    assert.equal(Number(sortedPlayer.form), bestForm);
    const before = session.served.calls.count('element-summary');
    const cardRequests = () => allRequests.filter(({ path }) => path === '/api/spiller/' + record.sortedFirstId).length;
    const beforeRequests = cardRequests();
    record.cardCold = await openCard();
    assert.equal(cardRequests() - beforeRequests, 1);
    assert.equal(session.served.calls.count('element-summary') - before, 1);
    await page.keyboard.press('Escape');
    await page.locator(selectors.modal).waitFor({ state: 'hidden' });
    assert.equal(await first.evaluate((button) => document.activeElement === button), true);

    record.cardRepeat = await openCard();
    assert.equal(cardRequests() - beforeRequests, 1);
    assert.equal(session.served.calls.count('element-summary') - before, 1);
    await page.keyboard.press('Escape');
    await page.locator(selectors.modal).waitFor({ state: 'hidden' });

    const unknown = await page.evaluate(() => fetch('/api/spiller/999999').then(response => response.status));
    assert.equal(unknown, 404);
    assert.equal(session.served.calls.count('element-summary') - before, 1);
    record.elementSummaryCalls = 1;
    record.unknownIdStatus = unknown;
    return record;
  }

  async function primeWorker(page, route, readySelector) {
    await navigate(page, route, readySelector);
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
    await navigate(page, route, readySelector);
    await page.waitForFunction(async () => {
      const stylesheet = document.querySelector('link[rel=stylesheet]');
      const script = document.querySelector('script[src*="app.js"]');
      return stylesheet && script && await caches.match(stylesheet.href) && await caches.match(script.src);
    });
  }

  async function liveTick(page) {
    const response = page.waitForResponse((result) => new URL(result.url()).pathname === '/api/live.json');
    const start = await page.evaluate(() => {
      if (window.previewLiveIntervals.size !== 1) throw new Error('Forventet nøyaktig ett live-intervall');
      const rows = document.querySelector('#live-players tbody');
      delete rows.dataset.previewUpdated;
      const observer = new MutationObserver(() => {
        rows.dataset.previewUpdated = 'yes';
        observer.disconnect();
      });
      observer.observe(rows, { childList: true });
      const now = performance.now();
      window.previewLiveIntervals.values().next().value();
      return now;
    });
    const res = await response;
    assert.equal(res.status(), 200);
    await page.locator(selectors.liveRows + '[data-preview-updated=yes]').waitFor();
    const timing = await page.evaluate((start) => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve({
        elapsedMs: performance.now() - start,
        liveIntervals: window.previewLiveIntervals.size,
        ...window.previewPerf.segment(start),
      })));
    }), start);
    assert.equal(timing.liveIntervals, 1);
    const live = await res.json();
    const points = live.bookedNet ?? live.totalLive;
    // I disse tre prøveverdenene har R2 verken poengtrekk eller utestående bonus.
    if (['standard', 'stor', 'frist'].includes(dataset)) {
      const raw = session.world.live[2].elements;
      const expected = session.world.picks[2].picks.reduce((sum, pick) =>
        sum + pick.multiplier * raw.find(el => el.id === pick.element).stats.total_points, 0);
      assert.equal(points, expected);
    }
    assert.equal(await page.locator('#live-total').innerText(), String(points));
    assert.equal(await page.locator('#live-players tbody tr:not(.live-explanation)').count(), live.myPlayers.length);
    return { ...timing, points, jsonBytes: (await res.body()).length };
  }

  async function counters(cdp) {
    await cdp.send('HeapProfiler.collectGarbage');
    const counts = await cdp.send('Memory.getDOMCounters');
    const detached = await cdp.send('DOM.getDetachedDomNodes').catch(() => null);
    return { ...counts, detachedRoots: detached?.detachedNodes.length ?? null };
  }

  async function stress(page, exercise) {
    const cdp = await page.context().newCDPSession(page);
    try {
      await exercise(page);
      const before = await counters(cdp);
      for (let i = 0; i < 20; i++) await exercise(page);
      return { additionalIterations: 20, before, after: await counters(cdp) };
    } finally {
      await cdp.detach();
    }
  }

  async function longSession() {
    const { context, page } = await openPage('block', true);
    const start = allRequests.length;
    const summaryStart = session.served.calls.count('element-summary');
    try {
      await navigate(page, '/spillere', selectors.count);
      const search = page.locator(selectors.search);
      const toggle = page.locator('#filter-toggle');
      if (await toggle.count()) await toggle.click();
      const position = page.locator('#filter-position');
      await position.selectOption('3');
      await search.fill('Spiller 15');
      const filtered = page.locator('#players-table tbody tr:not([hidden])');
      assert.equal(await filtered.evaluateAll(rows => rows.length > 0 &&
        rows.every(row => row.dataset.pos === '3' && row.dataset.name.includes('spiller 15'))), true);
      await position.selectOption('');
      if (await toggle.count()) await toggle.click();
      const players = await stress(page, async () => {
        await search.fill('zzz');
        await page.locator('#players-empty').waitFor();
        await search.fill('');
        const first = filtered.locator('.js-spillerkort').first();
        await first.click();
        await page.locator(selectors.card).waitFor();
        await page.keyboard.press('Escape');
        await page.locator(selectors.modal).waitFor({ state: 'hidden' });
        assert.equal(await first.evaluate(button => document.activeElement === button), true);
      });
      const upstreamCards = session.served.calls.count('element-summary') - summaryStart;
      assert.ok(upstreamCards <= 1);
      await page.locator('#theme-toggle').click();
      const theme = await page.locator('html').getAttribute('data-theme');
      assert.equal(theme, 'light');
      await page.goto(session.base + '/overganger#planlegger');
      await page.locator('#planner-load').click();
      await page.locator('#planner-out').selectOption('15');
      await page.locator('#planner-search').fill('Spiller 23');
      await page.locator('#planner-hits button').first().click();
      const name = 'Lokal ytelsesprøve';
      await page.locator('#planner-name').fill(name);
      const save = page.waitForResponse(r => r.url().endsWith('/api/scenarier') && r.request().method() === 'POST');
      await page.locator('#planner-save-btn').click();
      assert.equal((await save).status(), 201);
      await page.locator('.scenario').filter({ hasText: name }).waitFor();
      const { scenarios } = JSON.parse(await readFile(resolve(session.dataDir, 'scenarios.json'), 'utf8'));
      assert.equal(scenarios.length, 1);
      assert.equal(scenarios[0].name, name);
      assert.deepEqual(scenarios[0].moves, [{ out: 15, in: 23 }]);

      await navigate(page, '/live', selectors.liveRows);
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
      const live = await stress(page, liveTick);
      const api = allRequests.slice(start).filter(({ path }) => path.startsWith('/api/'));
      const requests = Object.fromEntries(Object.entries(Object.groupBy(api, r => r.method + ' ' + r.path))
        .map(([key, group]) => [key, group.length]));
      assert.equal(requests['GET /api/live.json'], 21);
      assert.equal(requests['POST /api/scenarier'], 1);
      assert.equal(api.filter(r => r.path.startsWith('/api/spiller/')).length, 1);
      return { players, live, upstreamCards, theme, saved: scenarios[0].moves, requests };
    } finally {
      await context.close();
    }
  }

  function makeCurrentRoundLive() {
    const current = session.world.bootstrap.events.find((event) => event.is_current);
    const match = session.world.fixtures.find((fixture) => fixture.event === current.id);
    current.finished = false;
    current.data_checked = false;
    Object.assign(match, { started: true, finished: false, finished_provisional: false, minutes: 65 });
  }

  function summarize(records) {
    const result = {};
    for (const name of Object.keys(records[0])) {
      const values = records.map((sample) => sample[name]);
      if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) continue;
      values.sort((a, b) => a - b);
      const round = (number) => Number(number.toFixed(3));
      result[name] = { median: round(values[Math.floor(values.length / 2)]), min: round(values[0]), max: round(values.at(-1)) };
    }
    return result;
  }

  try {
    browser = await chromium.launch();
    const routes = {};
    for (const [route, ready] of [['/spillere', selectors.count], ['/live', selectors.liveRows]]) {
      if (route === '/live') makeCurrentRoundLive();
      const phases = { cold: [], warm: [], serviceWorker: [] };
      const actions = [];
      for (let i = 0; i < repetitions; i++) {
        await session.cache.clear();
        const elementsBeforeList = session.served.calls.count('element-summary');
        for (const mode of ['cold', 'warm', 'serviceWorker']) {
          const requestsStart = allRequests.length;
          const fplStart = session.served.calls.fpl.length;
          const { context, page } = await openPage(mode === 'serviceWorker' ? 'allow' : 'block', route === '/live');
          try {
            if (mode === 'serviceWorker') await primeWorker(page, route, ready);
            const fplMeasured = session.served.calls.fpl.length;
            const requestsMeasured = allRequests.length;
            const measured = await navigate(page, route, ready);
            if (mode === 'serviceWorker') assert.ok(measured.serviceWorkerEntries > 0);
            phases[mode].push({
              ...measured,
              observedBrowserRequests: allRequests.length - requestsMeasured,
              upstreamFixtureCalls: session.served.calls.fpl.length - fplMeasured,
              allBrowserRequestsIncludingPriming: allRequests.length - requestsStart,
              fixtureCallsIncludingPriming: session.served.calls.fpl.length - fplStart,
            });
            assert.equal(session.served.calls.count('element-summary') - elementsBeforeList, 0);
            if (mode === 'serviceWorker') {
              actions.push(route === '/spillere' ? await playerActions(page) : await liveTick(page));
            }
          } finally {
            await context.close();
          }
        }
      }
      const actionSummary = route === '/spillere'
        ? Object.fromEntries(['filter', 'sort', 'cardCold', 'cardRepeat'].map((key) => [key, summarize(actions.map((action) => action[key]))]))
        : summarize(actions);
      routes[route] = {
        raw: { ...phases, actions },
        navigation: Object.fromEntries(Object.entries(phases).map(([phase, samples]) => [phase, summarize(samples)])),
        actions: actionSummary,
      };
    }

    const sessionStress = await longSession();
    assert.deepEqual([...blockedRequests], []);
    assert.deepEqual(session.served.calls.outside, []);
    assert.equal(session.served.calls.browserBlocked, 0);
    assert.equal(session.served.calls.blockedSockets, 0);
    const aiRequests = allRequests.filter(({ path }) => path.startsWith('/api/ai'));
    assert.equal(aiRequests.length, 0);
    assert.equal(session.served.calls.ai, 0);
    assert.deepEqual(pageErrors, []);

    const result = {
      environment: {
        source: resolve(source), dataset, repetitions,
        players: session.world.bootstrap.elements.length,
        chromium: browser.version(), node: process.version, os: release(), cpu: cpus()[0].model,
        viewport: '390×844 CSS px', fixtureTime: new Date(session.now).toISOString(),
      },
      routes,
      stress: sessionStress,
      isolation: {
        upstreamOutsideAttempts: session.served.calls.outside.length,
        observedBrowserExternalAttempts: blockedRequests.size,
        blockedBrowserAttempts: session.served.calls.browserBlocked,
        blockedServerSocketAttempts: session.served.calls.blockedSockets,
        browserAiRequests: aiRequests.length,
        fixtureAiCalls: session.served.calls.ai,
        elementSummaryCallsTotal: session.served.calls.count('element-summary'),
        browserCardRequestsTotal: allRequests.filter(({ path }) => path.startsWith('/api/spiller/')).length,
        browserLiveRequestsTotal: allRequests.filter(({ path }) => path === '/api/live.json').length,
        pageErrors,
      },
    };
    const json = JSON.stringify(result, null, 2) + '\n';
    if (output === '-') process.stdout.write(json);
    else await writeFile(resolve(output), json);
  } finally {
    try {
      await browser?.close();
    } finally {
      await session.close();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await runPerformance();
}
