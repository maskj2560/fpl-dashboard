// ENESTE modul med nettverkskall mot FPL-API-et. Alt går via cache.js.
import { AsyncLocalStorage } from 'node:async_hooks';
import { getOrFetch, ageOf, peek, dropPrefix } from './cache.js';
import { roundContext, seasonOf, validGw } from './season.js';

const context = new AsyncLocalStorage();
const labels = {
  bootstrap: 'Runder og spillere', fixtures: 'Kamper', live: 'Spillerpoeng',
  entry: 'Lag', history: 'Historikk', picks: 'Oppstilling', transfers: 'Bytter',
  league: 'Ligatabell', element: 'Spillerkort', dreamteam: 'Rundens XI',
};
const revisions = new WeakMap();
const revisionOf = value => context.getStore()?.revisions.get(value) ?? revisions.get(value);
let currentBootstrap = null;
const observed = () => context.getStore()?.bootstrap ?? currentBootstrap;
export const currentSeason = () => seasonOf(observed());
const anonymous = new WeakMap();
let nextId = 0;
function seasonKey() {
  const season = currentSeason();
  const source = observed();
  if (season || !source) return season ?? 'ukjent';
  if (!anonymous.has(source)) anonymous.set(source, 'ukjent-' + ++nextId);
  return anonymous.get(source);
}
const scopedKey = (key) => key === 'bootstrap' ? key : seasonKey() + ':' + key;
export function cachedPicks(id, gw) {
  const info = { family: 'picks', label: labels.picks, gw };
  const value = peek(scopedKey('picks:' + id + ':' + gw), meta => Object.assign(info, meta));
  if (value) {
    info.count = value.picks.length;
    context.getStore()?.sources.push(info);
  }
  return value;
}
export const isStale = (value) => revisionOf(value)?.stale === true;
export const sourceTime = (value) => revisionOf(value)?.fetchedIso ?? null;

function sourceState(fresh) {
  return { fresh, sources: [], revisions: new WeakMap(), memo: new Map(), roundContext: null };
}

// Ny kontekst når jobben faktisk utføres, også om timeren ble satt timer før.
export const withFreshSources = run => context.run(sourceState(true), run);

export function requestSources(req, res, next) {
  const state = sourceState(false);
  res.locals.sources = state.sources;
  Object.defineProperty(res.locals, 'roundContext', { enumerable: true, get: () => state.roundContext });
  context.run(state, next);
}

export const dataContext = () => {
  const state = context.getStore();
  return { sources: state?.sources ?? [], roundContext: state?.roundContext ?? null };
};

const rows = (v) => Array.isArray(v) && v.every(x => x && typeof x === 'object' && !Array.isArray(x));
const uniqueIds = (v, key = 'id') => rows(v) && v.every(x => Number.isSafeInteger(x[key]) && x[key] > 0)
  && new Set(v.map(x => x[key])).size === v.length;

function valid(family, data, gw, id) {
  switch (family) {
    case 'bootstrap': return uniqueIds(data?.events) && uniqueIds(data?.elements) && uniqueIds(data?.teams)
      && data.events.length > 0 && data.elements.length > 0 && data.teams.length > 0
      && data.events.every(e => validGw(e.id)) && data.elements.every(e => (e.scout_risks == null || rows(e.scout_risks))
        && (e.news == null || typeof e.news === 'string'));
    case 'fixtures': return uniqueIds(data) && data.every(f => Number.isInteger(f.team_h)
      && Number.isInteger(f.team_a) && f.team_h !== f.team_a && (gw ? f.event === gw : f.event == null || validGw(f.event))
      && (f.stats == null || (rows(f.stats) && f.stats.every(s => rows(s.a ?? []) && rows(s.h ?? [])))));
    case 'live': return uniqueIds(data?.elements) && data.elements.every(e => e.stats && typeof e.stats === 'object'
      && (e.explain == null || (rows(e.explain) && e.explain.every(x => rows(x.stats ?? [])))));
    case 'picks': return data?.picks?.length > 0 && uniqueIds(data?.picks, 'element') && uniqueIds(data.picks, 'position')
      && (data.entry_history?.event == null || data.entry_history.event === gw);
    case 'entry': return data?.id == null ? typeof data?.name === 'string' || rows(data?.leagues?.classic) : data.id === id;
    case 'history': return rows(data?.current) && (data.chips == null || rows(data.chips));
    case 'transfers': return rows(data) && data.every(t => validGw(t.event) && (t.entry == null || t.entry === id)
      && Number.isInteger(t.element_in) && t.element_in > 0 && Number.isInteger(t.element_out) && t.element_out > 0);
    case 'league': return rows(data?.standings?.results) && typeof data?.league?.name === 'string'
      && (data.league.id == null || data.league.id === id);
    case 'element': return rows(data?.fixtures) && rows(data?.history);
    case 'dreamteam': return rows(data?.team);
    default: return false;
  }
}

function sourced(key, fetcher, options) {
  const state = context.getStore();
  // Lås én bootstrap-verdi per visning før sesongavhengige nøkler opprettes.
  if (state && key !== 'bootstrap' && !state.bootstrap) {
    return getBootstrap().then(() => sourced(key, fetcher, options));
  }
  const scoped = scopedKey(key);
  if (state?.memo.has(scoped)) return state.memo.get(scoped);
  const [family, second, third] = key.split(':');
  const gw = family === 'picks' ? Number(third) : ['fixtures', 'live', 'dreamteam'].includes(family) ? Number(second) || null : null;
  const info = { family, label: labels[family], gw, count: null, fetchedIso: null, ageSec: null, stale: false, error: null };
  state?.sources.push(info);
  const pending = getOrFetch(scoped, async () => {
    try {
      const data = await fetcher();
      if (!valid(family, data, gw, Number(second))) {
        throw Object.assign(new FplError('Ugyldig FPL-svar for ' + family, 502, { retryable: false }), { category: 'format' });
      }
      updatingSince.delete(scoped);
      if (family === 'bootstrap') {
        if (currentBootstrap && !seasonOf(currentBootstrap)) dropPrefix('ukjent-');
        currentBootstrap = data;
      }
      return data;
    } catch (err) {
      if (err.status === 503) updatingSince.set(scoped, now());
      throw err;
    }
  }, { ...options, fresh: state?.fresh, observe: meta => Object.assign(info, meta) }).then(data => {
    revisions.set(data, info);
    state?.revisions.set(data, info);
    info.count = (Array.isArray(data) ? data : data.picks ?? data.elements ?? data.current
      ?? data.standings?.results ?? data.history ?? data.team)?.length ?? 1;
    if (state) {
      if (family === 'bootstrap') state.bootstrap = data;
      if (family === 'fixtures') state.fixtures = data;
      if (family === 'bootstrap' || family === 'fixtures') {
        state.roundContext = roundContext(state.bootstrap, state.fixtures, now());
        if (gw || isStale(state.fixtures)) state.roundContext.fixturesComplete = false;
      }
    }
    return data;
  }, err => {
    info.error = String(err?.category ?? err?.status ?? 'nettverk');
    throw err;
  });
  state?.memo.set(scoped, pending);
  return pending;
}


const BASE = 'https://fantasy.premierleague.com/api/';
// FPL-API-et kan avvise kall uten nettleser-lignende User-Agent.
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MIN = 60_000;
const TIMEOUT_MS = 10_000;
const RETRY_DELAYS = [500, 1500];

// Settes ved 503 «The game is being updated» — views viser da et banner.
// Stale data serveres videre fra cachen (SWR), så siden krasjer ikke.
// Tidsstemplet: banneret slukkes automatisk UPDATING_TTL_MS etter siste 503
// selv om ingen kall lykkes. Kun samme nøkkel kan friskmelde kilden.
const UPDATING_TTL_MS = 5 * 60_000;
const updatingSince = new Map();
let now = () => Date.now();

export function isGameUpdating() {
  for (const [key, since] of updatingSince) {
    if (now() - since >= UPDATING_TTL_MS) updatingSince.delete(key);
    else if (key === 'bootstrap' || key.startsWith(seasonKey() + ':')) return true;
  }
  return false;
}

/** Overstyrer klokken (for tester). null = tilbake til Date.now. */
export function _setNow(fn) {
  now = fn ?? (() => Date.now());
}

// Alderstak (v1.4.0): eldre stale-data enn dette vises fortsatt, men med
// banner — «usynlig gammelt» finnes ikke lenger. Live foreldes raskere.
const STALE_BANNER_MS = 60 * 60_000;
const STALE_BANNER_LIVE_MS = 10 * 60_000;

// `finished: true` (v1.12.1): en ferdig runde ligger i 6 t-lageret og
// revalideres ikke — poengene er immutable, så alderen sier ingenting om
// kontakten med FPL og skal aldri utløse banneret. Fra v1.12.2 har lageret
// egen nøkkel (`live:N:hist`), og det er den som måles med flagget.
export function staleInfo(gw = null, { finished = false } = {}) {
  const key = gw == null ? 'bootstrap' : finished ? `live:${gw}:hist` : `live:${gw}`;
  const cap = gw == null ? STALE_BANNER_MS : STALE_BANNER_LIVE_MS;
  const used = context.getStore()?.sources.find(s => gw == null ? s.family === 'bootstrap' : s.family === 'live' && s.gw === gw);
  if (used) return used.ageSec == null ? null : {
    ageSec: used.ageSec, tooOld: !finished && used.ageSec * 1000 > cap, fetchedIso: used.fetchedIso,
  };
  const age = ageOf(scopedKey(key));
  if (age == null) return null;
  return {
    ageSec: Math.round(age / 1000),
    tooOld: finished ? false : age > cap,
    fetchedIso: new Date(now() - age).toISOString(),
  };
}

export class FplError extends Error {
  constructor(message, status, { retryable = true } = {}) {
    super(message);
    this.name = 'FplError';
    this.status = status;
    this.retryable = retryable;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fplFetch(path) {
  let lastError;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    if (attempt > 0) await sleep(RETRY_DELAYS[attempt - 1]);
    try {
      const res = await fetch(BASE + path, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      if (res.status === 503) {
        // «The game is being updated» — løser seg ikke på sekunder, ikke retry.
        throw new FplError('FPL-API-et oppdateres (503)', 503, { retryable: false });
      }
      if (res.status === 404) {
        throw new FplError('Ikke funnet hos FPL', 404, { retryable: false });
      }
      if (!res.ok) {
        throw new FplError(`FPL-API-et svarte ${res.status} for ${path.split('/')[0]}`, res.status);
      }

      try {
        return await res.json();
      } catch {
        throw Object.assign(new FplError('Uleselig FPL-svar', 502, { retryable: false }), { category: 'format' });
      }
    } catch (err) {
      if (err instanceof FplError && !err.retryable) throw err;
      lastError = err;
    }
  }
  throw lastError;
}

export function getBootstrap() {
  return sourced('bootstrap', () => fplFetch('bootstrap-static/'), { ttl: 15 * MIN });
}

/**
 * Kampene. Uten `gw`: hele sesongen (endrer seg sjelden, 15 min).
 * Med `gw`: rundens kamper, som live-siden leser stillinger, kampklokke og
 * «pågår nå» fra — de må være ferske i kampvinduer, derfor 1 min som live-data.
 * Kallet skjer bare mens /live er åpen, og SWR + dedup demper trykket.
 */
export function getFixtures(gw) {
  const path = gw ? `fixtures/?event=${gw}` : 'fixtures/';
  return sourced(`fixtures:${gw ?? 'alle'}`, () => fplFetch(path), {
    ttl: gw ? 1 * MIN : 15 * MIN,
  });
}

export function getElementSummary(playerId) {
  return sourced(`element:${playerId}`, () => fplFetch(`element-summary/${playerId}/`), {
    ttl: 30 * MIN,
  });
}

/**
 * Alderen på spillerens cachede element-summary, i sekunder (null = ikke hentet).
 * Nøkkelnavnet eies av denne modulen — kallstedene skal aldri kjenne det,
 * samme mønster som staleInfo().
 */
export function elementSummaryAgeSec(playerId) {
  const used = context.getStore()?.sources.find(s => s.family === 'element');
  if (used) return used.ageSec;
  const age = ageOf(scopedKey(`element:${playerId}`));
  return age == null ? null : Math.round(age / 1000);
}

export function getEntry(teamId) {
  return sourced(`entry:${teamId}`, () => fplFetch(`entry/${teamId}/`), { ttl: 5 * MIN });
}

export function getEntryHistory(teamId) {
  return sourced(`history:${teamId}`, () => fplFetch(`entry/${teamId}/history/`), {
    ttl: 5 * MIN,
  });
}

/**
 * Samme endepunkt som getEntryHistory(), men EGEN nøkkel (`…:hist`, v1.12.2)
 * og 6 t TTL. Egen nøkkel betyr at TTL-en aldri smitter over på den ferske
 * varianten (før delte de nøkkel, og «første skriver satte TTL-en»). Regelen
 * står likevel: denne er for ANDRE manageres historikk (ligagrafen på
 * /liga); egen FPL_TEAM_ID (rank-grafen på /lag) må være fersk og hentes
 * alltid via getEntryHistory.
 */
export function getEntryHistoryHistoric(teamId) {
  return sourced(`history:${teamId}:hist`, () => fplFetch(`entry/${teamId}/history/`), {
    ttl: 360 * MIN,
  });
}

export function getEntryTransfers(teamId) {
  return sourced(`transfers:${teamId}`, () => fplFetch(`entry/${teamId}/transfers/`), {
    ttl: 5 * MIN,
  });
}

export function getPicks(teamId, gw) {
  return sourced(`picks:${teamId}:${gw}`, () => fplFetch(`entry/${teamId}/event/${gw}/picks/`), {
    ttl: 5 * MIN,
  });
}

/**
 * Lagoppstillingen i en FERDIG runde. Samme endepunkt som getPicks(), men
 * EGEN nøkkel (`…:hist`, v1.12.2) og 6 t TTL: oppstillingen i en
 * ferdigspilt runde endres aldri. Egen nøkkel betyr at TTL-en aldri smitter
 * over på getPicks. Kalles kun for runder bootstrap melder `finished` —
 * en pågående runde herfra ville vært timegammel.
 */
export function getPicksHistoric(teamId, gw) {
  return sourced(`picks:${teamId}:${gw}:hist`, () => fplFetch(`entry/${teamId}/event/${gw}/picks/`), {
    ttl: 360 * MIN,
  });
}

export function getLive(gw) {
  return sourced(`live:${gw}`, () => fplFetch(`event/${gw}/live/`), { ttl: 1 * MIN });
}

/**
 * Live-poeng for en FERDIG runde. Samme endepunkt som getLive(), men EGEN
 * nøkkel (`live:N:hist`, v1.12.2) og 6 t TTL: poengene i en ferdigspilt
 * runde er i praksis immutable. Før v1.12.2 delte de nøkkel, og «første
 * skriver satte TTL-en»: hadde /innsikt skrevet `live:N` med 6 t, fikk
 * getLive verdien tilbake som «fersk» uten revalidering, og 10-min-taket
 * ga stale-banner i timevis (QA-funn 6). Nå kan TTL-en ikke smitte. Pris:
 * en ferdig runde kan hentes én gang ekstra per 6 t når både live-siden og
 * /innsikt ber om den — akseptert. Kalles kun for runder bootstrap melder
 * `finished`; live-siden måler den med staleInfo(gw, { finished: true }).
 */
export function getLiveHistoric(gw) {
  return sourced(`live:${gw}:hist`, () => fplFetch(`event/${gw}/live/`), { ttl: 360 * MIN });
}

/**
 * Rundens drømmelag (`dream-team/{gw}/`): `{top_player, team[11]}`. Egen
 * cache-nøkkel — endepunktet deles ikke med noe annet. 6 t TTL, samme
 * begrunnelse som getLiveHistoric: kalles KUN for ferdige runder, der
 * utvalget ikke lenger endrer seg.
 */
export function getDreamTeam(gw) {
  return sourced(`dreamteam:${gw}`, () => fplFetch(`dream-team/${gw}/`), { ttl: 360 * MIN });
}

export function getLeagueStandings(leagueId, page = 1) {
  return sourced(
    `league:${leagueId}:${page}`,
    () => fplFetch(`leagues-classic/${leagueId}/standings/?page_standings=${page}`),
    { ttl: 5 * MIN },
  );
}
