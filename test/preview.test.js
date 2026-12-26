import test from 'node:test';
import assert from 'node:assert/strict';
import { serveWorld } from './fixtures/fpl-world.js';
import { NOW, previewWorld } from '../scripts/preview/world.mjs';
import { readdirSync } from 'node:fs';
import { Server } from 'node:net';

test('Alle prøvefiler kan importeres uten miljøfil, nettleserverktøy eller serverstart', async t => {
  const dir = new URL('../scripts/preview/', import.meta.url);
  const load = t.mock.method(process, 'loadEnvFile', () => {});
  const listen = t.mock.method(Server.prototype, 'listen', () => assert.fail('Import startet en server'));
  const before = { Date, fetch, playwright: process.env.FPL_PLAYWRIGHT };
  process.env.FPL_PLAYWRIGHT = 'manglende-testpakke-for-importkontroll';
  t.after(() => {
    if (before.playwright === undefined) delete process.env.FPL_PLAYWRIGHT;
    else process.env.FPL_PLAYWRIGHT = before.playwright;
  });
  for (const file of readdirSync(dir).filter(name => name.endsWith('.mjs'))) {
    await import(new URL(file, dir));
  }
  assert.equal(listen.mock.callCount(), 0);
  assert.equal(load.mock.callCount(), 0);
  assert.equal(Date, before.Date);
  assert.equal(fetch, before.fetch);
});

test('Planen skiller blank, dobbel og ukjent uten å flytte neste rundes anslag', async t => {
  const { startPreview } = await import('../scripts/preview/session.mjs');
  const session = await startPreview({ dataset: 'frist' });
  t.after(() => session.close());
  const { buildPlannerData } = await import('../src/services/scenarios.js');
  for (const dataset of ['frist', 'ufullstendig']) {
    const { bootstrap, fixtures, picks } = previewWorld(dataset);
    const data = buildPlannerData({ bootstrap, fixtures, picks: picks[2], fromGw: 3 });
    const player = id => data.players.find(p => p.id === id);
    if (dataset === 'frist') {
      assert.equal(data.matchCounts[7][3], 0);
      assert.equal(data.matchCounts[7][4], 1);
      assert.equal(data.matchCounts[9][3], 2);
      assert.equal(player(27).epNext, null);
      assert.equal(player(27).fdr3, 2.5);
      assert.equal(player(15).epNext, 5);
    } else {
      assert.equal(data.scheduleComplete, false);
      assert.equal(data.matchCounts[4][3], null);
      assert.equal(data.matchCounts[7][3], 1);
      for (const id of [15, 23]) {
        assert.equal(player(id).epNext, null);
        assert.equal(player(id).fdr3, null);
      }
    }
  }
});

test('Sjekket R2 gir samme poeng i spillerkort, toppspiller, XI, historikk og liga', () => {
  for (const dataset of ['frist', 'ferdig', 'ufullstendig']) {
    const world = previewWorld(dataset);
    const event = world.bootstrap.events[1];
    assert.equal(event.top_element_info.points, 12);
    assert.equal(world.dreamTeam.top_player.points, 12);
    assert.equal(world.dreamTeam.team.length, 11);
    for (const { id, stats } of world.live[2].elements) {
      const row = world.dreamTeam.team.find(r => r.element === id);
      assert.equal(stats.in_dreamteam, Boolean(row));
      if (row) assert.equal(row.points, stats.total_points);
      assert.equal(world.elementSummary(id).history[1].total_points, stats.total_points);
    }
    assert.equal(world.standings.standings.results.find(r => r.entry === 42).event_total, 44);
    assert.equal(world.history[42].current[1].points, 44);
  }
});

test('Små og store testverdener har eksakt spillergrense og oppslag helt til siste ID', async () => {
  for (const [dataset, size] of [['standard', 80], ['utvidet', 120], ['stor', 480]]) {
    const world = previewWorld(dataset);
    const served = serveWorld(world);
    const card = (id) => served.fetch('https://fantasy.premierleague.com/api/element-summary/' + id + '/');
    assert.equal(world.bootstrap.elements.length, size);
    assert.equal((await (await card(size)).json()).history[0].element, size);
    assert.equal((await card(size + 1)).status, 404);
    assert.equal((await card(0)).status, 404);
    assert.equal(served.calls.outside.length, 0);
    if (size > 100) {
      for (const stat of ['form', 'now_cost', 'total_points']) {
        const values = world.bootstrap.elements.map((p) => Number(p[stat]));
        assert.ok(values.indexOf(Math.max(...values)) >= 100, stat);
      }
    }
  }
});

test('Prøvedataene skiller dobbel, blank og ufullstendig R3 og gir én kilde til fristen', () => {
  const world = previewWorld('frist');
  assert.equal(Date.parse(world.bootstrap.events[2].deadline_time), NOW + 900000);
  const matches = (team) => world.fixtures.filter((f) => f.event === 3 && [f.team_h, f.team_a].includes(team));
  assert.equal(matches(7).length, 0);
  assert.equal(matches(9).length, 2);
  assert.notEqual(matches(9)[0].kickoff_time, matches(9)[1].kickoff_time);
  assert.equal(world.bootstrap.elements[6].chance_of_playing_next_round, 50);
  const partial = previewWorld('ufullstendig');
  assert.equal(partial.bootstrap.fixturesComplete, false);
  assert.equal(partial.fixtures.filter((f) => f.event === 3).length, 8);
  assert.equal(partial.fixtures.filter((f) => f.event == null).length, 1);
});

test('R2 i demonstrasjonen avstemmer multiplikatorer mot bokførte poeng og historikk', () => {
  for (const [dataset, points] of [['avspark', 0], ['live', 40], ['ferdig', 44], ['frist', 44]]) {
    const world = previewWorld(dataset);
    const picks = world.picks[2].picks;
    const sum = picks.reduce((n, p) => n + p.multiplier * world.live[2].elements[p.element - 1].stats.total_points, 0);
    assert.equal(sum, points);
    assert.equal(world.picks[2].entry_history.points, points);
    assert.equal(world.history[42].current[1].points, points);
    assert.equal(world.entry.summary_overall_points, 80 + points);
    assert.equal(world.standings.standings.results.find((r) => r.entry === 42).total, 80 + points);
    assert.ok(world.picks[1].picks.some((p) => p.element === 16));
    assert.ok(!world.picks[1].picks.some((p) => p.element === 24));
  }
});
