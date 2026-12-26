// Bygger gameweek-briefen: buildBrief er ren datalogikk, assembleBrief henter
// den fra FPL, og generateAiBrief legger AI-teksten på toppen når nøkkel finnes.
import config from '../config.js';
import { squadFor, recommendationsFor } from './squad.js';
import { roundContext, decimal, fixturesComplete, seasonOf } from './season.js';
import { getBootstrap, getFixtures, sourceTime, isStale } from './fplClient.js';
import { buildBriefPrompt, recommendationFacts, selectedFacts, selectionPrompt } from './prompts.js';
import * as ai from './ai.js';
import {
  nextEvent,
  flaggedPlayers,
  captainSuggestions,
  translateFplNews,
  byId,
} from './analysis.js';
import { formatDateTime, formatDay, formatEventName, formatNewsDate, formatTime } from './format.js';

/**
 * Grupperer kampene per dag. `deadline` (ISO) er valgfri: er den satt, får
 * hver kamp `beforeDeadline`, slik at ingen — heller ikke språkmodellen —
 * trenger å regne seg fram til hva som spilles før eller etter deadline.
 */
export function groupFixturesByDay(fixtures, teamsById, deadline = null) {
  const deadlineMs = deadline ? new Date(deadline).getTime() : null;
  const sorted = [...fixtures]
    .filter(f => Number.isFinite(Date.parse(f.kickoff_time)))
    .sort((a, b) => new Date(a.kickoff_time) - new Date(b.kickoff_time));
  const days = [];
  for (const f of sorted) {
    const date = new Date(f.kickoff_time);
    const day = formatDay(f.kickoff_time);
    let bucket = days.find((d) => d.day === day);
    if (!bucket) {
      bucket = { day, matches: [] };
      days.push(bucket);
    }
    bucket.matches.push({
      home: teamsById.get(f.team_h)?.name ?? '?',
      away: teamsById.get(f.team_a)?.name ?? '?',
      homeCode: teamsById.get(f.team_h)?.code ?? null,
      awayCode: teamsById.get(f.team_a)?.code ?? null,
      kickoff: formatTime(f.kickoff_time),
      kickoffIso: f.kickoff_time,
      beforeDeadline: deadlineMs === null ? null : date.getTime() < deadlineMs,
    });
  }
  const unscheduled = fixtures.filter(f => !Number.isFinite(Date.parse(f.kickoff_time)));
  if (unscheduled.length) days.push({
    day: 'Tid ikke fastsatt', matches: unscheduled.map(f => ({
      home: teamsById.get(f.team_h)?.name ?? '?', away: teamsById.get(f.team_a)?.name ?? '?',
      homeCode: teamsById.get(f.team_h)?.code ?? null, awayCode: teamsById.get(f.team_a)?.code ?? null,
      kickoff: 'Ukjent', kickoffIso: null, beforeDeadline: null,
    })),
  });
  return days;
}

/**
 * Globale kapteinsvalg: høyt eid + form + lett fixture. Ved sesongstart er
 * all form 0 — da ble score 0 hele veien og element-ID-rekkefølgen vant.
 * Som captainSuggestions (v1.2.2): er samtlige form-scorer 0, rangeres det
 * på FPLs ep_next; er også den 0 for alle, returneres tom liste. Før
 * sesongens aller første kamp har ingen spilt — da slippes minutes-kravet,
 * ellers ville lista vært tom akkurat når briefen trengs til GW1.
 */
function globalCaptains(elements, fixtures, fromGw, limit = 3) {
  const opening = elements.every(p => p.minutes === 0);
  const candidates = elements.filter(p => decimal(p.selected_by_percent) >= 15 && (opening || p.minutes > 0));
  const list = captainSuggestions(candidates, fixtures, fromGw, limit).map(c => ({ ...c, p: c.player }));
  return { list, criterion: list[0]?.criterion ?? null };
}

export function buildBrief({ bootstrap, fixtures, myTeam = null }) {
  const { events, elements, teams } = bootstrap;
  const teamsById = byId(teams);
  const upcoming = nextEvent(events);
  // Etter siste runde finnes ingen kommende runde. Uten dette ble briefen
  // bygget på runde 1-data. Viewet har allerede en tom tilstand for
  // `gameweek: null` — den er den riktige her.
  if (!upcoming) {
    return {
      generatedAt: new Date().toISOString(),
      gameweek: null,
      injuries: [],
      captains: [],
      captainsCriterion: null,
      fixturesByDay: [],
      fixturesBeforeDeadline: [],
      mine: null,
    };
  }
  const fromGw = upcoming.id;
  const gwFixtures = fixtures.filter((f) => f.event === fromGw);

  const injuries = flaggedPlayers(elements, 12, seasonOf(bootstrap))
    .filter((p) => (parseFloat(p.selected_by_percent) || 0) >= 5)
    .map((p) => ({
      name: p.web_name,
      team: teamsById.get(p.team)?.short_name ?? '?',
      teamCode: teamsById.get(p.team)?.code ?? null,
      ownership: p.selected_by_percent,
      // Oversatt i kilden: da arver view, Discord-fallbacken og AI-prompten
      // norsken uten hver sin kopi av oversettelsen.
      news: translateFplNews(p.news) || 'Ingen detaljer',
      detail: p.state.detail,
      reported: p.news ? formatNewsDate(p.news_added) : null,
      status: p.status,
    }));

  const globals = isStale(bootstrap) || isStale(fixtures) ? { list: [], criterion: null } : globalCaptains(elements, fixtures, fromGw);
  const captains = globals.list.map(({ p, avgFdr, tied, matchCount }) => ({
    tied, matchCount,
    name: p.web_name,
    team: teamsById.get(p.team)?.short_name ?? '?',
    teamCode: teamsById.get(p.team)?.code ?? null,
    form: p.form,
    epNext: p.ep_next,
    ownership: p.selected_by_percent,
    avgFdr,
  }));

  const mine = recommendationsFor(myTeam, fixtures);
  const fixturesByDay = groupFixturesByDay(gwFixtures, teamsById, upcoming.deadline_time);
  const fixturesBeforeDeadline = fixturesByDay
    .flatMap((d) => d.matches)
    .filter((m) => m.beforeDeadline)
    .map((m) => `${m.home}–${m.away} (${m.kickoff})`);

  return {
    generatedAt: new Date().toISOString(),
    gameweek: {
      id: upcoming.id,
      name: formatEventName(upcoming.name),
      deadline: upcoming.deadline_time,
      deadlineFormatted: formatDateTime(upcoming.deadline_time),
    },
    injuries,
    captains,
    captainsCriterion: globals.criterion,
    fixturesByDay,
    fixturesBeforeDeadline,
    mine,
  };
}

/**
 * Setter sammen data-briefen fra FPL. Delt av /brief, /api/brief.json og
 * auto-briefen til Discord.
 */
export async function assembleBrief(now = Date.now()) {
  const bootstrap = await getBootstrap();
  const { nextGw, season, uncertain } = roundContext(bootstrap, null, now);
  const [fixtures, myTeam] = await Promise.all([
    getFixtures().catch(() => []),
    config.hasTeamId && nextGw ? squadFor(bootstrap, config.fplTeamId) : null,
  ]);
  const complete = !isStale(fixtures) && fixturesComplete(bootstrap, fixtures);
  const data = uncertain ? { ...bootstrap, events: bootstrap.events.filter(e => !e.is_next) } : bootstrap;
  return {
    ...buildBrief({ bootstrap: data, fixtures, myTeam }),
    ...(!complete && { captains: [], captainsCriterion: null }),
    squadBasis: myTeam?.basis ?? null,
    squadIds: myTeam?.squad?.map(s => s.player.id) ?? [], bank: myTeam?.bank ?? null,
    season, observedAt: sourceTime(bootstrap), fixturesComplete: complete, stalePlayers: isStale(bootstrap),
  };
}

/**
 * AI-briefen for en ferdig bygd data-brief. Én implementasjon delt av /brief
 * og auto-briefen; tidligere lå blokken ordrett begge steder og kunne drive
 * fra hverandre. Returnerer null når AI er av, kallet feilet eller svaret var
 * tomt — data-briefen er alltid fallback.
 */
export function briefCacheKey(brief) {
  return `ai-brief-gw${brief.gameweek?.id ?? 0}`;
}

/**
 * AI-briefen slik en sidevisning skal lese den: det som ligger i cachen,
 * uansett alder — aldri et nytt kall. Er cachen kald, returneres null og
 * viewet viser data-briefen. Teksten friskes opp av `refresh.js` og av
 * auto-briefen, som deler nøkkel via briefCacheKey.
 */
export function briefBasis(brief) {
  const data = { ...brief };
  delete data.observedAt;
  delete data.generatedAt;
  return ai.fingerprint(data);
}

function briefFacts(brief) {
  if (!brief.gameweek) return [];
  return [
    ...recommendationFacts(brief.mine),
    ...brief.injuries.map(i => '**' + i.name + '** · ' + (i.detail ?? i.news)),
    ...brief.captains.map(c => '**' + c.name + '** er en global kapteinskandidat. ' +
      c.matchCount + ' kamp(er), snittvanskelighet ' + c.avgFdr.toFixed(1) + '.'),
    'Frist for runde ' + brief.gameweek.id + ' er ' + brief.gameweek.deadlineFormatted + '.',
  ];
}

export function getCachedAiBrief(brief) {
  if (brief.stalePlayers) return null;
  const entry = ai.getCached(briefCacheKey(brief), briefBasis(brief));
  return entry ? selectedFacts(entry, briefFacts(brief)) : null;
}

export async function generateAiBrief(brief) {
  if (!ai.isEnabled() || !brief.gameweek || brief.stalePlayers) return null;
  const choices = briefFacts(brief);
  const result = await ai.generate({
    cacheKey: briefCacheKey(brief), basis: briefBasis(brief),
    minIntervalMs: 60 * 60_000,
    system: 'Prioriter handlingspunkter. Svar bare med en JSON-liste med punktnumre.',
    prompt: selectionPrompt([brief.season, brief.observedAt, 'Arvede roller. Separate bytter i £ mill.',
      buildBriefPrompt(brief)].join('\n'), choices),
    maxTokens: 100,
  });
  return selectedFacts(result, choices);
}
