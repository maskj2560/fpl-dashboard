import { roundContext, fixturesComplete } from '../services/season.js';
import { Router } from 'express';
import { getBootstrap, getFixtures, isStale } from '../services/fplClient.js';
import { availability, formatPrice, POSITIONS, POSITIONS_SHORT, STATUS_LABELS, byId, nextOpponents } from '../services/analysis.js';
import { buildDifferentials, buildSetPieceTable } from '../services/players.js';

const router = Router();

router.get('/', async (req, res, next) => {
  try {
    // Begge er delte 15 min-nøkler — sidevisningen koster ingen nye kall-typer,
    // og element-summary røres ALDRI herfra (kun lazy per klikk i api.js).
    const [bootstrap, fixtures] = await Promise.all([
      getBootstrap(),
      getFixtures().catch(() => []),
    ]);
    const { teams, elements } = bootstrap;
    const teamsById = byId(teams);

    const players = elements.map(p => ({ ...p, state: availability(p) })).sort((a, b) => b.total_points - a.total_points);
    const fromGw = roundContext(bootstrap).nextGw;
    const canCompare = fromGw && !isStale(bootstrap) && !isStale(fixtures) && fixturesComplete(bootstrap, fixtures);
    const opponents = fromGw ? nextOpponents(fixtures, fromGw) : new Map();
    const roundLabels = new Map(teams.map(team => {
      const n = opponents.get(team.id)?.length ?? 0;
      const label = !canCompare ? 'kamp uavklart' : n === 0 ? 'ingen kamp' : n === 1 ? '1 kamp' : n + ' kamper';
      return [team.id, fromGw ? 'R' + fromGw + ' · ' + label : null];
    }));

    res.renderPage('players', {
      title: 'Spillere',
      players,
      teams: [...teams].sort((a, b) => a.name.localeCompare(b.name, 'nb')),
      teamsById,
      roundLabels,
      unknownRound: fromGw ? 'R' + fromGw + ' · kamp uavklart' : null,
      differentials: canCompare ? buildDifferentials({ elements, fixtures, fromGw, teamsById }) : null,
      setPieces: buildSetPieceTable({ elements, teams }),
      POSITIONS,
      POSITIONS_SHORT,
      STATUS_LABELS: { ...STATUS_LABELS, unknown: 'Ukjent status' },
      formatPrice,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
