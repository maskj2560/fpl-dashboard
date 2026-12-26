/* global document, requestAnimationFrame, scrollY, window */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { isMain } from './session.mjs';
import { newContext, withBrowserPreview } from './browser.mjs';

if (isMain(import.meta.url)) {
  const options = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split('=', 2)));
  await withBrowserPreview({ dataset: 'stor' }, async (browser, session) => {
    const app = session.base + '/spillere';
    const errors = [];
    const playerWithNews = session.world.bootstrap.elements.find(player => player.id === 12);
    playerWithNews.news = 'Hamstring injury';
    playerWithNews.status = 'i';

    async function setup(optionsContext = {}) {
      const context = await newContext(browser, session, { serviceWorkers: 'block', ...optionsContext });
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      page.on('pageerror', error => errors.push(error.message));
      return { context, page };
    }

    async function shot(page, name) {
      if (options.evidence) await page.screenshot({ path: join(options.evidence, 'players-' + name + '.png') });
    }

    async function expectText(page, selector, text) {
      await page.waitForFunction(([sel, expected]) =>
        document.querySelector(sel)?.textContent.includes(expected), [selector, text]);
    }

    async function race(mode) {
      const { context, page } = await setup();
      try {
        await page.goto(app);
        const a = page.locator('#players-table tr[data-id="7"] button.js-spillerkort');
        const b = page.locator('#players-table tr[data-id="12"] button.js-spillerkort');
        await page.locator('#filter-search').fill('Spiller 7');
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        const started = page.waitForRequest('**/api/spiller/7');
        await page.route('**/api/spiller/7', async route => {
          await gate;
          if (mode === 'feil') await route.fulfill({ status: 503, json: { error: 'Planlagt testfeil' } });
          else await route.continue();
        });
        await a.click();
        await started;
        await expectText(page, '#spillerkort-body', 'Henter spillerkort');
        await page.keyboard.press('Escape');
        await page.locator('#spillerkort').waitFor({ state: 'hidden' });
        assert.equal(await a.evaluate(el => el === document.activeElement), true);

        await page.locator('#filter-search').fill('Spiller 12');
        const bResponse = page.waitForResponse('**/api/spiller/12');
        await b.click();
        const bData = await (await bResponse).json();
        await expectText(page, '#spillerkort-tittel', bData.fulltNavn);
        const content = await page.locator('#spillerkort-body').innerHTML();
        assert.match(content, /<span class="shirt/);
        assert.ok(content.includes('· £' + bData.pris.replace('.', ',')));
        assert.ok(content.includes(bData.totalPoeng + '</span>'));
        assert.ok(bData.nytt && content.includes(bData.nytt));
        if (mode === 'lukket') {
          await page.goBack();
          await page.locator('#spillerkort').waitFor({ state: 'hidden' });
        }

        const aResponse = page.waitForResponse('**/api/spiller/7');
        release();
        const delayed = await aResponse;
        await delayed.finished();
        // Vent til nettleseren har levert svaret, lest JSON og fått male dialogen.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await page.locator('#spillerkort-tittel').textContent(), bData.fulltNavn);
        assert.equal(await page.locator('#spillerkort-body').innerHTML(), content);
        if (mode === 'lukket') {
          assert.equal(await page.locator('#spillerkort').isHidden(), true);
          assert.equal(await b.evaluate(el => el === document.activeElement), true);
        } else {
          assert.equal(await page.locator('#spillerkort-lukk').evaluate(el => el === document.activeElement), true);
          assert.equal(await page.locator('#spillerkort').isVisible(), true);
          await page.keyboard.press('Escape');
          await page.locator('#spillerkort').waitFor({ state: 'hidden' });
          assert.equal(await b.evaluate(el => el === document.activeElement), true);
        }
        console.log(JSON.stringify({ QA: 'C', mode, late: delayed.status(), active: bData.fulltNavn }));
      } finally {
        await context.close();
      }
    }

    async function findAndCompare() {
      const { context, page } = await setup({ colorScheme: 'light' });
      try {
        const detailRequests = [];
        page.on('request', req => {
          if (new URL(req.url()).pathname.startsWith('/api/spiller/')) detailRequests.push(req.url());
        });
        await page.goto(app);
        const rows = page.locator('#players-table tbody tr:visible');
        await expectText(page, '#filter-count', '100 av 480 spillere');
        await shot(page, '390-light');
        const firstCells = await page.locator('#players-table thead th').evaluateAll(headers => {
          const edge = document.querySelector('.player-table-scroll').getBoundingClientRect().right;
          return headers.slice(0, 4).map(header => header.getBoundingClientRect().right <= edge);
        });
        assert.deepEqual(firstCells, [true, true, true, true]);
        const sorted = () => rows.evaluateAll(visible => visible.map(row => row.dataset.form || null));
        const formSort = page.getByRole('button', { name: 'Form', exact: true });
        await formSort.press('Enter');
        assert.deepEqual((await sorted()).slice(0, 2), ['10', '9']);
        assert.equal(await formSort.locator('..').getAttribute('aria-sort'), 'descending');
        await formSort.press('Space');
        assert.equal((await sorted())[0], '0');
        assert.equal(await formSort.locator('..').getAttribute('aria-sort'), 'ascending');
        const more = page.locator('#players-more');
        while (await more.isVisible()) {
          const before = await rows.count();
          await more.click();
          assert.ok(await rows.count() > before, 'Vis flere skal øke antall synlige spillere');
        }
        assert.equal(await rows.count(), 480);
        assert.equal((await sorted()).at(-1), null);
        await formSort.press('Enter');
        assert.equal((await sorted())[0], '10');
        assert.equal((await sorted()).at(-1), null);

        const first = rows.nth(0);
        const second = rows.nth(1);
        const selection = await Promise.all([first.getAttribute('data-navn'), second.getAttribute('data-navn')]);
        await first.locator('input').check();
        await second.locator('input').check();
        assert.equal(await rows.nth(2).locator('input').isDisabled(), true);
        await expectText(page, '#duell-teller', 'Fjern et valg');
        await page.locator('#duell-start').press('Enter');
        await page.locator('#duell').waitFor();
        assert.equal(await page.locator('#duell h3').evaluate(el => el === document.activeElement), true);
        await shot(page, 'duell');

        await page.locator('#filter-toggle').click();
        assert.equal(await page.locator('#filter-toggle').getAttribute('aria-expanded'), 'true');
        const filterData = await first.evaluate(row => ({ ...row.dataset }));
        await page.locator('#filter-search').fill(filterData.navn);
        await page.locator('#filter-team').selectOption(filterData.team);
        await page.locator('#filter-position').selectOption(filterData.pos);
        await page.locator('#filter-price').fill(filterData.price.replace('.', ','));
        await page.locator('#filter-price').press('Tab');
        await expectText(page, '#filter-toggle', 'Filtre (4)');
        await expectText(page, '#filter-count', '1 spiller');
        assert.equal(await rows.count(), 1);
        assert.equal(new URL(page.url()).searchParams.get('makspris'), filterData.price.replace('.', ','));
        assert.deepEqual(await page.locator('#duell-slots .js-spillerkort').allTextContents(), selection);
        await shot(page, 'filters');

        await page.locator('#fane-tabell').press('ArrowRight');
        assert.equal(new URL(page.url()).hash, '#differensialer');
        assert.equal(await page.locator('#player-filters').isHidden(), true);
        await page.locator('input[name="diff-terskel"][value="5"]').press('Space');
        assert.equal(await page.locator('[data-terskel="5"]').isVisible(), true);
        assert.equal(await page.locator('[data-terskel="10"]').isHidden(), true);
        await shot(page, 'differensialer');
        await page.goBack();
        await page.locator('#duell').waitFor();
        assert.equal(await rows.count(), 1);
        assert.equal(new URL(page.url()).searchParams.get('makspris'), filterData.price.replace('.', ','));
        assert.deepEqual(await page.locator('#duell-slots .js-spillerkort').allTextContents(), selection);

        assert.deepEqual(detailRequests, []);
        const chosen = page.locator('#duell-slots .js-spillerkort').first();
        const before = await page.evaluate(() => scrollY);
        await chosen.press('Enter');
        await page.locator('#spillerkort .kort-topp').waitFor();
        await shot(page, 'card');
        await page.goBack();
        await page.locator('#spillerkort').waitFor({ state: 'hidden' });
        assert.equal(await chosen.evaluate(el => el === document.activeElement), true);
        assert.equal(await page.evaluate(() => scrollY), before);
        assert.equal(detailRequests.length, 1);
        assert.equal(await page.locator('#duell').isVisible(), true);
        await page.locator('#duell-slots [data-remove-player]').first().click();
        assert.equal(await page.locator('#duell-start').isDisabled(), true);

        await page.locator('#filter-search').fill('zzz ingen treff');
        await page.locator('#players-empty').waitFor();
        await page.locator('#players-empty-reset').click();
        assert.equal(await rows.count(), 100);
        assert.equal(await page.locator('#filter-search').inputValue(), '');
        assert.equal(await page.locator('#filter-search').evaluate(el => el === document.activeElement), true);
        assert.equal(detailRequests.length, 1);

        await page.goto(app + '#dodballtakere');
        await page.locator('#dodballtakere').waitFor();
        assert.ok(await page.locator('.dodball-takere ol li').count() > 0);
        assert.ok(await page.getByText('Ingen registrert', { exact: true }).count() > 0);
        await shot(page, 'dodball');
        console.log(JSON.stringify({ QA: 'B', rows: 480, firstCells, detailRequests: detailRequests.length }));
      } finally {
        await context.close();
      }
    }

    async function retry() {
      const { context, page } = await setup();
      try {
        await page.goto(app + '?sok=Spiller+12');
        const trigger = page.locator('#players-table tr[data-id="12"] .js-spillerkort');
        let attempts = 0;
        await page.route('**/api/spiller/12', route => {
          attempts++;
          return attempts === 1 ? route.fulfill({ status: 503, json: {} }) : route.continue();
        });
        await trigger.click();
        const button = page.getByRole('button', { name: 'Prøv igjen' });
        await button.waitFor();
        await shot(page, 'card-retry');
        await button.press('Enter');
        await page.locator('#spillerkort .kort-topp').waitFor();
        assert.equal(attempts, 2);
        await page.getByText('Siste kamper', { exact: true }).first().click();
        assert.equal(await page.getByRole('table', { name: 'Siste kamper' }).isVisible(), true);
        await page.keyboard.press('Escape');
        await page.locator('#spillerkort').waitFor({ state: 'hidden' });
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
        console.log(JSON.stringify({ retry: attempts, fullCard: true }));
      } finally {
        await context.close();
      }
    }

    async function responsive() {
      const { context, page } = await setup({
        viewport: { width: 320, height: 640 }, colorScheme: 'dark', reducedMotion: 'reduce',
      });
      try {
        await page.goto(app);
        await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
        await page.locator('#filter-toggle').press('Space');
        assert.equal(await page.locator('#filter-fields').isVisible(), true);
        await shot(page, '320-200');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
        await page.locator('#filter-team').press('Escape');
        assert.equal(await page.locator('#filter-toggle').evaluate(el => el === document.activeElement), true);
        assert.equal(await page.locator('#filter-fields').isHidden(), true);
        const positions = await page.locator('.player-table-scroll').evaluate(scroller => {
          const identity = scroller.querySelector('tbody tr:not([hidden]) .player-identity');
          const before = identity.getBoundingClientRect().left;
          scroller.scrollLeft = scroller.scrollWidth;
          return [before, identity.getBoundingClientRect().left, scroller.scrollLeft];
        });
        assert.ok(positions[2] > 0);
        assert.ok(Math.abs(positions[0] - positions[1]) <= 1);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '';
          document.querySelector('.player-table-scroll').scrollLeft = 0;
          window.scrollTo(0, 0);
        });
        await shot(page, '1440-dark');
        console.log(JSON.stringify({ largeText: 320, stickyIdentity: positions }));
      } finally {
        await context.close();
      }
    }


    await findAndCompare();
    for (const mode of ['suksess', 'feil', 'lukket']) await race(mode);
    await retry();
    await responsive();
    assert.deepEqual(errors, []);
    assert.equal(session.served.calls.browserBlocked, 0);
    assert.equal(session.served.calls.ai, 0);
    assert.deepEqual(session.served.calls.outside, []);
  });
}
