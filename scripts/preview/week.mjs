import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startPreview } from './session.mjs';
import { moments, weekResponses, weekWorld } from './week-world.mjs';

export function saved(session) {
  return JSON.parse(readFileSync(join(session.dataDir, 'scenarios.json'), 'utf8')).scenarios;
}

export async function json(session, path, status = 200, options) {
  const response = await fetch(session.base + path, options);
  assert.equal(response.status, status, path);
  return status === 204 ? null : response.json();
}

export const plans = [['Hjemme', 23], ['Borte', 31], ['Hjemme revidert', 35]];

export async function seedPlans(session) {
  const original = structuredClone(session.world.picks);
  const responses = [];
  for (const [name, id] of plans) {
    const { scenario } = await json(session, '/api/scenarier', 201, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 3, name, moves: [{ out: 15, in: id }] }),
    });
    responses.push(scenario);
    assert.equal(scenario.snapshot.bankAfter, 15);
    assert.equal(scenario.snapshot.cost, 0);
  }
  // Seed kun for avspilling. Selve bekreftelsen prøves i nettleserreisen.
  assert.equal(saved(session).length, 3);
  await json(session, '/api/scenarier/' + responses[0].id, 204, { method: 'DELETE' });
  assert.deepEqual(saved(session).map(({ teamId: _teamId, ...s }) => s), responses.slice(1));
  assert.deepEqual(session.world.picks, original);
}

export async function startWeek(moment = 'U02', { cold = false, gaps = false, seed = true } = {}) {
  if (!Object.hasOwn(moments, moment)) throw Error('Velg ' + Object.keys(moments).join(', '));
  const anonymous = moment === 'U01';
  const session = await startPreview({ dataset: anonymous ? 'uten-lag' : 'standard', now: moments.U01 });
  const { cache, served, world } = session;
  weekResponses(session);
  const paint = (key, time = moments[key]) => {
    session.advance(time - session.now);
    Object.assign(world, weekWorld(key), { now: time });
    if (gaps) world.bootstrap.elements[14].form = null;
  };
  session.jump = async (key, { cold = false } = {}) => {
    if (!Object.hasOwn(moments, key) || (key === 'U01') !== anonymous || moments[key] < session.now) {
      throw Error('Start ny prosess ved tilbakespoling eller bytte av lag-ID.');
    }
    await cache._flush();
    cache.clear();
    served.clearFailures();
    if (key === 'U04' || key === 'U06') {
      if (!cold) {
        const old = key === 'U04' ? moments.U04 - 90 * 60_000 : moments['U05+'];
        paint(key === 'U04' ? 'U03' : 'U05+', old);
        await json(session, '/api/brief.json');
        await json(session, '/api/live.json');
      }
      served.fail('bootstrap-static/', 503);
    }
    paint(key);
    if (gaps && key === 'U02') served.fail('element-summary/7/', 503);
    if (!cold && ['U04', 'U06'].includes(key)) {
      // SWR: utløs og vent på forsøk før målingen. Kampkilden kan ha lykkes alene.
      await json(session, '/api/brief.json');
      await cache._flush();
    }
  };
  try {
    if (seed && moments[moment] >= moments.U03) {
      await session.jump('U03');
      await seedPlans(session);
    }
    await session.jump(moment, { cold });
    return session;
  } catch (err) {
    await session.close();
    throw err;
  }
}

async function replay() {
  const moment = process.argv[2] ?? 'U07';
  const session = await startWeek(moment, { cold: process.argv.includes('--cold'), gaps: process.argv.includes('--gaps') });
  let browser;
  let closing;
  const stop = () => closing ??= (async () => {
    try { await browser?.close(); }
    finally { await session.close(); }
  })();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  if (process.connected) process.once('disconnect', stop);
  try {
    const route = ({ U03: '/overganger', U10: '/overganger', U11: '/innsikt' })[moment]
      ?? (moment.startsWith('U07') || ['U08', 'U09'].includes(moment) ? '/live' : '/');
    if (!process.argv.includes('--server')) {
      const { chromium, newContext } = await import('./browser.mjs');
      browser = await chromium.launch({ headless: false });
      browser.once('disconnected', stop);
      const context = await newContext(browser, session, process.argv.includes('--wide')
        ? { viewport: { width: 1440, height: 900 } } : {});
      context.on('page', page => page.once('close', () => { if (!context.pages().length) void stop(); }));
      const page = await context.newPage();
      if (moment === 'U12') {
        if (!process.argv.includes('--cold')) {
          await page.goto(session.base);
          await page.waitForFunction(() => navigator.serviceWorker.controller != null);
        }
        await context.setOffline(true);
        try { await page.goto(session.base + '/lag'); }
        catch (error) {
          if (!process.argv.includes('--cold') || !/INTERNET_DISCONNECTED|ERR_FAILED/.test(error.message)) throw error;
        } finally { await context.setOffline(false); }
        console.log('Nettet er tilbake. Velg Prøv igjen eller last inn på nytt.');
      } else await page.goto(session.base + route);
    }
    console.log('Syntetisk uke', moment, new Date().toISOString(), session.base + route);
    console.log('Avslutt med Ctrl+C eller lukk vinduet. Testplanene slettes.');
  } catch (error) {
    await stop();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await replay();
