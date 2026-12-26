// Hele HTTP-flyten bruker samme isolerte løkke som den lokale forhåndsvisningen.
// Verken appens private konfigurasjon, AI, varsler eller FPL er tilgjengelig.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPreview } from '../scripts/preview/session.mjs';

test('Etterregning gjennom HTTP i én isolert sesong med kildebytte', async t => {
  const preview = await startPreview({ dataset: 'ai' });
  t.after(() => preview.close());
  const { world, base, served, cache, ai } = preview;
  ai._setHooks({ load: () => null, save: () => {} });
  const get = path => fetch(base + path);
  const json = async path => (await get('/api/' + path)).json();
  const post = (path, data) => fetch(base + '/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const { assembleDeadlineCheck, deadlineCheckText } = await import('../src/services/deadline.js');
  const { assembleBrief, generateAiBrief, getCachedAiBrief } = await import('../src/services/brief.js');
  const { assembleTransfersPage } = await import('../src/services/transfers.js');
  const { bootstrap, picks } = world;
  const history = world.history[world.entry.id];
  const plan = { event: 3, name: 'Trekk', moves: [{ out: 15, in: 23 }], requestId: 'test-plan-33' };
  const move = {
    entry: world.entry.id, event: 3, time: new Date(world.now - 60000).toISOString(),
    element_out: 15, element_in: 23, element_out_cost: 56, element_in_cost: 57,
  };
  picks[1].picks.find(p => p.element === 24).element = 16;
  picks[2].entry_history.bank = 2;
  Object.assign(bootstrap.elements[14], { now_cost: 58, cost_change_start: 3, form: '1.0' });
  Object.assign(bootstrap.elements[22], { now_cost: 59, form: '9.0' });

  await t.test('D1 råd og validering stopper kjøp til 59 ved handlingsrom 58', async () => {
    const planner = await json('planlegger.json');
    assert.equal(planner.squad.find(p => p.id === 15).sellPrice, 56);
    assert.equal(planner.bank, 2);
    assert.equal(planner.freeTransfers, 1);
    const brief = await json('brief.json');
    const picks = brief.mine.transfers.find(x => x.out.player.id === 15);
    assert.equal(picks.sale, 56);
    assert.equal(picks.inn.some(c => c.player.id === 23), false);
    const denied = await post('scenarier', plan);
    assert.equal(denied.status, 400);
    assert.equal((await denied.json()).errors[0].code, 'budsjett');
    assert.ok(brief.sources.every(s => s.fetchedIso && s.error == null));
    assert.ok(!JSON.stringify(brief.sources).includes(String(world.entry.id)));
  });

  await t.test('D1 regelbrudd stenger for både AI og bekreftet kjøp', async () => {
    const before = structuredClone(bootstrap.elements);
    bootstrap.elements[22].now_cost = 58;
    const canBuy = async () => (await json('brief.json')).mine.transfers.find(t => t.out.player.id === 15)
      ?.inn.some(k => k.player.id === 23 && !k.conditional) ?? false;
    cache.clear();
    assert.equal(await canBuy(), true);
    bootstrap.elements[23].team = 1;
    cache.clear();
    assert.equal(await canBuy(), false);
    assert.equal((await post('scenarier', plan)).status, 400);
    bootstrap.elements[23].team = before[23].team;
    Object.assign(bootstrap.elements[22], { status: 'i', chance_of_playing_next_round: 100 });
    cache.clear();
    assert.equal(await canBuy(), false);
    bootstrap.elements = before;
    const existing = world.transfers.pop();
    cache.clear();
    assert.equal((await json('planlegger.json')).squad.find(p => p.id === 15).sellPrice, null);
    world.transfers.push(existing);
    cache.clear();
  });

  await t.test('D2 arvede roller og ellever krever en lovlig oppstilling', async () => {
    const original = structuredClone(picks[2].picks);
    const slot = id => picks[2].picks.find(p => p.element === id);
    slot(3).is_captain = false;
    slot(19).is_captain = true;
    cache.clear();
    assert.match((await json('planlegger.json')).warning, /roller/);
    picks[2].picks = structuredClone(original);
    slot(5).position = 2;
    slot(2).position = 12;
    cache.clear();
    assert.match((await json('planlegger.json')).warning, /roller/);
    picks[2].picks = original;
    cache.clear();
  });

  await t.test('D4 delvis tropp utelates i alle sammenligninger, tomt svar bevarer god kopi', async () => {
    const { assembleLeagueReportData } = await import('../src/services/league-insights.js');
    const { assembleInsights } = await import('../src/services/insights.js');
    const original = structuredClone(picks);
    picks[1].picks = picks[2].picks = picks[2].picks.filter(p => p.element === 3);
    cache.clear();
    assert.equal((await json('live.json')).totalReported, null);
    assert.equal((await assembleTransfersPage()).baseline, null);
    const insights = await assembleInsights();
    assert.deepEqual(insights.coverage.missing, [1,2]);
    assert.ok(!insights.captains?.rows?.some(r => r.gw === 2));
    const league = await assembleLeagueReportData({ leagueId: world.standings.league.id, event: bootstrap.events[1] });
    assert.equal(league.mine?.captain, null);
    Object.assign(picks, original);
    cache.clear();
    assert.equal((await json('planlegger.json')).squad.length, 15);
    const full = picks[2];
    picks[2] = { ...full, picks: [] };
    preview.advance(301000);
    await json('planlegger.json');
    await cache._flush();
    const preserved = await json('planlegger.json');
    assert.equal(preserved.squad.length, 15);
    assert.equal(preserved.sources.find(s => s.family === 'picks' && s.gw === 2).error, 'format');
    picks[2] = full;
    cache.clear();
  });

  await t.test('Tillatte valg vises, fri tekst og råd fra før endret frist skjules', async () => {
    const approved = await post('ai-rad', {});
    assert.equal(approved.status, 200);
    assert.match((await approved.json()).text, /kapteinskandidat/);
    const brief = await assembleBrief();
    const selected = await generateAiBrief(brief);
    assert.ok(selected?.text);
    assert.equal(getCachedAiBrief(brief).text, selected.text);
    const before = bootstrap.events[2].deadline_time;
    bootstrap.events[2].deadline_time = new Date(Date.parse(before) + 3600000).toISOString();
    cache.clear();
    assert.equal(getCachedAiBrief(await assembleBrief()), null);
    const moved = await json('brief.json');
    assert.equal(moved.gameweek.deadline, bootstrap.events[2].deadline_time);
    assert.equal((await post('ai-rad', {})).status, 502);
    ai._reset();
    ai._setClient({ messages: { create: async () => ({ model: 'fiktiv',
      content: [{ type: 'text', text: 'Kjøp en spiller over budsjett.' }] }) } });
    assert.equal((await post('ai-rad', {})).status, 502);
  });

  await t.test('Ugyldig JSON-type kan ikke bli en gyldig spiller-ID ved konvertering', async () => {
    const malformed = { ...plan, requestId: 'feil-format', moves: [{ out: [15], in: [23] }] };
    const result = await post('scenarier', malformed);
    assert.equal(result.status, 400);
    assert.equal((await result.json()).errors[0].code, 'format');
  });

  await t.test('D2 før frist, etter Free Hit og med utilgjengelig bytteliste', async () => {
    world.transfers.push(move);
    cache.clear();
    const before = await json('planlegger.json');
    assert.equal(before.basis.kind, 'estimated');
    assert.equal(before.basis.sourceGw, 2);
    assert.equal(before.bank, 1);
    assert.equal(before.freeTransfers, 0);
    assert.equal(before.squad.some(p => p.id === 23), true);
    assert.equal(before.squad.some(p => p.id === 15), false);
    picks[2].active_chip = 'freehit';
    history.chips.push({ event: 2, name: 'freehit' });
    cache.clear();
    const restored = await json('planlegger.json');
    assert.equal(restored.basis.sourceGw, 1);
    assert.ok(restored.squad.some(p => p.id === 16));
    assert.ok(!restored.squad.some(p => p.id === 24));
    picks[2].active_chip = null;
    history.chips = [];
    bootstrap.elements[2].status = 'i';
    served.fail('/transfers/', 503);
    cache.clear();
    const partial = await json('planlegger.json');
    assert.equal(partial.basis.kind, 'published');
    assert.equal(partial.freeTransfers, null);
    assert.equal(partial.bank, null);
    assert.equal(partial.sources.find(s => s.family === 'transfers').error, '503');
    const check = await assembleDeadlineCheck();
    assert.equal(check.footer.transfersMade, null);
    assert.ok(check.findings.some(f => f.type === 'kaptein'));
    assert.match(deadlineCheckText(check, 3), /Bytter kunne ikke kontrolleres/);
    served.clearFailures();
    world.transfers.pop();
    cache.clear();
  });

  await t.test('D3 observert dobbeltkamp, blank og deretter delvis kampoversikt', async () => {
    const first = world.fixtures.find(f => f.event === 3 && f.team_a === 4);
    first.team_a = 7;
    const complete = await json('brief.json');
    assert.equal(complete.roundContext.fixturesComplete, true);
    const planned = await json('planlegger.json');
    assert.equal(planned.matchCounts[4][3], 0);
    assert.equal(planned.players.find(p => p.id === 15).epNext, null);
    assert.equal(planned.matchCounts[7][3], 2);
    assert.equal((await json('spiller/15')).nextMatches, 0);
    assert.ok((await assembleDeadlineCheck()).findings.some(f => f.type === 'blank' && f.player.id === 15));
    const fixture = world.fixtures.find(f => f.event === 3 && f.team_h === 7);
    fixture.event = null;
    cache.clear();
    const partial = await json('brief.json');
    assert.equal(partial.roundContext.fixturesComplete, false);
    assert.equal(partial.mine, null);
    assert.equal((await assembleDeadlineCheck()).findings.some(f => f.type === 'blank'), false);
    const card = await json('spiller/28');
    assert.equal(card.kommende.filter(f => f.runde === 3).length, 1);
    assert.equal(card.scheduleComplete, false);
    const uncertain = await json('planlegger.json');
    assert.equal(uncertain.matchCounts[4][3], null);
    assert.equal(uncertain.matchCounts[7][3], 1);
    assert.equal(uncertain.players.find(p => p.id === 28).epNext, null);
    fixture.event = 3;
    first.team_a = 4;
    cache.clear();
  });

  await t.test('Kortvarig kildefeil gir synlig kopialder og forsvinner etter ny validering', async () => {
    await json('brief.json');
    served.fail('fixtures/', 503);
    preview.advance(901000);
    const waiting = await json('brief.json');
    const source = data => data.sources.find(s => s.family === 'fixtures');
    assert.equal(source(waiting).ageSec, 901);
    assert.equal(source(waiting).stale, true);
    assert.equal(waiting.mine, null);
    assert.equal(waiting.fixturesComplete, false);
    await cache._flush();
    assert.equal(source(await json('brief.json')).error, '503');
    served.clearFailures();
    preview.advance(31000);
    await json('brief.json');
    await cache._flush();
    const recovered = source(await json('brief.json'));
    assert.equal(recovered.stale, false);
    assert.equal(recovered.error, null);
    assert.equal(recovered.ageSec, 0);
  });

  await t.test('D5 uavklart saldo beholdes ved lagring og opprettelse tåler gjentakelse', async () => {
    history.current.shift();
    bootstrap.elements[22].now_cost = 57;
    cache.clear();
    const first = await post('scenarier', plan);
    assert.equal(first.status, 201);
    const { scenario } = await first.json();
    assert.equal(scenario.snapshot.cost, null);
    assert.equal(scenario.snapshot.bankAfter, 1);
    const repeat = await post('scenarier', plan);
    assert.equal(repeat.status, 200);
    assert.equal((await repeat.json()).scenario.id, scenario.id);
    const page = await assembleTransfersPage();
    assert.equal(page.scenarios.length, 1);
    assert.equal(page.scenarios[0].evaluering.plan.cost, null);
    preview.advance(901000);
    served.fail('bootstrap-static/', 503);
    const remove = await fetch(base + '/api/scenarier/' + scenario.id, { method: 'DELETE' });
    assert.equal(remove.status, 409);
    await cache._flush();
    served.clearFailures();
    cache.clear();
    assert.equal((await assembleTransfersPage()).scenarios.length, 1);
  });

  await t.test('D2 publiserte picks erstatter beregnet tropp og bank nøyaktig én gang', async () => {
    world.transfers.push(move);
    picks[3] = structuredClone(picks[2]);
    picks[3].picks.find(p => p.element === 15).element = 23;
    Object.assign(picks[3].entry_history, { event: 3, bank: 1 });
    bootstrap.events[1].is_current = false;
    Object.assign(bootstrap.events[2], { is_current: true, is_next: false,
      deadline_time: new Date(world.now - 1000).toISOString() });
    cache.clear();
    const published = await json('planlegger.json');
    assert.equal(published.basis.kind, 'published');
    assert.equal(published.basis.sourceGw, 3);
    assert.equal(published.squad.filter(p => p.id === 23).length, 1);
    assert.equal(published.bank, 1);
  });

  await t.test('D2 avventer publisering og blander ikke en ny frist med en eldre tropp', async () => {
    served.fail('/event/3/picks/', 404);
    bootstrap.events[3].is_next = true;
    cache.clear();
    const waiting = await json('planlegger.json');
    assert.equal(waiting.basis.sourceGw, 2);
    assert.equal(waiting.basis.kind, 'published');
    assert.equal(waiting.freeTransfers, null);
    assert.match(waiting.warning, /publisering/);
    served.clearFailures();
    cache.clear();
  });

  await t.test('D6 samme id i ny sesong gir ny pris uten gamle kamper og scenarier', async () => {
    world.bootstrap = { ...structuredClone(bootstrap), season: '2027/28' };
    world.bootstrap.elements[14].now_cost = 63;
    served.fail('fixtures/', 503);
    preview.advance(901000);
    await json('brief.json');
    await cache._flush();
    const fresh = await json('planlegger.json');
    assert.equal(fresh.players.find(p => p.id === 15).pris, 63);
    assert.equal(fresh.roundContext.rulesVerified, false);
    assert.equal(fresh.sources.find(s => s.family === 'fixtures').error, '503');
    assert.equal((await assembleTransfersPage()).scenarios.length, 0);
    assert.equal(served.calls.blockedSockets, 0);
    assert.deepEqual(served.calls.outside, []);
  });
});
