import { Router } from 'express';
import config from '../config.js';
import { getBootstrap, getEntry, getLeagueStandings } from '../services/fplClient.js';
import { byId } from '../services/analysis.js';
import { formatNumber, formatSigned, formatDateTime } from '../services/format.js';
import { globalStandings, resolveLeagueIds, rivalScope } from '../services/leagues.js';
import { seasonOf } from '../services/season.js';
import { assembleLeagueInsights } from '../services/league-insights.js';
import { getLeagueReport } from '../services/notify.js';

const router = Router();

router.get('/', async (req, res, next) => {
  if (!config.hasTeamId) return res.renderPage('no-team', { title: 'Miniligaer' });
  try {
    // getEntry er et cache-treff når LEAGUE_IDS er tom (resolveLeagueIds
    // henter den alt) — «Dine plasseringer» koster 0 nye FPL-kall.
    const [bootstrap, entry] = await Promise.all([
      getBootstrap(),
      getEntry(config.fplTeamId).catch(() => null),
    ]);
    const leagueIds = await resolveLeagueIds();
    const pages = await Promise.all(leagueIds.map(id => getLeagueStandings(id).catch(() => null)));
    const leagues = pages.filter(Boolean);
    const requested = Number(req.query.league);
    const selectedLeagueId = leagues.find(l => l.league.id === requested)?.league.id ?? leagues[0]?.league.id ?? null;
    const insights = selectedLeagueId
      ? await assembleLeagueInsights({
          leagueId: selectedLeagueId,
          requestedRival: Number(req.query.rival) || null,
        }).catch(() => null)
      : null;

    res.renderPage('league', {
      title: 'Miniligaer',
      leagues, selectedLeagueId, leagueErrors: leagueIds.length - leagues.length,
      // «Dine plasseringer» (v1.14.0): de globale ligaene resolveLeagueIds siler bort.
      standingsGlobal: globalStandings(entry),
      insights,
      report: selectedLeagueId === leagueIds[0] ? getLeagueReport(selectedLeagueId) : null,
      myEntry: config.fplTeamId,
      rivalScope: rivalScope(seasonOf(bootstrap), config.fplTeamId, selectedLeagueId),
      rivalEntry: insights?.rivalEntry ?? null,
      teamsById: byId(bootstrap.teams),
      formatNumber,
      formatSigned,
      formatDateTime,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
