import assert from 'node:assert/strict';
import test from 'node:test';
import { startWeek, json } from '../scripts/preview/week.mjs';

// Frossen konfigurasjon. Kjør U01 i en egen testfil/prosess.
test('U01 uten lag · offentlig frist, kamper og spillere uten private oppslag', async t => {
  const session = await startWeek('U01');
  t.after(() => session.close());
  const brief = await json(session, '/api/brief.json');
  assert.equal(brief.gameweek.deadline, '2026-09-12T12:00:00.000Z');
  assert.equal(brief.fixturesByDay.flatMap(d => d.matches).length, 10);
  assert.equal(brief.mine, null);
  assert.equal((await json(session, '/api/spiller/15')).pris, '7.0');
  assert.deepEqual((await json(session, '/api/live.json')).myPlayers, []);
  await json(session, '/api/planlegger.json', 400);
  for (const path of ['/', '/spillere', '/brief', '/lag']) {
    const response = await fetch(session.base + path);
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /Testlaget|Rivalen/);
  }
  const { calls } = session.served;
  assert.equal(calls.count('entry/'), 0);
  assert.equal(calls.ai + calls.outside.length + calls.blockedSockets, 0);
});
