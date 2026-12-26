// Kjøres eksplisitt i en egen prosess. Ingen oppstart ved testoppdagelse.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { startPreview } from './session.mjs';

async function check(dataset) {
  const original = { Date, fetch, load: process.loadEnvFile };
  const session = await startPreview({ dataset });
  const { base, served, world, dataDir } = session;
  try {
    assert.equal(Date.now(), session.now);
    assert.equal(new Date().getTime(), session.now);
    assert.equal(process.env.DATA_DIR, dataDir);
    for (const key of ['ANTHROPIC_API_KEY', 'DISCORD_WEBHOOK_URL', 'LEAGUE_IDS', 'NEWS_FEEDS']) {
      assert.equal(process.env[key], '');
    }
    assert.equal(process.env.FPL_TEAM_ID, dataset === 'uten-lag' ? '' : '42');
    if (dataset === 'feil') {
      for (const path of ['/', '/api/brief.json']) {
        const response = await fetch(base + path);
        assert.equal(response.status, 503);
        if (path.startsWith('/api/')) await response.json();
        else await response.text();
      }
      assert.equal(served.calls.outside.length + served.calls.blockedSockets + served.calls.ai, 0);
      console.log('Kald HTML og API 503 OK');
      return;
    }
    const paths = ['/', '/lag', '/spillere', '/overganger', '/liga', '/innsikt', '/brief', '/live', '/nyheter'];
    for (const path of paths) {
      const response = await fetch(base + path);
      assert.equal(response.status, 200, path);
      if (path === '/nyheter' && !['tom', 'nede'].includes(dataset)) assert.match(await response.text(), /Testredaksjonen/);
      else await response.text();
    }
    const id = world.bootstrap.elements.at(-1).id;
    assert.equal(id, ({ stor: 480, utvidet: 120 })[dataset] ?? 80);
    assert.equal(served.calls.count('element-summary'), 0);
    for (const [player, status] of [[id, 200], [id, 200], [99999, 404]]) {
      const response = await fetch(base + '/api/spiller/' + player);
      assert.equal(response.status, status);
      await response.json();
    }
    assert.equal(served.calls.count('element-summary'), 1);
    assert.equal(served.calls.ai, dataset === 'ai' ? 1 : 0);
    assert.equal(served.calls.outside.length, 0);
    assert.equal(served.calls.rss.length, 2);
    const success = served.calls.rss.filter((r) => r.status === 200).length;
    assert.equal(success, dataset === 'nede' ? 0 : dataset === 'delvis' ? 1 : 2);
    assert.equal(served.calls.blockedSockets, 0);
    await assert.rejects(fetch('https://external.invalid/'), /blokkert/);
    await assert.rejects(fetch('http://127.0.0.1:1/'), /blokkert/);
    assert.equal(served.calls.outside.length, 2);
    assert.equal(served.calls.blockedSockets, 0);
    console.log(dataset, paths.length, 'sider, siste kort', id, 'OK');
  } finally {
    await session.close();
    assert.equal(fetch, original.fetch);
    assert.equal(Date, original.Date);
    assert.equal(process.loadEnvFile, original.load);
    assert.equal(existsSync(dataDir), false);
    await assert.rejects(fetch(base), (error) => error.cause?.code === 'ECONNREFUSED');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await check(process.argv[2] ?? 'standard');
}
