import { roundAwards } from './world.mjs';
import { buildWorld, TEAM_ID, RIVAL_ID } from '../../test/fixtures/fpl-world.js';

const MIN = 60_000;
const DAY = 1440 * MIN;
const deadline = Date.parse('2026-09-12T12:00:00Z');
const iso = ms => new Date(ms).toISOString();
export const moments = {
  U01: deadline - 2 * DAY, U02: deadline - DAY,
  'U02+': deadline - 14 * 60 * MIN, U03: deadline - 12 * 60 * MIN,
  U04: deadline - 15 * MIN, 'U05-': deadline - 1000, U05: deadline,
  'U05+': deadline + 1000, U06: deadline + 20 * MIN,
  'U07-': deadline + 165 * MIN, U07: deadline + 170 * MIN,
  U08: deadline + 240 * MIN, U09: deadline + 2 * DAY + 420 * MIN,
  U10: deadline + 3 * DAY, U11: deadline + 7 * DAY + 60 * MIN,
  U12: deadline + 7 * DAY + 75 * MIN,
};

function schedule(world) {
  const { now, bootstrap, fixtures } = world;
  const current = now < moments['U07-'] ? 2 : now < moments.U11 ? 3 : 4;
  for (const e of bootstrap.events) {
    const finished = e.id < 3 || (e.id === 3 && now >= moments.U09);
    Object.assign(e, {
      deadline_time: iso(deadline + (e.id - 3) * 7 * DAY),
      is_current: e.id === current, is_previous: e.id === current - 1, is_next: e.id === current + 1,
      finished, data_checked: finished && (e.id !== 3 || now >= moments.U10),
    });
  }
  for (const f of fixtures) {
    // Utgangspunktets rotasjon gjentar lagpar. Behold hjemme/borte, fordel motstanderne.
    const shift = ({ 1: 4, 4: 4, 5: 8 })[f.event] ?? 0;
    f.team_a = (f.team_a - 1 + shift) % 20 + 1;
    // L17 står over. L01 spiller først mot L02, senere mot L18.
    if (f.id === 28) f.team_h = 1;
    const delay = f.event !== 3 || [21, 22, 30].includes(f.id) ? 0
      : f.id === 28 ? (now >= moments.U04 ? 2 * DAY + 180 * MIN : 2 * DAY) : DAY;
    const start = Date.parse(bootstrap.events[f.event - 1].deadline_time) + 90 * MIN + delay;
    const started = now >= start;
    const finished = now >= start + 110 * MIN;
    Object.assign(f, {
      kickoff_time: iso(start), started, finished, finished_provisional: finished,
      minutes: finished ? 90 : started ? Math.floor((now - start) / MIN) - 15 : 0,
      team_h_score: !started ? null : f.id === 30 ? 2 : 1, team_a_score: started ? 1 : null,
    });
  }
  return current;
}

// Oppdiktede kildehendelser. Ingen produksjonsfunksjoner beregner fasiten.
// Vanlig kamp ender 1–1. Begge spisser scorer, hjemmelagets midtbane tar siste bonus.
function match(f, now) {
  const home = f.team_h * 4;
  const away = f.team_a * 4;
  const early = now === moments['U07-'];
  const race = f.id === 30 ? (early ? [3, 4, 8] : [4, 3, 8]) : [home, away, f.id === 28 ? away - 1 : home - 1];
  const goals = f.id === 30 ? [3, 4, 8] : f.id === 24 ? [35, 40] : [home, away];
  const assists = f.id === 30 ? [3, 4] : f.id === 24 ? [39] : [];
  const source = (identifier, ids, values = [1, 1, 1]) => {
    const stat = { identifier, h: [], a: [] };
    ids.forEach((element, i) => {
      stat[element <= home && element > home - 4 ? 'h' : 'a'].push({ element, value: values[i] });
    });
    f.stats.push(stat);
  };
  source('bps', race, [33, 30, 27]);
  if (f.finished) source('bonus', race, [3, 2, 1]);
  source('goals_scored', goals);
  source('assists', assists);
  return id => {
    if (f.id === 30 && id === 7) return [];
    const stats = [];
    const add = (identifier, value, points) => stats.push({ identifier, value, points });
    const pos = (id - 1) % 4 + 1;
    add('minutes', f.minutes, f.minutes >= 60 ? 2 : 1);
    if (goals.includes(id)) add('goals_scored', 1, pos === 3 ? 5 : 4);
    if (assists.includes(id)) add('assists', 1, 3);
    if (pos < 3 && f.id === 30 && id > 4) add('goals_conceded', 2, -1);
    // U09 har kampkilden fordelt bonus før live har inkludert den.
    const bonus = 3 - race.indexOf(id);
    if (f.finished && bonus <= 3 && !(f.id === 28 && now === moments.U09)) add('bonus', bonus, bonus);
    return stats;
  };
}

function scores(world, current) {
  const { bootstrap, now, fixtures } = world;
  const history = new Map();
  const price = el => [0, 45, 55, 70, 90][el.element_type];
  const matches = fixtures.filter(f => f.started).map(f => [f, match(f, now)]);
  for (const el of bootstrap.elements) {
    const rise = Number(el.id === 15 && now >= moments.U02);
    Object.assign(el, {
      now_cost: price(el) + rise, cost_change_start: rise,
      cost_change_event: current === 2 ? rise : 0, total_points: 0, minutes: 0, starts: 0,
      goals_scored: 0, assists: 0, clean_sheets: 0, goals_conceded: 0, bonus: 0, bps: 0,
      saves: 0, yellow_cards: 0, red_cards: 0,
    });
    el.expected_goal_involvements = (Number(el.expected_goals) + Number(el.expected_assists)).toFixed(2);
    if (el.id === 7 && now >= moments.U02 && now < moments.U10) {
      Object.assign(el, { status: 'd', news: 'Knock - 50% chance of playing', news_added: iso(moments.U02),
        [current === 2 ? 'chance_of_playing_next_round' : 'chance_of_playing_this_round']: 50 });
    }
    const rows = [];
    for (const [f, breakdown] of matches) {
      if (![f.team_h, f.team_a].includes(el.team)) continue;
      const home = f.team_h === el.team;
      const stats = breakdown(el.id);
      const row = {
        element: el.id, fixture: f.id, opponent_team: home ? f.team_a : f.team_h,
        round: f.event, was_home: home, kickoff_time: f.kickoff_time,
        value: f.event < 3 ? price(el) : el.now_cost, minutes: 0, goals_scored: 0,
        assists: 0, bonus: 0, clean_sheets: 0, goals_conceded: stats.length ? home ? 1 : f.team_h_score : 0,
        bps: f.stats[0][home ? 'h' : 'a'].find(s => s.element === el.id)?.value ?? 0,
        total_points: stats.reduce((sum, s) => sum + s.points, 0),
      };
      for (const s of stats) row[s.identifier] = s.value;
      row.starts = Number(row.minutes > 0);
      rows.push({ row, stats });
    }
    history.set(el.id, rows);
  }
  for (let gw = 1; gw <= current; gw++) {
    const elements = bootstrap.elements.map(el => {
      const rows = history.get(el.id).filter(r => r.row.round === gw);
      const stats = {};
      for (const key of ['total_points', 'minutes', 'starts', 'goals_scored', 'assists', 'bonus', 'bps', 'goals_conceded']) {
        stats[key] = rows.reduce((sum, r) => sum + r.row[key], 0);
        el[key] += stats[key];
      }
      if (gw === current) el.event_points = stats.total_points;
      el.points_per_game = el.starts ? (el.total_points / el.starts).toFixed(1) : '0';
      el.form = el.points_per_game;
      return { id: el.id, stats, explain: rows.map(r => ({ fixture: r.row.fixture, stats: r.stats })) };
    });
    world.live[gw] = { elements };
  }
  world.elementSummary = id => {
    const team = bootstrap.elements[id - 1].team;
    return {
      history_past: [], history: history.get(id).map(r => r.row),
      fixtures: fixtures.filter(f => !f.started && [f.team_h, f.team_a].includes(team))
        .map(f => ({ ...f, is_home: team === f.team_h, difficulty: team === f.team_h ? f.team_h_difficulty : f.team_a_difficulty })),
    };
  };
}

function managers(world, current) {
  const { now, history, entry, standings, transfers } = world;
  Object.assign(transfers[0], { element_in_cost: 90, element_out_cost: 90 });
  if (now >= moments['U05-']) transfers.unshift({
    entry: TEAM_ID, event: 3, element_out: 15, element_in: 39,
    element_out_cost: 70, element_in_cost: 70, time: iso(deadline - 5 * MIN),
  });
  const template = world.picks[1];
  world.rival = {};
  for (const manager of standings.standings.results) {
    const mine = manager.entry === TEAM_ID;
    const rows = history[manager.entry].current = [];
    let total = 0;
    for (let gw = 1; gw <= current; gw++) {
      const data = structuredClone(template);
      const captain = mine ? 3 : 24;
      const sub = gw === 3 && now >= moments.U10;
      if (sub) data.automatic_subs = [{ event: 3, entry: manager.entry, element_out: 7, element_in: 18 }];
      for (const p of data.picks) {
        if (mine && gw === 1 && p.element === 24) p.element = 16;
        if (mine && gw >= 3 && p.element === 15) p.element = 39;
        if ((sub || gw > 3) && p.element === 7) p.position = 13;
        if ((sub || gw > 3) && p.element === 18) p.position = 7;
        p.is_captain = p.element === captain;
        p.is_vice_captain = p.element === 11;
        p.multiplier = p.is_captain ? 2 : Number(p.position <= 11);
      }
      const raw = p => world.live[gw].elements[p.element - 1].stats.total_points;
      const points = data.picks.reduce((sum, p) => sum + p.multiplier * raw(p), 0);
      total += points;
      Object.assign(data.entry_history, {
        event: gw, points, total_points: total, bank: 15, value: !mine && gw >= 3 ? 1001 : 1000,
        overall_rank: (mine ? 400000 : 380000) - gw * 1000,
        event_transfers: Number(mine && [2, 3].includes(gw)),
        points_on_bench: data.picks.filter(p => p.multiplier === 0).reduce((sum, p) => sum + raw(p), 0),
      });
      (mine ? world.picks : world.rival)[gw] = data;
      rows.push(data.entry_history);
    }
    // U09: ligatabellen viser ennå U08 (første tre kamper), mens historikken er oppdatert.
    const lagging = now === moments.U09;
    const points = lagging ? (mine ? 44 : 42) : rows.at(-1).points;
    Object.assign(manager, { total: lagging ? rows.at(-2).total_points + points : total, event_total: points });
    if (mine) Object.assign(entry, {
      current_event: current, summary_overall_points: total,
      summary_event_points: rows.at(-1).points, summary_overall_rank: rows.at(-1).overall_rank,
    });
  }
  const list = standings.standings.results;
  list.sort((a, b) => b.total - a.total);
  list.forEach((m, i) => { m.rank = m.rank_sort = i + 1; });
  entry.leagues.classic[1].entry_last_rank = history[TEAM_ID].current.at(-2).overall_rank;
  entry.leagues.classic[0].entry_rank = list.find(m => m.entry === TEAM_ID).rank;
  entry.leagues.classic[1].entry_rank = entry.summary_overall_rank;
}

export function weekWorld(moment) {
  if (!Object.hasOwn(moments, moment)) throw Error('Velg ' + Object.keys(moments).join(', '));
  const world = buildWorld({ now: moments.U01 });
  world.now = moments[moment];
  const current = schedule(world);
  scores(world, current);
  managers(world, current);
  roundAwards(world);
  // U07-: P10 har ennå ingen live-rad. Ikke gjør dette om til null poeng.
  if (moment === 'U07-') world.live[3].elements = world.live[3].elements.filter(e => e.id !== 10);
  return world;
}

export function weekResponses({ world, served }) {
  const original = served.fetch;
  served.fetch = async (url, init) => {
    const response = await original(url, init);
    if (!response.ok) return response;
    const path = new URL(url).pathname;
    const rival = path.match(/^\/api\/entry\/(\d+)\/event\/(\d+)\/picks\/$/);
    const dream = path.match(/^\/api\/dream-team\/(\d+)\/$/);
    const body = dream ? world.dreams[dream[1]]
      : Number(rival?.[1]) === RIVAL_ID ? world.rival[rival[2]] : await response.json();
    const snapshot = structuredClone(body);
    return { ...response, json: async () => snapshot };
  };
}
