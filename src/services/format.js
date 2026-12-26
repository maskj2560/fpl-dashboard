// Formatering for visning — norsk tid og tall.
import config from '../config.js';

const dateTime = new Intl.DateTimeFormat('nb-NO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: config.tz,
});

const number = new Intl.NumberFormat('nb-NO');

const offset = new Intl.DateTimeFormat('en-GB', { timeZone: config.tz, timeZoneName: 'longOffset' });

export function formatDateTime(iso) {
  const ms = iso == null ? NaN : new Date(iso).getTime();
  if (!Number.isFinite(ms)) return '–';
  const local = dateTime.format(ms);
  // Ved overgang til vintertid i Oslo forekommer én lokal time to ganger.
  // Bruk tidssonedata for selve tidspunktet, også hvis fristen flyttes.
  const hour = 60 * 60_000;
  if (local !== dateTime.format(ms - hour) && local !== dateTime.format(ms + hour)) return local;
  const zone = offset.formatToParts(ms).find(part => part.type === 'timeZoneName').value;
  return local + ' (' + zone.replace('GMT', 'UTC') + ')';
}

// Intl grupperer med NBSP. Vanlige mellomrom lar lange tall brekke MELLOM
// siffergruppene i stedet for å sprenge kortet, og `white-space: nowrap`
// på `.num` holder tabellcellene hele.
const groupSpace = (s) => s.replace(/[\u00A0\u202F]/g, ' ');

export function formatNumber(n) {
  return Number.isFinite(n) ? groupSpace(number.format(n)) : '–';
}

/** FPL-ens eventnavn på norsk: «Gameweek 1» → «Runde 1». Annet uendret. */
export function formatEventName(name) {
  return String(name ?? '').replace(/^Gameweek\s+/i, 'Runde ');
}

const day = new Intl.DateTimeFormat('nb-NO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: config.tz,
});

const time = new Intl.DateTimeFormat('nb-NO', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: config.tz,
});

/** «fredag 21. august» */
export function formatDay(iso) {
  return iso != null && Number.isFinite(new Date(iso).getTime()) ? day.format(new Date(iso)) : '–';
}

const newsDate = new Intl.DateTimeFormat('nb-NO', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: config.tz,
});

export function formatNewsDate(iso) {
  return iso && Number.isFinite(Date.parse(iso)) ? newsDate.format(new Date(iso)) : null;
}

/** «19:30» */
export function formatTime(iso) {
  return iso != null && Number.isFinite(new Date(iso).getTime()) ? time.format(new Date(iso)) : '–';
}

/** Poengdifferanse med fortegn og norsk komma: +10, −4, −1,3. */
export function formatSigned(n) {
  if (!Number.isFinite(n)) return '–';
  const rounded = Math.round(n * 10) / 10;
  const abs = groupSpace(Math.abs(rounded).toLocaleString('nb-NO'));
  if (rounded > 0) return `+${abs}`;
  if (rounded < 0) return `−${abs}`;
  return '0';
}
