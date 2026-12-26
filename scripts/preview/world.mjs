import { buildWorld } from '../../test/fixtures/fpl-world.js';

export const NOW = Date.parse('2026-09-10T12:00:00Z');
export const datasets = [
  'standard', 'utvidet', 'stor', 'uten-lag', 'frist', 'overgang', 'live', 'ferdig',
  'avspark', 'feil', 'tom', 'delvis', 'nede', 'ufullstendig', 'ai', 'sesongslutt',
];

function extend(world, size) {
  const { elements, teams } = world.bootstrap;
  teams[19].name = 'Øvre Åsane og Bærumsmarka Idrettsforening';
  for (let id = 81; id <= size; id++) {
    const template = (id - 1) % 80;
    const unavailable = id % 13 === 0;
    elements.push({
      ...elements[template], id, code: 100000 + id,
      web_name: id % 11 === 0 ? 'Ødegård' : 'Spiller ' + id,
      first_name: 'Åse ' + id,
      second_name: id % 11 === 0 ? 'Ødegård' : 'Sæther-Andersen ' + id,
      now_cost: 40 + (id * 7) % 90, minutes: (id * 17) % 181,
      status: unavailable ? 'i' : 'a', news: unavailable ? 'Kneskade' : '',
      chance_of_playing_next_round: unavailable ? 0 : null,
      total_points: id % 43, form: String((id % 50) / 10),
    });
    for (const live of Object.values(world.live)) {
      live.elements.push({ ...structuredClone(live.elements[template]), id });
    }
  }
  Object.assign(elements[108], { web_name: 'Ægir Ås', total_points: 89, now_cost: 145 });
  Object.assign(elements[110], { web_name: 'Frøya Ødegård', form: '10', minutes: 180 });
  Object.assign(elements[111], { form: '9' });
  elements[112].form = null;
  elements[113].form = '0';
}

// Behold standardverdenen uendret. Her skjer 16 → 24 mellom R1 og R2.
function transfer(world) {
  world.picks[1].picks.find((p) => p.element === 24).element = 16;
}

function deadline(world) {
  const { elements, events } = world.bootstrap;
  events[2].deadline_time = new Date(world.now + 15 * 60000).toISOString();
  Object.assign(elements[6], {
    status: 'd', chance_of_playing_next_round: 50,
    news: 'Tvilsom etter en smell på trening',
    news_added: new Date(world.now - 3600000).toISOString(),
  });
  // Klubben til Spiller 28 står over. Klubb 9 får to kamper på ulike dager.
  const extra = world.fixtures.find((f) => f.event === 3 && f.team_h === 7);
  extra.team_h = 9;
  extra.kickoff_time = new Date(Date.parse(extra.kickoff_time) + 86400000).toISOString();
}

export function roundAwards(world) {
  world.dreams = {};
  for (const [gw, live] of Object.entries(world.live)) {
    const sorted = live.elements.slice().sort((a, b) => b.stats.total_points - a.stats.total_points);
    const top = sorted[0];
    const event = world.bootstrap.events[gw - 1];
    const best = { id: top.id, points: top.stats.total_points };
    event.top_element = event.finished ? best.id : null;
    event.top_element_info = event.finished ? best : null;
    const xi = [1, 3, 4, 3].flatMap((count, i) => sorted.filter(e => (e.id - 1) % 4 === i).slice(0, count));
    const ids = new Set(xi.map(row => row.id));
    for (const row of live.elements) row.stats.in_dreamteam = event.finished && ids.has(row.id);
    if (event.finished) for (const row of xi) {
      const player = world.bootstrap.elements[row.id - 1];
      player.dreamteam_count++;
      player.in_dreamteam = event.is_current;
    }
    world.dreams[gw] = { top_player: best, team: xi.map((e, i) => ({
      element: e.id, position: i + 1, points: e.stats.total_points,
    })) };
  }
}

function matchday(world, dataset) {
  const before = dataset === 'avspark';
  const done = dataset === 'ferdig';
  const { events } = world.bootstrap;
  Object.assign(events[1], { finished: done, data_checked: done });
  const fixtures = world.fixtures.filter((f) => f.event === 2);
  for (const f of fixtures) {
    Object.assign(f, {
      kickoff_time: new Date(world.now + (before ? 60000 : done ? -7200000 : -4200000)).toISOString(),
      started: !before, finished: done, finished_provisional: done,
      minutes: before ? 0 : done ? 90 : 60,
      team_h_score: before ? null : 1, team_a_score: before ? null : 0,
    });
  }
  const fixture = fixtures.find((f) => f.team_a === 1);
  if (!before) {
    const h = [{ element: 77, value: 33 }];
    const a = [{ element: 3, value: 30 }, { element: 4, value: 27 }];
    fixture.stats.push({ identifier: 'bps', h, a });
    if (done) fixture.stats.push({
      identifier: 'bonus', h: [{ element: 77, value: 3 }],
      a: [{ element: 3, value: 2 }, { element: 4, value: 1 }],
    });
    fixture.team_a_score = 2;
  }
  const players = world.live[2].elements;
  for (const { id, stats, explain } of players) {
    const bonus = done ? ({ 77: 3, 3: 2, 4: 1 })[id] ?? 0 : 0;
    const points = before ? 0 : (id === 3 ? 10 : 2) + bonus;
    for (const key of Object.keys(stats)) stats[key] = 0;
    Object.assign(stats, { minutes: fixture.minutes, bonus, total_points: points });
    if (before) continue;
    const team = world.bootstrap.elements[id - 1].team;
    const match = fixtures.find((f) => f.team_a === team || f.team_h === team);
    const rows = [{ identifier: 'minutes', value: stats.minutes, points: 2 }];
    if (id === 3) {
      Object.assign(stats, { goals_scored: 1, assists: 1 });
      rows.push({ identifier: 'goals_scored', value: 1, points: 5 }, { identifier: 'assists', value: 1, points: 3 });
    }
    if (bonus) rows.push({ identifier: 'bonus', value: bonus, points: bonus });
    explain.push({ fixture: match.id, stats: rows });
  }
  // De samme råpoengene ligger bak spillerkort, rundens XI, oversikt og lagtotal.
  roundAwards(world);
  world.dreamTeam = world.dreams[done ? 2 : 1];
  const original = world.elementSummary;
  world.elementSummary = id => {
    const summary = original(id);
    for (const row of summary.history) Object.assign(row, world.live[row.round].elements[id - 1].stats);
    if (before) summary.history.pop();
    return summary;
  };
  const points = world.picks[2].picks.reduce((sum, p) => sum + p.multiplier * players[p.element - 1].stats.total_points, 0);
  const history = world.history[world.entry.id].current;
  const first = world.picks[1].picks;
  const raw = (p) => world.live[1].elements[p.element - 1].stats.total_points;
  const previous = first.reduce((sum, p) => sum + p.multiplier * raw(p), 0);
  const bench = first.filter((p) => !p.multiplier).reduce((sum, p) => sum + raw(p), 0);
  for (const row of [history[0], world.picks[1].entry_history]) {
    Object.assign(row, { points: previous, total_points: previous, points_on_bench: bench });
  }
  const total = previous + points;
  for (const el of world.bootstrap.elements) {
    el.event_points = players[el.id - 1].stats.total_points;
    el.total_points = world.live[1].elements[el.id - 1].stats.total_points + el.event_points;
  }
  for (const history of [world.picks[2].entry_history, world.history[world.entry.id].current[1]]) {
    Object.assign(history, { points, total_points: total, points_on_bench: before ? 0 : 8 });
  }
  Object.assign(world.entry, { summary_event_points: points, summary_overall_points: total });
  const rows = world.standings.standings.results;
  Object.assign(rows[0], { event_total: points, total });
  const rival = rows[1];
  const rivalHistory = world.history[rival.entry].current;
  rival.total = rivalHistory[0].points + rivalHistory[1].points;
  rivalHistory[0].total_points = rivalHistory[0].points;
  rivalHistory[1].total_points = rival.total;
  rows.sort((a, b) => b.total - a.total);
  rows.forEach((row, i) => { row.rank = row.rank_sort = i + 1; });
  world.entry.leagues.classic[0].entry_rank = rows.find((r) => r.entry === world.entry.id).rank;
}

export function previewWorld(dataset, now = NOW) {
  if (!datasets.includes(dataset)) throw Error('Velg datasett fra ' + datasets.join(', '));
  const world = buildWorld({ now });
  if (dataset === 'stor' || dataset === 'utvidet') extend(world, dataset === 'stor' ? 480 : 120);
  if (['frist', 'overgang', 'avspark', 'live', 'ferdig'].includes(dataset)) transfer(world);
  if (dataset === 'ufullstendig') {
    transfer(world);
    matchday(world, 'ferdig');
    world.bootstrap.fixturesComplete = false;
    const matches = world.fixtures.filter((f) => f.event === 3);
    matches[0].event = null;
    world.fixtures.splice(world.fixtures.indexOf(matches[1]), 1);
  }
  if (dataset === 'frist') {
    matchday(world, 'ferdig');
    deadline(world);
  }
  if (['avspark', 'live', 'ferdig'].includes(dataset)) matchday(world, dataset);
  if (dataset === 'sesongslutt') {
    world.bootstrap.events.splice(2);
    world.fixtures = world.fixtures.filter((f) => f.event <= 2);
  }
  return world;
}
