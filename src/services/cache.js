// Generisk TTL-cache med stale-while-revalidate og in-flight dedup.
// Utløpt verdi serveres umiddelbart mens ny hentes i bakgrunnen; N samtidige
// kall til samme nøkkel gir ett fetcher-kall. Etter en mislykket henting
// ventes FAILURE_BACKOFF_MS før ny revalidering av samme nøkkel — stale
// verdi serveres fortsatt umiddelbart i mellomtiden.

const FAILURE_BACKOFF_MS = 30_000;

const store = new Map(); // key -> { value, expiresAt }
const inFlight = new Map(); // key -> Promise
const lastFailedAt = new Map(); // key -> tidspunkt for siste mislykkede henting

let now = () => Date.now();

export async function getOrFetch(key, fetcher, { ttl, observe, fresh = false }) {
  const entry = store.get(key);

  const record = row => observe?.(metadata(row));
  if (entry) record(entry);

  if (entry && entry.expiresAt > now()) {
    return entry.value;
  }

  if (entry) {
    // En jobb som bare går én gang i timen må kunne bruke den nye verdien
    // i samme kjøring. Nettsiden kan fortsatt vise den gamle mens vi venter.
    const failedAt = lastFailedAt.get(key);
    if (failedAt !== undefined && now() - failedAt < FAILURE_BACKOFF_MS) {
      if (fresh) throw new Error('Venter på ny oppdatering etter kildefeil');
      return entry.value;
    }
    if (!fresh) {
      fetchDeduped(key, fetcher, ttl).catch(() => {});
      return entry.value;
    }
  }

  const value = await fetchDeduped(key, fetcher, ttl);
  const loaded = store.get(key);
  if (loaded?.value === value) record(loaded);
  return value;
}

function fetchDeduped(key, fetcher, ttl) {
  let promise = inFlight.get(key);
  if (!promise) {
    const start = generation;
    promise = (async () => {
      try {
        const value = await fetcher();
        if (generation !== start) return value;
        store.set(key, { value, expiresAt: now() + ttl, fetchedAt: now() });
        lastFailedAt.delete(key);
        return value;
      } catch (err) {
        if (generation !== start) throw err;
        const old = store.get(key);
        if (old) old.error = String(err?.category ?? err?.status ?? 'nettverk');
        lastFailedAt.set(key, now());
        throw err;
      } finally {
        if (generation === start) inFlight.delete(key);
      }
    })();
    inFlight.set(key, promise);
  }
  return promise;
}

/** Venter på alle pågående bakgrunnsoppdateringer (for tester). */
export async function _flush() {
  await Promise.allSettled([...inFlight.values()]);
}

/** Overstyrer klokken (for tester). null = tilbake til Date.now. */
export function _setNow(fn) {
  now = fn ?? (() => Date.now());
}

let generation = 0;
function metadata(row) {
  return {
    fetchedIso: new Date(row.fetchedAt).toISOString(),
    ageSec: Math.round((now() - row.fetchedAt) / 1000),
    stale: row.expiresAt <= now(), error: row.error ?? null,
  };
}

export function peek(key, observe) {
  const row = store.get(key);
  if (!row || row.expiresAt <= now()) return null;
  observe?.(metadata(row));
  return row.value;
}

export function clear() {
  generation++;
  store.clear();
  inFlight.clear();
  lastFailedAt.clear();
}

// Uidentifiserte sesonger kan bare brukes med ett bootstrap-svar. Frigjør
// gamle nøkler ved bytte, uten å røre kjente sesonger eller RSS.
export function dropPrefix(prefix) {
  for (const map of [store, lastFailedAt]) {
    for (const key of map.keys()) if (key.startsWith(prefix)) map.delete(key);
  }
}

/** Alder i ms på cachet verdi for nøkkelen, null når den ikke finnes. */
export function ageOf(key) {
  const entry = store.get(key);
  return entry ? now() - entry.fetchedAt : null;
}
