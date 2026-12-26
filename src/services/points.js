// Alle sammenligninger bruker samme runder og samme råpoeng, også ved 0.
const values = new WeakMap();
function rawPoints(live, id) {
  if (!live) return null;
  if (!values.has(live)) {
    const byId = new Map();
    for (const e of live.elements ?? []) {
      const points = e.stats?.total_points;
      byId.set(e.id, Number.isFinite(points) && !byId.has(e.id) ? points : null);
    }
    values.set(live, byId);
  }
  return values.get(live).get(id) ?? null;
}

export const sum = xs => xs.every(Number.isFinite) ? xs.reduce((s,n) => s+n, 0) : null;

export function candidatePoints({ id, from, to, liveByGw }) {
  const perGw = [];
  for (let gw = from; gw <= to; gw++) perGw.push({ gw, p: rawPoints(liveByGw.get(gw), id) });
  const missing = perGw.filter(x => x.p == null).map(x => x.gw);
  const expected = perGw.length;
  return { points: sum(perGw.map(x => x.p)), perGw, coverage: { observed: expected - missing.length, expected, missing } };
}

export function comparePoints(innId, outId, from, to, liveByGw) {
  const perGw = [];
  const missing = [];
  let commonDiff = 0;
  for (let gw = from; gw <= to; gw++) {
    const inn = rawPoints(liveByGw.get(gw), innId);
    const ut = rawPoints(liveByGw.get(gw), outId);
    const diff = inn == null || ut == null ? null : inn - ut;
    if (diff == null) missing.push(gw);
    else commonDiff += diff;
    perGw.push({ gw, inn, ut, diff, cum: missing.length ? null : commonDiff });
  }
  const expected = perGw.length;
  return {
    coverage: { observed: expected - missing.length, expected, missing },
    commonDiff: expected > missing.length ? commonDiff : null,
    diff: missing.length ? null : commonDiff, perGw,
    innPoints: sum(perGw.map(r => r.inn)), utPoints: sum(perGw.map(r => r.ut)),
  };
}
