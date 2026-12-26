// node scripts/preview/keyboard-zoom.mjs <mappe for lokale bevis>
/* global document, devicePixelRatio, innerWidth, innerHeight, outerWidth, visualViewport */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withZoom } from './browser.mjs';
import { isMain, startPreview } from './session.mjs';

if (isMain(import.meta.url)) {
  const output = process.argv[2];
  assert.ok(output);
  mkdirSync(output, { recursive: true });
  const measurements = [];
  const session = await startPreview({ dataset: 'frist' });
  try {
    for (const scale of [1, 2, 4]) {
      await withZoom(session, scale, async context => {
        const page = await context.newPage();
        const shot = async name => {
          // Playwright klipper til CSS-bredden ved ekte sidezoom. Be om hele vindusflaten.
          const { data } = await cdp.send('Page.captureScreenshot', { captureBeyondViewport: false });
          writeFileSync(join(output, name + '-' + scale + '.png'), Buffer.from(data, 'base64'));
        };
        const metrics = () => page.evaluate(() => ({
          outerWidth, innerWidth, innerHeight, devicePixelRatio,
          viewport: { width: visualViewport.width, height: visualViewport.height, scale: visualViewport.scale },
          content: document.documentElement.scrollWidth, available: document.documentElement.clientWidth,
        }));
        await page.goto(session.base + '/');
        // Windows regner vindusrammen med i --window-size. Kalibrer i fysiske
        // piksler og behold samme vindusstørrelse i de to zoomede profilene.
        const cdp = await context.newCDPSession(page);
        const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
        const width = measurements[0]?.overview.outerWidth ?? bounds.width + 1280 - (await metrics()).innerWidth;
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width } });
        await page.waitForFunction(w => outerWidth === w, width, { timeout: 3000 });
        const overview = await metrics();
        console.log(scale, overview);
        await shot('oversikt');
        await page.goto(session.base + '/spillere');
        const players = await metrics();
        await shot('spillere');
        const sort = [];
        for (let i = 0; i < 35; ++i) {
          await page.keyboard.press('Tab');
          if (!await page.locator('#players-table .player-sort:focus').count()) continue;
          const control = await page.evaluate(() => {
            const el = document.activeElement;
            const rect = el.getBoundingClientRect();
            return {
              name: el.innerText, left: rect.left, right: rect.right,
              center: el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
            };
          });
          sort.push(control);
          if (control.name === 'Status') await shot('status');
          if (control.name === 'Forsvarsbidrag') {
            await shot('siste');
            break;
          }
        }
        const pages = {};
        for (const path of ['/lag', '/live', '/overganger', '/liga', '/innsikt', '/brief', '/nyheter']) {
          const response = await page.goto(session.base + path);
          assert.equal(response.status(), 200);
          pages[path] = await metrics();
        }
        measurements.push({ scale, overview, players, sort, pages });
      });
    }
    const base = measurements[0].overview;
    for (const { scale, overview, players, sort, pages } of measurements) {
      assert.equal(base.innerWidth, 1280);
      for (const reading of [overview, players, ...Object.values(pages)]) {
        assert.equal(reading.content, reading.available);
        assert.equal(reading.innerWidth, 1280 / scale);
        assert.equal(reading.devicePixelRatio, base.devicePixelRatio * scale);
        assert.equal(reading.viewport.scale, 1);
      }
      assert.equal(sort.at(-1)?.name, 'Forsvarsbidrag');
      assert.ok(sort.every(item => item.center));
    }
  } finally {
    await session.close();
    const { outside, blockedSockets, browserBlocked } = session.served.calls;
    const network = { outside: outside.length, blockedSockets, browserBlocked };
    writeFileSync(join(output, 'zoom.json'), JSON.stringify({ measurements, network }, null, 2));
    assert.ok(!outside.length && !blockedSockets && !browserBlocked);
  }
}
