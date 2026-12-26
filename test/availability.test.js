import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPreview } from '../scripts/preview/session.mjs';
import { availability, playProbability, transferOutCandidates } from '../src/services/analysis.js';

test('Ukjent status blir ikke en sannsynlighet, selv med prosent', () => {
  for (const status of ['x', null, 'constructor']) {
    assert.equal(playProbability({ status, chance_of_playing_next_round: 100 }), null);
  }
});

test('Ugyldig prosent endrer ikke et skadeflagg. Ukjente opplysninger alene gir ikke salgsråd', () => {
  const invalid = availability({ status: 'i', chance_of_playing_next_round: 101 });
  assert.equal(invalid.label, 'Skadet');
  assert.equal(invalid.chance, null);
  const uncertain = [{ status: 'x' }, { status: 'i', chance_of_playing_next_round: 100 }];
  assert.deepEqual(transferOutCandidates(uncertain, [], 3), []);
});

test('Kamp og spillerstatus følger samme spiller gjennom hele rådet', async t => {
  const preview = await startPreview({ dataset: 'frist' });
  t.after(() => preview.close());
  const { world, base, cache, ai } = preview;
  ai._setHooks({ load: () => null, save: () => {} });
  const player = id => world.bootstrap.elements.find(p => p.id === id);
  const original = structuredClone(player(15));
  const change = fields => {
    Object.assign(player(15), original, fields);
    cache.clear();
  };
  const page = async path => {
    const res = await fetch(base + path);
    assert.equal(res.status, 200);
    return res.text();
  };
  const api = async path => JSON.parse(await page('/api/' + path));
  const card = () => api('spiller/15');
  const planner = async () => (await api('planlegger.json')).players.find(p => p.id === 15);
  const row = async () => (await page('/spillere')).split('</tr>').find(line => line.includes('data-id="15"'));
  const alerts = async () => (await page('/lag')).split('class="squad-alerts"')[1].split('</div>')[0];
  const check = async () => (await page('/brief')).split('id="lagsjekk"')[1].split('</section>')[0];

  await t.test('Visekaptein og starter med samme risiko får én forklaring', async () => {
    assert.equal((await check()).split('50 % sjanse for spilletid').length - 1, 1);
  });

  await t.test('Manglende og fremmed klubb gir ukjent kamp. Kjent blank beholdes', async () => {
    for (const team of [undefined, 999]) {
      change({ team });
      const c = await card();
      assert.equal(c.scheduleComplete, false);
      assert.equal(c.nextMatches, null);
      assert.match(await check(), /Spiller 15[\s\S]{0,500}Klubb ukjent/);
      assert.match(await alerts(), /Spiller 15 <span>Klubb ukjent/);
      assert.match(await alerts(), /Spiller 28 <span>Uten kamp/);
      assert.match(await row(), /kamp uavklart/);
    }
  });

  await t.test('Null prosent med status a skal ikke vises som Klar', async () => {
    change({ status: 'a', chance_of_playing_next_round: 0 });
    assert.match(await check(), /Spiller 15[\s\S]{0,500}0 % sjanse/);
    assert.match(await alerts(), /Spiller 15 <span>[^<]*0 %/);
    assert.match(await row(), /player-status--d">Usikker/);
    assert.equal((await card()).statusTekst, 'Usikker');
    assert.match((await planner()).statusTekst, /0 %/);
    assert.match(await page('/'), /Spiller 15[\s\S]{0,800}0 %/);
  });

  await t.test('Ny statuskode gir et synlig funn og ingen kapteinsrangering', async () => {
    change({ status: 'x', chance_of_playing_next_round: 100, form: '99' });
    assert.match(await check(), /Spiller 15[\s\S]{0,500}Ukjent status/);
    assert.equal((await card()).statusTekst, 'Ukjent status');
    assert.ok(!(await api('brief.json')).mine.captains.some(c => c.player.id === 15));
  });

  await t.test('Motstridende skadeflagg og prosent avklares ikke med fritekst', async () => {
    change({ status: 'i', chance_of_playing_next_round: 100, news: 'Available for selection' });
    assert.match(await check(), /Spiller 15[\s\S]{0,500}Motstridende/);
    assert.doesNotMatch(await page('/brief'), /Available for selection/);
    assert.doesNotMatch(await page('/lag'), /Available for selection/);
    assert.match((await planner()).statusTekst, /Motstridende/);
    assert.match((await card()).statusTekst, /Motstridende/);
    assert.match(await row(), /player-status--d">Uavklart/);
  });

  await t.test('En melding fra et tidligere år er historikk. Nye meldinger beholdes', async () => {
    const hasFlag = async () => (await api('brief.json')).injuries.some(i => i.name === 'Spiller 15');
    change({ news: 'Knee injury', news_added: '2025-01-01T00:00:00Z' });
    assert.equal(await hasFlag(), false);
    assert.match((await card()).nyttMeldt, /2025/);
    change({ news: 'Knee injury', news_added: '2026-09-04T00:00:00Z' });
    assert.equal(await hasFlag(), true);
  });

  await t.test('Blank neste runde utelates før rangering og AI-valg', async () => {
    change({ status: 'i' });
    Object.assign(player(27), { now_cost: 60, form: '30' });
    let prompt;
    ai._setClient({ messages: { async create({ messages }) {
      prompt = messages[0].content;
      return { model: 'syntetisk', content: [{ type: 'text', text: '[1]' }] };
    } } });
    const brief = await api('brief.json');
    assert.equal((await api('planlegger.json')).matchCounts[player(27).team][3], 0);
    const choices = brief.mine.transfers.find(t => t.out.player.id === 15).inn;
    assert.ok(choices.length && choices.every(c => c.nextMatchCount > 0 && c.player.id !== 27));
    assert.equal((await fetch(base + '/api/ai-rad', { method: 'POST' })).status, 200);
    assert.doesNotMatch(prompt, /Spiller 27/);
  });

  await t.test('Gamle spillerdata stopper global rangering selv med ferske kamper', async () => {
    change({});
    world.bootstrap.events[2].deadline_time = new Date(preview.now + 7200000).toISOString();
    assert.ok((await api('brief.json')).captains.length);
    preview.served.fail('bootstrap-static/', 503);
    preview.advance(901000);
    await api('brief.json');
    await cache._flush();
    const stale = await api('brief.json');
    assert.ok(stale.sources.some(s => s.family === 'bootstrap' && s.stale));
    assert.equal(stale.fixturesComplete, true);
    assert.deepEqual(stale.captains, []);
  });
});
