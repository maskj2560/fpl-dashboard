import { roundContext, seasonOf } from '../src/services/season.js';
import { comparePoints } from '../src/services/points.js';
import { rankGraph } from '../src/services/analysis.js';
import { formatTime } from '../src/services/format.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLive } from '../src/services/live.js';
import { buildFtLedger, validateScenario, evaluateScenario } from '../src/services/scenarios.js';
import { sellingPrice } from '../src/services/pricing.js';
import { captainSuggestions, transferInCandidates } from '../src/services/analysis.js';
import { candidatePoints, buildTransferAnalysis } from '../src/services/transfers.js';
import { applyTransfers } from '../src/services/deadline.js';
import * as client from '../src/services/fplClient.js';
import * as cache from '../src/services/cache.js';

const r = (event, n, cost = 0) => ({ event, event_transfers: n, event_transfers_cost: cost });
const p = (id, team, price = 58) => ({ id, team, now_cost: price, element_type: 3, minutes: 90, total_points: 60, status: 'a', form: '5.0' });
const match = { id: 77, event: 11, team_h: 2, team_a: 3, team_h_difficulty: 2, team_a_difficulty: 3 };

test('D1 salg gir 56, budsjett 58, kjøp til 59 utgår i råd og samlet pakke', () => {
  assert.equal(sellingPrice(55, 58), 56);
  assert.equal(sellingPrice(55, 53), 53);
  assert.equal(sellingPrice(null, 58), null);
  const players = [p(1, 1), p(2, 2, 59), p(3, 3, 58)];
  const options = (sale) => transferInCandidates(players[0], players, new Set([1]), 2, [match], 11, 3, sale);
  assert.deepEqual(options(56).map(x => x.player.id), [3]);
  assert.equal(options(null)[0].conditional, true);
  assert.equal(options(57)[0].player.id, 2);
  const plan = { bank: 2, squad: [1, 2].map(id => ({ id, pos: 3, sellPrice: 56 })),
    players: [3, 4].map(id => ({ id, pos: 3, pris: 58 })) };
  const input = { name: 'Plan', event: 11, moves: [{ out: 1, in: 3 }, { out: 2, in: 4 }] };
  assert.equal(validateScenario(input, plan).errors[0].code, 'budsjett');
});

test('D2 siste publiserte spiller og bank endres i tidsrekkefølge uten å endre originalen', () => {
  const old = { picks: [{ element: 1 }], entry_history: { bank: 2 } };
  const move = (n) => ({ event: 11, time: '2026-10-10T12:00:0' + n + 'Z',
    element_out: n, element_in: n + 1, element_out_cost: 56, element_in_cost: 57 });
  const result = applyTransfers(old, [move(2), move(1)]);
  assert.equal(result.picks[0].element, 3);
  assert.equal(result.entry_history.bank, 0);
  assert.equal(old.entry_history.bank, 2);
  assert.equal(old.picks[0].element, 1);
});

test('D3 blank, dobbel og manglende FDR gir ingen kunstig vinner', () => {
  const squad = [{ ...p(1, 1), form: '55.0' }, p(2, 2), p(3, 3)];
  const choices = captainSuggestions(squad, [match, { ...match, id: 78, team_a_difficulty: null }], 11);
  assert.deepEqual(choices.map(c => c.player.id), [2]);
  assert.equal(choices[0].matchCount, 2);
});

test('D4 bonus per kamp, eksplisitt null, avstemt netto og forsinket publisering', () => {
  const bps = { identifier: 'bps', h: [{ element: 100, value: 42 }, { element: 1, value: 38 }] };
  const bonus = { identifier: 'bonus', h: [{ element: 1, value: 2 }] };
  const picks = { picks: [{ element: 1, position: 1, multiplier: 2 }, { element: 2, position: 2, multiplier: 0 }] };
  const first = { ...match, id: 76, started: true, finished: true, stats: [bonus] };
  const second = { ...match, started: true, stats: [bps] };
  const bootstrap = { events: [{ id: 11 }], teams: [], elements: [p(1, 2), p(2, 3)] };
  for (let id = 3; id <= 15; id++) {
    bootstrap.elements.push(p(id, 3));
    picks.picks.push({ element: id, position: id, multiplier: id <= 11 ? 1 : 0 });
  }
  const explain = (fixture, points) => ({ fixture, stats: [{ identifier: 'bonus', points, value: points }] });
  const score = (included) => ({ elements: [
    { id: 1, stats: { total_points: 10 + included, bonus: 2 + included, minutes: 146 }, explain: [explain(76, 2), explain(77, included)] },
    { id: 2, stats: { total_points: 10, minutes: 90, bonus: 0 } },
    ...picks.picks.slice(2).map(pick => ({ id: pick.element, stats: { total_points: 0, minutes: 90, bonus: 0 } })),
  ] });
  const view = (n) => buildLive({ bootstrap, gw: 11, fixtures: [first, second], live: score(n), picks,
    history: { current: [{ event: 10, total_points: 100 }, { event: 11, total_points: 120, points: 24, event_transfers_cost: 4 }] } });
  const interim = view(0);
  assert.equal(interim.myPlayers[1].effective, 0);
  assert.equal(interim.totalReported, 20);
  assert.equal(interim.totalLive, 24);
  assert.equal(view(2).totalLive, 24);
  second.stats.push(bonus);
  assert.equal(view(0).totalLive, 20);
  assert.equal(view(0).myPlayers[0].bonusPending, true);
  Object.assign(bootstrap.events[0], { finished: true, data_checked: true });
  assert.equal(view(2).totalReported, 24);
  assert.equal(view(2).bookedNet, 20);
  picks.picks[0].multiplier = 4;
  assert.equal(view(2).totalReported, null);
  picks.picks[0].multiplier = 2;
  picks.picks.length = 1;
  assert.equal(view(2).totalReported, null);
  assert.deepEqual(view(2).coverage, { observed: 1, expected: 15 });
});

test('D5 beholdning krever ubrutt kjede, bokført trekk består', () => {
  const ft = (current, chips = []) => buildFtLedger({ history: { current }, chips });
  assert.equal(ft([r(1,0), r(2,0), r(3,1)]).next, 2);
  assert.equal(ft([r(1,0), r(2,0), r(3,8)], [{ event: 3, name: 'freehit' }]).next, 2);
  for (const rows of [[], [r(3,0)], [r(1,0),r(3,1)], [r(1,0),r(2,0),r(2,0)], [r(1,0),r(2)]]) {
    assert.equal(ft(rows).valid, false);
    assert.equal(ft(rows).next, null);
  }
  assert.equal(ft([r(1,0), r(2,0)], [{ event: 2, name: 'ukjent' }]).next, null);
  const changed = ft([r(1,0),r(2,0,4)]);
  assert.equal(changed.next, null);
  assert.equal(changed.byGw.get(2).paid, 4);
});

test('D5 samme plass før frist, delvis bytteliste og felles start for en plan', () => {
  const bootstrap = { events: [{ id: 2, is_current: true }], elements: [15,23,27].map(id => p(id,3)) };
  const history = { current: [r(1,0), r(2,2,4)], chips: [] };
  const liveByGw = new Map([[2, { elements: [15,23,27].map((id,i) => ({ id, stats: { total_points: [2,10,6][i] } })) }]]);
  const transfers = [15,23].map((element_out,i) => ({
    element_out, element_in: i ? 27 : 23, event: 2, time: new Date(i * 1000).toISOString(),
  }));
  const analyze = n => buildTransferAnalysis({ bootstrap, history, liveByGw, transfers: transfers.slice(0,n) });
  const evaluate = n => evaluateScenario({
    scenario: { event: 2, moves: [{ out: 23, in: 27 }], snapshot: { confirmed: [{ out: 15, in: 23 }], cost: 4 } },
    analysisRows: analyze(n).rows, ftLedger: buildFtLedger({ history }), liveByGw, maxGw: 2,
  });
  assert.equal(analyze(2).totals.diff, 4);
  assert.equal(analyze(2).totals.netto, 0);
  assert.equal(evaluate(2).plan.diff, -4);
  assert.equal(evaluate(2).actual.diff, -4);
  for (const n of [0,1]) {
    assert.equal(analyze(n).totals.netto, null);
    assert.equal(evaluate(n).actual.diff, null);
    assert.equal(evaluate(n).actual.bookedCost, 4);
  }
});

test('D5 manglende live-runde er ikke 0 poeng', () => {
  const liveByGw = new Map([5, null, 2].map((n, i) => [i+1, { elements: [{ id: 4, stats: { total_points: n } }] }]));
  const result = candidatePoints({ id: 4, from: 1, to: 3, liveByGw });
  assert.equal(result.points, null);
  assert.deepEqual(result.coverage, { observed: 2, expected: 3, missing: [2] });
});

test('D6 ugyldig 200 bevarer bootstrap, ny sesong deler ingen kampcache', async (t) => {
  let now = 0;
  let season = '2026/27';
  let broken = false;
  cache.clear();
  cache._setNow(() => now);
  t.after(() => { cache._setNow(null); cache.clear(); });
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/fixtures/')) return Response.json(season === '2026/27' ? [match] : [], { status: season === '2026/27' ? 200 : 503 });
    return Response.json(broken ? { events: 'feil' } : { season, events: [{ id: 1 }], teams: [{id: 2},{id: 3}], elements: [p(15, 2, season === '2026/27' ? 55 : 63)] });
  });
  await client.getBootstrap();
  await client.getFixtures();
  now += 901000;
  broken = true;
  await client.getBootstrap();
  await cache._flush();
  assert.equal((await client.getBootstrap()).elements[0].now_cost, 55);
  broken = false;
  season = '2027/28';
  now += 31000;
  await client.getBootstrap();
  await cache._flush();
  assert.equal((await client.getBootstrap()).elements[0].now_cost, 63);
  await assert.rejects(client.getFixtures(), { status: 503 });
});


test('Rundekontekst avviser konflikt, viser siste kontrollerte runde og følger norsk tid', () => {
  const t = '2026-08-14T12:00:00Z';
  const opening = { id: 1, deadline_time: t, is_next: true };
  const now = Date.parse(t);
  const context = (...events) => roundContext({ events }, [], now - 1);
  assert.equal(seasonOf({ events: [opening] }), '2026/27');
  assert.equal(formatTime(t), '14:00');
  assert.equal(formatTime('2026-12-10T12:00:00Z'), '13:00');
  assert.equal(context(opening).nextGw, 1);
  assert.equal(roundContext({ events: [opening] }, [], now).nextGw, null);
  assert.equal(context(opening, { ...opening, id: 2 }).uncertain, true);
  assert.equal(context({ id: 38, finished: true, data_checked: true }).checkedGw, 38);
  assert.equal(context({ id: 38, finished: true, data_checked: true }).ended, true);
});

test('Felles dekning ved hull i runde 2, ingen forlenget linje gjennom manglende resultat', () => {
  const grid = new Map([[5,3],[null,8],[2,1]].map(([a,b],i) => [i+1, { elements: [
    { id: 1, stats: { total_points: a } }, { id: 2, stats: { total_points: b } },
  ] }]));
  const row = comparePoints(1, 2, 1, 3, grid);
  assert.equal(row.commonDiff, 3);
  assert.equal(row.coverage.observed, 2);
  assert.equal(row.diff, null);
  assert.equal(row.perGw[2].cum, null);
  const graph = rankGraph([{ event: 1, overall_rank: 10 }, { event: 3, overall_rank: 9 }]);
  assert.equal(graph.segments.length, 2);
  assert.equal(graph.area, null);
});

test('D6 en forsinket respons fra sesong A kan ikke bli lest som sesong B', async t => {
  let now = 0;
  let season = '2026/27';
  let resolveOld;
  const delayed = new Promise(resolve => { resolveOld = resolve; });
  cache.clear();
  cache._setNow(() => now);
  t.after(() => { cache._setNow(null); cache.clear(); });
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/fixtures/')) {
      if (season === '2026/27') return delayed;
      return Response.json([{ ...match, id: 88 }]);
    }
    return Response.json({ season, events: [{id: 1}], elements: [{id: 15}], teams: [{id: 2},{id: 3}] });
  });
  await client.getBootstrap();
  const old = client.getFixtures();
  now += 901000;
  season = '2027/28';
  await client.getBootstrap();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await client.getBootstrap()).season, season);
  assert.equal((await client.getFixtures())[0].id, 88);
  resolveOld(Response.json([match]));
  await old;
  assert.equal((await client.getFixtures())[0].id, 88);
});


test('D3 samme kamp-ID gir bare ett oppgjør, også i en ufullstendig liste', () => {
  const squad = [p(2,2), p(3,3)];
  const choices = captainSuggestions(squad, [match, { ...match }], 11);
  assert.equal(choices[0].matchCount, 1);
});
