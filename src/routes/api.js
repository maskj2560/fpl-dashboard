import { Router } from 'express';
import config from '../config.js';
import { assembleBrief } from '../services/brief.js';
import { assembleLive } from '../services/live.js';
import {
  dataContext,
  getBootstrap,
  getFixtures,
  sourceTime,
  isStale,
  elementSummaryAgeSec,
  isGameUpdating,
  staleInfo,
} from '../services/fplClient.js';
import { assemblePlayerCard } from '../services/players.js';
import {
  availability,
  byId,
  nextOpponents,
  POSITIONS_SHORT,
  resolvedGw,
} from '../services/analysis.js';
import { squadFor, recommendationsFor } from '../services/squad.js';
import { RULES, roundContext, checked } from '../services/season.js';
import { buildPlannerData, addScenario, removeScenario } from '../services/scenarios.js';
import { candidatePoints, parseAltQuery } from '../services/transfers.js';
import { getLive, getLiveHistoric } from '../services/fplClient.js';
import { formatDateTime } from '../services/format.js';
import * as ai from '../services/ai.js';
import { buildAdvicePrompt, recommendationFacts, selectedFacts, selectionPrompt } from '../services/prompts.js';
import { noStore, rateLimitWrites } from '../middleware.js';

const router = Router();
router.use(noStore);
// POST/DELETE per IP (30 per 5 min). GET er gratis og slipper gjennom.
router.use(rateLimitWrites);

router.get('/brief.json', async (req, res, next) => {
  try {
    const brief = await assembleBrief();
    res.json({ ...brief, ...dataContext(), dataAlder: staleInfo()?.ageSec ?? null });
  } catch (err) {
    next(err);
  }
});

// Datagrunnlaget for hva hvis-planleggeren på /overganger: min tropp med
// salgspriser + alle spillere. Deles av GET-en (klienten henter lazy) og
// POST-en (server-side validering mot samme fasit). Kun cachede kall.
async function assemblePlanner() {
  const teamId = config.fplTeamId;
  const bootstrap = await getBootstrap();
  const { nextGw, deadline, season, rulesVerified } = roundContext(bootstrap);
  const [fixtures, team] = await Promise.all([getFixtures().catch(() => []), squadFor(bootstrap, teamId)]);
  const basis = team.basis;
  const planner = buildPlannerData({
    bootstrap, fixtures, stale: isStale(fixtures) || isStale(bootstrap),
    picks: team.picks, purchases: team.purchases, fromGw: nextGw,
  });
  return {
    confirmed: team.moves?.map(t => ({ out: t.element_out, in: t.element_in })) ?? [],
    ...planner, basis, season, deadline, bank: team.bank ?? null, freeTransfers: team.freeTransfers,
    hitCost: rulesVerified ? RULES.hitCost : null, maxEvent: RULES.rounds,
    warning: !nextGw ? 'Ingen bekreftet kommende frist' : !basis ? 'Venter på publisert tropp' : basis.warning,
  };
}

router.get('/planlegger.json', async (req, res, next) => {
  if (!config.hasTeamId) {
    return res.status(400).json({ error: 'FPL_TEAM_ID er ikke satt' });
  }
  try {
    res.json({ ...await assemblePlanner(), ...dataContext() });
  } catch (err) {
    next(err);
  }
});

// Scenario-CRUD. Server-valideringen (validateScenario via addScenario) er
// autoritativ — klientens regelsjekk er bare UX. Persistens i DATA_DIR.
router.post('/scenarier', async (req, res, next) => {
  if (!config.hasTeamId) {
    return res.status(400).json({ error: 'FPL_TEAM_ID er ikke satt' });
  }
  try {
    const body = req.body ?? {};
    const validId = v => Number.isSafeInteger(v) || (typeof v === 'string' && /^[1-9]\d{0,8}$/.test(v));
    if (!validId(body.event) || !Array.isArray(body.moves) || body.moves.length > 15 ||
        body.moves.some(move => !validId(move?.out) || !validId(move?.in))) {
      return res.status(400).json({ errors: [{ code: 'format', message: 'Velg en runde og gyldige spillere.' }] });
    }
    const input = {
      requestId: typeof body.requestId === 'string' && /^[a-z0-9-]{8,80}$/i.test(body.requestId) ? body.requestId : null,
      name: typeof body.name === 'string' ? body.name : '',
      event: Number(body.event),
      moves: Array.isArray(body.moves)
        ? body.moves.map((m) => ({ out: Number(m?.out), in: Number(m?.in) }))
        : [],
    };
    const planner = await assemblePlanner();
    if (!planner.event || !planner.season || !planner.basis?.inherited) {
      return res.status(409).json({ errors: [{ code: 'grunnlag', message: planner.warning ?? 'Troppen er ikke bekreftet.' }] });
    }
    const result = addScenario(input, { ...planner, teamId: config.fplTeamId });
    if (!result.ok) return res.status(result.status).json({ errors: result.errors });
    const scenario = { ...result.scenario };
    delete scenario.teamId;
    res.status(result.status).json({ scenario });
  } catch (err) {
    next(err);
  }
});

router.delete('/scenarier/:id', async (req, res) => {
  if (!config.hasTeamId) return res.status(400).end();
  const bootstrap = await getBootstrap();
  const { season } = roundContext(bootstrap);
  if (!season || isStale(bootstrap)) return res.status(409).end();
  const result = removeScenario(String(req.params.id), { season, teamId: config.fplTeamId });
  res.status(result.status).end();
});

// Egen kandidat i alternativ-analysen: poengene til en vilkårlig spiller i
// et vindu. Leser kun cachede live-runder — aldri element-summary.
router.get('/alternativ.json', async (req, res, next) => {
  try {
    const bootstrap = await getBootstrap();
    const maxGw = resolvedGw(bootstrap.events);
    const parsed = parseAltQuery(req.query, maxGw);
    if (!parsed.ok) {
      return res.status(400).json({ error: `Ugyldige parametre — spiller, fra og til må være tall, 1 ≤ fra ≤ til ≤ ${maxGw}` });
    }
    const eventsById = new Map(bootstrap.events.map((e) => [e.id, e]));
    const gws = [];
    for (let gw = parsed.fra; gw <= parsed.til; gw++) gws.push(gw);
    const results = await Promise.all(
      gws.map((gw) => (checked(eventsById.get(gw)) ? getLiveHistoric(gw) : getLive(gw)).catch(() => null)),
    );
    const liveByGw = new Map(gws.map((gw, i) => [gw, results[i]]));
    res.json({ ...candidatePoints({ id: parsed.spiller, from: parsed.fra, to: parsed.til, liveByGw }),
      unchecked: gws.filter(gw => !checked(eventsById.get(gw))), ...dataContext() });
  } catch (err) {
    next(err);
  }
});

/**
 * Spillerkortet på /spillere. Hentes lazy ved klikk — ett element-summary-kall
 * per unike spiller per 30 min (cachen tar resten). Ukjent id koster ingenting:
 * bootstrap-sjekken i assemblePlayerCard skjer før nettverkskallet.
 */
router.get('/spiller/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id)) {
      return res.status(400).json({ error: 'Ugyldig spiller-id' });
    }

    const kort = await assemblePlayerCard(id);
    if (!kort) return res.status(404).json({ error: 'Fant ikke spilleren' });

    res.json({ ...kort, ...dataContext(), dataAlder: elementSummaryAgeSec(id) });
  } catch (err) {
    next(err);
  }
});

router.get('/live.json', async (req, res, next) => {
  try {
    const live = await assembleLive();
    // Ferdig runde ligger på live:N:hist (v1.12.2) — mål den nøkkelen, ellers
    // blir dataAlder null mellom rundene.
    const age = staleInfo(live.gameweek, { finished: live.checked });
    res.json({ ...dataContext(), ...live, dataAlder: age?.ageSec ?? null,
      tooOld: age?.tooOld ?? null, gameUpdating: isGameUpdating() });
  } catch (err) {
    next(err);
  }
});

router.post('/ai-rad', async (req, res, next) => {
  try {
    if (!ai.isEnabled()) return res.status(400).json({ error: 'AI er ikke aktivert (mangler ANTHROPIC_API_KEY).' });
    if (!config.hasTeamId) return res.status(400).json({ error: 'FPL_TEAM_ID er ikke satt.' });

    const bootstrap = await getBootstrap();
    const { nextGw: fromGw, deadline, season } = roundContext(bootstrap);
    if (!fromGw) return res.status(409).json({ error: 'Ingen bekreftet kommende runde.' });
    const [team, fixtures] = await Promise.all([squadFor(bootstrap, config.fplTeamId), getFixtures()]);
    const advice = recommendationsFor(team, fixtures);
    const choices = recommendationFacts(advice);
    if (!choices.length) return res.status(409).json({ error: 'Mangler grunnlag for konkrete råd.' });
    const { picks, bank } = team;
    const { captains, transfers } = advice;
    const elementsById = byId(bootstrap.elements);
    const teamsById = byId(bootstrap.teams);
    const nameOf = (pick) => elementsById.get(pick?.element)?.web_name ?? null;
    const opponentsByTeam = nextOpponents(fixtures, fromGw);
    const shortName = (teamId) => teamsById.get(teamId)?.short_name ?? '?';

    const details = buildAdvicePrompt({
      entryName: 'Mitt lag',
      bank,
      fromGw,
      deadlineText: deadline ? formatDateTime(deadline) : null,
      captainName: nameOf(picks.picks.find((p) => p.is_captain)),
      viceName: nameOf(picks.picks.find((p) => p.is_vice_captain)),
      roundsPlayed: bootstrap.events.filter((e) => e.finished).length,
      squad: team.squad.map(({ player: p }) => ({
        name: p.web_name,
        team: shortName(p.team),
        pos: POSITIONS_SHORT[p.element_type],
        price: p.now_cost,
        form: p.form,
        epNext: p.ep_next,
        minutes: p.minutes,
        totalPoints: p.total_points,
        statusDetail: availability(p).detail,
        opponents: !teamsById.has(p.team) ? null : (opponentsByTeam.get(p.team) ?? []).map((m) => ({
          team: shortName(m.opponent),
          home: m.home,
          fdr: m.difficulty,
        })),
      })),
      pageCaptains: {
        criterion: captains[0]?.criterion ?? null,
        list: captains.map((c) => ({ name: c.player.web_name, reasons: c.reasons })),
      },
      transfers: transfers.map(({ out: o, inn }) => ({
        outName: o.player.web_name,
        reasons: o.reasons,
        inn: inn.filter(k => !k.conditional).map((k) => ({
          name: k.player.web_name,
          team: shortName(k.player.team),
          price: k.player.now_cost,
          form: k.player.form,
          epNext: k.player.ep_next,
        })),
      })),
    });
    const result = await ai.generate({
      cacheKey: 'ai-rad-gw' + fromGw,
      basis: ai.fingerprint([season, deadline, details, team.basis, choices, team.freeTransfers]),
      minIntervalMs: 60 * 60_000, swr: true,
      system: 'Prioriter handlingspunkter. Svar bare med en JSON-liste med punktnumre.',
      prompt: selectionPrompt([season, sourceTime(bootstrap), 'Arvede roller. Priser i £ mill.', details].join('\n'), choices),
      maxTokens: 100,
    });
    const safe = selectedFacts(result, choices);
    if (!safe) return res.status(502).json({ error: 'Ingen etterprøvbare AI-råd nå. Bruk lagsjekken.' });
    res.json(safe);
  } catch (err) {
    next(err);
  }
});

export default router;
