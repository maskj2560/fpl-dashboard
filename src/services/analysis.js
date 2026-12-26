import { checked, decimal, RULES, uniqueFixtures } from './season.js';
// Ren forretningslogikk: tar FPL-data inn, returnerer resultater.
// Ingen nettverkskall, ingen sideeffekter — full testdekning i test/.

export const POSITIONS = Object.freeze({
  1: 'Keeper',
  2: 'Forsvar',
  3: 'Midtbane',
  4: 'Angrep',
});

export const POSITIONS_SHORT = Object.freeze({ 1: 'K', 2: 'F', 3: 'M', 4: 'A' });

// Bor her, ikke i chips.js: analysis.js importerer ingenting, så alle andre
// moduler kan lese den uten å lage en sykel. chips.js re-eksporterer den.
export const CHIP_LABELS = Object.freeze({
  bboost: 'Bench Boost',
  '3xc': 'Triple Captain',
  freehit: 'Free Hit',
  wildcard: 'Wildcard',
});

/** FPL-ens `status`-koder på norsk. Delt av dashbordet og spillerlista. */
export const STATUS_LABELS = Object.freeze({
  a: 'Klar',
  d: 'Usikker',
  i: 'Skadet',
  s: 'Suspendert',
  u: 'Ute',
  n: 'Utilgjengelig',
});

// FPLs status og sjanse for spill er separate felt. Behold koden i kildedata,
// men ikke la «a» skjule lav sjanse eller fritekst avgjøre en motsetning.
export function availability(player) {
  const { status, chance_of_playing_next_round: raw } = player;
  const n = decimal(raw);
  const chance = n != null && n >= 0 && n <= 100 ? n : null;
  const known = typeof status === 'string' && Object.hasOwn(STATUS_LABELS, status);
  const out = known && status !== 'a' && status !== 'd';
  const conflict = out && chance === 100;
  const uncertain = status === 'a' && raw != null && (chance == null || chance < 100);
  const code = !known ? 'unknown' : conflict || uncertain ? 'd' : status;
  const label = conflict ? 'Uavklart' : STATUS_LABELS[code] ?? 'Ukjent status';
  const detail = conflict ? 'Motstridende opplysninger fra FPL — ' + STATUS_LABELS[status].toLowerCase() + ', men 100 % sjanse for spill'
    : chance != null && code !== 'a' ? label + ' — ' + chance + ' % sjanse for spilletid'
    : code === 'd' ? label + ' — sjanse for spilletid ikke oppgitt' : label;
  const probability = !known || conflict ? null : out ? 0 : chance != null ? chance / 100 : code === 'a' ? 1 : null;
  return { code, label, detail, chance, probability, conflict, out: out && !conflict };
}

/** Oppslag id → objekt. Brukes på alle bootstrap-listene. */
export function byId(list) {
  return new Map(list.map((x) => [x.id, x]));
}

export function nextEvent(events) {
  const choices = events.filter(e => e.is_next === true);
  return choices.length === 1 ? choices[0] : null;
}

/**
 * Runden vi henter lagdata for: den aktive når den finnes, ellers runden før
 * neste (før sesongstart er neste 1 → 0). Ingen aktiv og ingen neste runde
 * (etter sesongslutt) gir siste kontrollerte runde. 0 betyr «ingen runde å hente picks for» —
 * kallstedene gater på `gw >= 1`.
 */
export function resolvedGw(events) {
  const current = currentEvent(events);
  if (current) return current.id;
  const upcoming = nextEvent(events);
  return upcoming ? upcoming.id - 1 : Math.max(0, ...events.filter(checked).map(e => e.id));
}

export function currentEvent(events) {
  const choices = events.filter(e => e.is_current === true);
  return choices.length === 1 ? choices[0] : null;
}

/** Pris i tideler → «5.5» (£m). */
export function formatPrice(nowCost) {
  return Number.isInteger(nowCost) ? (nowCost / 10).toFixed(1) : '–';
}

/**
 * Kobler picks mot bootstrap-elementene: `[{ pick, player }]`.
 * Picks (5 min TTL) og bootstrap (15 min TTL) kan komme i utakt, og en spiller
 * kan være fjernet fra spillet. Pick-er uten element droppes med en advarsel —
 * resten av troppen vises som normalt i stedet for at siden svarer 500.
 */
export function resolvePicks(picks, elementsById) {
  const resolved = [];
  for (const pick of picks ?? []) {
    const player = elementsById.get(pick.element);
    if (!player) {
      console.warn('Pick-element %d mangler i bootstrap', pick.element);
      continue;
    }
    resolved.push({ pick, player });
  }
  return resolved;
}

/** «3-5-2» fra starterne: forsvar-midtbane-angrep. Keeperen telles ikke. */
export function formationOf(starters) {
  const count = (t) => starters.filter((s) => s.player.element_type === t).length;
  return `${count(2)}-${count(3)}-${count(4)}`;
}

function ownership(p) {
  return parseFloat(p.selected_by_percent) || 0;
}

/**
 * Spillere med skade-/suspensjonsnytt eller redusert sjanse for spilletid,
 * sortert på eierandel (mest eide først) — «ukens flagg».
 */
export function flaggedPlayers(elements, limit = 10, season = null) {
  // Ikke la en gammel melding alene gi nytt skadevarsel. Når dato eller sesong
  // mangler kan vi ikke avskrive meldingen. Statusfeltet vurderes uavhengig.
  const firstYear = Number(season?.slice(0, 4));
  return elements
    .map(p => {
      const state = availability(p);
      const prior = p.news_added && new Date(p.news_added).getUTCFullYear() < firstYear;
      return { ...p, state, news: state.conflict || prior ? '' : p.news };
    })
    .filter(p => p.state.code !== 'a' || p.news?.trim())
    .sort((a, b) => ownership(b) - ownership(a))
    .slice(0, limit);
}

/** Topp N på form. Spillere uten spilletid utelates (form-støy). */
// De tre listene under returnerer tom liste når datagrunnlaget er null — før
// sesongstart har alle spillere form 0 og 0 overganger, og en sortering på
// bare nuller ga en vilkårlig «rangering» som så ut som ekte data (QA-funn P1-1).

export function topForm(elements, limit = 10) {
  const ranked = elements
    .filter((p) => p.minutes > 0 && decimal(p.form) > 0)
    .sort((a, b) => decimal(b.form) - decimal(a.form));
  return ranked.slice(0, limit);
}

export function mostTransferredIn(elements, limit = 10) {
  return [...elements]
    .filter((p) => p.transfers_in_event > 0)
    .sort((a, b) => b.transfers_in_event - a.transfers_in_event)
    .slice(0, limit);
}

/**
 * «Runden i tall»: FPLs egen fasit for siste ferdigspilte runde, fra
 * `bootstrap.events[]`. Feltene fylles først etter at runden er over —
 * kommende runde har `average_entry_score` 0 og `chip_plays` [], så den
 * velges aldri. Ukjent spiller-id gir «–», ikke et kast.
 */
export function roundInNumbers(events, elementsById) {
  const ferdige = (events ?? []).filter((e) => e.finished && (e.average_entry_score ?? 0) > 0);
  const e = ferdige[ferdige.length - 1];
  if (!e) return null;
  const navn = (id) => (id == null ? '–' : (elementsById?.get(id)?.web_name ?? '–'));
  const top = e.top_element_info;
  return {
    gw: e.id,
    average: e.average_entry_score,
    highest: e.highest_score ?? null,
    mostSelected: navn(e.most_selected),
    mostTransferredIn: navn(e.most_transferred_in),
    topPlayer: top ? { name: navn(top.id), points: top.points } : null,
    mostCaptained: navn(e.most_captained),
    mostViceCaptained: navn(e.most_vice_captained),
    transfersMade: e.transfers_made ?? null,
    chips: (e.chip_plays ?? []).map((c) => ({
      chip: c.chip_name,
      label: CHIP_LABELS[c.chip_name] ?? c.chip_name,
      count: c.num_played,
    })),
    rankedCount: e.ranked_count ?? null,
  };
}

export function mostTransferredOut(elements, limit = 10) {
  return [...elements]
    .filter((p) => p.transfers_out_event > 0)
    .sort((a, b) => b.transfers_out_event - a.transfers_out_event)
    .slice(0, limit);
}

/**
 * FDR-matrise: alle lag × `count` gameweeks fra `fromGw` (maks GW 38).
 * Hver celle er en liste av kamper (0 = blank GW, 2 = dobbel GW):
 * { opponent, home, difficulty }. Rader sortert på snitt-difficulty,
 * lettest fixtures først.
 */
export function fdrMatrix(teams, fixtures, fromGw, count = 5, events = null) {
  const gameweeks = [];
  for (let gw = fromGw; gw <= Math.min(fromGw + count - 1, RULES.rounds); gw++) {
    if (!events || events.some(e => e.id === gw)) gameweeks.push(gw);
  }

  const perTeam = fixtureGrid(teams, fixtures, gameweeks[0], gameweeks[gameweeks.length - 1]);

  const rows = teams.map((team) => {
    const cells = gameweeks.map((gw) => perTeam.get(team.id).get(gw) ?? []);
    const difficulties = cells.flat().map((c) => c.difficulty);
    const avgDifficulty = difficulties.length && difficulties.every(validFdr)
      ? difficulties.reduce((sum, d) => sum + d, 0) / difficulties.length
      : null;
    return { team, cells, avgDifficulty };
  });

  // Lag uten kamper (avg null) nederst; ellers lettest først.
  rows.sort((a, b) => (a.avgDifficulty ?? 99) - (b.avgDifficulty ?? 99));

  return { gameweeks, rows };
}

/**
 * Kampene per lag per runde i [fromGw, toGw]: Map<teamId, Map<gw, [{
 * opponent, home, difficulty }]>>. Delt av fdrMatrix og chip-planleggeren
 * (chips.js) — 0 oppslag = blank runde, 2 = dobbel.
 */
export function fixtureGrid(teams, fixtures, fromGw, toGw) {
  const teamsById = new Map(teams.map((t) => [t.id, t]));
  const perTeam = new Map(teams.map((t) => [t.id, new Map()]));

  for (const f of uniqueFixtures(fixtures)) {
    if (f.event == null || f.event < fromGw || f.event > toGw) continue;
    const home = teamsById.get(f.team_h);
    const away = teamsById.get(f.team_a);
    if (!home || !away) continue;

    addFixture(perTeam, f.team_h, f.event, {
      opponent: away.short_name,
      home: true,
      difficulty: validFdr(f.team_h_difficulty) ? f.team_h_difficulty : null,
    });
    addFixture(perTeam, f.team_a, f.event, {
      opponent: home.short_name,
      home: false,
      difficulty: validFdr(f.team_a_difficulty) ? f.team_a_difficulty : null,
    });
  }
  return perTeam;
}

function addFixture(perTeam, teamId, gw, entry) {
  const byGw = perTeam.get(teamId);
  if (!byGw.has(gw)) byGw.set(gw, []);
  byGw.get(gw).push(entry);
}

/** Snitt-FDR for et lags kamper i [fromGw, fromGw+count). null hvis ingen kamper. */
export function averageFdr(fixtures, teamId, fromGw, count = 3) {
  return teamFdrMap(fixtures, fromGw, count).get(teamId) ?? null;
}

const validFdr = (v) => Number.isInteger(v) && v >= 1 && v <= 5;
function matchCounts(fixtures, fromGw, count) {
  const totals = new Map();
  for (const f of uniqueFixtures(fixtures)) {
    if (!Number.isInteger(f.event) || f.event < fromGw || f.event >= fromGw + count) continue;
    for (const team of [f.team_h, f.team_a]) totals.set(team, (totals.get(team) ?? 0) + 1);
  }
  return totals;
}

/**
 * Snitt-FDR for ALLE lag i samme vindu, i én gjennomgang av kamplista.
 * averageFdr skanner hele lista per spiller; med hundrevis av kandidater ble
 * det unødvendig mange runder over de samme kampene for 20 lagverdier.
 * Lag uten kamper i vinduet mangler i mappet (samme som averageFdr sin null).
 */
export function teamFdrMap(fixtures, fromGw, count = 3) {
  const sums = new Map(); // teamId -> [sum, antall]
  if (!Number.isInteger(fromGw) || fromGw < 1) return sums;
  const add = (teamId, difficulty) => {
    const entry = sums.get(teamId) ?? [0, 0];
    entry[0] += validFdr(difficulty) ? difficulty : NaN;
    entry[1] += 1;
    sums.set(teamId, entry);
  };
  for (const f of uniqueFixtures(fixtures)) {
    if (f.event == null || f.event < fromGw || f.event >= fromGw + count) continue;
    add(f.team_h, f.team_h_difficulty);
    add(f.team_a, f.team_a_difficulty);
  }
  return new Map([...sums].filter(([, [sum]]) => Number.isFinite(sum)).map(([teamId, [sum, n]]) => [teamId, sum / n]));
}

/**
 * Motstandere i runde `fromGw` per lag: Map<teamId, [{ opponent, home, difficulty }]>.
 * Dobbeltrunde gir flere innslag i samme liste; lag uten kamp mangler i mappet
 * (samme konvensjon som teamFdrMap). Brukes til å gi AI-rådgiveren kampkontekst
 * uten nye nettverkskall.
 */
export function nextOpponents(fixtures, fromGw) {
  const byTeam = new Map();
  const add = (teamId, entry) => {
    const list = byTeam.get(teamId);
    if (list) list.push(entry);
    else byTeam.set(teamId, [entry]);
  };
  for (const f of uniqueFixtures(fixtures)) {
    if (f.event !== fromGw) continue;
    add(f.team_h, { opponent: f.team_a, home: true, difficulty: f.team_h_difficulty });
    add(f.team_a, { opponent: f.team_h, home: false, difficulty: f.team_a_difficulty });
  }
  return byTeam;
}

/** Sannsynlighet (0–1) for at spilleren får spilletid neste runde. */
export function playProbability(p) {
  return availability(p).probability;
}

/**
 * Kapteinsforslag: score = form × fixture-lettehet (6 − snitt-FDR) × spilletidssannsynlighet.
 * Keepere utelates. Returnerer topp `limit` med begrunnelser.
 *
 * Ved sesongstart er form 0.0 for alle — da ble score 0 hele veien, og den
 * stabile sorteringen leverte pick-rekkefølgen forkledd som en rangering.
 * Er samtlige form-scorer 0, rangeres det derfor på FPLs `ep_next` i stedet
 * (`criterion: 'ep_next'`). Er også den 0 for alle — f.eks. en tropp der ingen
 * er spilleklare — returneres tom liste framfor en vilkårlig topp 3.
 */
export function captainSuggestions(squad, fixtures, fromGw, limit = 3) {
  const fdrByTeam = teamFdrMap(fixtures, fromGw, 1);
  const counts = matchCounts(fixtures, fromGw, 1);
  const candidates = squad.filter(p => p.element_type !== 1 && fdrByTeam.has(p.team)
    && playProbability(p) > 0 && !p.scout_risks?.some(r => r.property === 'loan_ineligible' && r.gameweek === fromGw));
  const criterion = candidates.some(p => decimal(p.form) > 0) ? 'form' : 'ep_next';
  const ranked = candidates.filter(p => decimal(p[criterion]) > 0).map(player => {
    const avgFdr = fdrByTeam.get(player.team);
    const probability = playProbability(player);
    const matchCount = counts.get(player.team);
    const value = decimal(player[criterion]);
    return {
      player, avgFdr, matchCount, criterion, probability,
      score: value * (6 - avgFdr) * probability,
      reasons: [
        criterion === 'form' ? 'Form ' + player.form : 'Forventet poeng (FPL) ' + value.toFixed(1),
        'FDR ' + avgFdr.toFixed(1) + ' over ' + matchCount + (matchCount === 1 ? ' kamp' : ' kamper'),
        player.chance_of_playing_next_round == null ? 'Tilgjengelig, spilletid ikke oppgitt'
          : 'Sjanse for spilletid ' + Math.round(probability * 100) + ' %',
      ],
    };
  }).sort((a,b) => b.score - a.score || a.player.id - b.player.id);
  return ranked.slice(0, limit).map((item, i) => ({
    ...item, tied: item.score === ranked[i-1]?.score || item.score === ranked[i+1]?.score,
  }));
}

/** Spillere i troppen som bør vurderes solgt, med begrunnelser. */
export function transferOutCandidates(squad, fixtures, fromGw) {
  return squad
    .map((p) => {
      const reasons = [];
      const state = availability(p);
      if (state.out || (state.code === 'd' && !state.conflict && (p.status === 'd' || state.chance != null))) {
        reasons.push(state.detail);
      }
      const form = decimal(p.form);
      if (form != null && form < 2.5 && p.minutes > 0) reasons.push(`Lav form (${p.form})`);
      const avgFdr = averageFdr(fixtures, p.team, fromGw, 3);
      if (avgFdr != null && avgFdr >= 4) reasons.push(`Tøff fixture-run (snitt-FDR ${avgFdr.toFixed(1)} neste 3)`);
      return { player: p, reasons };
    })
    .filter((c) => c.reasons.length > 0);
}

/**
 * Beste erstattere: samme posisjon, ikke i troppen, pris ≤ utgående + bank,
 * ventet spilletid, har spilt. Score = form × fixture-lettehet + poeng per pris.
 */
export function transferInCandidates(outPlayer, elements, squadIds, bankTenths, fixtures, fromGw, limit = 3, sale = null, teamsById = null) {
  const budget = Number.isInteger(sale) && Number.isInteger(bankTenths) ? sale + bankTenths : null;
  const fdrByTeam = teamFdrMap(fixtures, fromGw, 3);
  const counts = matchCounts(fixtures, fromGw, 3);
  const nextCounts = matchCounts(fixtures, fromGw, 1);
  const owners = elements.filter(p => squadIds.has(p.id) && p.id !== outPlayer.id);
  const clubs = new Map();
  for (const p of owners) {
    if (Number.isInteger(p.team)) clubs.set(p.team, (clubs.get(p.team) ?? 0) + 1);
  }
  if ([...clubs.values()].some(n => n > RULES.clubLimit)) return [];
  const known = p => teamsById ? teamsById.has(p.team) : Number.isInteger(p.team);
  const unknownClub = !known(outPlayer) || !owners.every(known) || owners.length !== squadIds.size - 1;
  return elements.filter(p =>
    p.element_type === outPlayer.element_type && !squadIds.has(p.id) && known(p) &&
    Number.isInteger(p.now_cost) && p.now_cost > 0 && (budget == null || p.now_cost <= budget) &&
    (clubs.get(p.team) ?? 0) < RULES.clubLimit && availability(p).code === 'a' &&
    p.minutes > 0 && nextCounts.has(p.team) && decimal(p.form) != null &&
    Number.isFinite(p.total_points) && fdrByTeam.has(p.team) &&
    !p.scout_risks?.some(r => r.property === 'loan_ineligible' && r.gameweek === fromGw))
    .map(player => ({
      player, budget, conditional: budget == null || unknownClub, matchCount: counts.get(player.team),
      nextMatchCount: nextCounts.get(player.team),
      score: decimal(player.form) * (6 - fdrByTeam.get(player.team)) + (player.total_points / player.now_cost) * 2,
    }))
    .sort((a, b) => b.score - a.score || a.player.id - b.player.id)
    .slice(0, limit);
}

/**
 * Rundetabellen bak rankgrafen: dine poeng mot rundens snitt og høyeste, med
 * FPLs egen `percentile_rank` («du var i topp X % denne runden»). `overall`
 * er siste rads totalrangering med `overall_rank_percentage` — feltene lå i
 * `entry/{id}/history.current[]`, men ble aldri lest før v1.14.0.
 * Manglende felt gir `null` i cellen; tom historikk gir `null`.
 */
export function rankTable(historyCurrent, events = [], totalPlayers) {
  const rows = historyCurrent ?? [];
  if (rows.length === 0) return null;
  const eventsById = new Map((events ?? []).map((e) => [e.id, e]));
  const last = rows[rows.length - 1];
  return {
    rows: rows.map((h) => {
      const e = eventsById.get(h.event);
      return {
        gw: h.event,
        points: h.points ?? null,
        average: e?.average_entry_score ?? null,
        highest: e?.highest_score ?? null,
        rank: h.rank ?? null,
        overallRank: h.overall_rank ?? null,
        percentile: h.percentile_rank ?? null,
      };
    }),
    overall: {
      rank: last.overall_rank ?? null,
      percentage: last.overall_rank_percentage ?? null,
      totalPlayers: totalPlayers ?? null,
    },
  };
}

/** SVG-polyline for overall rank per GW. Lavere rank = bedre = høyere i grafen. */
export function rankGraph(historyCurrent, width = 600, height = 140) {
  const ranks = historyCurrent.filter(h => Number.isFinite(h.overall_rank)).sort((a,b) => a.event - b.event);
  if (ranks.length === 0) return null;
  const values = ranks.map((h) => h.overall_rank);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const steps = ranks.at(-1).event - ranks[0].event;
  const stepX = steps > 0 ? width / steps : 0;
  const sections = [];
  const points = ranks
    .map((h, i) => {
      const x = Math.round((h.event - ranks[0].event) * stepX);
      if (!i || ranks[i-1].event + 1 !== h.event) sections.push([]);
      // Uten spredning (én GW, eller lik rank hele veien) tegnes linjen midt i feltet.
      const y = span === 0 ? Math.round(height / 2) : Math.round(((h.overall_rank - min) / span) * height);
      const pair = x + ',' + y;
      sections.at(-1).push(pair);
      return pair;
    })
    .join(' ');
  // Lukket polygon for arealfyll under linjen. Ett punkt gir ingen flate.
  const area = ranks.length > 1 && sections.length === 1 ? `${points} ${width},${height} 0,${height}` : null;
  return {
    points,
    segments: sections.map(section => section.join(' ')),
    area,
    min,
    max,
    first: values[0],
    last: values[values.length - 1],
    gwFirst: ranks[0].event,
    gwLast: ranks[ranks.length - 1].event,
    single: ranks.length === 1,
  };
}

/**
 * Bonusestimat fra BPS i en pågående kamp. Topp 3 BPS får 3/2/1.
 * Likhet deler plassen etter FPL-reglene (3,3→1 · 3,2,2 · 3,3,3 · 3,2,1,1).
 */
/**
 * Har kampen fått bekreftet bonus? Da ligger poengene allerede i spillerens
 * total_points, og et estimat på toppen ville telt dem to ganger.
 */
export function hasConfirmedBonus(fixture) {
  return (fixture.stats ?? []).some(
    (s) => s.identifier === 'bonus' && (s.h?.length ?? 0) + (s.a?.length ?? 0) > 0,
  );
}

/**
 * Bonusen FPL selv har publisert for kampen, som Map<element, poeng>. FPL
 * publiserer den provisorisk mens kampen pågår og låser den ved
 * rundeprosesseringen. Live-svaret kan oppdateres før eller etter dette.
 * Tom map når kampen ikke har bonus-statistikk.
 */
export function publishedBonus(fixture) {
  const result = new Map();
  const stat = fixture.stats?.find((s) => s.identifier === 'bonus');
  if (!stat) return result;
  for (const { element, value } of [...(stat.h ?? []), ...(stat.a ?? [])]) {
    result.set(element, (result.get(element) ?? 0) + value);
  }
  return result;
}

export function estimateBonus(fixture) {
  const result = new Map();
  const bpsStat = fixture.stats?.find((s) => s.identifier === 'bps');
  if (!bpsStat) return result;
  const all = [...(bpsStat.h ?? []), ...(bpsStat.a ?? [])]
    .filter((e) => e.value > 0)
    .sort((a, b) => b.value - a.value);
  if (all.length === 0) return result;

  const awards = [3, 2, 1];
  let index = 0;
  let awardSlot = 0;
  while (index < all.length && awardSlot < 3) {
    const tied = all.filter((e) => e.value === all[index].value);
    const award = awards[awardSlot];
    for (const e of tied) result.set(e.element, award);
    awardSlot += tied.length;
    index += tied.length;
  }
  return result;
}

/** Differensialer: spillere rivalen har som jeg mangler («theirs») og omvendt («mine»). */
export function differentials(myIds, rivalIds, elements) {
  const byOwnership = (a, b) =>
    (parseFloat(b.selected_by_percent) || 0) - (parseFloat(a.selected_by_percent) || 0);
  return {
    theirs: elements.filter((p) => rivalIds.has(p.id) && !myIds.has(p.id)).sort(byOwnership),
    mine: elements.filter((p) => myIds.has(p.id) && !rivalIds.has(p.id)).sort(byOwnership),
  };
}

// --- P2-2: FPL-ens engelske statustekster på norsk -------------------------
// `news`-feltet fra FPL er alltid engelsk. Resten av grensesnittet er norsk,
// så tekstene oversettes ved visning. Ukjente mønstre vises som de er.

const INJURY_TYPES = {
  achilles: 'Akillesskade',
  ankle: 'Ankelskade',
  arm: 'Armskade',
  back: 'Ryggskade',
  calf: 'Leggskade',
  concussion: 'Hjernerystelse',
  elbow: 'Albueskade',
  finger: 'Fingerskade',
  foot: 'Fotskade',
  groin: 'Lyskeskade',
  hamstring: 'Hamstringskade',
  head: 'Hodeskade',
  heel: 'Hælskade',
  hip: 'Hofteskade',
  illness: 'Sykdom',
  knee: 'Kneskade',
  knock: 'Smell',
  'lack of match fitness': 'Mangler kamptrening',
  leg: 'Beinskade',
  muscle: 'Muskelskade',
  muscular: 'Muskelskade',
  neck: 'Nakkeskade',
  rib: 'Ribbeinsskade',
  shin: 'Skinnebensskade',
  shoulder: 'Skulderskade',
  suspended: 'Utestengt',
  thigh: 'Lårskade',
  toe: 'Tåskade',
  unspecified: 'Uspesifisert skade',
  virus: 'Virussykdom',
  wrist: 'Håndleddsskade',
};

const MONTHS = {
  jan: 'jan.', feb: 'feb.', mar: 'mars', apr: 'april', may: 'mai', jun: 'juni',
  jul: 'juli', aug: 'aug.', sep: 'sep.', oct: 'okt.', nov: 'nov.', dec: 'des.',
};

/** «Ankle injury» → «Ankelskade». Ukjent type gir null. */
function translateType(type) {
  const key = type.toLowerCase().replace(/\s+injury$/, '').trim();
  return INJURY_TYPES[key] ?? null;
}

/** «21 Aug» → «21. aug.» — engelsk kortdato til norsk. */
function translateDate(s) {
  return s.replace(
    /(\d+)\s+([A-Za-z]{3})[a-z]*/,
    (_m, day, mon) => `${day}. ${MONTHS[mon.toLowerCase()] ?? mon}`,
  );
}

/** «Expected back 21 Aug» → «ventes tilbake 21. aug.». Ukjent detalj gir null. */
function translateDetail(detail) {
  const d = detail.trim();
  const chance = d.match(/^(\d+)%\s*chance of playing/i);
  if (chance) return `${chance[1]} % sjanse for spilletid`;
  if (/^unknown/i.test(d)) return 'uavklart';
  const back = d.match(/^expected back\s+(.*)$/i);
  if (back) return `ventes tilbake ${translateDate(back[1])}`;
  return null;
}

// Hver ukjent tekst varsles én gang per prosess — logg, ikke loggspam.
const warnedNews = new Set();

/**
 * Nye engelske fraser skal oppdages der de faktisk dukker opp. Prod ser
 * FPL-ens nye strenger først, så varselet gjelder alle miljøer.
 */
function warnUnmatched(text) {
  if (warnedNews.has(text)) return;
  warnedNews.add(text);
  console.warn(`FPL-news uten oversettelsesmønster: «${text}»`);
}

/**
 * Oversetter FPL-ens `news`-tekst til norsk. Mønstrene dekker alle unike
 * `news`-verdier i bootstrap-static per 2026-08-20:
 * «<type> - <n>% chance of playing», «<type> - Unknown return date»,
 * «<type> - Expected back <dato>», «Has joined <klubb> permanently»,
 * «Has joined <klubb> on loan [until <dato> | for the rest of the season]»,
 * «Loaned to <klubb>», «Suspended until <dato>», «has returned to <klubb>».
 * Ukjente mønstre vises uendret, med console.warn (én gang per tekst).
 */
export function translateFplNews(news) {
  const text = String(news ?? '').trim();
  if (!text) return '';

  const joined = text.match(
    /^Has joined (.+?)(?:\s+(permanently|on loan(?:\s+(?:until\s+.+|for the rest of the season))?))?\.?$/i,
  );
  if (joined) {
    const raw = (joined[2] ?? '').toLowerCase();
    let how = 'permanent';
    if (raw.startsWith('on loan')) {
      const until = raw.match(/until\s+(.+)$/);
      if (until) how = `på lån til ${translateDate(until[1])}`;
      else if (raw.includes('for the rest of the season')) how = 'på lån ut sesongen';
      else how = 'på lån';
    }
    return `Overgang til ${joined[1]} (${how})`;
  }

  const loaned = text.match(/^Loaned (?:out )?to (.+?)\.?$/i);
  if (loaned) return `Lånt ut til ${loaned[1]}`;

  const returned = text.match(/^has returned to (.+?)\.?$/i);
  if (returned) return `Tilbake hos ${returned[1]}`;

  const suspendedUntil = text.match(/^Suspended until\s+(.+?)\.?$/i);
  if (suspendedUntil) return `Utestengt til ${translateDate(suspendedUntil[1])}`;

  const parts = text.split(' - ');
  if (parts.length >= 2) {
    const type = translateType(parts[0]);
    const detail = translateDetail(parts.slice(1).join(' - '));
    if (type == null || detail == null) warnUnmatched(text);
    const typeText = type ?? parts[0].trim();
    const detailText = detail ?? parts.slice(1).join(' - ').trim();
    return detailText ? `${typeText} – ${detailText}` : typeText;
  }

  const single = translateType(text);
  if (single == null) warnUnmatched(text);
  return single ?? text;
}
