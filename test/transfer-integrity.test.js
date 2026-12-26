import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPreview } from '../scripts/preview/session.mjs';

test('Uavklarte kjøp og chipvinduer stanser bare berørte råd', async t => {
  const session = await startPreview({ dataset: 'frist' });
  t.after(() => session.close());
  const { world, base, cache } = session;
  const { bootstrap, picks, transfers } = world;
  const player = id => bootstrap.elements.find(p => p.id === id);
  picks[2].entry_history.bank = 2;
  Object.assign(player(15), { now_cost: 58, cost_change_start: 3, form: '1.0' });
  Object.assign(player(23), { now_cost: 58, form: '9.0' });
  const api = async path => (await fetch(base + '/api/' + path + '.json')).json();
  const option = async () => (await api('brief')).mine.transfers.find(t => t.out.player.id === 15)
    .inn.find(c => c.player.id === 23);

  await t.test('Klubbnummer utenfor sesongens klubbregister gir samme forbehold ved kjøp og lagring', async t => {
    const original = player(3).team;
    t.after(() => { player(3).team = original; cache.clear(); });
    assert.equal((await option()).conditional, false);
    player(3).team = 999;
    cache.clear();
    const candidate = await option();
    assert.equal(candidate.budget, 58);
    assert.equal(candidate.conditional, true);
    const res = await fetch(base + '/api/scenarier', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Ukjent klubb', event: 3, moves: [{ out: 15, in: 23 }] }),
    });
    assert.equal(res.status, 201);
    assert.equal((await res.json()).scenario.feasibility, 'unknown');
  });

  await t.test('Feil i chiplisten skal ikke fjerne laget eller andre råd', async t => {
    const original = bootstrap.chips;
    t.after(() => { bootstrap.chips = original; cache.clear(); });
    for (const chips of [{}, [null], [{ name: 'wildcard', start_event: 36, stop_event: 2 }]]) {
      bootstrap.chips = chips;
      cache.clear();
      const res = await fetch(base + '/lag');
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.match(html, /Tropp før frist/);
      assert.match(html, /Anbefalinger for runde 3/);
      assert.match(html, /Vi mangler grunnlag for å foreslå en runde/);
    }
  });

  await t.test('Pris null og negativ pris gir ukjent bank. Null i banken forblir kjent', async () => {
    const move = { event: 3, element_out: 15, element_in: 23, time: new Date(world.now - 60000).toISOString() };
    transfers.push(move);
    for (const [sale, cost, bank] of [[56, 58, 0], [56, 0, null], [0, 1, null], [56, -2, null], [-1, 1, null]]) {
      Object.assign(move, { element_out_cost: sale, element_in_cost: cost });
      cache.clear();
      const planner = await api('planlegger');
      assert.equal(planner.bank, bank);
      assert.ok(planner.squad.some(p => p.id === 23));
      const brief = await api('brief');
      assert.equal(brief.bank, bank);
      if (bank == null) {
        assert.match(planner.warning, /Bank ukjent/);
        const options = brief.mine.transfers.flatMap(x => x.inn);
        assert.ok(options.length > 0 && options.every(x => x.conditional));
      }
    }
  });
});
