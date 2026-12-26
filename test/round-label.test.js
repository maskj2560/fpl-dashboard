import test from 'node:test';
import assert from 'node:assert/strict';

test('Mitt lag skiller den låste oppstillingen fra neste frist under kamp', async t => {
  const { startPreview } = await import('../scripts/preview/session.mjs');
  const session = await startPreview({ dataset: 'live' });
  t.after(() => session.close());
  const response = await fetch(session.base + '/lag');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes('Oppstilling i runde 2'));
  const deadline = session.world.bootstrap.events.find(event => event.id === 3).deadline_time;
  assert.ok(html.includes(`<time datetime="${deadline}">Frist for runde 3`));
  assert.ok(!html.includes('Frist for runde 2'));
});
