import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPreview } from '../scripts/preview/session.mjs';

test('Lav trafikk og sesong uten kjent identitet', async t => {
  const session = await startPreview({ dataset: 'standard' });
  const { cache, world, advance, served, ai } = session;
  const prices = await import('../src/services/prices.js');
  const notify = await import('../src/services/notify.js');
  const client = await import('../src/services/fplClient.js');
  const news = await import('../src/services/news.js');
  t.after(async () => {
    notify._reset();
    prices._reset();
    await session.close();
  });
  const saved = [], reports = [], messages = [];
  prices._setHooks({ load: () => null, save: s => saved.push(s), squad: async () => [], webhook: false });
  notify._setHooks({
    loadCheck: () => null, loadReport: () => null, loadState: () => null, webhook: false,
    saveCheck: () => {}, saveReport: () => {}, saveState: () => {}, post: async line => messages.push(line),
    reportCompose: async e => { reports.push(e.id); return { text: 'Rapport', source: 'data' }; },
  });
  ai._setHooks({ load: () => null, save: () => {}, loadCache: () => null, saveCache: () => {} });

  await t.test('Tretten timer uten besøk gir én prisendring og én rapport', async () => {
    await prices._tick();
    assert.equal(saved[0].prices[1], 51);
    world.bootstrap = structuredClone(world.bootstrap);
    world.bootstrap.elements[0].now_cost = 52;
    for (let hour = 1; hour <= 13; hour++) {
      advance(3600000);
      await Promise.all([prices._tick(), hour % 6 === 0 && notify._checkReport()]);
      await cache._flush();
    }
    assert.deepEqual(saved.map(x => x.prices[1]), [51, 52]);
    assert.deepEqual(reports, [2]);
  });

  await t.test('Feil ved fornyelse gir ingen nye prisdata. Neste tikk prøver igjen', async () => {
    const count = saved.length;
    world.bootstrap = structuredClone(world.bootstrap);
    world.bootstrap.elements[0].now_cost = 53;
    served.fail('bootstrap-static/', 503);
    advance(3600000);
    await prices._tick();
    await cache._flush();
    assert.equal(saved.length, count);
    served.clearFailures();
    advance(3600000);
    await prices._tick();
    assert.equal(saved.at(-1).prices[1], 53);
  });

  await t.test('Utsatt frist før varsling skal avbryte gammel melding', async () => {
    cache.clear();
    world.bootstrap.events[2].deadline_time = new Date(session.now + 24 * 3600000).toISOString();
    const old = structuredClone((await client.getBootstrap()).events[2]);
    world.bootstrap = structuredClone(world.bootstrap);
    world.bootstrap.events[2].deadline_time = new Date(session.now + 48 * 3600000).toISOString();
    advance(901000);
    await notify._send(old);
    assert.deepEqual(messages, []);
  });

  await t.test('RSS-oppdatering venter på artiklene ved første tikk etter utløp', async () => {
    await news.getNewsItems();
    advance(3600000);
    ai._setClient({ messages: { create: async () => ({
      model: 'syntetisk', content: [{ type: 'text', text: '- **Haugen** trente.' }],
    }) } });
    const entry = await news.refreshNewsSummary();
    assert.match(entry?.text, /Haugen/);
    ai._setClient(null);
  });

  await t.test('Ny uidentifisert sesong arver ikke historiske poeng', async () => {
    cache.clear();
    delete world.bootstrap.season;
    delete world.bootstrap.events[0].deadline_time;
    await client.getBootstrap();
    const before = await client.getLiveHistoric(2);
    const points = before.elements[0].stats.total_points;
    world.bootstrap = structuredClone(world.bootstrap);
    world.bootstrap.elements[0].web_name = 'Ny spiller';
    world.live[2] = structuredClone(world.live[2]);
    world.live[2].elements[0].stats.total_points = points + 20;
    advance(901000);
    assert.equal((await client.getBootstrap()).elements[0].web_name, 'Spiller 1');
    await cache._flush();
    assert.equal((await client.getBootstrap()).elements[0].web_name, 'Ny spiller');
    assert.equal(client.currentSeason(), null);
    assert.equal((await client.getLiveHistoric(2)).elements[0].stats.total_points, points + 20);
  });
  assert.equal(served.calls.outside.length + served.calls.blockedSockets, 0);
});
