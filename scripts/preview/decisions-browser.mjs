/* global document, getComputedStyle, innerHeight, innerWidth, PageTransitionEvent, requestAnimationFrame, window */
// Kjør med frist eller ufullstendig i egen prosess. Valgfri eksisterende bildemappe.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { newContext, withBrowserPreview } from './browser.mjs';
import { isMain } from './session.mjs';

if (isMain(import.meta.url)) {
  const [dataset = 'frist', output] = process.argv.slice(2);
  assert.ok(['frist', 'ufullstendig'].includes(dataset));
  await withBrowserPreview({ dataset }, async (browser, s) => {
    const errors = [];
    const partial = dataset === 'ufullstendig';
    const visit = async (page, path) => {
      const response = await page.goto(s.base + path);
      assert.equal(response.status(), 200, path);
      await page.evaluate(() => document.fonts.ready);
    };
    const shot = async (page, name) => {
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const widths = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      if (output) await page.screenshot({ path: join(output, dataset + '-' + name + '.png') });
      assert.equal(widths[0], widths[1], name);
    };
    async function visible(locator) {
      const { y, end, limit, focused } = await locator.evaluate(el => {
        const r = el.getBoundingClientRect();
        const nav = document.querySelector('.topbar nav');
        return { y: r.top, end: r.bottom, focused: document.activeElement === el,
          limit: getComputedStyle(nav).position === 'fixed' ? nav.getBoundingClientRect().top : innerHeight };
      });
      assert.ok(y >= 0 && end <= limit && focused, JSON.stringify({ y, end, limit, focused }));
      return [Math.round(y), Math.round(end), limit];
    }
    async function plan(page, id) {
      await visit(page, '/overganger');
      await page.locator('#planner-load').click();
      await page.locator('#planner-out').selectOption('15');
      await page.locator('#planner-search').fill('Spiller ' + id);
      await page.locator('#planner-hits [data-id="' + id + '"] button').click();
      return page.locator('#planner-compare');
    }
    async function compare(page, width) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      for (const id of partial ? [23] : [27, 35]) {
        const label = partial ? 'kamp uavklart' : id === 27 ? 'ingen kamp' : '2 kamper';
        const panel = await plan(page, id);
        assert.ok((await panel.innerText()).includes('R3 · ' + label));
        assert.match(await panel.innerText(), /Bank etter bytte/);
        if (partial) assert.match(await panel.innerText(), /£1,0 mill/);
        await panel.locator('summary').click();
        const table = panel.locator('table');
        if (partial) assert.doesNotMatch(await table.innerText(), /poenganslag/);
        else assert.match(await table.innerText(), /FPLs poenganslag R3/);
        if (id === 27) assert.match(await table.innerText(), /Ingen kamp/);
        assert.ok(await table.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth));
        await panel.evaluate(el => el.scrollIntoView({ block: 'start' }));
        await shot(page, 'plan-' + width + '-' + id);
        await page.locator('#planner-event').fill('4');
        if (!partial) assert.match(await panel.innerText(), /R4 · 1 kamp/);
        assert.doesNotMatch(await panel.innerText(), /R3 · ingen kamp|FPLs poenganslag R3/);
        await visit(page, '/spillere');
        const row = page.locator('#players-table tr[data-id="' + id + '"]');
        assert.ok((await row.innerText()).includes('R3 · ' + label));
        await row.locator('.js-spillerkort').click();
        await page.locator('#spillerkort-body .kort-topp').waitFor();
        assert.ok((await page.locator('#spillerkort-body').innerText()).includes('R3 · ' + label));
        console.log(width, '15 →', id, label, 'i tabell, kort og plan. Byttet til R4.');
      }
    }
    async function anchors(page) {
      for (const [width, height] of [[390, 844], [390, 667], [320, 568]]) {
        await page.setViewportSize({ width, height });
        for (const list of [false, true]) {
          await visit(page, '/lag');
          await page.locator('#lineup-list').setChecked(list);
          for (const id of [7, 28]) {
            await visit(page, '/brief');
            assert.equal(await page.locator('.lagsjekk-liste > li').count(), 2);
            await page.locator('#lagsjekk a[href="/lag#spiller-' + id + '"]').click();
            await page.waitForURL('**/lag#spiller-' + id);
            await page.waitForLoadState();
            const target = page.locator('#spiller-' + id);
            assert.equal(await page.locator('#lineup-list').isChecked(), list);
            assert.match(await target.innerText(), id === 7 ? /Visekaptein[\s\S]*Usikker/i : /Uten kamp/i);
            await shot(page, 'lag-' + height + '-' + (list ? 'liste' : 'bane') + '-' + id);
            console.log(width, height, 'liste', list, id, await visible(target));
          }
        }
      }
    }
    async function save(page) {
      const posts = [];
      page.on('response', r => { if (r.request().method() === 'POST') posts.push(r.status()); });
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 568 });
        for (const expanded of [true, false]) {
          for (const method of ['click', 'dblclick', 'Enter']) {
            const panel = await plan(page, 23);
            if (expanded) await panel.locator('summary').click();
            const name = 'Kandidat ' + method + ' ' + 'ø'.repeat(40);
            const input = page.locator('#planner-name');
            await input.fill(name);
            if (method === 'Enter') await input.press('Enter');
            else await page.locator('#planner-save-btn')[method]();
            const status = page.locator('.save-confirmation');
            await page.locator('.save-confirmation:focus').waitFor();
            await page.waitForLoadState();
            assert.ok((await status.innerText()).includes(name + '» er lagret. Ingen bytter er sendt til FPL.'));
            assert.deepEqual(posts.splice(0), [201]);
            await shot(page, 'lagret-' + width + '-' + expanded + '-' + method);
            console.log(width, method, expanded, await visible(status));
            await page.reload();
            assert.equal(await page.locator('.scenario').count(), 1);
            assert.equal(await page.locator('.save-confirmation').count(), 0);
            page.once('dialog', dialog => dialog.accept());
            const deleted = page.waitForResponse(r => r.request().method() === 'DELETE');
            await page.locator('[data-scenario-delete]').click();
            assert.equal((await deleted).status(), 204);
            await page.reload();
            assert.equal(await page.locator('.scenario').count(), 0);
          }
        }
      }
    }
    async function expire(context) {
      await context.clock.install({ time: new Date(s.now) });
      await context.clock.setFixedTime(new Date(s.now));
      const pages = {};
      for (const path of ['/', '/lag', '/brief', '/overganger', '/spillere']) {
        const page = pages[path] = await context.newPage();
        if (path === '/overganger') {
          await plan(page, 23);
          await page.locator('#planner-name').fill('Bevar dette');
        } else await visit(page, path);
      }
      s.advance(960000);
      await context.clock.fastForward(960000);
      await context.clock.setFixedTime(new Date(s.now));
      await context.clock.runFor(70000);
      for (const [path, page] of Object.entries(pages)) {
        await page.bringToFront();
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        const warning = page.locator(path === '/' ? '[data-deadline]' : '[data-valid-until]');
        assert.match(await warning.innerText(), /er passert/);
        assert.equal(await page.locator('[data-expiring]:visible').count(), 0);
        assert.ok(await page.getByText(/Oppdater rundestatus/).first().isVisible());
        await shot(page, 'frist-' + (path.slice(1) || 'oversikt'));
      }
      const draft = pages['/overganger'];
      assert.ok(await draft.locator('#planner-save-btn').isDisabled());
      assert.doesNotMatch(await draft.locator('main').innerText(), /Byttet passer|Beregnet trekk/);
      assert.equal(await draft.locator('#planner-name').inputValue(), 'Bevar dette');
      assert.equal(await draft.locator('#planner-search').inputValue(), 'Spiller 23');
      await pages['/lag'].reload();
      assert.match(await pages['/lag'].locator('#oppstilling').innerText(), /Oppstilling i runde 2/);
      console.log('Fem faner passert og vekket. Utkast bevart, lagring sperret. Ny lasting viser R2.');
    }


    const context = await newContext(browser, s, { serviceWorkers: 'block' });
    context.setDefaultTimeout(4500);
    context.on('page', page => page.on('pageerror', e => errors.push(e.message)));
    const page = await context.newPage();
    for (const width of [390, 1440, 320]) await compare(page, width);
    const big = await plan(page, partial ? 23 : 27);
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await big.locator('summary').click();
    await big.evaluate(el => el.scrollIntoView());
    await shot(page, 'plan-320-stor');
    await visit(page, '/spillere');
    assert.equal(await page.locator('#duell-slots li').count(), 0);
    for (const id of [3, 77]) await page.locator('[data-id="' + id + '"] .duell-velg').check();
    await page.locator('#filter-toggle').click();
    await page.locator('#filter-search').fill('ukjent spiller');
    assert.match(await page.locator('#filter-count').innerText(), /0 spillere/);
    assert.equal(await page.locator('#duell-slots [data-remove-player]').count(), 2);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'filtre-320');
    if (!partial) {
      await anchors(page);
      await save(page);
      const tabs = await newContext(browser, s, { serviceWorkers: 'block' });
      tabs.setDefaultTimeout(4500);
      tabs.on('weberror', event => errors.push(event.error().message));
      await expire(tabs);
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(s.served.calls.outside, []);
    assert.equal(s.served.calls.browserBlocked + s.served.calls.ai, 0);
  });
}
