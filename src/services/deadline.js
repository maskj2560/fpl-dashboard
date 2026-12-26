// Deadline-sjekken (v1.9.0): «Lagsjekk» tre timer før deadline. Rene
// funksjoner (buildDeadlineCheck, deadlineCheckText) delt av Discord-timeren
// i notify.js og kortet på /brief; assembleDeadlineCheck henter via fplClient.
// 0 AI-kall.
//
// Grunnlag: FPL gir ikke ut picks for kommende runde før deadline har
// passert, så troppen er picks fra forrige runde med byttene for kommende
// runde påført (entry/transfers ER synlig før deadline). Roller (starter,
// kaptein) arves fra forrige runde.

import config from '../config.js';
import {
  getBootstrap,
  getFixtures,
  isStale,
} from './fplClient.js';
import { fixturesComplete, roundContext } from './season.js';
import { squadFor, applyTransfers } from './squad.js';
export { applyTransfers };
import { byId, availability, translateFplNews } from './analysis.js';
import { buildFtLedger } from './scenarios.js';
import { CHIP_LABELS } from './chips.js';
import { formatDateTime, formatDay, formatEventName } from './format.js';

const DOUBTFUL_MAX_CHANCE = 50;

function playerRef(el, teamsById) {
  const team = teamsById.get(el.team);
  return { id: el.id, name: el.web_name, teamShort: team?.short_name ?? '?', teamCode: team?.code ?? null };
}

function statusDetail(el, state) {
  if (state.conflict) return state.detail;
  const news = translateFplNews(el.news);
  if (!news) return state.detail;
  // Når nyheten ble meldt sier hvor fersk den er — en skade meldt i juli er
  // noe annet enn en meldt i går. Datoen finnes kun sammen med teksten.
  const naar = el.news_added ? ` (meldt ${formatDay(el.news_added)})` : '';
  return `${state.detail} — ${news}${naar}`;
}

/**
 * Låneklausulen for denne runden, om den finnes. FPLs `notes` er upålitelig
 * (Dansos tekst sa «Gameweek 12» for både runde 12 og 23 den 4. sep 2026) —
 * `gameweek`-feltet er fasit, og teksten skriver vi selv.
 */
function loanRiskFor(el, gw) {
  return (el.scout_risks ?? []).find((r) => r?.property === 'loan_ineligible' && r.gameweek === gw);
}

/**
 * Funnene i troppen for `event`. Rekkefølge: kaptein, visekaptein, så
 * starterne etter posisjon. Én spiller kan gi flere funn av ulik type
 * (kaptein OG skadet), aldri to av samme type.
 */
export function buildDeadlineCheck({
  picks,
  transfersForGw = [],
  elementsById,
  fixturesForGw = [],
  complete = true,
  team = null,
  teamsById,
  entryHistory,
  chips = [],
  event,
}) {
  const gw = event.id;
  const applied = team?.picks ?? applyTransfers(picks, transfersForGw);

  const teamsPlaying = new Set();
  for (const f of fixturesForGw) {
    if (f?.event !== gw) continue;
    teamsPlaying.add(f.team_h);
    teamsPlaying.add(f.team_a);
  }

  const findings = [];
  const seen = new Set();
  const add = (type, el, detail) => {
    const key = `${type}:${el.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ type, player: playerRef(el, teamsById), detail });
  };

  const rows = applied.picks
    .map((pick) => ({ pick, el: elementsById.get(pick.element) }))
    .filter((r) => r.el)
    .map(row => ({ ...row, state: availability(row.el) }));
  const captain = rows.find((r) => r.pick.is_captain);
  const vice = rows.find((r) => r.pick.is_vice_captain);
  if (captain && captain.state.code !== 'a') add('kaptein', captain.el, statusDetail(captain.el, captain.state));
  if (vice && vice.state.code !== 'a') add('vise', vice.el, statusDetail(vice.el, vice.state));

  const starters = rows.filter((r) => r.pick.position <= 11).sort((a, b) => a.pick.position - b.pick.position);
  for (const { el, state } of starters) {
    if (state.out) {
      add('ute', el, statusDetail(el, state));
    } else if (state.code === 'unknown' || state.conflict) {
      add('uavklart', el, statusDetail(el, state));
    } else if (state.code === 'd' && (state.chance == null || state.chance <= DOUBTFUL_MAX_CHANCE)) {
      add('tvilsom', el, statusDetail(el, state));
    }
    // Ukjent kampprogram (ingen kamper i lista) er ikke det samme som blank.
    if (!teamsById.has(el.team)) {
      add('klubb', el, 'har ukjent klubb. Kampen er uavklart');
    } else if (complete && teamsPlaying.size > 0 && !teamsPlaying.has(el.team)) {
      add('blank', el, 'har ingen kamp i runden');
    }
    if (loanRiskFor(el, gw)) {
      add('klausul', el, 'kan ikke møte moderklubben i runden (låneklausul)');
    }
  }

  const ledger = buildFtLedger({ history: entryHistory, chips });
  const transfersMade = team ? team.moves?.length ?? null : transfersForGw.length;
  const warning = team?.basis?.warning ?? (!complete ? 'Kampprogrammet er ufullstendig' : null);
  const freeTransfers = ledger.valid ? Math.max(ledger.next - transfersMade, 0) : null;

  return {
    gw,
    gwName: event.name ? formatEventName(event.name) : `Runde ${gw}`,
    deadline: event.deadline_time,
    warning,
    basis: team && !team.basis.inherited ? 'publisert lag fra runde ' + team.basis.sourceGw
      : 'laget fra runde ' + (team?.basis.sourceGw ?? gw - 1) + ' + byttene dine for runde ' + gw + '. Roller er arvet',
    findings,
    footer: { freeTransfers: team ? team.freeTransfers : freeTransfers, transfersMade, activeChip: team ? null : picks.active_chip ?? null },
    ok: findings.length === 0 && !warning,
  };
}

const FINDING_PREFIX = { kaptein: 'Kaptein: ', vise: 'Visekaptein: ' };

function findingLine(f) {
  const who = `${FINDING_PREFIX[f.type] ?? ''}${f.player.name} (${f.player.teamShort})`;
  // «blank» og «klausul» er formulert som hele setninger — de får ikke «er».
  if (f.type === 'uavklart') return `- ${who} · ${f.detail}`;
  return ['blank', 'klubb', 'klausul'].includes(f.type) ? `- ${who} ${f.detail}` : `- ${who} er ${f.detail}`;
}

/** Discord-teksten. Ren — samme innhold som kortet på /brief. */
export function deadlineCheckText(check, hoursBefore) {
  const when = check.deadline ? ', ' + formatDateTime(check.deadline) : '';
  const ft = check.footer.freeTransfers == null ? 'ukjent' : String(check.footer.freeTransfers);
  const chip = check.footer.activeChip ? (CHIP_LABELS[check.footer.activeChip] ?? check.footer.activeChip) : 'ingen';
  const lines = [
    `**Lagsjekk — ${check.gwName}** (deadline om ${hoursBefore} t${when})`,
    'https://fpl.marsk.no/brief',
    `Grunnlag: ${check.basis}.`,
    '',
    ...(check.warning ? ['- ' + check.warning] : []),
    ...(check.ok ? ['- Alt klart — ingen funn.'] : check.findings.map(findingLine)),
    '',
    `_Gratisbytter igjen: ${ft} (${check.footer.transfersMade ?? 'ukjent antall'} brukt) · Chip: ${chip}_`,
  ];
  return lines.join('\n');
}

/**
 * Henter grunnlaget og bygger sjekken for kommende runde. null uten team-id,
 * uten kommende runde, eller før første runde er spilt (ingen picks).
 */
export async function assembleDeadlineCheck({ teamId = config.fplTeamId } = {}) {
  if (!teamId) return null;
  const bootstrap = await getBootstrap();
  const { nextGw } = roundContext(bootstrap);
  if (!nextGw) return null;
  const [fixtures, team] = await Promise.all([getFixtures().catch(() => []), squadFor(bootstrap, teamId)]);
  if (!team.picks) return null;
  return buildDeadlineCheck({
    team, picks: team.picks, complete: !isStale(fixtures) && fixturesComplete(bootstrap, fixtures),
    elementsById: byId(bootstrap.elements),
    fixturesForGw: fixtures.filter(f => f.event === nextGw),
    teamsById: byId(bootstrap.teams),
    entryHistory: team.history,
    chips: team.history?.chips ?? [],
    event: bootstrap.events.find(e => e.id === nextGw),
  });
}
