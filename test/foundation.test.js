import * as display from '../src/services/display.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ejs from 'ejs';
import { dashboard } from './fixtures/views.js';

const script = fs.readFileSync('public/app.js', 'utf8');
const render = (extra = {}) => ejs.renderFile('views/dashboard.ejs', { ...dashboard, ...extra });

function run(deadline) {
  const box = deadline == null ? null : { dataset: { deadline }, querySelector: () => ({}) };
  const timers = new Set();
  const noop = () => {};
  const context = vm.createContext({
    window: { addEventListener: noop },
    document: {
      querySelector: sel => sel === '[data-deadline]' ? box : null,
      querySelectorAll: () => [], getElementById: () => null, addEventListener: noop,
    },
    Date: class extends Date { static now() { return context.time; } },
    time: 0,
    setInterval: fn => { timers.add(fn); return fn; },
    clearInterval: fn => timers.delete(fn),
  });
  vm.runInContext(script, context);
  return { box, timers, context };
}

test('utløpt frist ved innlasting, på sekundet og rett før', () => {
  for (const ms of [-1, 0, 1000]) {
    const { box, timers, context } = run(new Date(ms).toISOString());
    if (ms > 0) {
      assert.equal(timers.size, 1);
      assert.match(box.textContent, /1 sek/);
      context.time = ms;
      for (const tick of timers) tick();
    }
    assert.match(box.textContent, /Fristen er passert/);
    assert.equal(timers.size, 0);
  }
});

test('gjentatt tabellrendering skal ikke beholde tidligere rullebokser til neste resize', () => {
  const { context } = run();
  let calls = 0;
  const el = { isConnected: true, classList: { toggle() {} }, addEventListener() { calls++; } };
  for (let i = 0; i < 50; i++) context.initEdgeFades(el, 'table-fade');
  assert.ok(calls <= 1);
  assert.equal(vm.runInContext('typeof edgeFadeUpdates === "undefined" || edgeFadeUpdates.size === 0', context), true);
});

test('kamp har forrang over ny frist, usikker frist og sesongslutt gir ingen nedtelling', async () => {
  const live = await render({ roundContext: { anyLive: true, currentGw: 2 } });
  assert.match(live, /href="\/live"[^>]*>Følg runden/);
  assert.doesNotMatch(live, /Åpne rundebrief/);
  for (const ended of [true, false]) {
    const html = await render({ roundContext: { ended, uncertain: !ended } });
    assert.match(html, ended ? /Ingen kommende frist/ : /Fristen er uavklart/);
    assert.doesNotMatch(html, /data-deadline=|Åpne rundebrief/);
  }
});

test('eget flagg er knyttet til kjent tropp og runde og kommer før globale flagg', async () => {
  const html = await render({
    myFlags: [{ ...dashboard.flagged[0], web_name: '<Egen>', chance_of_playing_next_round: 0 }],
    myFlagsGw: 5, hasTeamId: true,
  });
  assert.match(html, /&lt;Egen&gt;[\s\S]*0 % sjanse[\s\S]*runde 5[\s\S]*Se lagsjekk[\s\S]*Saka/);
  assert.doesNotMatch(html, /<Egen>/);
});

test('matrisen skiller manglende data fra blank, og viser alle kamper med nivå', async () => {
  const team = dashboard.teamsById.get(1);
  const matrix = { gameweeks: [1, 2], rows: [{ team, cells: [[], [
    { opponent: 'A', home: true, difficulty: 1 }, { opponent: 'B', home: false, difficulty: null },
  ]] }] };
  for (const fixturesComplete of [true, false]) {
    const html = await render({ matrix, roundContext: { fixturesComplete } });
    assert.match(html, fixturesComplete ? /Ingen kamp/ : /Ukjent/);
    if (!fixturesComplete) assert.doesNotMatch(html, /Ingen kamp/);
    assert.match(html, /A · H · 1[\s\S]*B · B · \?/);
    assert.doesNotMatch(html, /fdr-null/);
  }
});

test('server og klient skiller mangler, null, desimaler og tusenskiller', () => {
  const client = vm.runInContext('display', run().context);
  for (const [method, n, expected] of [
    ['number', 0, '0'], ['number', 1, '1'], ['number', 999, '999'],
    ['number', 1000, '1\u00a0000'], ['number', '1234567', '1\u00a0234\u00a0567'],
    ['signed', -8.52, '−8,5'], ['signed', 1001, '+1\u00a0001'], ['one', '9.98', '10,0'],
    ['number', '', '–'], ['number', null, '–'], ['price', 51, '5,1'], ['price', null, '–'],
  ]) {
    assert.equal(display[method](n), expected);
    assert.equal(client[method](n), expected);
  }
});

test('flere lag i samme runde reduseres til eldste hentetid og reell feilandel', () => {
  const good = { family: 'picks', gw: 2, label: 'Oppstilling', fetchedIso: '2026-08-01T13:00:00Z', count: 15 };
  const older = { ...good, fetchedIso: '2026-08-01T12:00:00Z', stale: true };
  const groups = display.sourceGroups([good, older, { ...good, fetchedIso: null, error: '404' }, { ...good, gw: 3 }]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0], { label: 'Oppstilling', gw: 2, requests: 3, failures: 1, count: null,
    stale: true, fetchedIso: older.fetchedIso, error: '404' });
  assert.equal(groups[1].count, 15);
});
