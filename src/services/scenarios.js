import { comparePoints, sum } from './points.js';
import { RULES, validGw, fixturesComplete, decimal as num } from './season.js';
// «Hva hvis»-planleggeren og scenariene på /overganger: datagrunnlaget
// klienten trenger for å planlegge et bytte (T6), regelvalidering (T7),
// FT-regnskap og persistens (T8) og evaluering (T9). Rene funksjoner der
// det er mulig; all henting skjer i rutene via fplClient.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import config from '../config.js';
import { sellingPrice } from './pricing.js';
import { availability, byId, fixtureGrid, teamFdrMap } from './analysis.js';

// Gamle planleggerobjekter hadde bare grafikkoden. Nye kilder bruker alltid klubb-ID.
const clubId = player => Object.hasOwn(player, 'lagId') ? player.lagId : player.lagKode;

/**
 * Payloaden til GET /api/planlegger.json: min tropp med salgspriser og
 * bank, pluss alle spillere med tallene sammenligningen trenger. Bygges
 * utelukkende fra data som allerede er hentet — ingen egne kall. Alle
 * felter er tall/tekst eller null, aldri undefined (klienten stoler på det).
 */
export function buildPlannerData({ bootstrap, fixtures = [], picks, purchases, fromGw, stale = false }) {
  const elementsById = byId(bootstrap.elements);
  const teamsById = byId(bootstrap.teams ?? []);
  const scheduleComplete = Boolean(fromGw && !stale && fixturesComplete(bootstrap, fixtures));
  const fdr = teamFdrMap(scheduleComplete ? fixtures : [], fromGw, 3);
  // Del programmet per klubb. Manglende oppføringer er bare blanke i en komplett runde.
  const grid = fixtureGrid(bootstrap.teams ?? [], fixtures ?? [], fromGw, RULES.rounds);
  const events = (bootstrap.events ?? []).filter(e => fromGw && e.id >= fromGw);
  const matchCounts = Object.fromEntries([...grid].map(([id, rounds]) => [id,
    Object.fromEntries(events.map(({ id: gw }) => [gw, rounds.get(gw)?.length ?? (scheduleComplete ? 0 : null)])),
  ]));

  const squad = (picks?.picks ?? [])
    .map((p) => p?.element)
    .filter((id) => Number.isInteger(id))
    .map((id) => {
      const e = elementsById.get(id);
      const t = e ? teamsById.get(e.team) : null;
      const purchase = purchases?.get(id);
      const known = e && purchase && !purchase.ukjent && Number.isInteger(e.now_cost);
      return {
        id,
        navn: e?.web_name ?? `Ukjent (${id})`,
        lag: t?.short_name ?? null,
        lagKode: t?.code ?? null,
        lagId: t?.id ?? null,
        pos: e?.element_type ?? null,
        sellPrice: known ? sellingPrice(purchase.buyCost, e.now_cost) : null,
        buyCost: known ? purchase.buyCost : null,
      };
    });

  const players = (bootstrap.elements ?? []).map((e) => {
    const t = teamsById.get(e.team);
    const state = availability(e);
    return {
      id: e.id,
      navn: e.web_name ?? `Ukjent (${e.id})`,
      lag: t?.short_name ?? null,
      lagKode: t?.code ?? null,
      lagId: t?.id ?? null,
      pos: e.element_type ?? null,
      pris: Number.isInteger(e.now_cost) && e.now_cost > 0 ? e.now_cost : null,
      form: num(e.form),
      epNext: scheduleComplete && matchCounts[e.team]?.[fromGw] > 0 ? num(e.ep_next) : null,
      eid: num(e.selected_by_percent),
      status: e.status ?? null,
      statusTekst: state.detail,
      sjanse: state.chance,
      fdr3: fdr.get(e.team) ?? null,
    };
  });

  return {
    event: fromGw,
    matchCounts, scheduleComplete,
    bank: Number.isInteger(picks?.entry_history?.bank) ? picks.entry_history.bank : null,
    maxPerClub: RULES.clubLimit,
    squad,
    players,
  };
}

/**
 * Regelsjekken for et scenario — serveren er fasit, klientens sjekk er bare
 * UX. `planner` er payloaden fra buildPlannerData. Budsjettet bruker
 * salgspris + bank (aldri nåpris); mangler en salgspris, hoppes
 * budsjettsjekken over i stedet for å gjette. Returnerer alle brudd, ikke
 * bare det første.
 */
export function validateScenario(input, planner) {
  const errors = [];
  const push = (code, message) => errors.push({ code, message });

  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (name.length < 1 || name.length > 60) {
    push('navn', 'Scenarioet trenger et navn på 1–60 tegn.');
  }
  if (!Number.isInteger(input?.event) || !validGw(input.event) || (planner?.event && input.event < planner.event)) {
    push('runde', 'Velg runde ' + (planner?.event ?? 1) + ' til ' + RULES.rounds + '.');
  }
  const moves = Array.isArray(input?.moves) ? input.moves : [];
  if (moves.length < 1) {
    push('bytter', 'Scenarioet må inneholde minst ett bytte.');
  }

  const squadById = new Map((planner?.squad ?? []).map((s) => [s.id, s]));
  const playersById = new Map((planner?.players ?? []).map((p) => [p.id, p]));
  const maxPerClub = planner?.maxPerClub ?? RULES.clubLimit;

  // Klubbtelling: start med troppen, trekk ut-spillerne, legg til inn-spillerne.
  const clubCount = new Map();
  const countPlayer = (player, delta) => {
    const club = clubId(player);
    if (club != null) clubCount.set(club, (clubCount.get(club) ?? 0) + delta);
  };
  for (const s of squadById.values()) countPlayer(s, 1);

  const outsSeen = new Set();
  const insSeen = new Set();
  let sellSum = 0;
  let buySum = 0;
  let priceUnknown = false;

  for (const m of moves) {
    const out = squadById.get(m?.out);
    const inn = playersById.get(m?.in);
    if (!out) {
      push('ikke-i-troppen', 'Spilleren du vil selge står ikke i troppen din.');
    }
    if (!inn) {
      push('ukjent-spiller', 'Spilleren du vil kjøpe finnes ikke.');
    }
    if (inn && squadById.has(m.in)) {
      push('alt-i-troppen', `${inn.navn} står allerede i troppen din.`);
    }
    if (out && inn && (out.pos == null || inn.pos == null || out.pos !== inn.pos) && !squadById.has(m.in)) {
      push('posisjon', 'Inn- og ut-spilleren må spille samme posisjon.');
    }
    if (out) {
      if (outsSeen.has(out.id)) push('duplikat', `${out.navn} selges to ganger i samme scenario.`);
      outsSeen.add(out.id);
      if (out.sellPrice == null) priceUnknown = true;
      else sellSum += out.sellPrice;
      countPlayer(out, -1);
    }
    if (inn && !squadById.has(m.in)) {
      if (insSeen.has(inn.id)) push('duplikat', `${inn.navn} kjøpes to ganger i samme scenario.`);
      insSeen.add(inn.id);
      if (inn.pris == null) priceUnknown = true;
      else buySum += inn.pris;
      countPlayer(inn, 1);
    }
  }

  if (!priceUnknown && planner?.bank != null && moves.length > 0 && sellSum + planner.bank < buySum) {
    push('budsjett', 'Byttene koster mer enn salgsprisene og banken dekker.');
  }
  for (const [, count] of clubCount) {
    if (count > maxPerClub) {
      push('klubbtak', `Maks ${maxPerClub} spillere fra samme klubb.`);
      break;
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Rekonstruerer gratisbytte-beholdningen fra entry-history: 1 nytt FT per
 * runde, bank opptil 5, wildcard/free hit bruker ingen. Selvvalideres mot
 * event_transfers_cost for HVER runde — stemmer ikke modellen med hva FPL
 * faktisk trakk, settes valid false og kalleren faller tilbake på rå
 * poeng. `next` er beholdningen inn i første runde etter historikken.
 */
export function buildFtLedger({ history, chips = history?.chips }) {
  const rows = [...(history?.current ?? [])].sort((a,b) => a?.event - b?.event);
  const used = new Map((chips ?? []).map(c => [c.event, c.name]));
  const byGw = new Map();
  const integer = n => Number.isInteger(n) && n >= 0;
  let valid = rows.length > 0 && Array.isArray(chips) && used.size === chips.length &&
    chips.every(c => validGw(c.event) && ['wildcard','freehit','3xc','bboost'].includes(c.name));
  let ft = 1;
  for (const [i,row] of rows.entries()) {
    const gw = row?.event;
    if (!validGw(gw) || gw !== i + 1) valid = false;
    const free = ['wildcard','freehit'].includes(used.get(gw));
    const moves = integer(row?.event_transfers) ? row.event_transfers : null;
    const paid = integer(row?.event_transfers_cost) ? row.event_transfers_cost : null;
    const before = valid && gw > 1 ? ft : null;
    const expected = gw === 1 || free ? 0 : Math.max(0, moves - ft) * RULES.hitCost;
    if (moves == null || paid !== expected) valid = false;
    if (byGw.has(gw)) byGw.set(gw, { ftBefore: null, used: null, paid: null });
    else if (validGw(gw)) byGw.set(gw, { ftBefore: valid ? before : null, used: moves, paid });
    if (valid && gw > 1 && !free) ft = Math.min(RULES.freeLimit, Math.max(ft - moves, 0) + 1);
  }
  return { byGw, valid, next: valid ? ft : null };
}

// --- Persistens: scenariene overlever redeploy i DATA_DIR/scenarios.json
// (samme volum og mønster som brief-markøren i notify.js). Mangler fila
// eller er den korrupt, starter vi med tom liste og overskriver først ved
// neste lagring. Uskrivbar disk gir 503 fra API-et — aldri krasj.

const MAX_SCENARIOS = 20;
const stateFile = () => path.join(config.dataDir, 'scenarios.json');

let scenarioList = null; // lastes lazy; null = ikke lest ennå
let hooks = { load: null, save: null };

/** Test-hook: bytt ut disk-lesing/-skriving. */
export function _setHooks(next) {
  hooks = { ...hooks, ...next };
  scenarioList = null;
}

/** Test-hook: tilbake til disk og tom minne-tilstand. */
export function _reset() {
  hooks = { load: null, save: null };
  scenarioList = null;
}

/** Ren parser for filinnholdet — ukjent versjon/korrupt JSON gir tom liste. */
export function parseScenarioFile(text) {
  try {
    const raw = JSON.parse(text);
    if (raw?.version !== 1 || !Array.isArray(raw.scenarios)) {
      console.warn('scenarios.json har ukjent format — starter med tom liste');
      return [];
    }
    return raw.scenarios;
  } catch {
    console.warn('scenarios.json kunne ikke tolkes — starter med tom liste');
    return [];
  }
}

function loadFromDisk() {
  try {
    return parseScenarioFile(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return []; // finnes ikke ennå — normalt før første lagring
  }
}

function saveToDisk(list) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(stateFile(), JSON.stringify({ version: 1, scenarios: list }));
}

function ensureLoaded() {
  if (scenarioList === null) scenarioList = (hooks.load ?? loadFromDisk)();
  return scenarioList;
}

export function listScenarios() {
  return [...ensureLoaded()];
}

/**
 * Validerer mot planner-datagrunnlaget (serveren er fasit), fryser prisene
 * i et snapshot og lagrer. Returnerer {ok, status, scenario|errors}.
 */
export function addScenario(input, planner) {
  const list = ensureLoaded();
  const owner = planner?.teamId ?? null;
  const season = planner?.season ?? null;
  const sameScope = s => (s.season ?? null) === season && (s.teamId ?? null) === owner;
  if (input.requestId) {
    const prior = list.find(s => sameScope(s) && s.requestId === input.requestId);
    if (prior) {
      if (prior.name === input.name.trim() && prior.event === input.event &&
        JSON.stringify(prior.moves) === JSON.stringify(input.moves)) return { ok: true, status: 200, scenario: prior };
      return { ok: false, status: 409, errors: [{ code: 'konflikt', message: 'Lagringsnøkkelen tilhører et annet valg.' }] };
    }
  }
  const validation = validateScenario(input, planner);
  if (!validation.ok) return { ok: false, status: 400, errors: validation.errors };
  if (list.filter(sameScope).length >= MAX_SCENARIOS) {
    return {
      ok: false,
      status: 400,
      errors: [{ code: 'tak', message: `Maks ${MAX_SCENARIOS} scenarier — slett et først.` }],
    };
  }

  const playersById = new Map(planner.players.map((p) => [p.id, p]));
  const squadById = new Map(planner.squad.map((s) => [s.id, s]));
  const prices = {};
  for (const m of input.moves) {
    prices[m.out] = squadById.get(m.out)?.sellPrice ?? null;
    prices[m.in] = playersById.get(m.in)?.pris ?? null;
  }
  const future = input.event !== planner.event;
  const balance = planner.freeTransfers;
  const cost = future || balance == null ? null : Math.max(0, input.moves.length - balance) * RULES.hitCost;
  const known = planner.bank != null && Object.values(prices).every(Number.isInteger);
  const bankAfter = known ? input.moves.reduce((v,m) => v + prices[m.out] - prices[m.in], planner.bank) : null;
  const teamsKnown = planner.squad.every(p => clubId(p) != null) && input.moves.every(m => clubId(playersById.get(m.in)) != null);
  const scenario = {
    season, teamId: owner, requestId: input.requestId ?? null,
    feasibility: known && !planner.warning && !future && teamsKnown ? 'valid' : 'unknown',
    id: crypto.randomUUID(),
    name: input.name.trim(),
    event: input.event,
    createdAt: new Date().toISOString(),
    moves: input.moves.map((m) => ({ out: m.out, in: m.in })),
    snapshot: { bank: planner.bank, prices, bankAfter, cost, startBalance: balance ?? null,
      confirmed: future ? [] : planner.confirmed ?? [],
      fromGw: planner.event ?? null, sourceGw: planner.basis?.sourceGw ?? null, deadline: planner.deadline ?? null },
  };

  const next = [...list, scenario];
  try {
    (hooks.save ?? saveToDisk)(next);
  } catch (err) {
    console.error('Klarte ikke å lagre scenariene:', err.message);
    return {
      ok: false,
      status: 503,
      errors: [{ code: 'lagring', message: 'Kunne ikke lagre scenarioet — prøv igjen senere.' }],
    };
  }
  scenarioList = next;
  return { ok: true, status: 201, scenario };
}

export function removeScenario(id, scope = null) {
  const list = ensureLoaded();
  const next = list.filter(s => s.id !== id || (scope && (s.season !== scope.season || s.teamId !== scope.teamId)));
  if (next.length === list.length) return { ok: false, status: 404 };
  try {
    (hooks.save ?? saveToDisk)(next);
  } catch (err) {
    console.error('Klarte ikke å lagre scenariene:', err.message);
    return { ok: false, status: 503 };
  }
  scenarioList = next;
  return { ok: true, status: 204 };
}

/** Plan og faktiske bytter må sammenlignes i samme tidsvindu. */
export function evaluateScenario({ scenario, analysisRows, ftLedger, liveByGw, maxGw, elementsById, teamsById }) {
  const ref = (id) => {
    const e = elementsById?.get(id);
    const t = e ? teamsById?.get(e.team) : null;
    return {
      id,
      name: e?.web_name ?? `Ukjent (${id})`,
      teamShort: t?.short_name ?? null,
      teamCode: t?.code ?? null,
    };
  };

  const event = scenario.event;
  const pending = event > maxGw;
  const moves = scenario.moves ?? [];

  // Historisk sammenligning avsluttes ved første opphør av et faktisk
  // bytte. Ved senere planer trekkes ingenting fra en antatt mellomrunde.
  const rows = (analysisRows ?? []).filter(r => r.event === event);
  // Samme utgangspunkt på begge sider. Allerede utførte bytter inngår
  // i troppen da planen ble lagret og er derfor ikke nye valg.
  const remaining = [...rows];
  const confirmed = scenario.snapshot?.confirmed ?? [];
  let matched = true;
  for (const move of confirmed) {
    const i = remaining.findIndex(r => r.inn.id === move.in && (r.via ?? r.ut).id === move.out);
    if (i === -1) matched = false;
    else remaining.splice(i, 1);
  }
  const to = Math.min(maxGw, ...remaining.map(r => r.window?.to ?? maxGw));
  const before = ftLedger?.byGw.get(event);
  const available = ftLedger?.valid ? (before?.ftBefore ?? (event === ftLedger.byGw.size + 1 ? ftLedger.next : null)) : null;
  const planCost = scenario.snapshot && Object.hasOwn(scenario.snapshot, 'cost') ? scenario.snapshot.cost
    : available == null ? null : Math.max(0, moves.length - available) * RULES.hitCost;
  const perMove = moves.map(m => {
    const calc = comparePoints(m.in, m.out, event, to, liveByGw);
    return { out: ref(m.out), in: ref(m.in), diff: pending ? null : calc.diff, coverage: calc.coverage };
  });
  const windowDiff = (pairs, end) => sum(pairs.map(pair =>
    comparePoints(pair.in, pair.out, event, end, liveByGw).diff));
  const milestone = end => ({ gws: end - event + 1, complete: end === event + 4 || to < maxGw });
  const end5 = Math.min(event + 4, to);
  const validActual = matched && analysisRows != null && !pending && !rows.some(r => r.incomplete)
    && (rows.length > 0 || before?.used === 0) && !(rows.length < before?.used);
  const actualPairs = remaining.map(r => ({ in: r.inn?.id, out: (r.via ?? r.ut)?.id }));
  // Trekk som allerede var utløst da planen ble lagret, er felles.
  const waived = rows.some(r => r.chip === 'wildcard' || r.chip === 'freehit');
  const priorCost = !confirmed.length || waived || before?.paid === 0 ? 0
    : !ftLedger?.valid || before?.ftBefore == null ? null : Math.max(0, confirmed.length - before.ftBefore) * RULES.hitCost;
  const actualCost = !matched || priorCost == null || before?.paid == null || before.paid < priorCost
    ? null : before.paid - priorCost;
  const actualDiff = end => validActual ? windowDiff(actualPairs, end) : null;
  return {
    pending, ftEstimert: planCost != null, window: pending ? null : { from: event, to },
    plan: {
      diff: pending ? null : sum(perMove.map(m => m.diff)), cost: planCost,
      after5: pending ? null : { diff: windowDiff(moves, end5), ...milestone(end5) },
    },
    actual: {
      diff: actualDiff(to), cost: actualCost, bookedCost: before?.paid ?? null,
      after5: !validActual || !rows.length ? null : { diff: actualDiff(end5), ...milestone(end5) },
    },
    perMove,
  };
}
