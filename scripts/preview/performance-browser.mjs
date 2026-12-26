/* global document, window */
import assert from 'node:assert/strict';
import { newContext, withBrowserPreview } from './browser.mjs';
import { isMain } from './session.mjs';

if (isMain(import.meta.url)) {
  await withBrowserPreview({ dataset: 'stor' }, async (browser, session) => {
    const errors = [];

    async function liveScroll() {
      await session.cache.clear();
      const current = session.world.bootstrap.events.find(event => event.is_current);
      current.finished = current.data_checked = false;
      const fixture = session.world.fixtures.find(f => f.event === current.id);
      Object.assign(fixture, { started: true, finished: false, finished_provisional: false, minutes: 65 });
      const context = await newContext(browser, session, { serviceWorkers: 'block' });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror', err => errors.push(err.message));
      await page.clock.install({ time: session.now });
      await page.clock.pauseAt(session.now + 500);
      const y = () => page.evaluate(() => window.scrollY);
      await page.goto(session.base + '/live#live-players');
      await page.evaluate(() => document.fonts.ready);
      const table = page.locator('#live-players');
      const top = (await table.boundingBox()).y;
      assert.ok(top >= 0 && top < 200 && await y() > 0, 'Anker skal vise tabellen');
      const sort = table.getByRole('button', { name: 'Bidrag', exact: true });
      await sort.press('Enter');
      assert.equal(await sort.locator('..').getAttribute('aria-sort'), 'descending');
      await page.evaluate(() => window.scrollBy({ top: 350, behavior: 'instant' }));
      const position = await y();
      const refreshed = page.waitForResponse('**/api/live.json');
      await page.clock.fastForward(60000);
      assert.equal((await refreshed).status(), 200);
      await page.clock.runFor(50);
      assert.equal(await y(), position);
      assert.equal(await sort.locator('..').getAttribute('aria-sort'), 'descending');
      await page.goto(session.base + '/');
      await page.goBack();
      await page.evaluate(() => document.fonts.ready);
      await page.clock.runFor(50);
      assert.equal(await y(), position);
      console.log('Live med anker, sortering, oppdatering og tilbake', { top, position });
      await context.close();
    }


    for (const mode of ['normal', 'offline-image', 'no-script', 'no-observer']) {
      const context = await newContext(browser, session, {
        javaScriptEnabled: mode !== 'no-script', serviceWorkers: 'block',
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror', err => errors.push(err.message));
      const shirts = new Set();
      const badges = new Set();
      page.on('request', req => {
        if (req.url().startsWith(session.base + '/img/clubs/shirt_')) shirts.add(req.url());
        if (req.url().startsWith(session.base + '/img/clubs/t')) badges.add(req.url());
      });
      if (mode === 'offline-image') await page.route('**/img/clubs/*', route => route.abort());
      if (mode === 'no-observer') await page.addInitScript(() => { delete globalThis.IntersectionObserver; });
      await page.goto(session.base + '/spillere');
      const row = page.locator('#players-table tbody tr:not([hidden])').first();
      const image = row.locator('.shirt-img');
      const checkBadge = async target => {
        const id = Number(await target.getAttribute('data-team'));
        const club = session.world.bootstrap.teams.find(team => team.id === id);
        assert.equal(await target.locator('.club-name').textContent(), club.short_name);
        if (mode === 'offline-image') {
          await target.locator('.club .club-fallback').waitFor();
        } else {
          const badge = target.locator('img.club-img');
          await badge.waitFor();
          assert.equal(await badge.evaluate(async img => {
            await img.decode();
            return new URL(img.src).pathname;
          }), '/img/clubs/t' + club.code + '.png');
        }
      };
      const checkShirt = async () => {
        await image.waitFor();
        const expected = await row.evaluate(el => {
          const attr = el.dataset.pos === '1' ? 'data-shirt-keeper' : 'data-shirt';
          return document.querySelector('template[' + attr + '="' + el.dataset.team + '"]').content.querySelector('img').src;
        });
        assert.equal(await image.evaluate(async img => {
          await img.decode();
          return img.getAttribute('src');
        }), expected);
      };
      if (mode === 'offline-image') {
        await row.locator('.club-fallback--shirt').waitFor();
        assert.ok(shirts.size > 0);
      } else {
        await checkShirt();
      }
      await checkBadge(row);
      if (mode === 'normal') {
        assert.ok(shirts.size < 15, 'Tabellen laster drakter langt utenfor synlig område');
        assert.ok(badges.size < 15, 'Tabellen laster klubbmerker langt utenfor synlig område');
        const sort = page.getByRole('button', { name: 'Form', exact: true });
        await sort.press('Enter');
        await checkShirt();
        assert.equal(await row.getAttribute('data-id'), '111');
        await checkBadge(row);
        const search = page.locator('#filter-search');
        await search.fill('Spiller 28');
        await search.fill('Spiller 41');
        await checkShirt();
        await checkBadge(row);
        assert.ok(await search.evaluate(el => el === document.activeElement));
        await search.fill('');
        const last = page.locator('#players-table tbody tr:not([hidden])').last();
        await last.scrollIntoViewIfNeeded();
        await last.locator('.shirt-img').waitFor();
        await checkBadge(last);
      }
      console.log('Drakter og klubbmerker', mode, 'OK');
      await context.close();
    }
    await liveScroll();
    assert.deepEqual(errors, []);
    const calls = session.served.calls;
    assert.equal(calls.browserBlocked + calls.outside.length + calls.ai + calls.blockedSockets, 0);
  });
}
