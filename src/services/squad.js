import {
  getPicks, getPicksHistoric, getEntryHistory, getEntryTransfers, isStale,
} from './fplClient.js';
import { byId, resolvedGw, resolvePicks, transferOutCandidates, transferInCandidates, captainSuggestions } from './analysis.js';
import { RULES, roundContext, timestamp, fixturesComplete } from './season.js';
import { buildPurchases, sellingPrice, sortedTransfers, transferGaps, validPrice } from './pricing.js';
import { buildFtLedger } from './scenarios.js';

export function applyTransfers(picks, moves = []) {
  const list = (picks?.picks ?? []).map(p => ({ ...p }));
  const initialBank = picks?.entry_history?.bank;
  let bank = Number.isInteger(initialBank) && initialBank >= 0 ? initialBank : null;
  let conflict = false;
  const ordered = moves.slice().sort((a,b) => timestamp(a.time) - timestamp(b.time));
  for (const t of ordered) {
    const slot = list.find(p => p.element === t.element_out);
    if (!slot || !Number.isInteger(t.element_in) || list.some(p => p.element === t.element_in)) {
      conflict = true;
      break;
    }
    slot.element = t.element_in;
    bank = Number.isSafeInteger(bank) && validPrice(t.element_out_cost) && validPrice(t.element_in_cost)
      ? bank + t.element_out_cost - t.element_in_cost : null;
  }
  return {
    ...picks, picks: list, conflict, active_chip: null,
    entry_history: { ...picks?.entry_history, bank: Number.isSafeInteger(bank) && bank >= 0 && !conflict ? bank : null },
  };
}

function validSquad(picks, resolved) {
  const starters = resolved.filter(slot => slot.pick.position <= RULES.starters);
  return starters.length === RULES.starters && RULES.minimum.every((n,i) => {
    const count = starters.filter(s => s.player.element_type === i+1).length;
    return i === 0 ? count === n : count >= n;
  }) && resolved.length === RULES.squad.reduce((n,m) => n+m,0)
    && RULES.squad.every((n,i) => resolved.filter(s => s.player.element_type === i+1).length === n)
    && picks.picks.every(p => p.position >= 1 && p.position <= resolved.length)
    && ['is_captain','is_vice_captain'].every(role => picks.picks.filter(p => p[role]).length === 1)
    && !picks.picks.some(p => (p.is_captain && p.is_vice_captain)
      || (p.position > RULES.starters && (p.is_captain || p.is_vice_captain)));
}

export async function squadFor(bootstrap, teamId) {
  const context = roundContext(bootstrap);
  const publishedGw = resolvedGw(bootstrap.events);
  const target = context.nextGw;
  const [current, history, transfers] = await Promise.all([
    publishedGw > 0 ? getPicks(teamId, publishedGw).catch(() => null) : null,
    getEntryHistory(teamId).catch(() => null),
    getEntryTransfers(teamId).catch(() => null),
  ]);
  const empty = { history, transfers, basis: null, picks: null, current, purchases: new Map(), freeTransfers: null };
  if (!current) {
    if (publishedGw < 2) return empty;
    const previousGw = publishedGw - 1;
    const picks = await getPicksHistoric(teamId, previousGw).catch(() => null);
    if (!picks) return empty;
    return {
      ...empty, picks, squad: resolvePicks(picks.picks, byId(bootstrap.elements)).sort((a,b) => a.pick.position - b.pick.position),
      basis: { sourceGw: previousGw, gw: previousGw, inherited: false, kind: 'published',
        warning: 'Venter på publisering av troppen i runde ' + publishedGw },
    };
  }
  const reset = current.active_chip === 'freehit' || history?.chips?.some(c => c.event === publishedGw && c.name === 'freehit');
  const sourceGw = target && reset ? publishedGw - 1 : publishedGw;
  const source = sourceGw === publishedGw ? current : await getPicksHistoric(teamId, sourceGw).catch(() => null);
  const elementsById = byId(bootstrap.elements);
  const upcoming = transfers?.filter(t => t.event === target) ?? [];
  const malformed = upcoming.some(t => !Number.isFinite(timestamp(t.time)) ||
    (t.entry != null && t.entry !== teamId) || !elementsById.has(t.element_in));
  const canEstimate = target === publishedGw + 1 && source && !malformed && transfers != null &&
    ![source, transfers, current, bootstrap].some(isStale);
  const estimate = canEstimate ? applyTransfers(source, upcoming) : null;
  const inherited = Boolean(estimate && !estimate.conflict);
  const picks = inherited ? estimate : current;
  const squad = resolvePicks(picks.picks, elementsById).sort((a,b) => a.pick.position - b.pick.position);
  const complete = validSquad(picks, squad);
  const warning = !transfers || isStale(transfers) || malformed || estimate?.conflict ? 'Bytter kunne ikke kontrolleres'
    : !complete ? 'Ufullstendig tropp eller ukjente roller'
    : !source ? 'Varig tropp etter Free Hit er ukjent'
    : [current, source, bootstrap].some(isStale) ? 'Venter på ferske lagdata'
    : !context.rulesVerified ? 'Sesongreglene er ikke bekreftet'
    : !Array.isArray(history?.chips) || isStale(history) ? 'Byttehistorikken er ufullstendig'
    : context.uncertain ? 'Venter på bekreftet frist' : null;
  const basis = {
    kind: inherited ? 'estimated' : 'published', inherited,
    warning: warning ?? (inherited && picks.entry_history.bank == null ? 'Bank ukjent. Sjekk saldo og byttepriser hos FPL' : null),
    gw: inherited ? target : publishedGw, sourceGw: inherited ? sourceGw : publishedGw,
  };
  const ledger = buildFtLedger({ history, chips: history?.chips });
  const freeTransfers = inherited && !warning && ledger.valid && ledger.byGw.size === publishedGw && !transferGaps(transfers, history).size
    ? Math.max(0, ledger.next - upcoming.length) : null;
  const first = sourceGw === 1 ? source : await getPicksHistoric(teamId, 1).catch(() => null);
  const moves = sortedTransfers(transfers).filter(t => t.event <= basis.gw);
  const ownershipValid = !transferGaps(moves, history).size && moves.every((t,i) => (t.entry == null || t.entry === teamId)
    && Number.isFinite(timestamp(t.time)) && (i === 0 || t.event !== moves[i-1].event ||
      timestamp(t.time) !== timestamp(moves[i-1].time) || t.element_out !== moves[i-1].element_in));
  const purchases = warning || !ownershipValid || (!inherited && reset) ? new Map() :
    buildPurchases({ transfers: moves, chips: history.chips, gw1Picks: first, elements: bootstrap.elements });
  // Eierskap må stemme for den enkelte spilleren. Et feilført historisk
  // kjøp skal ikke endre salgssummen til en uavhengig spiller.
  if (first && purchases.size) {
    const owned = new Set(first.picks.map(p => p.element));
    const temporary = new Set(history.chips.filter(c => c.name === 'freehit').map(c => c.event));
    for (const m of moves) {
      if (temporary.has(m.event)) continue;
      if (!owned.delete(m.element_out) || owned.has(m.element_in)) purchases.delete(m.element_in);
      owned.add(m.element_in);
    }
    for (const id of purchases.keys()) if (!owned.has(id)) purchases.delete(id);
  }
  return {
    ...empty, basis, picks, squad, purchases, freeTransfers, bootstrap, elements: bootstrap.elements,
    moves: inherited ? upcoming : null, canAdvise: inherited && complete && context.rulesVerified,
    bank: !warning && Number.isInteger(picks.entry_history?.bank) ? picks.entry_history.bank : null,
  };
}

export function recommendationsFor(team, fixtures) {
  if (!team?.canAdvise || isStale(fixtures) || !fixturesComplete(team.bootstrap, fixtures)) return null;
  const { basis, purchases, bank, elements } = team;
  const squad = team.squad.map(s => s.player);
  const ids = new Set(squad.map(p => p.id));
  const clubs = byId(team.bootstrap.teams);
  return {
    basis, captains: captainSuggestions(squad, fixtures, basis.gw),
    transfers: transferOutCandidates(squad, fixtures, basis.gw).map(out => {
      const sale = sellingPrice(purchases.get(out.player.id)?.buyCost, out.player.now_cost);
      return {
        out, sale,
        inn: transferInCandidates(out.player, elements, ids, bank, fixtures, basis.gw, 3, sale, clubs),
      };
    }),
  };
}
