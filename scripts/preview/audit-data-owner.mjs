// Ny modulinstans med egen frosset testkonfigurasjon, samme midlertidige filer.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Socket } from 'node:net';
import { parentPort, workerData } from 'node:worker_threads';
import { serveWorld } from '../../test/fixtures/fpl-world.js';
import { previewWorld } from './world.mjs';
import { isMain } from './session.mjs';

if (isMain(import.meta.url)) {
  assert.ok(parentPort && workerData?.fromAudit);
  const { now, dir, owner } = workerData;
  process.loadEnvFile = () => {};
  Object.assign(process.env, {
    DATA_DIR: dir, FPL_TEAM_ID: String(owner), LEAGUE_IDS: '', NODE_ENV: 'test', TZ: 'Europe/Oslo',
    ANTHROPIC_API_KEY: '', NEWS_FEEDS: '', DISCORD_WEBHOOK_URL: '', AI_MODEL: '',
  });
  const clock = Date;
  globalThis.Date = class extends clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const w = previewWorld('frist', now);
  w.entry.id = owner;
  w.history[owner] = w.history[42];
  w.transfers[0].entry = owner;
  const real = globalThis.fetch;
  const served = serveWorld(w, { realFetch: () => { throw Error('Ukjent lokal vert'); } });
  globalThis.fetch = served.fetch;
  const connect = Socket.prototype.connect;

  Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    assert.ok(port && options.host === '127.0.0.1' && Number(options.port) === port);
    return connect.apply(this, args);
  };
  const { createApp } = await import('../../src/app.js');
  const ai = await import('../../src/services/ai.js');
  let count = 0;
  ai._setClient({ messages: { async create() {
    count++;
    return { model: 'syntetisk', content: [{ type: 'text', text: '[1]' }] };
  } } });
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const url = 'http://127.0.0.1:' + port;
  try {
    const r = await real(url + '/api/ai-rad', { method: 'POST' });
    const response = await r.json();
    const plans = await real(url + '/overganger');
    w.picks[2].entry_history.bank = 88;
    const cache = await import('../../src/services/cache.js');
    cache.clear();
    const p = await (await real(url + '/api/planlegger.json')).json();
    parentPort.postMessage({ owner, count, ai: r.status, text: response.text, bank: p.bank,
      transfers: plans.status, visible: (await plans.text()).includes('Eldre plan fra 42'), outside: served.calls.outside.length });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
