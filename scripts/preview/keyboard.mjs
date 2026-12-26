// node scripts/preview/keyboard.mjs ai|frist|live <mappe for lokale bevis>
// Bruk kun tastetrykk i appen. Les tilstand fra DOM og Chromiums tilgjengelighetstre.
/* global document, getComputedStyle */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newContext, withBrowserPreview } from './browser.mjs';
import { isMain } from './session.mjs';

if (isMain(import.meta.url)) {
  const [, , dataset, output] = process.argv;
  assert.ok(output && ['frist', 'ai', 'live'].includes(dataset));
  mkdirSync(output, { recursive: true });
  const report = { dataset, checks: [], issues: [], keys: 0, tabs: 0 };
  const check = (test, info = {}) => report.checks.push({ test, ...info });
  const issue = (test, info = {}) => {
    report.issues.push({ test, ...info });
    console.error(test, info);
  };
  await withBrowserPreview({ dataset }, async (browser, session) => {
    let page, cdp, context;
    const find = selector => page.locator(selector);
    const press = async key => {
      report.keys++;
      await page.keyboard.press(key);
    };
    const capture = name => page.screenshot({ path: join(output, dataset + '-' + name + '.png') });
    const active = () => page.evaluate(() => {
      const el = document.activeElement;
      const rect = el.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      const top = document.elementFromPoint(x, y);
      const describe = node => node && (node.id || node.className || node.tagName);
      const style = getComputedStyle(el);
      return {
        target: describe(el), text: el.innerText?.trim().slice(0, 32),
        rect: [rect.x, rect.y, rect.width, rect.height].map(Math.round),
        center: el.contains(top) ? 'ok' : describe(top),
        ring: [style.outlineStyle, style.outlineWidth, style.boxShadow].join(' '),
      };
    });
    async function inspectFocus(key) {
      const state = await active();
      if (state.target !== 'BODY' && state.center !== 'ok') {
        issue('Fokus dekket', { key, ...state });
        if (report.issues.length <= 10) await capture('fokus-' + report.issues.length);
      }
      return state;
    }
    async function tabTo(selector, reverse = false, limit = 80) {
      const key = reverse ? 'Shift+Tab' : 'Tab';
      for (let i = 0; i <= limit; ++i) {
        if (await page.evaluate(sel => document.activeElement.matches(sel), selector)) return;
        await press(key);
        report.tabs++;
        await inspectFocus(key);
      }
      throw Error('Nådde ikke ' + selector + ' med ' + key);
    }
    async function fresh(width = 390, javaScriptEnabled = true) {
      await context?.close();
      context = await newContext(browser, session, {
        viewport: { width, height: width >= 1024 ? 900 : 844 },
        reducedMotion: 'reduce', javaScriptEnabled,
      });
      page = await context.newPage();
      page.setDefaultTimeout(4000);
      cdp = await context.newCDPSession(page);
      page.on('pageerror', err => issue('Klientfeil', { error: err.message }));
      page.on('dialog', dialog => dialog.type() === 'confirm' ? dialog.accept() : dialog.dismiss());
    }
    const load = path => page.goto(session.base + path);
    async function ax() {
      const { nodes } = await cdp.send('Accessibility.getFullAXTree');
      const labels = new Map(nodes.map(n => [n.nodeId, n.name?.value]));
      return nodes.filter(n => !n.ignored).map(n => ({
        role: n.role.value, name: n.name?.value, value: n.value?.value, description: n.description?.value,
        cells: n.role.value === 'row' ? n.childIds.map(id => labels.get(id)) : undefined,
        ...Object.fromEntries((n.properties ?? []).map(p => [p.name, p.value.value])),
      }));
    }
    async function advice() {
      await fresh();
      await load('/lag');
      await tabTo('#ai-advice-btn');
      const button = find('#ai-advice-btn');
      const output = find('#ai-advice-result');
      const endpoint = session.base + '/api/ai-rad';
      for (const mode of ['svar', 'feil', 'gå videre']) {
        const gate = Promise.withResolvers();
        let calls = 0;
        await page.route(endpoint, async route => {
          calls++;
          await gate.promise;
          if (mode === 'feil') return route.fulfill({ status: 503, json: { error: 'Mangler prøvesvar.' } });
          return route.continue();
        });
        await press('Enter');
        await find('#ai-advice-result .loading').waitFor();
        const before = await active();
        const pending = (await ax()).find(n => n.role === 'button' && n.name.includes('Tenker'));
        const animations = await page.evaluate(() => document.getAnimations().map(a => a.animationName));
        await press('Space');
        if (mode === 'gå videre') await press('Tab');
        const waiting = await active();
        gate.resolve();
        await find('#ai-advice-result .loading').waitFor({ state: 'detached' });
        const after = await active();
        check(mode, { before, pending, animations, waiting, after, calls, result: await output.innerText() });
        assert.equal(calls, 1);
        assert.deepEqual(animations, []);
        if (before.target !== 'ai-advice-btn' || pending?.disabled !== true || !pending.focused) {
          issue('Mistet fokus eller mangler ventetilstand', { mode, before, pending });
        }
        assert.equal(await button.isEnabled(), true);
        assert.match(await output.innerText(), mode === 'feil' ? /Mangler prøvesvar/ : /Spiller/);
        if (mode !== 'gå videre') {
          if (after.target !== 'ai-advice-btn') issue('Mistet AI-fokus', { mode, after });
          await tabTo('#ai-advice-btn', true);
        } else {
          assert.notEqual(waiting.target, 'ai-advice-btn');
          assert.notEqual(waiting.target, 'BODY');
          assert.equal(after.target, waiting.target);
        }
        await page.unroute(endpoint);
      }
    }
    const routes = {
      '/': 'Oversikt', '/spillere': 'Spillere', '/lag': 'Mitt lag', '/live': 'Live',
      '/overganger': 'Overganger', '/liga': 'Liga', '/innsikt': 'Innsikt',
      '/brief': 'Rundebrief', '/nyheter': 'Nyheter',
    };
    const captions = async test => {
      const tables = await find('main table').evaluateAll(list => list.map(t => ({
        caption: t.caption?.textContent?.trim(), headings: t.querySelectorAll('th').length,
        shown: t.checkVisibility(),
      })));
      check(test, { tables });
      if (tables.some(t => !t.caption || !t.headings)) issue('Manglende tabelltekst', { test, tables });
    };
    async function routesByKeyboard(width, js) {
      await fresh(width, js);
      const label = width + (js ? ' JS' : ' uten JS');
      await load('/');
      const order = Object.keys(routes);
      for (let i = 0; i < order.length; i++) {
        const path = order[i];
        const next = order[(i + 1) % order.length];
        const title = await page.title();
        assert.ok(title.startsWith(routes[path]) || (path === '/liga' && title.startsWith('Miniligaer')), title);
        if (path === '/liga') assert.equal(await find('main h1').innerText(), 'Liga');
        const main = await find('main#innhold').innerText();
        assert.ok(main.length > 100, path);
        if (['/', '/brief', '/lag', '/overganger'].includes(path)) assert.match(main, /14:15/);
        if (path === '/live') assert.match(main, /44/);
        if (path === '/spillere') assert.match(main, /Spiller 3/);
        const direct = await find('nav > a').evaluateAll(list => list.map(a => a.pathname));
        await tabTo('nav summary');
        await press('Space');
        await find('nav details[open]').waitFor();
        const visible = await find('nav a:visible').evaluateAll(list => list.map(a =>
          [a.pathname, a.innerText.trim(), a.getAttribute('aria-current')]));
        for (const [href, name] of Object.entries(routes)) {
          const link = visible.find(a => a[0] === href);
          assert.ok(link && link[1] === name, href);
          assert.equal(link[2], path === href ? 'page' : null);
        }
        const actions = Object.fromEntries(visible.filter(a => routes[a[0]]).map(([href]) =>
          [href, direct.includes(href) ? 1 : 2]));
        check(label + ' ' + path, { title, next, actions, excerpt: main.slice(0, 220) });
        if (js) {
          await captions(label + ' ' + path);
          const tree = await ax();
          const menu = tree.find(n => n.name === 'Meny' && n.expanded === true);
          assert.ok(menu);
          const tables = tree.filter(n => n.role === 'table');
          const controls = tree.filter(n => ['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'spinbutton'].includes(n.role));
          const unnamed = controls.filter(n => !n.name);
          if (unnamed.length) issue('Navnløs kontroll', { path, unnamed: unnamed.slice(0, 3) });
          if (tables.some(n => !n.name)) issue('Navnløs tabell i AX', { path });
          check('AX ' + path, { menu, tables, controls: controls.length, unnamed: unnamed.length });
          if (path === '/') {
            const timer = tree.find(n => n.role === 'timer');
            assert.ok(timer && !['assertive', 'polite'].includes(timer.live));
            check('Stille nedtelling', { timer });
          }
        }
        if (path === '/liga' && js) {
          await tabTo('nav a[aria-current="page"]');
          await capture('aktiv-' + width);
          await press('Escape');
          assert.equal(await find('nav summary:focus').count(), 1);
          assert.equal(await find('nav details[open]').count(), 0);
          await press('Enter');
        }
        if (direct.includes(next)) {
          await press('Space');
          await tabTo('nav > a[href="' + next + '"]', true);
        } else await tabTo('nav a[href="' + next + '"]');
        await Promise.all([page.waitForURL(session.base + next), press('Enter')]);
      }
      await press('Tab');
      assert.equal(await find('.skip-link:focus').count(), 1);
      await press('Enter');
      await page.waitForURL(session.base + '/#innhold');
      assert.equal(await find('main#innhold:target').count(), 1);
      await press('Tab');
      assert.equal(await find('main :focus').count(), 1);
      const forward = await inspectFocus('Tab');
      await press('Shift+Tab');
      const back = await inspectFocus('Shift+Tab');
      check('Hopp til innhold ' + label, { forward, back });
      for (const path of ['/', '/brief']) {
        await load(path);
        if (path === '/') {
          await tabTo('details:has(a[href^="webcal:"]) summary');
          await press('Enter');
          await press('Tab');
        } else {
          await tabTo('.brief-heading a[href^="webcal:"]');
        }
        const link = find('a[href^="webcal:"]:focus');
        assert.equal(await link.innerText(), path === '/' ? 'Abonner på kalender' : 'Abonner på frister og kamper');
        const url = new URL(await link.getAttribute('href'));
        assert.equal(url.protocol, 'webcal:');
        assert.equal(url.host, new URL(session.base).host);
        assert.equal(url.pathname, '/kalender.ics');
        const res = await fetch(session.base + url.pathname);
        assert.equal(res.status, 200);
        assert.match(await res.text(), /BEGIN:VEVENT/);
        check('Kalender ' + label + ' ' + path, { link: await inspectFocus('Tab'), status: res.status });
        if (path === '/brief') {
          await press('Tab');
          assert.ok(await find('.calendar-options summary:focus').count());
          await press('Enter');
          assert.equal(await find('.calendar-options code').innerText(), url.href);
        }
        if (js && path === '/brief') await capture('kalender-' + width);
      }
    }
    async function grayscale(name) {
      await cdp.send('Emulation.setEmulatedVisionDeficiency', { type: 'achromatopsia' });
      await capture(name + '-graa');
      await cdp.send('Emulation.setEmulatedVisionDeficiency', { type: 'none' });
    }
    async function players(width) {
      await fresh(width);
      await load('/spillere');
      await tabTo('#filter-search');
      await page.keyboard.type('IngenSlike');
      await find('#players-empty-reset').waitFor();
      const count = await find('#filter-count').innerText();
      const statuses = (await ax()).filter(n => n.role === 'status' || (n.role === 'StaticText' && n.name === count));
      assert.ok(statuses.some(n => n.live === 'polite'));
      check('Filtrering', { width, count, statuses });
      await press('Control+a');
      await press('Backspace');
      await tabTo('#filter-toggle');
      await press('Enter');
      assert.equal(await find('#filter-toggle').getAttribute('aria-expanded'), 'true');
      await tabTo('#filter-position');
      await press('Escape');
      await find('#filter-toggle:focus').waitFor();
      await tabTo('th[data-column="form"] button');
      for (const [key, direction] of [['Enter', 'descending'], ['Space', 'ascending']]) {
        await press(key);
        const heading = find('th[data-column="form"]');
        assert.equal(await heading.getAttribute('aria-sort'), direction);
        const tree = await ax();
        const column = tree.find(n => n.name === 'Form' && n.role === 'columnheader');
        const row = tree.find(n => n.role === 'rowheader');
        const columns = tree.find(n => n.cells?.includes('Form'));
        const cells = tree.find(n => n.cells?.includes(row?.name));
        const value = cells.cells[columns.cells.indexOf('Form')];
        const sort = tree.find(n => n.role === 'StaticText' && n.name.startsWith('Form, '));
        assert.ok(column && row?.name && value);
        assert.equal(sort?.name, direction === 'descending' ? 'Form, høyest først' : 'Form, lavest først');
        check('Sortering', { width, direction, column, row, value, sort, focus: await inspectFocus(key) });
      }
      await tabTo('tbody .duell-velg');
      await press('Space');
      await press('Tab');
      await tabTo('tbody .duell-velg');
      await press('Space');
      const boxes = (await ax()).filter(n => n.role === 'checkbox');
      assert.equal(boxes.filter(n => n.checked === 'true').length, 2);
      assert.ok(boxes.some(n => n.disabled));
      check('To valgte', { width, boxes: boxes.slice(0, 3) });
      await tabTo('#duell-start', true);
      await press('Space');
      await find('#duell h3:focus').waitFor();
      await inspectFocus('Space');
      await captions('Sammenligning ' + width);
      await grayscale('sammenligning-' + width);
      await tabTo('[data-remove-player]', true);
      await press('Enter');
      check('Etter fjerning', { width, focus: await inspectFocus('Enter') });
      assert.notEqual((await active()).target, 'BODY');
      await tabTo('#players-table .js-spillerkort');
      const opener = await find(':focus').getAttribute('data-id');
      await press('Enter');
      await find('#spillerkort-lukk:focus').waitFor();
      await find('[role="dialog"] summary').first().waitFor();
      const dialog = (await ax()).find(n => n.role === 'dialog');
      assert.ok(dialog?.name && dialog.modal);
      const traversal = [];
      for (const key of ['Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab']) {
        await press(key);
        assert.equal(await find('[role=dialog] :focus').count(), 1);
        traversal.push(await inspectFocus(key));
      }
      check('Dialog', { width, dialog, traversal });
      await capture('dialog-' + width);
      await press('Escape');
      await find('#players-table .js-spillerkort:focus').waitFor();
      assert.equal(await find(':focus').getAttribute('data-id'), opener);
      await inspectFocus('Escape');
    }
    async function planner(width) {
      await fresh(width);
      await load('/overganger');
      await tabTo('#planner-load');
      await page.route('**/api/planlegger.json', route =>
        route.fulfill({ status: 503, json: {} }), { times: 1 });
      await press('Space');
      await find('#planner-load:focus').filter({ hasText: /Prøv igjen/ }).waitFor();
      check('Åpning etter feil', { width, focus: await inspectFocus('Space') });
      await press('Enter');
      await find('#planner-out:focus').waitFor();
      await inspectFocus('Enter');
      const target = await find('#planner-out').evaluate(el => [...el.options].findIndex(o => o.value === '15'));
      assert.ok(target > 0);
      await press('Home');
      for (let i = 0; i < target; ++i) await press('ArrowDown');
      assert.equal(await find('#planner-out').inputValue(), '15');
      await tabTo('#planner-search');
      await page.keyboard.type('Spiller 23');
      await tabTo('#planner-hits [data-id="23"] button');
      await press('Enter');
      await find('#planner-compare:focus').waitFor();
      check('Spiller 15 ut, 23 inn', { width, focus: await inspectFocus('Enter') });
      await captions('Planlegger ' + width);
      await tabTo('#planner-event');
      let submissions = 0;
      page.on('request', req => { if (req.method() === 'POST') submissions++; });
      await press('Control+a');
      await page.keyboard.type('2');
      await press('Enter');
      const round = (await ax()).find(n => n.role === 'spinbutton' && n.focused);
      check('For tidlig runde', { width, round });
      assert.match(round.description, /helt rundenummer fra 3 til 38/);
      await press('Control+a');
      await page.keyboard.type('3');
      await tabTo('#planner-name');
      for (const input of ['', '   ']) {
        if (input) await page.keyboard.type(input);
        await press('Enter');
        assert.equal(await find('#planner-name:invalid:focus').count(), 1);
        const field = (await ax()).find(n => n.name === 'Navn på scenarioet' && n.role === 'textbox');
        check('Obligatorisk navn', { width, field });
        assert.equal(field?.invalid, 'true');
        assert.equal(field.description, 'Gi scenarioet et navn.');
        await press('Control+a');
      }
      await capture('felthjelp-' + width);
      assert.equal(submissions, 0);
      await page.keyboard.type('Tastatur ' + width);
      assert.equal(await find('#planner-field-error').textContent(), '');
      assert.equal(await find('#planner-name[aria-invalid], #planner-name[aria-describedby]').count(), 0);
      await tabTo('#planner-save-btn');
      await page.route('**/api/scenarier', route => route.fulfill({
        status: 400, json: { errors: [{ message: 'Avvist i prøven.' }] },
      }), { times: 1 });
      await press('Space');
      await find('#planner-save-msg').filter({ hasText: /Avvist/ }).waitFor();
      const rejection = 'Avvist i prøven. Valgene står fortsatt i skjemaet. Sjekk dem og prøv igjen.';
      const failed = (await ax()).filter(n => n.role === 'status' || n.name === rejection);
      assert.ok(failed.some(n => n.name === rejection));
      assert.equal(await find('#planner-save-btn:focus').count(), 1);
      check('Lagring avvist', { width, failed, focus: await inspectFocus('Space') });
      await capture('avvist-' + width);
      const saved = page.waitForResponse('**/api/scenarier');
      await press('Enter');
      assert.equal((await saved).status(), 201);
      await find('.save-confirmation:focus').waitFor();
      check('Lagring 201', { width, focus: await inspectFocus('Enter') });
      await tabTo('[data-scenario-delete]');
      await page.route('**/api/scenarier/*', route => route.fulfill({ status: 503 }), { times: 1 });
      await press('Space');
      await find('.scenario [role="status"]').filter({ hasText: /ikke bekreftet/ }).waitFor();
      assert.equal(await find('[data-scenario-delete]:focus').count(), 1);
      check('Sletting avvist', { width, focus: await inspectFocus('Space') });
      const deleted = page.waitForResponse(r => r.request().method() === 'DELETE');
      await press('Enter');
      assert.equal((await deleted).status(), 204);
      await find('#scenario-state:focus').waitFor();
      assert.equal(await find('.scenario').count(), 0);
      check('Sletting 204', { width, focus: await inspectFocus('Enter') });
    }
    async function follow(width) {
      await fresh(width);
      await load('/live');
      await tabTo('#live-players th:nth-child(5) .live-sort');
      await press('Enter');
      const direction = await find('#live-players thead th:nth-child(5)').getAttribute('aria-sort');
      assert.equal(direction, 'descending');
      await tabTo('[data-player="3"] .live-why');
      await press('Space');
      await find('#live-explanation-3').waitFor();
      const text = await find('#live-explanation-3').innerText();
      assert.match(text, /20 rapportert.*4 anslått bonus.*24/);
      const tree = await ax();
      const button = tree.find(n => n.role === 'button' && n.focused);
      assert.equal(button?.expanded, true);
      assert.match(button.name, /Spiller 3/);
      check('Kaptein', {
        width, direction, text, button, focus: await inspectFocus('Space'),
        status: tree.filter(n => n.live), row: tree.find(n => n.role === 'rowheader' && n.name.includes('Spiller 3')),
        column: tree.find(n => n.role === 'columnheader' && n.name === 'Bidrag'),
      });
      await captions('Live ' + width);
      await grayscale('kaptein-' + width);
      await press('Enter');
      assert.equal(await find('[data-player="3"] .live-why').getAttribute('aria-expanded'), 'false');
    }
    try {
      report.version = browser.version();
      if (dataset === 'ai') await advice();
      for (const width of [390, 1440]) {
        if (dataset === 'live') await follow(width);
        if (dataset === 'frist') {
          await routesByKeyboard(width, true);
          await routesByKeyboard(width, false);
          await players(width);
          await planner(width);
        }
      }
    } catch (error) {
      issue('Avbrutt', { error: error.stack?.slice(0, 600) });
      await capture('avbrutt');
    } finally {
      const { outside, blockedSockets, browserBlocked, ai } = session.served.calls;
      report.network = { outside: outside.length, blockedSockets, browserBlocked, simulatedAI: ai };
      if (outside.length || blockedSockets || browserBlocked) issue('Eksternt forsøk', report.network);
      writeFileSync(join(output, dataset + '.json'), JSON.stringify(report, null, 2));
      console.log(dataset, report.keys, 'tastetrykk,', report.checks.length, 'kontroller,', report.issues.length, 'funn');
      if (report.issues.length) process.exitCode = 1;
    }
  });
}
