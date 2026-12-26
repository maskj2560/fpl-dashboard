// Lokale avbrudd og omstokking av svar. Kjør med én prosess per testverden.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { newContext, withBrowserPreview } from './browser.mjs';
import { isMain } from './session.mjs';

if (isMain(import.meta.url)) {
  await withBrowserPreview({ dataset: 'overgang' }, async (browser, session) => {
    const context = await newContext(browser, session, { serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(4500);
    const locate = selector => page.locator(selector);

    let loads = 0;
    page.on('request', req => { if (req.url().endsWith('/api/planlegger.json')) loads++; });
    await page.goto(session.base + '/overganger');
    assert.equal(loads, 0);
    await locate('.btn-expand').first().click();
    const box = locate('.alt-egen').first();
    const input = box.locator('.alt-sok');
    const results = box.locator('.alt-resultater');
    const hold = Promise.withResolvers();
    const requested = page.waitForRequest('**/api/alternativ.json?spiller=31*');
    await page.route('**/api/alternativ.json?*', async route => {
      const first = new URL(route.request().url()).searchParams.get('spiller') === '31';
      if (first) {
        await hold.promise;
      }
      await route.fulfill({ json: { points: first ? 13 : 8, coverage: { expected: 1, observed: 1 } } });
    });
    for (const n of [31, 32]) {
      await input.fill('Spiller ' + n);
      await box.locator('.alt-hits button').first().click();
      if (n === 31) await requested;
    }
    await results.getByText(/Spiller 32/).first().waitFor();
    const returned = page.waitForResponse('**/api/alternativ.json?spiller=31*');
    hold.resolve();
    await (await returned).finished();
    await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))));
    assert.doesNotMatch(await results.innerText(), /Spiller 31/);
    assert.match(await results.innerText(), /Spiller 32.*8/);
    assert.equal(loads, 1);
    console.log('QA-C. Sen kandidat erstatter ikke brukerens siste valg.');
    await page.goto(session.base + '/overganger#planlegger');
    const pick = async id => {
      await locate('#planner-search').fill('Spiller ' + id);
      await locate('#planner-hits button').first().click();
      assert.equal(await locate('#planner-compare').evaluate(e => e === e.ownerDocument.activeElement), true);
    };
    const save = locate('#planner-save-btn');
    const name = 'Sikker simulering ' + session.now;
    const messages = locate('#planner-save-msg');
    const saved = () => JSON.parse(readFileSync(join(session.dataDir, 'scenarios.json'), 'utf8')).scenarios;
    await locate('#planner-load').click();
    await locate('#planner-out').selectOption('15');
    await pick(15);
    assert.ok(await save.isDisabled());
    assert.match(await locate('#planner-compare').innerText(), /Allerede i troppen/);
    await pick(23);
    assert.ok(await save.isEnabled());
    await locate('#planner-name').fill(name);
    await locate('#planner-event').fill('4');
    assert.match(await locate('#planner-compare').innerText(), /Poengtrekk ukjent/);
    await locate('#planner-event').fill('3');
    const bodies = [];
    await page.route('**/api/scenarier', async route => {
      bodies.push(route.request().postDataJSON());
      if (bodies.length === 1) {
        await route.fulfill({ status: 400, json: { errors: [{ message: 'Lagringen ble avvist.' }] } });
      } else if (bodies.length === 2) {
        const response = await route.fetch();
        assert.equal(response.status(), 201);
        await route.abort('failed');
      } else {
        await route.continue();
      }
    });
    await save.click();
    await messages.getByText(/Lagringen ble avvist.*Valgene står fortsatt i skjemaet/).waitFor();
    assert.equal(await locate('#planner-name').inputValue(), name);
    await save.evaluate(b => { b.click(); b.click(); });
    await messages.getByText(/Vi fikk ikke bekreftet/).waitFor();
    assert.equal(bodies.length, 2);
    assert.equal(saved().length, 1);
    assert.equal(saved()[0].name, name);
    assert.equal(saved()[0].event, 3);
    assert.deepEqual(saved()[0].moves, [{ out: 15, in: 23 }]);
    assert.equal(await locate('#planner-search').inputValue(), 'Spiller 23');
    await pick(31);
    await pick(23);
    assert.equal(await locate('#planner-name').inputValue(), name);
    const replay = page.waitForResponse('**/api/scenarier');
    await save.click();
    assert.equal((await replay).status(), 200);
    await page.getByText(name, { exact: true }).waitFor();
    assert.deepEqual(bodies[2], bodies[1]);
    assert.equal(saved().length, 1);
    assert.equal(await locate('.scenario').count(), 1);
    const del = locate('[data-scenario-delete]');
    page.once('dialog', dialog => dialog.dismiss());
    await del.click();
    assert.equal(saved().length, 1);
    page.on('dialog', dialog => dialog.accept());
    await page.route('**/api/scenarier/*', route => route.fulfill({ status: 503 }), { times: 1 });
    await del.click();
    await page.getByText(/Sletting er ikke bekreftet/).waitFor();
    assert.equal(saved().length, 1);
    assert.ok(await del.isEnabled());
    await del.click();
    await page.getByText(/Slettet «Sikker/).waitFor();
    assert.equal(saved().length, 0);
    await page.reload();
    assert.equal(await locate('.scenario').count(), 0);
    console.log('QA-D. Ugyldig valg stoppet, avvist 400, 201 uten klientsvar og nytt forsøk 200 med én lagring. Sletting avbrutt, 503, deretter 204.');
    assert.deepEqual(errors, []);
  });
}
