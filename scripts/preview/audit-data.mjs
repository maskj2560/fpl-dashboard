/* global document */
// Kjør fra prosjektroten med Node. Valgfritt argument er en mappe for syntetisk bevis.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { newContext, withBrowserPreview } from './browser.mjs';
import { isMain } from './session.mjs';
import { previewWorld } from './world.mjs';

if (isMain(import.meta.url)) {
  const out = process.argv[2];
  if (out) mkdirSync(out, { recursive: true });
  await withBrowserPreview({ dataset: 'frist' }, async (browser, s) => {
    const w = s.world;
    const context = await newContext(browser, s, { viewport: { width: 1140, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(4000);
    const results = [];
    function check(test, actual, expected) {
      const ok = isDeepStrictEqual(actual, expected);
      results.push({ test, actual, expected, ok });
      if (!ok) console.error(test, actual, '≠', expected);
    }
    function save(name, obj) {
      if (out) writeFileSync(join(out, name + '.json'), JSON.stringify(obj, null, 2));
    }
    function reset(dataset = 'frist') {
      s.served.clearFailures();
      s.cache.clear();
      Object.assign(w, previewWorld(dataset, s.now));
    }
    const player = id => w.bootstrap.elements[id - 1];
    const match = id => w.fixtures.find(f => f.id === id);
    async function api(path, body) {
      const r = await fetch(s.base + '/api/' + path, body && {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      return { ...(await r.json()), statusCode: r.status };
    }
    const planner = () => api('planlegger.json');
    const brief = () => api('brief.json');
    const live = () => api('live.json');
    const proposal = (event, name) => api('scenarier', { event, name, moves: [{ out: 15, in: 23 }] });
    const loc = selector => page.locator(selector);
    const read = async (selector = 'main') => (await loc(selector).innerText()).replace(/\s+/g, ' ').trim();
    async function visit(path) {
      const r = await page.goto(s.base + path);
      assert.equal(r.status(), 200, path);
      await page.evaluate(() => document.fonts.ready);
    }
    async function shot(name, selector) {
      if (!out) return;
      if (selector) await loc(selector).evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' });
    }
    async function compare(id = 23) {
      await visit('/overganger');
      await loc('#planner-load').click();
      await loc('#planner-out').selectOption('15');
      await loc('#planner-search').fill('Spiller ' + id);
      await loc('#planner-hits [data-id="' + id + '"] button').click();
      await loc('#planner-compare summary').click();
      return read('#planner-compare');
    }
    const cs = b => b.mine?.captains.map(c => [c.player.id, c.score]) ?? [];
    const pick = (p, id) => p.squad.find(r => r.id === id);
    const selected = (b, id) => b.mine?.transfers.flatMap(r => r.inn).some(k => k.player.id === id);
    async function changes() {
      for (const [name, mutate] of [
        ['grunnlag', () => {}],
        ['pris', () => { player(23).now_cost = 83; }],
        ['status', () => { player(15).status = 'i'; }],
        ['dato', () => { match(21).kickoff_time = '2026-09-13T14:00:00Z'; }],
        ['utsatt', () => { match(21).event = 4; }],
        ['minutter', () => { player(23).minutes = 0; }],
        ['ufordelt', () => { match(21).event = null; }],
        ['delvis', () => { match(21).event = null; w.fixtures.splice(21, 1); }],
        ['ufullstendig', () => {}],
      ]) {
        reset(name === 'ufullstendig' ? name : 'frist');
        mutate();
        const b = await brief(), p = await planner(), l = await live();
        const card = await api('spiller/15'), inn = await api('spiller/23');
        const raw = { price23: player(23).now_cost, status15: player(15).status, kickoff21: match(21).kickoff_time,
          gw21: match(21).event, minutes23: player(23).minutes, form: [15, 14, 24].map(id => player(id).form),
          FDR: [match(21).team_a_difficulty, match(22)?.team_a_difficulty], vice7: player(7).chance_of_playing_next_round };
        const mid = { cs: cs(b), price: inn.pris, candidate: selected(b, 23), minutes: inn.minutter,
          status: card.status, matches: card.nextMatches, counts: p.matchCounts[4], blank: p.matchCounts[7][3],
          double: p.matchCounts[9][3], complete: p.scheduleComplete,
          kickoff: b.fixturesByDay.flatMap(d => d.matches).find(m => m.away === 'Lag 4')?.kickoffIso };
        mid.budgets23 = b.mine?.transfers.flatMap(t => t.inn.filter(k => k.player.id === 23)
          .map(k => ({ out: t.out.player.id, budget: k.budget })));
        const ui = {};
        await visit('/brief');
        if (name === 'grunnlag') {
          await loc('.captain-order + details summary').first().click();
          await shot('grunnlag-formel', '.captain-order');
        }
        ui.advice = await read();
        ui.check = await read('#lagsjekk');
        if (name === 'dato') await shot(name + '-brief', '.brief-fixtures');
        if (['grunnlag','status','utsatt','ufullstendig'].includes(name)) await shot(name + '-brief', '#lagsjekk');
        await visit('/lag');
        ui.team = await read();
        if (['grunnlag','status','utsatt','ufullstendig'].includes(name)) await shot(name + '-lag');
        await visit('/spillere');
        ui.row15 = await read('#players-table tr[data-id="15"]');
        ui.row23 = await read('#players-table tr[data-id="23"]');
        const id = ['minutter','pris'].includes(name) ? 23 : 15;
        await loc('#players-table tr[data-id="' + id + '"] .js-spillerkort').click();
        await loc('#spillerkort-body .kort-topp').waitFor();
        ui.card = await read('#spillerkort-body');
        if (['pris','minutter','utsatt','ufullstendig'].includes(name)) await shot(name + '-kort');
        ui.plan = await compare();
        if (['grunnlag','pris','utsatt','ufullstendig'].includes(name)) await shot(name + '-plan', '#planner-compare');
        save(name, { raw, mid, ui });
        const partial = !mid.complete;
        check(name + ' kampdekning', mid.complete, !['ufordelt', 'delvis', 'ufullstendig'].includes(name));
        if (partial) {
          check(name + ' viser begrensning', [mid.cs, mid.counts[3], ui.plan.includes('kamp uavklart'),
            ui.row15.includes('kamp uavklart'), ui.card.includes('kamp uavklart'), ui.advice.includes('ufullstendig')], [[], null, true, true, true, true]);
        } else {
          check(name + ' kaptein', mid.cs[0], name === 'status' ? [14, 12.5] : name === 'utsatt' ? [24, 12] : [15, 15]);
          check(name + ' samlet budsjett', ui.plan.includes(name === 'pris' ? 'Mangler £0,1 mill' : 'Bank etter bytte £1,0 mill'), true);
        }
        if (name === 'ufullstendig') {
          check('G usikkert program', [mid.blank, ui.check.includes('Spiller 7'), ui.check.includes('Spiller 28')], [1, false, false]);
          continue;
        }
        if (name === 'grunnlag') {
          check('G kapteinsrangering', cs(b), [[15, 15], [14, 12.5], [24, 12]]);
          check('Visekapteinens prosentandel gjentas ikke', ui.check.split('50 % sjanse for spilletid').length - 1, 1);
          check('G visekaptein og blank', [ui.check.includes('50 % sjanse for spilletid'), ui.check.includes('Spiller 28 L07 Uten kamp'),
            ui.check.includes('Spiller 7 L02 Visekaptein'), w.picks[2].picks.find(r => r.is_vice_captain).element], [true, true, true, 7]);
        }
        if (name === 'pris') {
          check('Pris gjelder også kort og rad', [ui.card.includes('£8,3'), ui.row23.includes('8,3')], [true, true]);
          check('Bare innenfor budsjettet', mid.budgets23.map(k => k.budget).sort(), [85, 86, 87]);
        }
        if (name === 'status') check('Skade i alle visninger', [ui.check, ui.row15, ui.team, ui.plan].every(v => v.includes('Skadet')), true);
        if (name === 'dato') check('Ett døgn seinere', [mid.kickoff, ui.advice.includes('13. september'), mid.matches],
          ['2026-09-13T14:00:00Z', true, 1]);
        if (name === 'utsatt') {
          check('R3 til R4', [mid.matches, mid.counts[4], ui.team.includes('Spiller 15 Uten kamp'),
            ui.check.includes('Spiller 15 L04 Uten kamp'), ui.plan.includes('Ingen kamp 5'),
            ui.row15.includes('ingen kamp'), ui.card.includes('ingen kamp')], [0, 2, true, true, true, true, true]);
        }
        if (name === 'minutter') check('Uten minutter', [mid.minutes, mid.candidate, ui.card.includes('Minutter 0')], [0, false, true]);
        check(name + ' stabilt grunnlag', [p.bank, pick(p, 15).sellPrice, p.deadline, l.totalReported, l.bookedNet],
          [12, 70, '2026-09-10T12:15:00.000Z', 44, 44]);
        check(name + ' antall 7 og 9', [mid.blank, mid.double], [['ufordelt','delvis'].includes(name) ? null : 0, 2]);
      }
    }
    async function aiBlank() {
      reset();
      player(15).status = 'i';
      Object.assign(player(27), { now_cost: 60, form: '30' });
      let prompt;
      s.ai._setClient({ messages: { async create({ messages }) {
        prompt = messages[0].content;
        const choice = prompt.split('\n').find(line => /Spiller 15\*\* ut for \*\*Spiller 27/.test(line));
        return { model: 'syntetisk', content: [{ type: 'text', text: JSON.stringify([parseInt(choice, 10) || 1]) }] };
      } } });
      const b = await brief();
      const a = await api('ai-rad', {});
      check('AI kan velge et kontrollert punkt', [a.statusCode, !!a.text], [200, true]);
      const k = b.mine.transfers.find(t => t.out.player.id === 15)?.inn.find(k => k.player.id === 27);
      const count = w.fixtures.filter(f => f.event === 3 && [f.team_h, f.team_a].includes(player(27).team)).length;
      save('ai-blank', { count, recommended: !!k, selection: a, choices: prompt?.split('\n').filter(v => /^\d+\./.test(v)) });
      check('AI opplyser om blank kamp eller velger annet', /Spiller 27/.test(a.text) && !/ingen kamp|uten kamp|blank/i.test(a.text), false);
      s.ai._setClient(null);
    }
    async function uncertainty() {
      s.ai._reset();
      s.ai._setHooks({});
      for (const [name, mutate] of [
        ['nullsjanse', () => { player(15).chance_of_playing_next_round = 0; }],
        ['ukjentstatus', () => { player(15).status = 'x'; }],
        ['ukjentklubb', () => { delete player(15).team; }],
        ['motsigelse', () => { Object.assign(player(15), { status: 'i', news: 'Available for selection', chance_of_playing_next_round: 100 }); }],
        ['gammelmelding', () => { Object.assign(player(15), { news: 'Knee injury', news_added: '2025-01-01T00:00:00Z' }); }],
        ['ukjentfdr', () => { delete match(21).team_a_difficulty; }],
        ['ukjentpris', () => { delete player(23).now_cost; }],
        ['utenavspark', () => { match(21).kickoff_time = null; }],
        ['ingenkamper', () => { w.fixtures = []; }],
        ['ukjenthistorikk', () => { s.served.fail('/history/', 503); }],
        ['ukjentbytte', () => { s.served.fail('/transfers/', 503); }],
      ]) {
        reset();
        mutate();
        const b = await brief(), p = await planner();
        await visit('/brief');
        const checkText = await read('#lagsjekk');
        const alerts15 = (await loc('#lagsjekk .lagsjekk-liste > li:has(a[href="/lag#spiller-15"])').allInnerTexts()).join(' ');
        if (['ukjentklubb','ukjentstatus','nullsjanse','motsigelse'].includes(name)) await shot(name + '-brief', '#lagsjekk');
        await visit('/lag');
        const first = (await read()).slice(0, 400);
        await visit('/spillere');
        const row = await read('#players-table tr[data-id="15"]');
        const card = await api('spiller/15');
        const result = { cs: cs(b), basis: p.basis, checkText, first, row, card: [card.nextMatches, card.scheduleComplete] };
        if (name === 'nullsjanse') check('0 % i lagsjekk, lag og spillerliste',
          [alerts15.includes('0 %'), first.includes('— 0 %'), row.includes('Klar')], [true, true, false]);
        if (name === 'motsigelse') check('Uforenlig spillerstatus', [alerts15.includes('Motstridende'), first.includes('Motstridende')], [true, true]);
        if (name === 'ukjenthistorikk') check('Ingen sikre budsjettråd', [p.bank, p.freeTransfers,
          b.mine?.transfers.some(t => t.inn.some(k => !k.conditional))], [null, null, false]);
        if (name === 'gammelmelding') check('Gammel tekst alene avgjør ikke skade', cs(b)[0], [15, 15]);
        if (name === 'ukjentklubb') check('Mangler klubb i kort', card.scheduleComplete && card.nextMatches === 0, false);
        if (name === 'utenavspark') check('Oppført uten avspark', [card.nextMatches, cs(b)[0], b.fixturesByDay.some(d => d.day === 'Tid ikke fastsatt')], [1, [15,15], true]);
        if (name === 'ingenkamper') check('Tom kampkilde kan ikke bevise blank', [card.scheduleComplete, cs(b), first.includes('Uten kamp')], [false, [], false]);
        save(name, result);

        if (['nullsjanse', 'ukjentstatus', 'motsigelse', 'ukjentklubb', 'ukjentfdr'].includes(name)) {
          check(name + ' ikke kaptein', cs(b).some(([id]) => id === 15), false);
        }
        if (['nullsjanse', 'ukjentstatus'].includes(name)) {
          check(name + ' marker risiko', checkText.includes('Spiller 15'), true);
        }
        if (name === 'ukjentklubb') check('Ukjent klubb er ingen kjent blankrunde',
          [alerts15.includes('ukjent klubb'), first.includes('Klubb ukjent'), alerts15.includes('Uten kamp')], [true, true, false]);
      }
      reset();
      let calls = 0;
      function mock(text) {
        s.ai._setClient({ messages: { async create() {
          calls++;
          return { model: 'syntetisk', content: [{ type: 'text', text }] };
        } } });
      }
      mock('[1]');
      const first = await api('ai-rad', {});
      const repeat = await api('ai-rad', {});
      player(15).status = 'i';
      s.cache.clear();
      const changed = await api('ai-rad', {});
      check('AI-status', [first.text?.includes('Spiller 15'), repeat.text === first.text, calls, changed.text == null], [true, true, 1, true]);
      const bad = [];
      for (const text of ['[9999]', '[1,1]', '[0]', 'Kjøp spiller 27', '["1"]', '[1,2,3,4]']) {
        s.ai._reset();
        mock(text);
        const response = await api('ai-rad', {});
        bad.push([text, response.statusCode]);
        check('Ugyldig modellvalg ' + text, [response.statusCode, response.text], [502, undefined]);
      }
      save('ai-status', { first, repeat, changed, bad });
      s.ai._setClient(null);
      s.ai._reset();
      s.ai._setHooks(null);
    }

    function transfer(event, out, inn, cost, sale) {
      return { entry: 42, event, element_out: out, element_in: inn, element_in_cost: cost,
        element_out_cost: sale, time: new Date(s.now - (11 - event) * 604800000 - 3600000).toISOString() };
    }
    async function prices() {
      s.ai._setHooks({});
      for (const [name, now, change, price, sale, expected, eligible] of [
        ['over', 58, 3, 59, 56, 400, false], ['grense', 58, 3, 58, 56, 201, true],
        ['tap', 53, -2, 56, 53, 400, false], ['gjenkjop', 58, 3, 59, 57, 201, true],
        ['ukjent', 58, null, 59, null, 201, false],
      ]) {
        reset();
        s.ai._reset();
        Object.assign(player(15), { status: 'i', now_cost: now, cost_change_start: change });
        Object.assign(player(23), { now_cost: price, form: '20' });
        w.picks[2].entry_history.bank = 2;
        if (name === 'gjenkjop') {
          const back = transfer(2, 39, 15, 57, 54);
          const earlier = { ...transfer(2, 15, 39, 53, 56), time: '2026-08-31T10:00:00Z' };
          back.time = '2026-09-01T11:00:00Z';
          w.transfers.push(back, earlier);
          Object.assign(w.history[42].current[1], { event_transfers: 3, event_transfers_cost: 8 });
        }
        let choices;
        s.ai._setClient({ messages: { async create({ messages }) {
          choices = messages[0].content.split('\n').filter(v => /^\d+\./.test(v));
          return { model: 'syntetisk', content: [{ type: 'text', text: '[1]' }] };
        } } });
        const p = await planner(), b = await brief();
        const t = b.mine.transfers.find(r => r.out.player.id === 15);
        const candidate = t.inn.find(k => k.player.id === 23);
        const a = await api('ai-rad', {});
        const allowed = choices.some(v => /Spiller 15\*\* ut for \*\*Spiller 23/.test(v));
        const ui = await compare();
        await shot('D1-' + name, '#planner-compare');
        const saved = await proposal(3, 'Pris ' + name);
        save('D1-' + name, { now, change, price, outgoing: pick(p, 15), bank: p.bank, budget: candidate?.budget,
          conditional: candidate?.conditional, ai: a.statusCode, choices, ui, saved });
        check('D1 ' + name, [pick(p, 15).sellPrice, p.bank, t.sale, candidate != null, allowed, a.statusCode, saved.statusCode],
          [sale, 2, sale, eligible || sale == null, eligible, 200, expected]);
        if (sale == null) check('D1 betinget', [candidate?.conditional, saved.scenario?.snapshot.bankAfter, saved.scenario?.feasibility], [true, null, 'unknown']);
        else if (expected === 201) check('D1 rest ' + name, [saved.scenario.snapshot.bankAfter, ui.includes('Bank etter bytte £0,0 mill')], [0, true]);
        else check('D1 avvisning ' + name, ui.includes('Mangler £0,1 mill'), true);
      }
      s.ai._setClient(null);
      s.ai._reset();
      s.ai._setHooks(null);
    }
    async function ledger() {
      const { buildFtLedger } = await import('../../src/services/scenarios.js');
      for (const [name, mutate, paid] of [
        ['normal', () => {}, 0], ['hull', h => h.shift(), 0],
        ['avvik', h => { h[1].event_transfers_cost = 4; }, 4],
        ['null', h => { delete h[1].event_transfers; }, 0],
        ['duplikat', h => h.unshift({ ...h[0] }), 0],
      ]) {
        reset();
        const history = w.history[42];
        mutate(history.current);
        const result = buildFtLedger({ history });
        const p = await planner();
        const ui = await compare();
        const invoice = await read('#evaluer');
        const saved = await proposal(3, 'Saldo ' + name);
        const ft = name === 'normal' ? 1 : null;
        if (name === 'hull') {
          await shot('D5-hull', '#planner-compare');
          const selector = '#scenario-' + saved.scenario.id;
          w.history[42].current.push({ ...w.picks[2].entry_history, event: 3, event_transfers: 1, event_transfers_cost: 4 });
          w.bootstrap.events[1].is_current = false;
          Object.assign(w.bootstrap.events[2], { is_current: true, is_next: false, finished: true, data_checked: true,
            deadline_time: new Date(s.now - 1000).toISOString() });
          w.bootstrap.events[3].is_next = true;
          w.transfers.unshift(transfer(3, 15, 39, 74, 70));
          w.live[3] = structuredClone(w.live[2]);
          for (const [id, points] of [[15, 2], [23, 8], [39, 5]]) w.live[3].elements[id - 1].stats.total_points = points;
          w.picks[3] = structuredClone(w.picks[2]);
          w.picks[3].picks.find(p => p.element === 15).element = 39;
          Object.assign(w.picks[3].entry_history, { event: 3, event_transfers: 1, event_transfers_cost: 4 });
          s.cache.clear();
          await visit('/overganger');
          const evaluated = await read(selector);
          save('D5-oppgjor', { raw: { out: 2, proposed: 8, actual: 5, paid: 4 }, evaluated });
          await shot('D5-oppgjor', selector);
          check('D5 avstemming med hull', ['+6', '+3', 'Poengtrekk ukjent', 'Bokført trekk i hele runden 4 poeng']
            .every(v => evaluated.includes(v)) && !evaluated.includes('Netto'), true);
        }
        save('D5-' + name, { history: history.current, row: result.byGw.get(2), ft: p.freeTransfers, ui, invoice, saved });
        if (name !== 'normal' && name !== 'hull') await shot('D5-' + name, '#planner-compare');
        check('D5 ' + name, [result.byGw.get(2)?.paid, p.freeTransfers, saved.scenario?.snapshot.cost, ui.includes('Poengtrekk ukjent')],
          [paid, ft, ft ? 0 : null, ft == null]);
      }
    }
    function tenth() {
      reset();
      const pre = w.bootstrap.events[1], post = w.bootstrap.events[2];
      w.bootstrap.events = Array.from({ length: 12 }, (_, i) => ({
        ...(i < 10 ? pre : post), name: 'Runde ' + (i + 1), id: i + 1, is_current: i === 9, is_next: i === 10,
        deadline_time: new Date(s.now + (i - 10) * 604800000 + 3600000).toISOString(),
      }));
      w.fixtures = w.fixtures.map(f => ({ ...f, event: f.event + 8 }));
      for (let gw = 3; gw <= 10; gw++) {
        w.picks[gw] = structuredClone(w.picks[2]);
        Object.assign(w.picks[gw].entry_history, { event: gw, bank: 2, event_transfers: 0 });
        w.history[42].current.push({ ...w.picks[gw].entry_history });
        w.live[gw] = structuredClone(w.live[2]);
      }
      w.transfers.unshift(transfer(11, 15, 23, 57, 56));
    }
    async function publication() {
      async function observe(name, expected) {
        s.cache.clear();
        const p = await planner(), b = await brief();
        const state = [p.basis?.sourceGw, p.basis?.gw, p.bank, !!pick(p, 23), p.confirmed.length];
        check('D2 ' + name, state, expected);
        if (b.gameweek) check('D2 samme grunnlag ' + name, [b.bank, b.squadIds.includes(23)], [expected[2], expected[3]]);
        await visit('/lag');
        const ui = await read();
        await shot('D2-' + name);
        save('D2-' + name, { basis: p.basis, state, ui, raw: w.transfers, source: w.picks[p.basis.sourceGw].entry_history });
      }
      tenth();
      await observe('anslag', [10, 11, 1, true, 1]);
      const price = w.transfers[0].element_in_cost;
      delete w.transfers[0].element_in_cost;
      await observe('manglende-kost', [10, 11, null, true, 1]);
      w.transfers[0].element_in_cost = price;
      s.served.fail('/transfers/', 503);
      await observe('byttefeil', [10, 10, null, false, 0]);
      s.served.clearFailures();
      w.picks[10].active_chip = 'freehit';
      w.picks[10].picks.find(r => r.element === 15).element = 39;
      w.transfers.push(transfer(10, 15, 39, 53, 56));
      w.history[42].chips.push({ event: 10, name: 'freehit' });
      await observe('freehit', [9, 11, 1, true, 1]);
      delete w.picks[9];
      await observe('freehit-uten-grunnlag', [10, 10, null, false, 0]);
      tenth();
      w.bootstrap.events[9].is_current = false;
      Object.assign(w.bootstrap.events[10], { is_next: false, is_current: true, deadline_time: new Date(s.now - 1000).toISOString() });
      w.bootstrap.events[11].is_next = true;
      await observe('avventer', [10, 10, null, false, 0]);
      w.picks[11] = structuredClone(w.picks[10]);
      Object.assign(w.picks[11].entry_history, { event: 11, bank: 1, event_transfers: 1 });
      w.picks[11].picks.find(r => r.element === 15).element = 23;
      w.history[42].current.push(w.picks[11].entry_history);
      await observe('publisert', [11, 12, 1, true, 0]);
    }

    async function bonus() {
      reset('live');
      const cap = w.live[2].elements[2];
      const zero = w.picks[2].picks.find(p => p.element === 7);
      const first = w.fixtures.find(f => f.event === 2 && f.team_a === 1);
      const priorMatch = { ...match(11), id: 999, team_h: 1, team_a: 11,
        kickoff_time: '2026-09-06T12:00:00Z', minutes: 90, finished: true, finished_provisional: true, stats: [] };
      async function run(name, expected) {
        s.cache.clear();
        const l = await live();
        const c = l.myPlayers.find(r => r.id === 3);
        const z = l.myPlayers.find(r => r.id === 7);
        const row = [c.reported, c.effective, c.bonusEst, c.matchCount, z.effective, l.totalReported, l.totalLive, l.bookedNet];
        check('D4 ' + name, row, expected);
        await visit('/live');
        for (const id of [3, 7]) await loc('[data-player="' + id + '"] .live-why').click();
        const ui = await read();
        const explanation = await read('#live-explanation-3');
        const zeroText = await read('#live-explanation-7');
        await shot('D4-' + name, '#live-explanation-3');
        const evidence = { raw: w.live[2].elements[2], fixture: first.stats, row, c, z, ui, explanation, zeroText };
        if (['avventer','ferdig'].includes(name)) {
          for (const link of ['liga','innsikt']) {
            await visit('/' + link);
            evidence[link] = await read();
            await shot('D4-' + name + '-' + link);
          }
        }
        if (name === 'dobbel') {
          check('D4 ulike kamper og 0 i UI', [explanation.includes('20 rapportert + 4 anslått bonus = 24'),
            explanation.includes('Minutter 10′'), zeroText.includes('19 spillerpoeng × 0 = 0')], [true, true, true]);
        }
        if (evidence.liga) {
          const pending = name === 'avventer';
          check('D4 ' + name + ' liga og innsikt', [evidence.liga.includes('avventer FPLs oppgjør'),
            evidence.innsikt.includes('FPL behandler fortsatt runde 2')], [pending, pending]);
        }
        save('D4-' + name, evidence);
      }
      await run('original', [20, 24, 2, 1, 2, 40, 44, null]);
      zero.multiplier = 0;
      Object.assign(w.live[2].elements[6].stats, { total_points: 19, goals_scored: 3, defensive_contribution: 12 });
      match(11).team_h_score = 3;
      w.live[2].elements[6].explain[0].stats.push(
        { identifier: 'goals_scored', value: 3, points: 15 }, { identifier: 'defensive_contribution', value: 12, points: 2 });
      w.fixtures.push(priorMatch);
      Object.assign(cap.stats, { minutes: 70, yellow_cards: 1 });
      cap.explain.unshift({ fixture: 999, stats: [
        { identifier: 'minutes', value: 10, points: 1 }, { identifier: 'yellow_cards', value: 1, points: -1 },
      ] });
      await run('dobbel', [20, 24, 2, 2, 0, 38, 42, null]);
      first.stats.push({ identifier: 'bonus', h: [{ element: 77, value: 3 }],
        a: [{ element: 3, value: 2 }, { element: 4, value: 1 }] });
      await run('ute-av-takt', [20, 20, 0, 2, 0, 38, 38, null]);
      cap.stats.bonus = 2;
      cap.stats.total_points = 12;
      cap.explain[0].stats.push({ identifier: 'bonus', value: 2, points: 2 });
      await run('fort', [24, 24, 0, 2, 0, 42, 42, null]);
      reset('ferdig');
      w.bootstrap.events[1].data_checked = false;
      await run('avventer', [24, 24, 0, 1, 2, 44, 44, null]);
      w.bootstrap.events[1].data_checked = true;
      await run('ferdig', [24, 24, 0, 1, 2, 44, 44, 44]);
    }
    async function clocks() {
      for (const [iso, date, stamp] of [
        ['2026-09-10T22:15:00Z', '11. september', '00:15'],
        ['2026-10-25T00:30:00Z', '25. oktober', '02:30 (UTC+02:00)'],
        ['2026-10-25T01:30:00Z', '25. oktober', '02:30 (UTC+01:00)'],
        ['2027-03-28T00:30:00Z', '28. mars', '01:30'],
        ['2027-03-28T01:30:00Z', '28. mars', '03:30'],
      ]) {
        reset();
        w.bootstrap.events[2].deadline_time = iso;
        const b = await brief(), p = await planner();
        const ui = {};
        for (const route of ['/', '/lag', '/brief', '/overganger']) {
          await visit(route);
          const text = await read();
          const idx = text.indexOf(date);
          ui[route] = text.slice(0, 280);
          check('Frist ' + route + ' ' + iso, idx >= 0 && text.slice(idx, idx + 40).includes(stamp), true);
        }
        check('Frist API ' + iso, [p.deadline, b.gameweek?.deadline], [iso, iso]);
        check('Norsk klokkeslett API ' + iso, b.gameweek?.deadlineFormatted.endsWith(stamp), true);
        const id = iso.slice(5, 16).replace(':','');
        await shot('D2-' + id);
        const calendar = await (await fetch(s.base + '/kalender.ics')).text();
        const block = calendar.split('BEGIN:VEVENT').find(item => item.includes('UID:fpl-deadline-3-'))?.split('END:VEVENT')[0];
        check('Frist kalender ' + iso, block?.includes('DTSTART:' + iso.replaceAll(/[-:]/g, '')), true);
        save('D2-' + id, { iso, deadline: p.deadline, formatted: b.gameweek?.deadlineFormatted, block, ui });
      }
      tenth();
      s.advance(3599000);
      check('R11 ett sekund før', (await planner()).event, 11);
      s.advance(1000);
      check('R11 på sekundet', (await planner()).event, null);
      s.advance(1000);
      check('R11 etter', (await planner()).event, null);
      w.bootstrap.events[10].deadline_time = new Date(s.now + 600000).toISOString();
      await s.cache._flush();
      s.cache.clear();
      check('R11 flyttet', (await planner()).event, 11);
      await context.clock.setFixedTime(new Date(s.now));
      await visit('/brief');
      await shot('D2-nyfrist');
    }
    async function stale() {
      reset();
      w.bootstrap.events[2].deadline_time = new Date(s.now + 7200000).toISOString();
      await brief();
      s.served.fail('fixtures/', 503);
      s.advance(901000);
      await brief();
      await s.cache._flush();
      const old = await brief();
      check('Gamle fixtures', [old.fixturesComplete, old.mine, old.captains.length, old.sources.find(v => v.family === 'fixtures')?.error],
        [false, null, 0, '503']);
      await context.clock.setFixedTime(new Date(s.now));
      await visit('/brief');
      const before = await read();
      await shot('D3-gamle');
      s.served.clearFailures();
      match(21).event = 4;
      s.advance(31000);
      await brief();
      await s.cache._flush();
      const fresh = await brief();
      check('Gjenopprettet etter 503', [fresh.fixturesComplete, cs(fresh)[0]], [true, [24, 12]]);
      s.served.fail('/transfers/', 503);
      s.advance(301000);
      await planner();
      await s.cache._flush();
      const p = await planner();
      check('Kun gamle bytter', [p.bank, p.basis?.inherited, p.freeTransfers, p.scheduleComplete], [null, false, null, true]);
      await context.clock.setFixedTime(new Date(s.now));
      await visit('/lag');
      const ui = await read();
      await shot('D3-gamle-bytter');
      save('D3-gamle', { old: old.sources, before, fresh: fresh.sources, cs: cs(fresh), transfers: p.sources, ui });
      s.served.clearFailures();
    }

    async function season() {
      reset();
      const { Worker } = await import('node:worker_threads');
      const { once } = await import('node:events');
      const { readFileSync } = await import('node:fs');
      const makeRival = () => {
        const rows = w.standings.standings.results;
        rows.push({ ...rows[1], entry: 48, id: 3, rank: 3, rank_sort: 3, entry_name: 'Eldre rival' });
        w.history[48] = structuredClone(w.history[43]);
      };
      makeRival();
      await context.clock.setFixedTime(new Date(s.now));
      const created = await proposal(3, 'Eldre plan fra 42');
      check('D6 startplan', created.statusCode, 201);
      const state = join(s.dataDir, 'scenarios.json');
      const stored = JSON.parse(readFileSync(state, 'utf8')).scenarios.at(-1);
      check('D6 historisk eier', [stored.teamId, stored.season], [42, '2026/27']);
      await visit('/overganger');
      check('D6 synlig hos eier', (await read('#scenarier')).includes('Eldre plan fra 42'), true);
      await visit('/liga?league=777&rival=48');
      const old = await loc('#rival-select').inputValue();
      await visit('/spillere');
      await page.evaluate(() => {
        localStorage.setItem('fpl-rival', '48');
        localStorage.setItem('fpl-rival:777', '48');
        localStorage.setItem('fpl-theme', 'utdatert');
      });
      await api('spiller/15');
      await live();
      let count = 0;
      s.ai._setClient({ messages: { async create() {
        count++;
        return { model: 'syntetisk', content: [{ type: 'text', text: '[1]' }] };
      } } });
      const first = await api('ai-rad', {});
      const runAs = async owner => {
        const worker = new Worker(new URL('./audit-data-owner.mjs', import.meta.url), {
          workerData: { fromAudit: true, dir: s.dataDir, now: s.now, owner },
        });
        const [[result], [exit]] = await Promise.all([once(worker, 'message'), once(worker, 'exit')]);
        assert.equal(exit, 0);
        return result;
      };
      const same = await runAs(42);
      const other = await runAs(97);
      save('D6-eier', { first, same, other });
      check('D6 samme lag leser lagret', [count, first.statusCode, same.ai, same.count, same.visible], [1, 200, 200, 0, true]);
      check('D6 nytt lag', [other.transfers, other.visible, other.bank, other.text, other.outside], [200, false, 88, undefined, 0]);
      s.ai._setClient(null);
      // serveWorld svarer med objektreferanser. Et nytt svar skal ikke mutere de gamle cacheoppføringene.
      for (const key of ['bootstrap', 'standings', 'live']) w[key] = structuredClone(w[key]);
      w.bootstrap.season = '2027/28';
      w.bootstrap.events[2].deadline_time = new Date(s.now + 7200000).toISOString();
      player(15).web_name = 'Ny spiller';
      player(15).now_cost = 101;
      player(15).team_code = w.bootstrap.teams[3].code = 999999;
      w.standings.standings.results[2].entry_name = 'Ny rival';
      w.live[2].elements[2].stats.total_points = 17;
      s.served.fail('fixtures/', 503);
      s.advance(901000);
      await context.clock.setFixedTime(new Date(s.now));
      // Bare bootstrap får anledning til å fornye seg før første lesing i ny sesong.
      const { getBootstrap } = await import('../../src/services/fplClient.js');
      const staleBootstrap = await getBootstrap();
      await s.cache._flush();
      check('D6 fersk bootstrap etter SWR', [staleBootstrap.season, (await getBootstrap()).season], ['2026/27', '2027/28']);
      const p = await planner(), b = await brief(), card = await api('spiller/15'), l = await live();
      check('D6 ombrukte nøkler', [p.season, pick(p, 15)?.navn, p.scheduleComplete, p.bank, p.freeTransfers,
        b.mine, card.navn, card.pris, card.scheduleComplete, l.myPlayers.find(r => r.id === 3)?.points],
      ['2027/28', 'Ny spiller', false, null, null, null, 'Ny spiller', '10.1', false, 17]);
      await visit('/overganger');
      const plans = await read('#scenarier');
      check('D6 ikke gammel plan', plans.includes('Eldre plan fra 42'), false);
      const text = await compare();
      await shot('D6-plan', '#planner-compare');
      check('D6 ingen falsk blank', [text.includes('kamp uavklart'), text.includes('ingen kamp')], [true, false]);
      await visit('/brief');
      const advice = await read();
      await shot('D6-brief');
      await visit('/spillere');
      const row = '#players-table tr[data-id="15"]';
      const fallback = await read(row);
      await loc(row + ' .js-spillerkort').click();
      await loc('#spillerkort-body .kort-topp').waitFor();
      const broken = await page.evaluate(() => [...document.images].filter(e => e.complete && !e.naturalWidth).length);
      check('D6 manglende merke', [broken, fallback.includes('L04'), fallback.includes('Ny spiller')], [0, true, true]);
      await shot('D6-kort');
      const plain = await newContext(browser, s, { javaScriptEnabled: false });
      const original = await plain.newPage();
      await original.goto(s.base + '/liga?league=777');
      const defaultId = await original.locator('#rival-select').inputValue();
      await plain.close();
      check('D6 standardvalg', defaultId, '43');
      await visit('/liga?league=777');
      await page.waitForLoadState('load');
      const rival = await loc('#rival-select').inputValue();
      const league = await read('#rival');
      const theme = await loc('html').getAttribute('data-theme');
      const mode = await loc('#theme-toggle').getAttribute('data-mode');
      check('D6 ugyldig gammelt tema', [theme, mode], ['dark', 'auto']);
      await shot('D6-rival', '#rival');
      save('D6-sesong', { defaultId, old, rival, theme, mode, league, plans, text, advice, sources: b.sources, fallback, broken });
      check('D6 bruk av gammel rival', [old, rival], ['48', '43']);
    }

    async function staleBootstrap() {
      reset();
      w.bootstrap.events[2].deadline_time = new Date(s.now + 7200000).toISOString();
      const initial = await brief();
      w.bootstrap = structuredClone(w.bootstrap);
      const top = initial.captains[0].name;
      const previous = w.bootstrap.elements.find(v => v.web_name === top);
      previous.status = 'i';
      w.bootstrap.events[2].deadline_time = new Date(s.now - 30000).toISOString();
      s.served.fail('bootstrap-static/', 503);
      s.advance(901000);
      await brief();
      await s.cache._flush();
      await context.clock.setFixedTime(new Date(s.now));
      const old = await brief();
      await visit('/brief');
      const ui = await read();
      await shot('D3-gammel-bootstrap');
      await shot('D3-gammel-bootstrap-kapteiner', 'h2:text-is("Kapteinskandidater globalt")');
      check('Gammel bootstrap uten global rangering', old.captains.length, 0);
      check('Gammel bootstrap uten personlige kapteiner', cs(old), []);
      s.served.clearFailures();
      s.advance(31000);
      await brief();
      await s.cache._flush();
      const fresh = await brief();
      check('Tidligere frist etter gjenoppretting', fresh.gameweek, null);
      save('D3-gammel-bootstrap', { top, old: old.captains, sources: old.sources, ui, fresh: fresh.gameweek });
    }
    async function packageChecks() {
      // 15 og 7 har salgspris 70 hver. Begge enkeltbytter passer, summen gjør det ikke.
      reset();
      const body = (out, inn) => ({ out, in: inn });
      const propose = (name, moves) => api('scenarier', { name, event: 3, moves });
      player(23).now_cost = player(39).now_cost = 77;
      const a = body(15, 23), b = body(7, 39);
      const singleA = await propose('Enkelt A', [a]);
      const singleB = await propose('Enkelt B', [b]);
      const both = await propose('Pakke', [a, b]);
      const same = await propose('To ganger', [a, body(7, 23)]);
      const owned = await propose('Allerede eid', [body(15, 7)]);
      check('To lovlige kjøp hver for seg', [singleA.statusCode, singleB.statusCode, both.statusCode,
        same.statusCode, owned.statusCode], [201, 201, 400, 400, 400]);
      // L04 har allerede 14 og 15. Kjøp av både keeper og spiss gir fire.
      const club = await propose('Klubbgrense', [body(5, 13), body(28, 16)]);
      check('Klubbtak etter pakken', [club.statusCode, club.errors?.some(r => r.code === 'klubbtak')], [400, true]);
      save('D1-pakke', { singleA, singleB, both, same, owned, club });
    }

    try {
      await changes();
      await aiBlank();
      await uncertainty();
      await prices();
      await ledger();
      await publication();
      await bonus();
      await clocks();
      await stale();
      await staleBootstrap();
      await packageChecks();
      await season();
      check('Nett og nettleser', [s.served.calls.outside.length, s.served.calls.blockedSockets, s.served.calls.browserBlocked, errors], [0, 0, 0, []]);
    } finally {
      save('resultater', results);
    }
    console.log(results.filter(r => r.ok).length + '/' + results.length);
    if (results.some(r => !r.ok)) process.exitCode = 1;
  });
}
