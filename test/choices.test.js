import assert from 'node:assert/strict';
import test from 'node:test';
import ejs from 'ejs';
import { resolve } from 'node:path';
import * as fx from './fixtures/views.js';

const render = (view, locals) => ejs.renderFile(resolve('views', view + '.ejs'), locals);

test('Salgsgrunnlag og bank må være kjent før et forslag får et beløp', async () => {
  const advice = structuredClone(fx.team.recommendations);
  const offer = advice.transfers[0];
  offer.sale = null;
  Object.assign(offer.inn[0], { conditional: true, budget: null });
  const html = await render('team', { ...fx.team, recommendations: advice });
  assert.match(html, /Salgspris ukjent/);
  assert.match(html, /Sjekk budsjett og klubbgrense/);
  assert.doesNotMatch(html, /Med banken har du|innenfor budsjett/i);
  assert.match(html, /ut=4&amp;inn=6#planlegger/);
});

test('Historisk scenario med ukjent tilleggstrekk viser begge valg før trekk', async () => {
  const scenarios = structuredClone(fx.transfers.scenarios);
  Object.assign(scenarios[0].evaluering.actual, { diff: 3, cost: null, bookedCost: 4 });
  const html = await render('transfers', { ...fx.transfers, scenarios });
  const section = html.slice(html.indexOf('id="scenarier"'), html.indexOf('id="evaluer"'));
  assert.match(section, /Poeng før trekk/);
  assert.match(section, /<dd>\+7<\/dd>/);
  assert.match(section, /<dd>\+3<\/dd>/);
  assert.match(section, /Poengtrekk ukjent/);
  assert.match(section, /Bokført trekk i hele runden 4 poeng/);
  assert.doesNotMatch(section, /Netto/);
});

test('Hvert brudd i totalrangeringen gir egne segmenter, enkeltmålinger vises', async () => {
  const html = await render('team', {
    ...fx.team, aiEnabled: false,
    graph: { ...fx.team.graph, area: null, segments: ['0,0', '540,140 600,128'] },
  });
  assert.match(html, /<circle cx="0" cy="0"/);
  assert.match(html, /<polyline points="540,140 600,128"/);
  assert.doesNotMatch(html, /points="0,0 600,140"|id="ai-advice-btn"/);
  assert.match(html, /Brudd i grafen/);
});

test('Lagsjekken beholder begge grunnene og én byttelenke for samme spiller', async () => {
  const first = fx.deadlineCheck.findings[0];
  const html = await render('brief', { ...fx.brief, deadlineCheck: {
    ...fx.deadlineCheck, findings: [first, { ...first, type: 'tvilsom', detail: '50 % sjanse for spilletid' }],
  } });
  assert.match(html, /50 % sjanse for spilletid/);
  assert.ok(html.includes(first.detail));
  assert.equal(html.split('ut=' + first.player.id + '#planlegger').length, 2);
});
