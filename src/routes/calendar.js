// Kalenderabonnement (v1.9.0): GET /kalender.ics. Grunnlaget hentes via
// fplClient (bootstrap + fixtures + picks for inneværende runde — alt cachet),
// kalenderen bygges av services/calendar.js. Uten FPL_TEAM_ID eller før
// første runde: kun deadlines. Aldri cachet (no-store) — klienten poller selv
// hver 6. time (REFRESH-INTERVAL). 0 AI-kall.

import config from '../config.js';
import { getBootstrap, getFixtures } from '../services/fplClient.js';
import { squadFor } from '../services/squad.js';
import { roundContext } from '../services/season.js';
import { byId } from '../services/analysis.js';
import { buildCalendar } from '../services/calendar.js';

/** webcal-adressen sidene lenker til; null uten Host-header (tester). */
export function calendarUrlFor(req) {
  const host = req.get?.('host');
  return host ? `webcal://${host}/kalender.ics` : null;
}

async function loadCalendarData() {
  const bootstrap = await getBootstrap();
  const { events, teams } = bootstrap;
  const { nextGw, uncertain } = roundContext(bootstrap);
  const fixtures = await getFixtures().catch(() => []);
  const team = config.hasTeamId && nextGw ? await squadFor(bootstrap, config.fplTeamId) : null;
  const squadTeamIds = team?.basis?.inherited ? [...new Set(team.squad.map(s => s.player.team))] : [];
  return { events: uncertain ? [] : events, fixtures, teams, squadTeamIds, fromGw: nextGw ?? Infinity };
}

/** Handler-fabrikk så ruta kan testes uten nettverk (load/now injiseres). */
export function createCalendarHandler({ load = loadCalendarData, now = Date.now, version } = {}) {
  return async (req, res, next) => {
    try {
      const data = await load();
      const host = req.get?.('host');
      const ics = buildCalendar({
        events: data.events,
        fixtures: data.fixtures,
        squadTeamIds: data.squadTeamIds,
        fromGw: data.fromGw,
        teamsById: byId(data.teams),
        now: now(),
        siteUrl: host ? `https://${host}` : undefined,
        version: version ?? req.app?.locals?.version,
      });
      res.set({
        'Content-Type': 'text/calendar; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Disposition': 'inline; filename="fpl-dashboard.ics"',
      });
      res.send(ics);
    } catch (err) {
      next(err);
    }
  };
}
