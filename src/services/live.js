// Live-visningen: mine spillere, stillinger og miniligaer for aktiv runde.
import config from '../config.js';
import {
  dataContext,
  getBootstrap,
  getEntryHistory,
  getFixtures,
  getLive,
  getLiveHistoric,
  getPicks,
  getLeagueStandings,
} from './fplClient.js';
import {
  byId,
  currentEvent,
  estimateBonus,
  hasConfirmedBonus,
  publishedBonus,
  resolvePicks,
} from './analysis.js';
import { resolveLeagueIds } from './leagues.js';
import { checked, roundContext, squadSize, completePicks, timestamp } from './season.js';

function emptyLive(context, sources) {
  return {
    anyLive: false,
    finished: false,
    checked: false,
    gameweek: null,
    nextKickoff: null,
    totalLive: null,
    totalReported: null,
    bookedNet: null,
    bookedPoints: null,
    transferCost: null,
    coverage: { observed: 0, expected: null },
    myPlayers: [],
    matches: [],
    leagues: [],
    leagueErrors: 0,
    roundContext: context,
    sources,
  };
}

/**
 * Er kampen ferdigspilt? FPL setter `finished_provisional` ved fløyta, men
 * `finished` først ved rundeprosesseringen — som regel neste morgen. Leser vi
 * bare `finished`, står live-statusen på og klienten poller hele natten.
 */
const matchDone = (f) => f.finished || f.finished_provisional;
const matchGroup = f => matchDone(f) ? 2 : f.started ? 0 : 1;
function kickoff(f) {
  const at = timestamp(f.kickoff_time);
  return Number.isFinite(at) ? at : Infinity;
}
// Behold rekkefølgen når mål og bonus endres underveis i kampene.
function matchOrder(a, b) {
  return matchGroup(a) - matchGroup(b) || kickoff(a) - kickoff(b) || a.id - b.id;
}

const RACE_SIZE = 5;

/**
 * Bonuskampen (v1.11.0): topp fem på BPS i én kamp, med bonusen de ligger
 * an til. Bonus = FPLs publiserte tall når FPL har
 * publisert, ellers estimatet (likhet arves: 3,3,1 / 3,2,2 / 3,2,1,1).
 * Tom før avspark og uten bps-statistikk. Rent.
 */
export function topBps(fixture, elementsById, teamsById, myIds = new Set()) {
  if (!fixture?.started) return { rows: [], source: null };
  const bpsStat = fixture.stats?.find((s) => s.identifier === 'bps');
  const all = [...(bpsStat?.h ?? []), ...(bpsStat?.a ?? [])].filter((e) => e.value > 0);
  if (all.length === 0) return { rows: [], source: null };

  const published = hasConfirmedBonus(fixture);
  const bonus = published ? publishedBonus(fixture) : estimateBonus(fixture);
  const rows = all
    .map((e) => {
      const el = elementsById.get(e.element);
      return {
        id: e.element,
        name: el?.web_name ?? '?',
        teamShort: teamsById.get(el?.team)?.short_name ?? '?',
        bps: e.value,
        bonus: bonus.get(e.element) ?? 0,
        mine: myIds.has(e.element),
      };
    })
    .sort((a, b) => b.bps - a.bps || a.name.localeCompare(b.name, 'nb'))
    .slice(0, RACE_SIZE);
  return { rows, source: published ? 'fpl' : 'estimat' };
}

/**
 * FPLs egne identifikatorer i `live.elements[].explain[].stats[]`, på norsk.
 * Ukjent identifikator vises som seg selv — FPL legger til nye statistikker
 * midt i sesongen (`defensive_contribution` kom i 2025/26).
 */
export const EXPLAIN_LABELS = Object.freeze({
  minutes: 'Minutter',
  goals_scored: 'Mål',
  assists: 'Assist',
  clean_sheets: 'Nullere',
  goals_conceded: 'Baklengs',
  yellow_cards: 'Gult kort',
  red_cards: 'Rødt kort',
  saves: 'Redninger',
  bonus: 'Bonus',
  defensive_contribution: 'Forsvarsbidrag',
  own_goals: 'Selvmål',
  penalties_missed: 'Straffebom',
  penalties_saved: 'Straffe reddet',
});

/**
 * Poengoppdelingen for én spiller, flatet over rundens kamper (dobbeltrunde
 * gir to sett). Innslag uten både poeng og verdi utelates — FPL sender med
 * nullrader. `points_modification` er alltid 0 og droppes.
 */
function explainRows(explain, matchNames) {
  const rows = [];
  for (const fixture of explain ?? []) {
    for (const s of fixture?.stats ?? []) {
      const points = s.points ?? 0;
      const value = s.value ?? 0;
      if (points === 0 && value === 0) continue;
      rows.push({
        label: EXPLAIN_LABELS[s.identifier] ?? s.identifier,
        points, value, fixture: fixture.fixture ?? null,
        match: matchNames.get(fixture.fixture) ?? null,
      });
    }
  }
  return rows;
}

const numberOrNull = (n) => Number.isFinite(n) ? n : null;

// Avstem råpoengene mot akkurat de hendelsene som vises. Et avvik kan
// skyldes ulike oppdateringstidspunkt. Ikke tilordne det en kamp eller bonus.
function explanationGap(points, rows, clubFixtures, matchNames) {
  if (points == null) return null;
  const explained = rows.reduce((sum, row) => sum + row.points, 0);
  if (explained === points) return null;
  const missing = clubFixtures
    .filter(f => f.started && !rows.some(row => row.fixture === f.id))
    .map(f => matchNames.get(f.id) ?? `Kamp ${f.id}`);
  return { explained, difference: points - explained, missing };
}

function fixtureBonuses(fixtures) {
  return fixtures.filter((f) => f.started).map((f) => ({
    id: f.id,
    published: publishedBonus(f),
    confirmed: hasConfirmedBonus(f),
    done: matchDone(f),
    estimates: estimateBonus(f),
  }));
}

function playerBonus(id, entry, bonuses, isChecked) {
  const bonusIncluded = numberOrNull(entry?.stats?.bonus);
  const explained = new Map((entry?.explain ?? []).map((e) => [
    e.fixture,
    (e.stats ?? []).filter((s) => s.identifier === 'bonus')
      .reduce((sum, s) => sum + (s.points ?? 0) + (s.points_modification ?? 0), 0),
  ]));
  const allocated = [...explained.values()].reduce((sum, n) => sum + n, 0) === bonusIncluded;
  let bonusPublished = 0;
  let bonusEst = 0;
  let bonusPending = false;
  for (const f of bonuses) {
    const published = f.published.get(id) ?? 0;
    const included = explained.get(f.id) ?? 0;
    const estimate = f.estimates.get(id) ?? 0;
    bonusPublished += published;
    if (f.confirmed) {
      // Ved ujevnt oppdaterte kilder beholdes råpoengene frem til avstemming.
      if (allocated ? published !== included : published > 0) bonusPending = true;
    } else if (estimate > 0 && !included) {
      if (!isChecked && !f.done && allocated) bonusEst += estimate;
      if (!isChecked) bonusPending = true;
    }
  }
  return { bonusPublished, bonusEst, bonusIncluded, bonusPending };
}

function reconcile(gw, history, picks, gross, isChecked) {
  const current = history?.current?.filter((r) => r.event === gw) ?? [];
  const previous = history?.current?.filter((r) => r.event === gw - 1) ?? [];
  const pickHistory = picks?.entry_history;
  const pickCost = pickHistory?.event === gw ? numberOrNull(pickHistory.event_transfers_cost) : null;
  const row = current.length === 1 ? current[0] : null;
  const transferCost = numberOrNull(row?.event_transfers_cost) ?? pickCost;
  const bookedPoints = isChecked ? numberOrNull(row?.points) : null;
  const prior = gw === 1 ? 0 : previous.length === 1 ? numberOrNull(previous[0].total_points) : null;
  const cumulative = numberOrNull(row?.total_points);
  const net = gross != null && Number.isInteger(transferCost) && transferCost >= 0 ? gross - transferCost : null;
  // Historikkens rundevisning kan være brutto eller netto. Endringen i
  // sesongtotalen må bekrefte netto før vi tilordner verdien.
  const bookedNet = bookedPoints != null && net != null && prior != null && cumulative != null &&
    (pickCost == null || pickCost === transferCost) && cumulative - prior === net &&
    (bookedPoints === gross || bookedPoints === net) ? net : null;
  return { transferCost, bookedPoints, bookedNet };
}

/** Sammenstiller rundepoeng og kamper fra tilgjengelige kilder. */
export function buildLive({
  bootstrap, gw, fixtures: roundFixtures = null, live = null, picks = null,
  history = null, leagues = [], leagueErrors = 0,
}) {
  const fixtures = roundFixtures ?? [];
  const observed = dataContext();
  const context = observed.roundContext ?? roundContext(bootstrap, fixtures);
  if (!gw) return emptyLive(context, observed.sources);

  const event = bootstrap.events?.find((e) => e.id === gw);
  const finished = event?.finished === true;
  const isChecked = checked(event);
  const teamsById = byId(bootstrap.teams);
  const elementsById = byId(bootstrap.elements);
  const liveById = byId(live?.elements ?? []);

  const anyLive = fixtures.some((f) => f.started && !matchDone(f));
  const nextKickoff =
    fixtures
      .filter((f) => !f.started && f.kickoff_time)
      .map((f) => f.kickoff_time)
      .sort()[0] ?? null;

  const matchNames = new Map(fixtures.map((f) => {
    const home = teamsById.get(f.team_h);
    const away = teamsById.get(f.team_a);
    return [f.id, home && away ? `${home.name ?? home.short_name} – ${away.name ?? away.short_name}` : null];
  }));
  const bonuses = fixtureBonuses(fixtures);
  const myPlayers = resolvePicks(picks?.picks, elementsById).map(({ pick, player }) => {
    const entry = liveById.get(pick.element);
    const points = numberOrNull(entry?.stats?.total_points);
    const multiplier = Number.isInteger(pick.multiplier) && pick.multiplier >= 0 && pick.multiplier <= 3 ? pick.multiplier : null;
    const reported = multiplier === 0 ? 0 : points == null || multiplier == null ? null : points * multiplier;
    const bonus = playerBonus(pick.element, entry, bonuses, isChecked);
    const explain = explainRows(entry?.explain, matchNames);
    const clubFixtures = fixtures.filter(f => f.team_h === player.team || f.team_a === player.team);
    const matchIds = new Set([
      ...clubFixtures.map(f => f.id),
      ...(entry?.explain ?? []).map((e) => e.fixture),
    ].filter(Number.isInteger));
    return {
      id: pick.element,
      name: player.web_name,
      team: teamsById.get(player.team)?.short_name ?? '?',
      teamCode: player.team_code ?? teamsById.get(player.team)?.code ?? null,
      isCaptain: Boolean(pick.is_captain),
      isViceCaptain: Boolean(pick.is_vice_captain),
      onBench: pick.position >= 12,
      multiplier,
      minutes: numberOrNull(entry?.stats?.minutes),
      points,
      ...bonus,
      bonusPublished: roundFixtures == null ? null : bonus.bonusPublished,
      matchCount: matchIds.size || (context.fixturesComplete ? 0 : null),
      explain,
      explanationGap: explanationGap(points, explain, clubFixtures, matchNames),
      reported,
      effective: reported == null ? null : reported + bonus.bonusEst * multiplier,
    };
  });
  const coverage = {
    observed: myPlayers.filter((p) => p.reported != null).length,
    expected: squadSize,
  };
  const complete = coverage.observed === coverage.expected && completePicks(picks);
  const totalReported = complete ? myPlayers.reduce((sum, p) => sum + p.reported, 0) : null;
  const totalLive = complete ? myPlayers.reduce((sum, p) => sum + p.effective, 0) : null;
  const booked = reconcile(gw, history, picks, totalReported, isChecked);

  const myIds = new Set((picks?.picks ?? []).map((p) => p.element));
  const matches = [...fixtures].sort(matchOrder).map((f) => {
    const race = topBps(f, elementsById, teamsById, myIds);
    return {
      id: f.id ?? null,
      home: teamsById.get(f.team_h)?.short_name ?? '?',
      away: teamsById.get(f.team_a)?.short_name ?? '?',
      homeCode: teamsById.get(f.team_h)?.code ?? null,
      awayCode: teamsById.get(f.team_a)?.code ?? null,
      homeScore: f.team_h_score ?? null,
      awayScore: f.team_a_score ?? null,
      started: f.started,
      finished: Boolean(matchDone(f)),
      minutes: f.minutes,
      bpsTop: race.rows,
      bpsSource: race.source,
    };
  });

  return {
    anyLive, finished, checked: isChecked, gameweek: gw, nextKickoff, totalLive, totalReported,
    ...booked, coverage, myPlayers, matches, leagues, leagueErrors,
    roundContext: { ...context, anyLive },
    sources: observed.sources,
  };
}

/** Henter alt live-siden trenger. Deler av det er valgfritt og feiler mykt. */
export async function assembleLive() {
  const bootstrap = await getBootstrap();
  const event = currentEvent(bootstrap.events) ??
    bootstrap.events.filter(checked).reduce((last, e) => !last || e.id > last.id ? e : last, null);
  const gw = event?.id;
  if (!gw) return buildLive({ bootstrap, gw });

  const [fixtures, live, picks, history, leagueData] = await Promise.all([
    getFixtures(gw).catch(() => null),
    (checked(event) ? getLiveHistoric(gw) : getLive(gw)).catch(() => null),
    config.hasTeamId ? getPicks(config.fplTeamId, gw).catch(() => null) : null,
    config.hasTeamId ? getEntryHistory(config.fplTeamId).catch(() => null) : null,
    assembleLiveLeagues(),
  ]);
  return buildLive({ bootstrap, gw, fixtures, live, picks, history, ...leagueData });
}

async function assembleLiveLeagues() {
  const ids = await resolveLeagueIds().catch(() => null);
  if (!ids) return { leagues: [], leagueErrors: 1 };
  const standings = await Promise.allSettled(ids.map((id) => getLeagueStandings(id)));
  const leagues = standings
    .filter((result) => result.status === 'fulfilled')
    .map(({ value: l }) => ({
      name: l.league.name,
      top: l.standings.results.slice(0, 8).map((r) => ({
        rank: r.rank,
        name: r.entry_name,
        gw: r.event_total,
        total: r.total,
        me: r.entry === config.fplTeamId,
      })),
    }));
  return { leagues, leagueErrors: standings.length - leagues.length };
}
