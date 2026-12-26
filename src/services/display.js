// Bare visning. Behold FPLs rå tall i data-attributter, API og skjemaer.
import { decimal } from './season.js';
import { formatNumber, formatSigned } from './format.js';

const tenths = new Intl.NumberFormat('nb-NO', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const group = text => text.replaceAll(' ', '\u00a0');
export const number = value => group(formatNumber(decimal(value)));
export const signed = value => group(formatSigned(decimal(value)));

export function one(value) {
  const n = decimal(value);
  return n == null ? '–' : tenths.format(n);
}

export function price(value) {
  return Number.isInteger(value) ? one(value / 10) : '–';
}

// Ulike managere kan bruke samme kilde. Samle like kilde/runde-par,
// behold eldste hentetid og skill feil fra en vellykket tom liste.
export function sourceGroups(sources) {
  const groups = new Map();
  for (const source of sources) {
    const key = source.family + '/' + source.gw;
    const row = groups.get(key) ?? {
      label: source.label, gw: source.gw, requests: 0, failures: 0,
      stale: false, fetchedIso: null, count: null, error: null,
    };
    row.requests++;
    row.count = row.requests === 1 ? source.count : null;
    if (source.error) {
      row.failures++;
      row.error = row.error && row.error !== source.error ? 'mixed' : source.error;
    }
    if (source.stale) row.stale = true;
    if (source.fetchedIso && (!row.fetchedIso || source.fetchedIso < row.fetchedIso)) {
      row.fetchedIso = source.fetchedIso;
    }
    groups.set(key, row);
  }
  return [...groups.values()];
}

// Begge alternativene må kunne sammenlignes på samme grunnlag.
export function scenarioComparison({ plan, actual }) {
  const complete = plan.diff != null && actual.diff != null;
  const net = complete && plan.cost != null && actual.cost != null;
  return {
    net,
    complete,
    values: [plan, actual].map(row => net ? row.diff - row.cost : row.diff),
  };
}

// De samme forhåndsberegnede begrunnelsene brukes også av andre kanaler.
export function reason(text) {
  return text.replace('Tøff fixture-run', 'Vanskelige kamper')
    .replace(/(\d+)\.(\d+)/g, '$1,$2');
}

// Flere signaler kan gjelde samme spiller. Behold risikotypene og én vei videre.
export function byPlayer(findings) {
  const groups = new Map();
  for (const { type, player, detail } of findings) {
    const key = player.id ?? player.name;
    const group = groups.get(key) ?? { player, types: new Set(), details: new Set() };
    group.types.add(type);
    group.details.add(detail);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function interval(from, to) {
  return from === to ? String(from) : from + '–' + (to ?? 'ukjent slutt');
}
