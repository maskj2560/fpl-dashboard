// Sesongregler og åpne forutsetninger i docs/DATAGRUNNLAG.md.
export const RULES = Object.freeze({
  season: '2026/27', verified: '2026-12-26', rounds: 38, half: 19, clubLimit: 3,
  freeLimit: 5, hitCost: 4, squad: [2, 5, 5, 3], minimum: [1, 3, 2, 1], starters: 11,
  goals: [6, 6, 5, 4],
});

export const squadSize = RULES.squad.reduce((sum, n) => sum + n, 0);
export function completePicks(picks) {
  const rows = picks?.picks;
  return rows?.length === squadSize && new Set(rows.map(p => p.element)).size === squadSize
    && new Set(rows.map(p => p.position)).size === squadSize
    && rows.every(p => Number.isInteger(p.position) && p.position > 0 && p.position <= squadSize
      && Number.isInteger(p.multiplier) && p.multiplier >= 0 && p.multiplier <= 3);
}

export const checked = (e) => e?.finished === true && e.data_checked === true;
export const validGw = (gw) => Number.isInteger(gw) && gw >= 1 && gw <= RULES.rounds;
export const timestamp = (v) => typeof v === 'string' && /T.*(Z|[+-]\d\d:\d\d)$/.test(v) ? Date.parse(v) : NaN;
export function uniqueFixtures(fixtures) {
  const seen = new Set();
  return fixtures.filter(f => {
    if (f.id == null) return true;
    if (seen.has(f.id)) return false;
    seen.add(f.id);
    return true;
  });
}

export const decimal = (v) => {
  if (typeof v === 'string' && /^-?\d+(?:\.\d+)?$/.test(v.trim())) v = Number(v);
  return Number.isFinite(v) ? v : null;
};

export function seasonOf(bootstrap) {
  const explicit = bootstrap?.season ?? bootstrap?.season_name;
  if (typeof explicit === 'string' && /^\d{4}\/\d{2}$/.test(explicit)) return explicit;
  const opening = bootstrap?.events?.find(e => e.id === 1);
  const date = new Date(timestamp(opening?.deadline_time));
  const y = date.getUTCFullYear();
  if (!Number.isFinite(y) || date.getUTCMonth() < 6) return null;
  return y + '/' + String(y + 1).slice(-2);
}

// En full sesong har ett hjemmemøte per ordnet klubbpar. En ufordelt
// kamp kan bli lagt til en ellers tom runde. Ikke erklær blank i så fall.
export function fixturesComplete(bootstrap, fixtures) {
  if (!fixtures?.length || bootstrap?.fixturesComplete === false) return false;
  const teams = new Set(bootstrap?.teams?.map(t => t.id));
  const ids = new Set();
  const pairs = new Set();
  for (const f of fixtures) {
    if (!validGw(f.event) || !teams.has(f.team_h) || !teams.has(f.team_a) ||
      f.team_h === f.team_a || !Number.isInteger(f.id) || ids.has(f.id)) return false;
    ids.add(f.id);
    pairs.add(f.team_h + '-' + f.team_a);
  }
  return bootstrap?.fixturesComplete === true ||
    (teams.size === 20 && pairs.size === 380 && fixtures.length === pairs.size);
}

export function roundContext(bootstrap, fixtures, now = Date.now()) {
  const { events = [] } = bootstrap ?? {};
  const season = seasonOf(bootstrap);
  const active = events.filter(e => e.is_current === true);
  const upcoming = events.filter(e => e.is_next === true);
  const next = upcoming[0];
  const current = active[0];
  const checkedGw = Math.max(0, ...events.filter(checked).map(e => e.id)) || null;
  const ended = !next && events.length > 0 && events.every(e => e.finished);
  const uncertain = active.length > 1 || upcoming.length > 1 ||
    Boolean(current && next && timestamp(current.deadline_time) >= timestamp(next.deadline_time)) ||
    Boolean(next && (!validGw(next.id) || next.finished || !(timestamp(next.deadline_time) > now)
      || (current && current.id + 1 !== next.id))) ||
    Boolean(!next && !ended && !current);
  return {
    season, rulesVerified: season === RULES.season,
    currentGw: active.length === 1 ? current.id : null, checkedGw,
    nextGw: uncertain ? null : next?.id ?? null,
    deadline: uncertain ? null : next?.deadline_time ?? null, ended, uncertain,
    anyLive: fixtures?.some(f => f.started && !f.finished && !f.finished_provisional && f.event === current?.id) ?? false,
    fixturesComplete: fixturesComplete(bootstrap, fixtures),
  };
}
