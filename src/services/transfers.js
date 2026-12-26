import { candidatePoints, comparePoints, sum } from './points.js';
import { checked, RULES, seasonOf } from './season.js';
import { squadFor } from './squad.js';
export { candidatePoints };
// Historisk «hva hvis»-analyse av egne transfers: hva hver overgang faktisk
// var verdt i rå spillerpoeng (uten benk-/kapteinsvekting), minus straff.
// Vinduet per transfer er perioden byttet var i effekt: fra runden det
// gjaldt, til inn-spilleren ble solgt igjen eller ut-spilleren kjøpt
// tilbake. Free hit-transfers reverseres av FPL og terminerer aldri andre
// vinduer.
import config from '../config.js';
import {
  getBootstrap,
  getEntryHistory,
  getEntryTransfers,
  getLive,
  getLiveHistoric,
} from './fplClient.js';
import { byId, resolvedGw } from './analysis.js';
import { buildPriceReport, sortedTransfers, transferGaps } from './pricing.js';
import { buildPriceForecast } from './prices.js';
import { assembleBaseline } from './baseline.js';
import { listScenarios, buildFtLedger, evaluateScenario } from './scenarios.js';
import * as ai from './ai.js';
import { buildTransferCommentPrompt, selectedFacts, selectionPrompt } from './prompts.js';

// Skjemaet for entry/{id}/transfers/ er uverifisert før sesongstart —
// records uten disse feltene hoppes over og telles som «ukjente».
function isValidTransfer(t) {
  return (
    [t?.element_in, t?.element_out, t?.event].every((v) => Number.isInteger(v) && v > 0) &&
    t.event <= RULES.rounds
  );
}

// Ved flere kjøp på samme plass før fristen var mellomspilleren aldri
// tilgjengelig for laget. Behold hver transaksjon og fordel trekket, men
// mål den siste mot spilleren som eide plassen ved inngangen til runden.
function effectiveMoves(transfers) {
  const bySlot = new Map();
  return transfers.map(t => {
    const key = t.event + ':' + t.element_out;
    const previous = bySlot.get(key);
    const original = previous?.original ?? t.element_out;
    const move = { ...t, original, effective: original !== t.element_in };
    if (previous) previous.effective = false;
    bySlot.delete(key);
    bySlot.set(t.event + ':' + t.element_in, move);
    return move;
  });
}

export function buildTransferAnalysis({ transfers, history, bootstrap, liveByGw }) {
  const maxGw = resolvedGw(bootstrap.events);
  const elementsById = byId(bootstrap.elements);
  const teamsById = byId(bootstrap.teams ?? []);
  // Navn + lag for Inn/Ut-cellene. Klubbkoden er det partialen trenger for
  // merket; kortnavnet er teksten ved siden av.
  const ref = (id) => {
    const p = elementsById.get(id);
    const t = p ? teamsById.get(p.team) : null;
    return {
      id,
      name: p?.web_name ?? `Ukjent (${id})`,
      teamShort: t?.short_name ?? null,
      teamCode: t?.code ?? null,
    };
  };

  const all = Array.isArray(transfers) ? transfers : [];
  const valid = sortedTransfers(all.filter(isValidTransfer));
  const skipped = all.length - valid.length;

  const chipByEvent = new Map((history?.chips ?? []).map((c) => [c.event, c.name]));
  const isFhEvent = (e) => chipByEvent.get(e) === 'freehit';

  const ledger = buildFtLedger({ history });
  const costByEvent = new Map([...ledger.byGw].map(([gw, row]) => [gw, row.paid]));
  const countByEvent = new Map();
  for (const tr of valid) countByEvent.set(tr.event, (countByEvent.get(tr.event) ?? 0) + 1);

  const gaps = transferGaps(valid, history);
  const moves = effectiveMoves(valid);
  const rows = moves.map((tr, i) => {
    const from = tr.event;
    const isFh = isFhEvent(from);

    // Vinduet slutter runden før byttet oppheves: inn-spilleren selges, eller
    // ut-spilleren kjøpes tilbake. Free hit-transfers teller ikke (FPL
    // reverserer laget selv etterpå).
    let to = maxGw;
    if (!tr.effective) {
      to = from - 1;
    } else if (isFh) {
      to = Math.min(from, maxGw);
    } else {
      const closer = moves
        .slice(i + 1)
        .find(
          (s) =>
            s.effective && !isFhEvent(s.event) &&
            (s.original === tr.element_in || s.element_in === tr.original),
        );
      if (closer) to = Math.min(closer.event - 1, maxGw);
    }

    const pending = from > maxGw;
    const played = !pending && to >= from;
    const { innPoints, utPoints, diff, perGw, coverage, commonDiff } =
      comparePoints(tr.element_in, tr.original, from, to, liveByGw);
    const cost = costByEvent.get(from);
    const penaltyShare = cost == null || gaps.has(from) ? null : cost / countByEvent.get(from);
    const chipName = chipByEvent.get(from);

    // Milepælen «etter 5 runder»: de første 5 rundene av vinduet. Komplett
    // når 5 runder er talt, eller når vinduet er terminert (dommen er endelig
    // selv om byttet varte kortere).
    let after5 = null;
    if (played) {
      const milestone = perGw.slice(0, 5);
      after5 = {
        diff: milestone[milestone.length - 1].cum,
        gws: milestone.length,
        complete: milestone.at(-1).cum != null && (milestone.length === 5 || to < maxGw),
      };
    }

    return {
      perGw, coverage, commonDiff,
      after5,
      // Kjøpsprisen fra transfer-recorden — grunnlaget for alternativ-analysen.
      innCost: Number.isInteger(tr.element_in_cost) ? tr.element_in_cost : null,
      event: from,
      chip: chipName === 'wildcard' || chipName === 'freehit' ? chipName : null,
      inn: { ...ref(tr.element_in), points: innPoints },
      ut: { ...ref(tr.effective ? tr.original : tr.element_out), points: utPoints },
      via: tr.effective && tr.original !== tr.element_out ? ref(tr.element_out) : null,
      effective: tr.effective, incomplete: gaps.has(from),
      diff,
      penaltyShare,
      netto: diff == null || penaltyShare == null ? null : diff - penaltyShare,
      window: played ? { from, to } : null,
      played,
      pending,
    };
  });

  const totalDiff = transfers == null || skipped || gaps.size ? null : sum(rows.map(r => r.diff));
  // Totalen bruker rundekostene fra history (eksakte heltall), ikke summen
  // av brøkdelte andeler — da er totalsummen alltid nøyaktig.
  const totalCost = history == null || rows.some(r => r.played && costByEvent.get(r.event) == null)
    ? null : sum([...costByEvent.values()]);

  const playedIdx = rows.map((r, i) => (r.played && r.netto != null ? i : -1)).filter((i) => i >= 0);
  let bestIndex = null;
  let worstIndex = null;
  if (playedIdx.length >= 2) {
    bestIndex = playedIdx.reduce((a, b) => (rows[b].netto > rows[a].netto ? b : a));
    worstIndex = playedIdx.reduce((a, b) => (rows[b].netto < rows[a].netto ? b : a));
  }

  // Alternativ-analysen: hva de nærmeste kandidatene gjorde i samme vindu.
  for (const r of rows) {
    r.alternativer = buildAlternatives({
      row: r,
      buyCost: r.innCost,
      elements: bootstrap.elements,
      teamsById,
      liveByGw,
    });
  }

  // Sesongtall for toppkortet. `totals`-formen er låst av eksisterende
  // konsumenter — nye aggregat bor her.
  const playedRows = rows.filter((r) => r.played && r.netto != null);
  const wins = playedRows.filter((r) => r.netto > 0).length;
  const season = {
    played: playedRows.length,
    wins,
    hitRate: playedRows.length ? wins / playedRows.length : null,
    hitsPaid: totalCost == null ? null : totalCost / RULES.hitCost,
  };

  return {
    rows, seasonName: seasonOf(bootstrap),
    unchecked: bootstrap.events.filter(e => e.id <= maxGw && !checked(e)).map(e => e.id),
    warning: !transfers ? 'Bytter kunne ikke kontrolleres' : !history ? 'Historikk mangler'
      : skipped || gaps.size ? 'Ufullstendig bytteliste'
      : rows.some(r => r.diff == null) ? 'Noen runder mangler spillerpoeng' : null,
    season,
    totals: {
      diff: totalDiff,
      cost: totalCost,
      netto: totalDiff == null || totalCost == null ? null : totalDiff - totalCost,
      count: rows.length,
      skipped,
    },
    bestIndex,
    worstIndex,
    maxGw,
  };
}

/** Henter alt /overganger trenger. `teamId`-parameteren er test-hook. */
export async function assembleTransferAnalysis({ teamId = config.fplTeamId } = {}) {
  const bootstrap = await getBootstrap();
  const [transfers, history] = await Promise.all([
    getEntryTransfers(teamId).catch(() => null),
    getEntryHistory(teamId).catch(() => null),
  ]);

  const maxGw = resolvedGw(bootstrap.events);
  const eventsById = new Map(bootstrap.events.map((e) => [e.id, e]));
  const validEvents = (Array.isArray(transfers) ? transfers : [])
    .filter(isValidTransfer)
    .map((t) => t.event);
  const firstEvent = validEvents.length ? Math.min(...validEvents) : Infinity;

  // Poeng per runde hentes kun for vinduet som faktisk trengs — ferdige
  // runder med lang TTL, pågående med kort. Aldri element-summary (N+1).
  const liveByGw = new Map();
  if (firstEvent <= maxGw) {
    const gws = [];
    for (let gw = firstEvent; gw <= maxGw; gw++) gws.push(gw);
    const results = await Promise.all(
      gws.map((gw) => (checked(eventsById.get(gw)) ? getLiveHistoric(gw) : getLive(gw)).catch(() => null)),
    );
    gws.forEach((gw, i) => liveByGw.set(gw, results[i]));
  }

  return buildTransferAnalysis({ transfers, history, bootstrap, liveByGw });
}


/** Validerer query-parametrene til GET /api/alternativ.json. */
export function parseAltQuery(query, maxGw) {
  const spiller = Number(query?.spiller);
  const fra = Number(query?.fra);
  const til = Number(query?.til);
  const ok =
    [spiller, fra, til].every(Number.isInteger) &&
    spiller >= 1 &&
    fra >= 1 &&
    fra <= til &&
    til <= maxGw;
  return ok ? { ok: true, spiller, fra, til } : { ok: false };
}

/**
 * «Hva om jeg kjøpte Z i stedet»: kandidater i samme posisjon med startpris
 * (now_cost − cost_change_start, dokumentert proxy for pris på
 * kjøpstidspunktet) innenfor toleransen, målt i byttets eget vindu og
 * rangert på poeng. Byttets egne spillere er aldri kandidater.
 */
export function buildAlternatives({ row, buyCost, elements, teamsById, liveByGw, limit = 3, tolerance = 5 }) {
  if (!row?.played || !Number.isInteger(buyCost)) return [];
  const type = (elements ?? []).find((e) => e.id === row.inn.id)?.element_type;
  if (type == null) return [];
  const { from, to } = row.window;

  if (row.inn.points == null) return [];
  return (elements ?? [])
    .filter(
      (e) =>
        e.element_type === type &&
        e.id !== row.inn.id &&
        e.id !== row.ut.id &&
        Number.isInteger(e.now_cost) &&
        Number.isInteger(e.cost_change_start) &&
        Math.abs(e.now_cost - e.cost_change_start - buyCost) <= tolerance,
    )
    .map((e) => {
      const team = teamsById.get(e.team);
      const { points } = candidatePoints({ id: e.id, from, to, liveByGw });
      return {
        id: e.id,
        name: e.web_name,
        teamShort: team?.short_name ?? null,
        teamCode: team?.code ?? null,
        startPrice: e.now_cost - e.cost_change_start,
        points,
        delta: points - row.inn.points,
      };
    })
    .filter(p => p.points != null)
    .sort((a, b) => b.points - a.points || a.id - b.id)
    .slice(0, limit);
}

/**
 * Henter alt /overganger-siden trenger. Analysen er kjernen og feiler hardt;
 * tilleggsseksjonene (prisrapporten m.fl.) feiler mykt hver for seg — siden
 * vises alltid med det som finnes. Kalladferden til assembleTransferAnalysis
 * er uendret; kun cachede fplClient-kall kommer i tillegg.
 */
export async function assembleTransfersPage({ teamId = config.fplTeamId } = {}) {
  const bootstrap = await getBootstrap();
  const [analysis, transfers, history] = await Promise.all([
    assembleTransferAnalysis({ teamId }),
    getEntryTransfers(teamId).catch(() => null),
    getEntryHistory(teamId).catch(() => null),
  ]);

  let priceReport = null;
  let squadIds = [];
  try {
    const { picks, purchases } = await squadFor(bootstrap, teamId);
    squadIds = picks?.picks.map(p => p.element) ?? [];
    if (picks) priceReport = buildPriceReport({
      picks,
      purchases,
      elements: bootstrap.elements,
      teamsById: byId(bootstrap.teams ?? []),
      transfers,
      chips: history?.chips,
    });
  } catch {
    priceReport = null; // picks kan mangle (404 før sesongstart) — aldri krasj
  }

  let baseline = null;
  try {
    baseline = await assembleBaseline({ teamId, bootstrap, history, analysis });
  } catch {
    baseline = null;
  }

  // Lagrede scenarier evalueres mot samme poenggrunnlag som analysen —
  // live-spennet utvides bare når et scenario starter før første transfer.
  let scenarios = [];
  let ambiguousCount = 0;
  try {
    const all = listScenarios();
    const season = seasonOf(bootstrap);
    const stored = all.filter(s => season && s.season === season && s.teamId === teamId);
    ambiguousCount = all.filter(s => !s.season || !s.teamId).length;
    if (stored.length > 0) {
      const maxGw = analysis.maxGw;
      const ftLedger = buildFtLedger({ history, chips: history?.chips });
      if (season !== RULES.season) ftLedger.valid = false;
      const minEvent = Math.min(...stored.map((s) => s.event));
      const liveByGw = new Map();
      if (minEvent <= maxGw) {
        const eventsById = new Map(bootstrap.events.map((e) => [e.id, e]));
        const gws = [];
        for (let gw = Math.max(1, minEvent); gw <= maxGw; gw++) gws.push(gw);
        const results = await Promise.all(
          gws.map((gw) => (checked(eventsById.get(gw)) ? getLiveHistoric(gw) : getLive(gw)).catch(() => null)),
        );
        gws.forEach((gw, i) => liveByGw.set(gw, results[i]));
      }
      const elementsById = byId(bootstrap.elements);
      const teamsById = byId(bootstrap.teams ?? []);
      scenarios = stored.map((s) => ({
        ...s,
        evaluering: evaluateScenario({
          scenario: s,
          analysisRows: transfers ? analysis.rows : null,
          ftLedger,
          liveByGw,
          maxGw,
          elementsById,
          teamsById,
        }),
      }));
    }
  } catch {
    scenarios = [];
  }

  // Prognosen leser bootstrap-felt vi alt har — 0 nye FPL-kall. Uten picks
  // (404 før deadline) blir troppen tom, markedslistene står likevel.
  const priceForecast = buildPriceForecast({
    elements: bootstrap.elements,
    squadIds,
    teamsById: byId(bootstrap.teams ?? []),
  });

  return { analysis, priceReport, priceForecast, baseline, scenarios, ambiguousCount, aiComment: null };
}

/** Cachenøkkel for AI-kommentaren — deles av refresh.js og ruta. */
export function transferCommentCacheKey(teamId = config.fplTeamId) {
  return `transfer-comment:${teamId}`;
}

function transferFacts(analysis) {
  return analysis.rows.filter(r => r.played && r.netto != null).map(r =>
    '**' + r.inn.name + '** inn for **' + r.ut.name + '** i runde ' + r.event +
    ' ga ' + r.diff + ' råpoeng i forskjell over ' + r.coverage.observed + ' runder før eventuelle trekk.');
}

export function cachedTransferComment(analysis, baseline) {
  const entry = ai.getCached(transferCommentCacheKey(), ai.fingerprint([analysis, baseline]));
  return selectedFacts(entry, transferFacts(analysis));
}

/**
 * Genererer AI-kommentaren til overgangsanalysen. Kalles KUN av
 * refresh.js-tikket (aldri fra en rute — ruta leser ai.getCached).
 * Null når det ikke finnes spilte bytter: 0 bytter = 0 kall.
 * Maks én generering per døgn via minIntervalMs.
 */
export async function generateTransferComment({ teamId = config.fplTeamId } = {}) {
  const analysis = await assembleTransferAnalysis({ teamId });
  if (!analysis.season.played || analysis.warning || analysis.unchecked.length || analysis.totals.netto == null) return null;

  let baseline = null;
  try {
    const [bootstrap, history] = await Promise.all([getBootstrap(), getEntryHistory(teamId)]);
    baseline = await assembleBaseline({ teamId, bootstrap, history, analysis });
  } catch {
    baseline = null; // kommentaren klarer seg uten baseline-differansen
  }

  const choices = transferFacts(analysis);
  const generated = await ai.generate({
    cacheKey: transferCommentCacheKey(teamId), basis: ai.fingerprint([analysis, baseline]),
    minIntervalMs: 24 * 60 * 60_000,
    system: 'Prioriter bytter for evaluering. Svar bare med en JSON-liste med punktnumre.',
    prompt: selectionPrompt(buildTransferCommentPrompt(analysis, { baseline }), choices),
    maxTokens: 100,
  });
  return selectedFacts(generated, choices);
}
