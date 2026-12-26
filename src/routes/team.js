import { Router } from 'express';
import { buildChipPlan, describeRec, CHIPS, CHIP_LABELS } from '../services/chips.js';
import { isEnabled } from '../services/ai.js';
import config from '../config.js';
import { getBootstrap, getFixtures, getEntry, isStale } from '../services/fplClient.js';
import { squadFor, recommendationsFor } from '../services/squad.js';
import { fixturesComplete, roundContext } from '../services/season.js';
import {
  rankGraph,
  rankTable,
  formatPrice,
  resolvePicks,
  POSITIONS_SHORT,
  availability,
  nextOpponents,
  formationOf,
  resolvedGw,
  byId,
} from '../services/analysis.js';
import { formatNumber } from '../services/format.js';

const router = Router();

router.get('/', async (req, res, next) => {
  if (!config.hasTeamId) {
    return res.renderPage('no-team', { title: 'Mitt lag' });
  }
  try {
    const bootstrap = await getBootstrap();
    const [fixtures, entry, team] = await Promise.all([
      getFixtures().catch(() => []),
      getEntry(config.fplTeamId).catch(() => ({})),
      squadFor(bootstrap, config.fplTeamId),
    ]);
    const { events, teams } = bootstrap;
    const { nextGw } = roundContext(bootstrap);
    const scheduleKnown = nextGw && !isStale(bootstrap) && !isStale(fixtures) && fixturesComplete(bootstrap, fixtures);
    const { history } = team;
    const locked = events.find(e => e.is_current && !e.finished);
    const showLocked = Boolean(locked && team.current);
    const picks = showLocked ? team.current : team.picks;
    const gw = showLocked ? locked.id : team.basis?.gw ?? resolvedGw(events);
    const fromGw = nextGw ?? gw;
    const teamsById = byId(teams);
    const nextMatches = scheduleKnown ? nextOpponents(fixtures, nextGw) : null;

    let squadView = null;
    let recommendations = null;
    let chipPlan = null;
    if (picks) {
      const slots = showLocked
        ? resolvePicks(picks.picks, byId(bootstrap.elements)).sort((a,b) => a.pick.position - b.pick.position)
        : team.squad;
      const squad = slots.map(slot => {
        const { player } = slot;
        const state = availability(player);
        const issues = [];
        if (state.code !== 'a') issues.push(state.detail);
        const clubKnown = teamsById.has(player.team);
        if (!clubKnown) issues.push('Klubb ukjent');
        const matches = nextMatches && clubKnown ? nextMatches.get(player.team) ?? [] : null;
        if (matches?.length === 0) issues.push('Uten kamp');
        return { ...slot, state, clubKnown, matches, issues };
      });
      const starters = squad.filter((s) => s.pick.position <= 11);
      const bench = squad.filter((s) => s.pick.position >= 12);
      const byLine = {
        1: starters.filter((s) => s.player.element_type === 1),
        2: starters.filter((s) => s.player.element_type === 2),
        3: starters.filter((s) => s.player.element_type === 3),
        4: starters.filter((s) => s.player.element_type === 4),
      };
      squadView = {
        byLine,
        alerts: squad.filter(slot => slot.issues.length),
        bench,
        basis: showLocked ? { kind: 'published', gw, sourceGw: gw, inherited: false, warning: team.basis.warning }
          : team.basis,
        entryHistory: picks.entry_history ?? {},
        activeChip: picks.active_chip,
        formation: formationOf(starters),
      };

      const squadPlayers = team.squad.map(s => s.player);
      recommendations = recommendationsFor(team, fixtures);
      if (nextGw && team.canAdvise && !team.basis.warning && scheduleKnown &&
        squadPlayers.every(p => teamsById.has(p.team))) chipPlan = buildChipPlan({
        events,
        fixtures,
        teams,
        squad: squadPlayers,
        chipsUsed: history.chips ?? [],
        fromGw,
        bootstrapChips: bootstrap.chips,
      });
    }

    res.renderPage('team', {
      title: 'Mitt lag',
      aiEnabled: isEnabled(),
      nextMatches,
      entry,
      gw,
      fromGw,
      squadView,
      recommendations,
      chipPlan,
      CHIPS,
      CHIP_LABELS,
      describeRec,
      graph: rankGraph(history?.current ?? []),
      // «Topp X %» (v1.14.0): percentile_rank + overall_rank_percentage fra history.
      rankTable: rankTable(history?.current ?? [], events, bootstrap.total_players),
      chips: history?.chips ?? [],
      teamsById,
      POSITIONS_SHORT,
      formatPrice,
      formatNumber,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
