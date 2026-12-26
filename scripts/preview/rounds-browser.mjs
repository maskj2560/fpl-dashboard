/* global document, window */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { newContext, withBrowserPreview } from './browser.mjs';
import { isMain } from './session.mjs';

if (isMain(import.meta.url)) {
  const [mode = 'live', images] = process.argv.slice(2);
  await withBrowserPreview({ dataset: mode === 'live' ? 'avspark' : mode === 'historikk' ? 'ferdig' : mode }, async (browser, session) => {
    const errors = [];
    const context = await newContext(browser, session, { serviceWorkers: 'block' });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(4500);

    async function handlesLive() {
      await page.clock.install({ time: session.now });
      await page.clock.pauseAt(session.now + 500);
      await page.goto(session.base + '/live');
      assert.match(await page.locator('#live-status').textContent(), /neste avspark/);
      const initial = JSON.parse(await page.locator('#live-data').textContent());
      const captain = initial.myPlayers.find(p => p.isCaptain);
      assert.equal(initial.totalReported, 0);
      assert.ok(captain);
      const at = new Date(session.now + 90_000).toISOString();
      const fresh = structuredClone(initial);
      const target = fresh.myPlayers.find(p => p.id === captain.id);
      Object.assign(target, {
        minutes: 61, points: 10, bonusEst: 2, bonusPublished: 0, bonusIncluded: 0, bonusPending: true,
        reported: 10 * target.multiplier, effective: 12 * target.multiplier,
        matchCount: 2, explain: [
          { fixture: 1, match: 'ARS mot CHE', label: 'Mål', points: 8, value: 2 },
          { fixture: 2, match: 'ARS mot EVE', label: 'Minutter', points: 2, value: 61 },
        ],
      });
      Object.assign(fresh, {
        anyLive: true, nextKickoff: null, totalLive: target.effective, totalReported: target.reported,
        sources: [{ family: 'live', gw: initial.gameweek, label: 'Spillerpoeng', fetchedIso: at }],
      });
      const latest = structuredClone(fresh);
      latest.sources[0].fetchedIso = new Date(session.now + 300_000).toISOString();
      Object.assign(latest, { anyLive: false, finished: true, checked: true, bookedNet: 20, transferCost: 4 });
      const lastPlayer = latest.myPlayers.find(p => p.id === captain.id);
      Object.assign(lastPlayer, { points: 12, effective: 24, reported: 24, bonusEst: 0,
        bonusPublished: 2, bonusIncluded: 2, bonusPending: false });

      latest.totalReported = lastPlayer.reported;
      lastPlayer.explain.push({ fixture: 1, match: 'ARS mot CHE', label: 'Bonuspoeng', points: 2, value: 2 });

      const partial = {
        ...fresh, totalLive: null, totalReported: null, myPlayers: [],
        sources: [{ family: 'picks', gw: initial.gameweek, label: 'Oppstilling', error: '503' }],
      };
      let requests = 0;
      let release;
      const hold = new Promise(resolve => { release = resolve; });
      await page.route('**/api/live.json', async route => {
        requests++;
        if (requests === 2) await hold;
        if (requests === 3) return route.fulfill({ status: 503 });
        return route.fulfill({ json: requests === 5 ? latest : requests === 4 ? partial : fresh });
      });
      await page.clock.runFor(89_000);
      assert.equal(requests, 0);
      await page.clock.runFor(1_000);
      await page.waitForFunction(() => document.querySelector('#live-status').textContent === 'Kamper pågår');
      assert.equal(requests, 1);
      const row = page.locator('#live-players tr[data-player="' + captain.id + '"]');
      assert.match(await row.textContent(), /2 ansl\./);
      assert.match(await page.locator('#live-updated').textContent(), /14:01/);
      const sort = page.locator('#live-players th').filter({ hasText: /^Bidrag$/ }).getByRole('button');
      await sort.focus();
      await page.keyboard.press('Enter');
      const trigger = row.locator('.live-why');
      const panel = page.locator('#live-explanation-' + captain.id);
      await trigger.focus();
      await page.keyboard.press('Enter');
      assert.match(await panel.locator('.live-breakdown').textContent(), /ARS mot CHE.*ARS mot EVE/);
      assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
      assert.match(await page.locator('#live-total-label').innerText(), /\+4 i bonus/);
      const delayed = page.waitForRequest(r => r.url().endsWith('/api/live.json'));
      await page.clock.fastForward(60_000);
      await delayed;
      await page.clock.fastForward(125_000);
      assert.equal(requests, 2, 'ingen parallell polling under forsinket svar');
      const second = page.waitForResponse('**/api/live.json');
      release();
      await second;
      await page.waitForFunction(() => document.activeElement?.matches('#live-players .live-why'));
      const sortHeader = page.locator('#live-players thead th').filter({ hasText: /^Bidrag$/ });
      assert.notEqual(await sortHeader.getAttribute('aria-sort'), 'none');
      assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
      await page.clock.fastForward(60_000);
      await page.waitForFunction(() => document.querySelector('#live-updated').textContent.includes('mislyktes'));
      assert.equal(await page.locator('#live-total').textContent(), String(target.effective));
      await page.clock.fastForward(60_000);
      await page.waitForFunction(() => document.querySelector('#live-updated').textContent.includes('mangler poenggrunnlag'));
      assert.equal(await page.locator('#live-total').textContent(), String(target.effective));
      await page.clock.fastForward(60_000);
      await page.waitForFunction(() => document.querySelector('#live-total').textContent === '20');
      assert.equal(await page.locator('#live-total-label').innerText(), 'Bokførte poeng etter trekk');
      assert.match(await row.textContent(), /2 ført/);
      assert.match(await panel.locator('.live-breakdown').textContent(), /Bonuspoeng/);
      assert.doesNotMatch(await row.textContent(), /ansl\./);
      assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
      assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
      await page.clock.fastForward(3 * 60_000);
      assert.equal(requests, 5);
      console.log('QA-E: avspark, bonus, forsinkelse, feil, gjenoppretting og kampslutt', { requests });
    }

    async function handlesRival() {
      const leagueId = session.world.standings.league.id;
      const mine = session.world.entry.id;
      const standings = session.world.standings.standings.results;
      const seedRival = standings.find(r => r.entry !== mine);
      const extra = { ...seedRival, id: 3, entry: 98765, entry_name: 'Havnebyen FC', rank: 3, last_rank: 3 };
      standings.push(extra);
      session.world.history[extra.entry] = structuredClone(session.world.history[seedRival.entry]);
      const rivals = standings.filter(r => r.entry !== mine);
      const first = rivals[0];
      await page.goto(session.base + '/liga?league=' + leagueId);
      assert.ok(await page.locator('#ligatabell .row-me').isVisible());
      await page.locator('#rival-select').selectOption(String(first.entry));
      await page.getByRole('button', { name: 'Sammenlign lag' }).click();
      await page.waitForURL(url => url.searchParams.get('rival') === String(first.entry));
      assert.match(await page.locator('#ligatabell .row-rival').textContent(), new RegExp(first.entry_name));
      assert.match(await page.locator('#rival h3').first().textContent(), new RegExp(first.entry_name));
      const picked = page.url();
      await page.goBack();
      await page.waitForURL(url => url.searchParams.get('rival') === String(first.entry));
      const copy = await context.newPage();
      await copy.goto(picked);
      assert.equal(await copy.locator('#rival-select').inputValue(), String(first.entry));
      await copy.close();

      if (rivals.length > 1) {
        const other = rivals[1];
        await page.goto(session.base + '/liga?league=' + leagueId + '&rival=' + other.entry);
        assert.equal(await page.locator('#rival-select').inputValue(), String(other.entry));
        assert.match(await page.locator('.row-rival').first().textContent(), new RegExp(other.entry_name));
        session.world.standings.standings.results =
          session.world.standings.standings.results.filter(r => r.entry !== other.entry);
        session.cache.clear();
        await page.reload();
        await page.waitForURL(url => url.searchParams.get('rival') !== String(other.entry));
        assert.equal(await page.locator('#rival-select').inputValue(), String(first.entry));
      }
      const noStorage = await context.newPage();
      await noStorage.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', { get() { throw new Error('Test: blokkert lagring'); } });
      });
      await noStorage.goto(picked);
      assert.equal(await noStorage.locator('#rival-select').inputValue(), String(first.entry));
      await noStorage.close();

      const chart = page.locator('.league-graph');
      assert.ok(await chart.isVisible());
      await page.getByText('Vis plass og poeng per runde').click();
      assert.ok(await page.getByRole('table', { name: 'Plass og poeng bak sesonggrafen' }).isVisible());
      await page.goto(session.base + '/innsikt');
      await page.getByRole('link', { name: 'Kapteinsfasit per runde' }).click();
      assert.ok(await page.getByRole('table', { name: 'Kapteinsfasit per runde' }).isVisible());
      await page.locator('#kapteinsfasit summary').click();
      assert.ok(await page.locator('#kapteinsfasit .hint').isVisible());
      console.log('QA-F: valg i adressen, tilbake, ny fane, alternativ rival, blokkert lagring og historikktabell',
        { leagueId, candidates: rivals.length });
    }

    async function handlesGaps() {
      const { world } = session;
      const myHistory = world.history[world.entry.id].current;
      const first = { ...myHistory[0], total_points: 0 };
      const third = { ...myHistory.at(-1), event: 3 };
      const r2 = world.bootstrap.events.find(event => event.id === 2);
      const r3 = world.bootstrap.events.find(event => event.id === 3);
      r2.finished = false;
      r2.data_checked = false;
      world.history[world.entry.id].current = [first];
      world.picks[1].entry_history.points_on_bench = 7;
      await page.goto(session.base + '/liga');
      const graph = page.locator('.league-graph');
      assert.equal(await graph.locator('polyline').count(), 0);
      assert.ok(await graph.locator('rect').count() > 0);
      await page.getByText('Vis plass og poeng per runde').click();
      const table = page.getByRole('table', { name: 'Plass og poeng bak sesonggrafen' });
      const mine = table.locator('.row-me');
      assert.equal(await mine.locator('td').last().textContent(), '0');

      const disclosure = page.locator('#benkegraf');
      const toggle = disclosure.getByText('Vis graf over poeng på benken');
      const benchTable = page.getByRole('table', { name: 'Benkesløsing per runde' });
      const benchGraph = page.getByRole('table', { name: 'Poeng på benken per runde, graf' });
      const graphRow = gw => benchGraph.getByRole('row').filter({ has: page.getByRole('rowheader', { name: String(gw), exact: true }) });
      const tableValue = gw => benchTable.getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: String(gw), exact: true }) }).getByRole('cell').first();
      await page.goto(session.base + '/innsikt');
      assert.equal(await disclosure.locator('table').isVisible(), false);
      assert.equal(await tableValue(1).innerText(), '7');
      await toggle.focus();
      await page.keyboard.press('Enter');
      assert.ok(await benchGraph.isVisible());
      assert.equal(await benchGraph.locator('meter').count(), 1);
      assert.equal(await graphRow(1).locator('meter').getAttribute('value'), '7');
      assert.equal((await graphRow(1).getByRole('cell').innerText()).trim(), '7');
      await page.keyboard.press('Enter');
      assert.equal(await disclosure.locator('table').isVisible(), false);
      assert.ok(await tableValue(1).isVisible());

      r2.finished = true;
      r2.data_checked = true;
      r3.finished = true;
      r3.data_checked = true;
      world.history[world.entry.id].current.push(third);
      session.cache.clear();
      await page.goto(session.base + '/liga');
      assert.equal(await graph.locator('rect[fill="var(--accent-text)"]').count(), 2);
      assert.equal(await graph.locator('polyline[stroke="var(--accent-text)"]').count(), 0);
      await page.getByText('Vis plass og poeng per runde').click();
      const unknown = mine.filter({ hasText: /^2/ });
      const actualZero = mine.filter({ hasText: /^1/ });
      assert.equal(await unknown.locator('td').last().textContent(), 'Ukjent');
      assert.equal(await actualZero.locator('td').last().textContent(), '0');
      await page.goto(session.base + '/innsikt');
      assert.match(await page.locator('.page-head').textContent(), /Mangler komplett grunnlag for runde 3/);

      delete world.live[2];
      world.picks[1].entry_history.points_on_bench = 0;
      world.picks[3] = structuredClone(world.picks[1]);
      Object.assign(world.picks[3].entry_history, { event: 3, points_on_bench: 19 });
      world.live[3] = structuredClone(world.live[1]);
      session.cache.clear();
      await page.reload();
      assert.match(await page.locator('.page-head').textContent(), /Mangler komplett grunnlag for runde 2/);
      await toggle.click();
      assert.deepEqual(await benchGraph.getByRole('rowheader').allTextContents(), ['1', '2', '3']);
      assert.equal(await benchGraph.locator('meter').count(), 2);
      assert.equal(await graphRow(2).locator('meter').count(), 0);
      assert.equal(await graphRow(2).getByRole('cell').innerText(), 'Ikke målt');
      for (const [gw, points] of [[1, '0'], [3, '19']]) {
        assert.equal(await graphRow(gw).locator('meter').getAttribute('value'), points);
        assert.equal((await graphRow(gw).getByRole('cell').innerText()).trim(), points);
        assert.equal(await tableValue(gw).innerText(), points);
      }
      if (images) {
        mkdirSync(images, { recursive: true });
        await page.setViewportSize({ width: 390, height: 844 });
        for (const colorScheme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
          await disclosure.screenshot({ path: join(images, 'benkegraf-' + colorScheme + '.png') });
        }
      }
      await page.setViewportSize({ width: 320, height: 640 });
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth));
      assert.ok(await graphRow(2).getByRole('cell').isVisible());
      console.log('QA-F: Innsikt viser ett punkt (7), hull (runde 2), målt null (runde 1) og 19 poeng (runde 3). Graf og rundetabell har samme tall.');
    }

    async function captures() {
      for (const width of [320, 390, 1440]) {
        for (const colorScheme of ['light', 'dark']) {
          await page.setViewportSize({ width, height: width > 390 ? 900 : 844 });
          await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
          for (const route of ['live', 'liga', 'innsikt']) {
            await page.goto(session.base + '/' + route);
            await page.evaluate(() => document.fonts.ready);
            const dimensions = await page.evaluate(() => ({
              scroll: document.documentElement.scrollWidth, view: document.documentElement.clientWidth,
            }));
            assert.equal(dimensions.scroll, dimensions.view, route + ' i ' + width + ' ' + colorScheme);
            if (images && width !== 320) {
              mkdirSync(images, { recursive: true });
              await page.screenshot({ path: join(images, route + '-' + width + '-' + colorScheme + '.png') });
            }
          }
        }
      }
      for (const width of [367, 368, 369, 559, 560, 561, 863, 864, 865]) {
        await page.setViewportSize({ width, height: 700 });
        for (const route of ['live', 'liga', 'innsikt']) {
          await page.goto(session.base + '/' + route);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth),
            route + ' rett ved brytepunkt ' + width);
        }
      }
      await page.setViewportSize({ width: 320, height: 640 });
      for (const route of ['live', 'liga', 'innsikt']) {
        await page.goto(session.base + '/' + route);
        await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
        const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter(el => {
          if (el.getBoundingClientRect().right <= window.innerWidth) return false;
          const scroll = el.parentElement?.closest('.table-scroll, #live-player-scroll');
          return !scroll || !['auto', 'scroll'].includes(window.getComputedStyle(scroll).overflowX);
        }).slice(0, 8).map(el => ({ name: el.className, x: el.getBoundingClientRect().right })));
        assert.deepEqual(wide, [], route + ' ved 320 og 200 % skrift');
        if (mode === 'uten-lag') {
          assert.equal(await page.locator('main h1').innerText(), 'Koble til laget ditt');
          assert.ok(await page.locator('main a[href="/spillere"]').isVisible());
          assert.equal(await page.locator('#live-root, #rival-select').count(), 0);
          continue;
        }
        if (route === 'live') {
          const edge = await page.locator('#live-player-scroll').evaluate(scroll => {
            const first = scroll.querySelector('thead th:first-child');
            const last = scroll.querySelector('thead th:last-child');
            const before = first.getBoundingClientRect().left;
            scroll.scrollLeft = scroll.scrollWidth;
            return {
              pinned: first.getBoundingClientRect().left === before,
              visible: last.getBoundingClientRect().right <= scroll.getBoundingClientRect().right + 1 &&
                first.getBoundingClientRect().right <= last.getBoundingClientRect().left + 1,
              stationary: window.scrollX === 0 && document.documentElement.scrollWidth === window.innerWidth,
            };
          });
          assert.deepEqual(edge, { pinned: true, visible: true, stationary: true });
        }
      }
      console.log('Begge temaer ved 320, 390, 1440, ni brytepunktbredder og 320 med 200 % tekst. Ingen dokumentoverflyt.');
    }


    if (mode === 'live') await handlesLive();
    else if (mode === 'ferdig') {
      await handlesRival();
      await captures();
    } else if (mode === 'historikk') await handlesGaps();
    else await captures();
    assert.deepEqual(errors, []);
    assert.equal(session.served.calls.browserBlocked, 0);
    assert.equal(session.served.calls.blockedSockets, 0);
  });
}
