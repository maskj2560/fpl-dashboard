import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { moments } from '../scripts/preview/week-world.mjs';
import { startWeek, json, saved, seedPlans } from '../scripts/preview/week.mjs';

test('Sammenhengende uke · samme lag, sesong, port og lokale planer', async t => {
  const s = await startWeek('U02');
  t.after(async () => {
    await s.close();
    assert.equal(existsSync(s.dataDir), false);
  });
  const brief = () => json(s, '/api/brief.json');
  const planner = () => json(s, '/api/planlegger.json');
  const live = () => json(s, '/api/live.json');
  const html = async path => {
    const response = await fetch(s.base + path);
    assert.equal(response.status, 200, path);
    return (await response.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  };
  const jump = async (key, options) => {
    await s.jump(key, options);
    assert.equal(Date.now(), moments[key]);
    assert.equal(s.world.now, Date.now());
  };
  const kickoff = b => b.fixturesByDay.flatMap(d => d.matches).find(m => m.away === 'Lag 18').kickoff;
  let plans;

  await t.test('U02 · 50 % sjanse, 7,1 nå og 7,0 ved salg. Kapteinskandidat 28', async () => {
    const b = await brief();
    assert.equal(b.gameweek.id, 3);
    assert.match(b.gameweek.deadlineFormatted, /14:00/);
    assert.equal(b.mine.captains[0].player.id, 28); // form 8,5 × (6 − 1)
    assert.equal(b.mine.captains[0].score, 42.5);
    assert.equal(b.injuries[0].name, 'Spiller 7');
    assert.equal((await json(s, '/api/spiller/7')).spillesjanse, 50);
    assert.equal((await json(s, '/api/spiller/15')).pris, '7.1');
    const p = await planner();
    assert.deepEqual(p.basis, b.squadBasis);
    assert.equal(p.freeTransfers, 1);
    assert.equal(p.squad.find(r => r.id === 15).sellPrice, 70);
    assert.equal(p.bank, 15);
    assert.equal(p.players.find(r => r.id === 15).pris, 71);
    assert.equal(p.players.find(r => r.id === 7).sjanse, 50);
    assert.equal(kickoff(b), '15:30');
  });
  await t.test('U03 · to planer, revisjon før sletting. Opprinnelig lag og alternativ bevart', async () => {
    await jump('U02+');
    assert.equal(new Date().getHours(), 0);
    assert.equal(new Date().toISOString(), '2026-09-11T22:00:00.000Z');
    assert.match((await brief()).gameweek.deadlineFormatted, /12. september.*14:00/);
    await jump('U03');
    assert.equal(new Date().getHours(), 2);
    assert.equal(new Date().getUTCHours(), 0);
    const before = await planner();
    await seedPlans(s);
    plans = saved(s);
    assert.deepEqual(plans.map(p => p.moves), [[{ out: 15, in: 31 }], [{ out: 15, in: 35 }]]);
    assert.deepEqual((await planner()).squad, before.squad);
    assert.match(await html('/overganger'), /Borte.*Hjemme revidert/);
  });
  await t.test('U04 · 90 minutter gammel bootstrap, fersk flyttet kamp', async () => {
    await jump('U04');
    const b = await brief();
    assert.equal(b.sources.find(r => r.family === 'bootstrap').error, '503');
    assert.equal(b.sources.find(r => r.family === 'fixtures').stale, false);
    assert.equal(b.dataAlder, 5400);
    assert.ok(b.squadBasis.warning);
    assert.equal(kickoff(b), '18:30');
  });
  await t.test('U05 · sekunder på begge sider av fristen, publiserte picks fortsatt R2', async () => {
    for (const k of ['U05-', 'U05', 'U05+']) {
      await jump(k);
      const before = k === 'U05-';
      const p = await planner();
      assert.equal(p.roundContext.uncertain, !before);
      assert.equal(p.basis.sourceGw, 2);
      assert.equal(p.basis.gw, before ? 3 : 2);
      assert.equal(p.squad.some(r => r.id === 39), before);
      assert.equal(p.freeTransfers, before ? 0 : null);
      assert.equal((await live()).gameweek, 2);
      assert.equal(s.world.picks[3], undefined);
    }
  });
  await t.test('U06 · gammel og kald 503 uten tap av lagrede planer', async () => {
    await jump('U06');
    const l = await live();
    assert.equal(l.sources.find(r => r.family === 'bootstrap').error, '503');
    assert.equal(l.totalReported, 39);
    assert.equal(l.myPlayers.find(p => p.isCaptain).id, 3);
    assert.equal(l.matches.length, 10);
    await jump('U06', { cold: true });
    await json(s, '/api/live.json', 503);
    await json(s, '/api/scenarier', 503, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Avvist', event: 3, moves: [{ out: 15, in: 23 }] }),
    });
    assert.deepEqual(saved(s), plans);
  });
  await t.test('U07 · manglende rad, bonus 3 → 2, kamp 30, 37 rapportert og 44 anslått', async () => {
    await jump('U07-');
    const first = await live();
    assert.equal(first.totalReported, null);
    assert.equal(first.myPlayers.find(p => p.id === 3).bonusEst, 3);
    await jump('U07');
    const l = await live();
    assert.equal(l.matches.filter(m => m.started && !m.finished).length, 3);
    assert.equal(l.totalReported, 37);
    assert.equal(l.totalLive, 44);
    const p = l.myPlayers.find(p => p.id === 3);
    assert.deepEqual([p.minutes, p.reported, p.bonusEst, p.effective], [65, 20, 2, 24]);
    assert.deepEqual(p.explain.map(r => [r.fixture, r.points]), [[30, 2], [30, 5], [30, 3]]);
    assert.equal(l.myPlayers.find(p => p.id === 19).effective, 0);
    assert.equal(l.myPlayers.some(p => p.id === 15), false);
    assert.equal(l.myPlayers.some(p => p.id === 39), true);
  });
  await t.test('U08 · én av to, bonus inkludert nøyaktig én gang', async () => {
    await jump('U08');
    const l = await live();
    const p = l.myPlayers.find(p => p.id === 3);
    assert.deepEqual([p.minutes, p.matchCount, p.bonusIncluded, p.bonusEst, p.reported, p.effective], [90, 2, 2, 0, 24, 24]);
    assert.equal(l.totalLive, 44);
    assert.equal(l.matches.find(m => m.id === 28).started, false);
    assert.equal(l.checked, false);
  });
  await t.test('U09 · ferdige kamper, uavstemt bonus og ligatabell', async () => {
    await jump('U09');
    const l = await live();
    assert.deepEqual([l.finished, l.checked, l.totalReported, l.bookedNet], [true, false, 66, null]);
    assert.equal(l.roundContext.checkedGw, 2);
    assert.equal(l.leagues[0].top.find(m => m.me).gw, 44);
    assert.equal(l.matches.find(m => m.id === 28).bpsSource, 'fpl');
    assert.equal(s.world.live[3].elements.find(p => p.id === 4).stats.bonus, 3);
    for (const path of ['/innsikt', '/liga', '/lag']) await html(path);
  });
  await t.test('U10 · kaptein 28, laget 68, rival 59. Plan +6, faktisk +3', async () => {
    await jump('U10');
    const l = await live();
    assert.equal(l.checked, true);
    assert.equal(new Set(s.world.fixtures.map(f => [f.team_h, f.team_a].join('-'))).size, 50);
    for (const p of s.world.bootstrap.elements) {
      const rows = s.world.elementSummary(p.id).history;
      assert.equal(rows.reduce((sum, r) => sum + r.total_points, 0), p.total_points);
      assert.equal(rows.reduce((sum, r) => sum + r.minutes, 0), p.minutes);
    }
    // 4+4+1+2+2+28+2+3+5+8+9. P18 inn for P7. Ingen trekk.
    assert.deepEqual([l.totalReported, l.totalLive, l.bookedNet], [68, 68, 68]);
    const p = l.myPlayers.find(p => p.id === 3);
    assert.deepEqual([p.minutes, p.points, p.multiplier, p.reported], [180, 14, 2, 28]);
    assert.equal(l.myPlayers.find(p => p.id === 18).reported, 2);
    // Rivalen beholdt P15 (−3) og doblet P24 i stedet for P3 (−6).
    assert.deepEqual(l.leagues[0].top.map(m => [m.name, m.gw, m.total]), [['Rivalen', 59, 150], ['Testlaget', 68, 147]]);
    for (const [id, points] of [[15, 2], [31, 2], [35, 8], [39, 5]]) {
      assert.equal((await json(s, '/api/alternativ.json?spiller=' + id + '&fra=3&til=3')).points, points);
    }
    const page = await html('/overganger');
    assert.match(page, /Hjemme revidert.*\+6.*\+3/);
    assert.match(page, /144/);
    assert.deepEqual(saved(s), plans);
  });
  await t.test('U11–12 · ny runde og historisk bokmerke, server etter gjenoppkobling', async () => {
    for (const key of ['U11', 'U12']) {
      await jump(key);
      const b = await brief();
      assert.equal(b.gameweek.id, 5);
      assert.equal(b.gameweek.deadline, '2026-09-26T12:00:00.000Z');
      assert.equal((await live()).gameweek, 4);
      assert.equal((await json(s, '/api/alternativ.json?spiller=3&fra=3&til=3')).points, 14);
      assert.deepEqual(saved(s), plans);
    }
    const { calls } = s.served;
    assert.equal(calls.ai + calls.outside.length + calls.blockedSockets, 0);
  });
});
