import { Router } from 'express';
import config from '../config.js';
import { roundContext } from '../services/season.js';
import { getBootstrap, getFixtures, cachedPicks } from '../services/fplClient.js';
import {
  resolvedGw,
  flaggedPlayers,
  topForm,
  mostTransferredIn,
  mostTransferredOut,
  roundInNumbers,
  fdrMatrix,
  formatPrice,
  POSITIONS_SHORT,
  translateFplNews,
  byId,
  STATUS_LABELS,
} from '../services/analysis.js';
import { formatDateTime, formatDay, formatEventName, formatNewsDate, formatNumber } from '../services/format.js';
import { getNews } from '../services/news.js';
import { calendarUrlFor } from './calendar.js';

const router = Router();


router.get('/', async (req, res, next) => {
  try {
    // Nyheter er et tillegg: feil eller manglende feed skal aldri velte dashboardet.
    const [bootstrap, fixtures, news] = await Promise.all([
      getBootstrap(),
      getFixtures().catch(() => []),
      getNews().catch(() => null),
    ]);
    const { events, teams, elements } = bootstrap;

    const { nextGw, season } = roundContext(bootstrap);
    const rawEvent = events.find(e => e.id === nextGw);
    const gw = resolvedGw(events);
    const squad = config.hasTeamId && gw ? cachedPicks(config.fplTeamId, gw) : null;
    const mine = new Set(squad?.picks?.map(p => p.element));
    const deadlineEvent = rawEvent ? { ...rawEvent, name: formatEventName(rawEvent.name) } : null;
    const fromGw = nextGw ?? gw;
    const match = f => ({
      home: f.team_h, away: f.team_a, homeScore: f.team_h_score ?? null, awayScore: f.team_a_score ?? null,
      minutes: f.minutes ?? null, kickoffIso: Number.isFinite(Date.parse(f.kickoff_time)) ? f.kickoff_time : null,
    });
    const liveMatches = fixtures.filter(f => f.event === gw && f.started && !f.finished && !f.finished_provisional).map(match);
    const upcomingMatches = fixtures.filter(f => nextGw && f.event === nextGw && !f.started).map(match)
      .sort((a,b) => (a.kickoffIso ?? 'Z').localeCompare(b.kickoffIso ?? 'Z')).slice(0, 3);
    const teamsById = byId(teams);

    res.renderPage('dashboard', {
      title: 'Oversikt',
      hasTeamId: config.hasTeamId,
      liveMatches, upcomingMatches,
      myFlags: flaggedPlayers(elements.filter(p => mine.has(p.id)), 15, season),
      myFlagsGw: squad ? gw : null,
      deadlineEvent,
      calendarUrl: calendarUrlFor(req),
      flagged: flaggedPlayers(elements, 10, season),
      inForm: topForm(elements),
      boughtMost: mostTransferredIn(elements),
      soldMost: mostTransferredOut(elements),
      // «Runden i tall» (v1.14.0): FPLs fasit for siste ferdige runde.
      roundStats: roundInNumbers(events, byId(elements)),
      matrix: fromGw ? fdrMatrix(teams, fixtures, fromGw, nextGw ? 5 : 1, events) : { rows: [], gameweeks: [] },
      newsPoints: (news?.points ?? []).slice(0, 3),
      teamsById,
      STATUS_LABELS,
      POSITIONS_SHORT,
      formatPrice,
      formatDateTime,
      formatDay,
      formatNewsDate,
      formatNumber,
      translateFplNews,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
