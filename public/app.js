// Delt HTML-escaping for modulene under. Escaper også anførselstegn, slik at
// verdien er trygg både som tekstinnhold og inne i et attributt.
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Synkron med services/display.js. Visning og rå sortering har ulike krav.
const display = (() => {
  const tenths = new Intl.NumberFormat('nb-NO', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const formatter = new Intl.NumberFormat('nb-NO');
  const decimal = value => typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())
    ? Number(value) : value;
  const format = (n, fmt) => Number.isFinite(n) ? fmt.format(n) : '–';
  const number = value => format(decimal(value), formatter);
  const one = value => format(decimal(value), tenths);
  const price = value => Number.isInteger(value) ? one(value / 10) : '–';
  function signed(value) {
    const n = decimal(value);
    if (!Number.isFinite(n)) return '–';
    const delta = Math.round(n * 10) / 10;
    return (delta < 0 ? '−' : delta > 0 ? '+' : '') + number(Math.abs(delta));
  }
  return { number, one, price, signed, decimal };
})();

// Sortering (v1.7.1): delt av spillertabellen og live-tabellen.
// 'num' tolker cellen som tall (ikke-tall teller som 0), 'text' bruker norsk locale.
function compareCells(av, bv, type) {
  return type === 'num'
    ? (parseFloat(av) || 0) - (parseFloat(bv) || 0)
    : av.localeCompare(bv, 'nb');
}

// Filterfasiten for spillertabellen: alle aktive filtre må treffe raden.
// ds er radens dataset (name/pos/team/price/status), f de valgte filtrene.
function sortCellDirection(av, bv, type, dir) {
  if (type === 'num') {
    const known = value => Number.isFinite(display.decimal(value));
    if (known(av) !== known(bv)) return known(av) ? -1 : 1;
    if (!known(av)) return 0;
  }
  const cmp = compareCells(av, bv, type);
  return dir === 'descending' ? -cmp : cmp;
}

function rowMatchesFilters(ds, f) {
  return (
    (!f.q || ds.name.includes(f.q)) &&
    (!f.pos || ds.pos === f.pos) &&
    (!f.team || ds.team === f.team) &&
    (!Number.isFinite(f.maxPrice) || parseFloat(ds.price) <= f.maxPrice) &&
    (!f.status || ds.status === f.status)
  );
}

// Spillerkortet (v1.8.0): ren strengbygger, testet uten DOM. ALT som kommer
// fra FPL escapes — navn, nyhetstekst og motstandere. shirtHtml er derimot
// server-rendret av clubAssets-vokteren (en klonet <template>) og settes inn rå.
const DODBALL_ETIKETTER = [
  ['straffer', 'Straffer'],
  ['hjorner', 'Hjørner/indirekte'],
  ['frispark', 'Direkte frispark'],
];

/**
 * Nyhetslinja i kortet: teksten, når FPL meldte den, og en lenke til klubbens
 * egen sak når `scout_news_link` finnes. Serveren slipper bare https gjennom.
 */
function nyhetsLinje(d) {
  if (!d.nytt) return '';
  const e = escapeHtml;
  const naar = d.nyttMeldt ? ' — meldt ' + e(d.nyttMeldt) : '';
  const kilde = d.nyttKilde
    ? ' · <a href="' + e(d.nyttKilde) + '" rel="noopener noreferrer" target="_blank">Kilde</a>'
    : '';
  return '<p class="dim">' + e(d.nytt) + naar + kilde + '</p>';
}

function playerCardHtml(d, shirtHtml) {
  const e = escapeHtml;
  const n = value => e(display.number(value));
  const price = value => Number.isFinite(display.decimal(value)) ? '£' + display.one(value) + ' mill.' : 'Ukjent pris';
  const stat = (navn, verdi, stor) =>
    '<div class="kort-stat' + (stor ? ' kort-stat--stor' : '') + '"><span class="kort-stat-navn">' + e(navn) +
    '</span><span class="kort-stat-val">' + e(verdi) + '</span></div>';

  // Fullt navn står i tittelen. Ta med radnavnet når det ikke finnes der.
  let html = d.sources?.some(source => source.stale || source.error)
    ? '<p class="source-warning">Spillerkortet har eldre eller ufullstendige data. Se kildene nedenfor.</p>' : '';
  html += '<div class="kort-topp">' + (shirtHtml || '') +
    '<div>' +
    (d.navn && d.fulltNavn && !d.fulltNavn.includes(d.navn) ? '<strong>' + e(d.navn) + '</strong>' : '') +
    '<p class="dim">' + e(d.lag?.navn || 'Ukjent klubb') + ' · ' + e(d.posisjon ?? 'Ukjent posisjon') +
    ' · ' + e(price(d.pris)) + '</p>' +
    '<p><span class="status status-' + e(d.statusKode ?? d.status) + '">' + e(d.statusTekst ?? 'Ukjent status') + '</span>' +
    (d.spillesjanse == null || d.motstrid ? '' : ' <span class="dim">' + e(d.spillesjanse) + ' % sjanse</span>') +
    '</p>' + nyhetsLinje(d) +
    '</div></div>';

  // Rank blant spillerne på samme posisjon (v1.14.0) — «nr. 4 av alle
  // midtbaner på form» er billigere å lese enn å sortere seg fram til det.
  if (d.rangering?.form.nr != null) {
    const r = d.rangering;
    const deler = [
      'Form nr. ' + e(r.form.nr) + ' av ' + e(r.form.av) + ' ' + e(r.posisjonFlertall),
      r.poengPerKamp == null ? null : 'P/K nr. ' + e(r.poengPerKamp),
      r.eid == null ? null : 'Eid nr. ' + e(r.eid),
      r.pris == null ? null : 'Pris nr. ' + e(r.pris),
    ].filter(Boolean);
    html += '<p class="dim">' + deler.join(' · ') + '</p>';
  }

  html += '<div class="kort-stats kort-stats--primar">' +
    stat('Form', display.one(d.form), true) + stat('Poeng', display.number(d.totalPoeng), true) +
    stat('Per kamp', display.one(d.poengPerKamp), true) + '</div>' +
    '<div class="kort-stats">' +
    stat('Eierandel (%)', display.one(d.eid)) + stat('xG', display.number(d.xg)) +
    stat('xA', display.number(d.xa)) + stat('Minutter', display.number(d.minutter)) + '</div>';

  // Statraden som faktisk sier noe om posisjonen (v1.14.0). 0 vises — det er
  // en ekte verdi, ikke manglende data.
  if (d.stats && d.stats.length > 0) {
    html += '<div class="kort-stats">' + d.stats.map((s) => stat(s.navn, display.number(s.verdi))).join('') + '</div>';
  }

  // Forsvarsbidrag (v1.14.0): poenggivende fra 2025/26 — 2 p ved 10 (forsvar)
  // eller 12 (midt, spiss) i én kamp. Vises bare når spilleren faktisk har noe.
  if (d.forsvar && d.forsvar.dc > 0) {
    html += '<p class="kort-dc">Forsvarsbidrag <strong>' + e(d.forsvar.dc) + '</strong> ' +
      '<span class="dim">(CBI ' + n(d.forsvar.cbi) + ' · Rec ' + n(d.forsvar.rec) +
      ' · Tk ' + n(d.forsvar.tk) + ') · ' + n(d.forsvar.per90) + ' per 90</span></p>' +
      '<p class="hint">Gir 2 poeng i en kamp med 10 bidrag (forsvarere) eller 12 (midtbane og spisser).</p>';
  }

  // Låneklausul (v1.14.0): rundene spilleren ikke får møte moderklubben sin.
  if (d.klausuler && d.klausuler.length > 0) {
    const r = d.klausuler.map(String);
    const liste = r.length === 1 ? r[0] : r.slice(0, -1).join(', ') + ' og ' + r[r.length - 1];
    html += '<p class="dim">Låneklausul: kan ikke spille runde ' + e(liste) + '</p>';
  }

  const roller = DODBALL_ETIKETTER.filter(([key]) => d.dodball && d.dodball[key] != null);
  if (roller.length > 0) {
    html += '<h3>Dødball</h3><ul class="kort-dodball">' +
      roller.map(([key, label]) =>
        '<li>' + e(label) + ': ' + e(d.dodball[key]) + '. valg</li>').join('') +
      '</ul>';
  }

  html += '<details><summary><h3>Siste kamper</h3></summary>';
  if (d.sisteKamper.length === 0) {
    html += '<p class="empty">Ingen spilte kamper ennå.</p>';
  } else {
    html += '<div class="table-scroll"><table class="data"><caption class="sr-only">Siste kamper</caption><thead><tr>' +
      '<th>Runde</th><th>Mot</th><th class="num">P</th><th class="num">Min</th>' +
      '<th class="num">Mål</th><th class="num">A</th><th class="num">xG</th>' +
      '<th class="num">xA</th><th class="num">Bonus</th><th class="num">Pris</th></tr></thead><tbody>' +
      d.sisteKamper.map((k) =>
        '<tr><td>' + n(k.runde) + '</td><td>' + e(k.motstander || '–') +
        (k.hjemme == null ? '' : ' <span class="dim">' + (k.hjemme ? 'H' : 'B') + '</span>') +
        '</td><td class="num"><strong>' + n(k.poeng) + '</strong></td>' +
        '<td class="num">' + n(k.minutter) + '</td><td class="num">' + n(k.mal) + '</td>' +
        '<td class="num">' + n(k.assists) + '</td><td class="num">' + n(k.xg) + '</td>' +
        '<td class="num">' + n(k.xa) + '</td><td class="num">' + n(k.bonus) + '</td>' +
        '<td class="num">' + (k.pris == null ? '–' : e(price(k.pris))) + '</td></tr>').join('') +
      '</tbody></table></div>';
  }

  // Tidligere sesonger (v1.14.0): history_past lå i element-summary uten å bli
  // lest. Prisreisen start_cost → end_cost sier hvor markedet endte forrige år.
  html += '</details><details><summary><h3>Tidligere sesonger</h3></summary>';
  if (!d.sesonger || d.sesonger.length === 0) {
    html += '<p class="empty">Ingen sesonghistorikk registrert hos FPL.</p>';
  } else {
    html += '<div class="table-scroll"><table class="data"><caption class="sr-only">Tidligere sesonger</caption><thead><tr>' +
      '<th>Sesong</th><th class="num">P</th><th class="num">Min</th><th class="num">Mål</th>' +
      '<th class="num">A</th><th class="num">Nullere</th><th class="num">Bonus</th>' +
      '<th class="num">Pris</th></tr></thead><tbody>' +
      d.sesonger.map((s) =>
        '<tr><td>' + e(s.sesong) + '</td><td class="num"><strong>' + n(s.poeng) + '</strong></td>' +
        '<td class="num">' + n(s.minutter) + '</td><td class="num">' + n(s.mal) + '</td>' +
        '<td class="num">' + n(s.assists) + '</td><td class="num">' + n(s.nullere) + '</td>' +
        '<td class="num">' + n(s.bonus) + '</td><td class="num">' +
        (s.prisStart == null && s.prisSlutt == null ? '–' : e(display.one(s.prisStart) + ' → ' + display.one(s.prisSlutt))) +
        '</td></tr>').join('') +
      '</tbody></table></div>';
  }

  html += '</details><details open><summary><h3>Neste kamper</h3></summary>';
  if (d.nextGw && (!d.scheduleComplete || d.nextMatches !== 1)) {
    html += '<p class="source-warning">' + fixtureLabel(d.nextGw, d.nextMatches, d.scheduleComplete) + '</p>';
  }
  if (d.kommende.length === 0) {
    html += '<p class="empty">Ingen kommende kamper å vise.</p>';
  } else {
    html += '<ul class="kort-kommende">' + d.kommende.map((k) =>
      '<li><span class="dim">R' + n(k.runde) + '</span> ' +
      '<span class="fdr fdr-' + e(k.fdr) + '">' + e(k.motstander || '–') + ' ' +
      (k.hjemme ? 'H' : 'B') + '</span></li>').join('') + '</ul>';
  }

  html += '</details>';
  const sources = d.sources ?? [];
  if (sources.length) {
    const time = new Intl.DateTimeFormat('nb-NO', {
      dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Oslo',
    });
    html += '<details class="sources"><summary>Kilder og tidspunkt</summary><ul>' +
      sources.map(source => {
        const fetched = Date.parse(source.fetchedIso);
        return '<li><strong>' + e(source.label) + '</strong>' +
          (source.error ? 'Kunne ikke hente nye data. ' : '') +
          (Number.isFinite(fetched)
            ? (source.stale ? 'Eldre tall fra ' : 'Hentet ') + e(time.format(fetched)) : '') + '</li>';
      }).join('') + '</ul></details>';
  }
  return html;
}

// Spillerduellen (v1.8.0). Alt bygges av radenes data-attributter — ingen
// nettverkskall. Tallene er FPL-strenger: parseFloat brukes KUN til å
// sammenligne, cellene viser strengen slik FPL skrev den.
/**
 * Henter drakt-markupen for et lag fra <template>-elementene som serveren
 * rendret via clubAssets-vokteren. Delt av spillerkortet (Modul 9) og
 * duellen (Modul 10) — klienten skriver aldri en <img> i blinde.
 */
/**
 * FPLs poengoppdeling som én linje: «Minutter 90′ +2 · Mål ×2 +8 · Bonus +3».
 * Minutter får apostrof. Antallet vises bare når det sier noe poengsummen ikke
 * gjør — bonus er 3 poeng for 3 bonus, og «×3» der er bare støy.
 */
function explainText(explain) {
  if (!explain || explain.length === 0) return '';
  return explain
    .map(function (r) {
      const poeng = (r.points < 0 ? '−' : '+') + display.number(Math.abs(r.points));
      if (r.label === 'Minutter') return r.label + ' ' + display.number(r.value) + '′ ' + poeng;
      const antall = r.value > 1 && r.value !== r.points ? ' ×' + display.number(r.value) : '';
      return r.label + antall + ' ' + poeng;
    })
    .join(' · ');
}

function shirtTemplate(lagId, erKeeper) {
  if (lagId == null || lagId === '') return null;
  const attr = erKeeper ? 'data-shirt-keeper' : 'data-shirt';
  return document.querySelector('template[' + attr + '="' + lagId + '"]');
}

const DUELL_RADER = [
  ['pris', 'Pris', 'lav'],
  ['form', 'Form', 'hoy'],
  ['poeng', 'Poeng', 'hoy'],
  ['pk', 'Poeng per kamp', 'hoy'],
  ['eid', 'Eid %', 'hoy'],
  ['xg', 'xG', 'hoy'],
  ['xa', 'xA', 'hoy'],
  ['min', 'Minutter', 'hoy'],
  ['bonus', 'Bonus', 'hoy'],
  ['straffer', 'Straffer', 'rolle'],
  ['hjorner', 'Hjørner / indirekte', 'rolle'],
  ['frispark', 'Direkte frispark', 'rolle'],
];

function duelStatus(count) {
  return { enabled: count === 2, tekst: count + ' av 2 valgt' };
}

/**
 * Duellen tar nøyaktig to spillere. Når begge er valgt, låses de ledige
 * boksene — en tredje hake som bare spratt tilbake uten tilbakemelding leses
 * som en feil (QA-funn, økt 51). Returnerer om duellen er full.
 */
function duellLaas(bokser, antallValgte) {
  const full = antallValgte >= 2;
  for (const boks of bokser) boks.disabled = full && !boks.checked;
  return full;
}

function deadlinePassed() {
  return document.querySelector('[data-valid-until]')?.hidden === false;
}

function duelData(ds) {
  const rolle = (v) => (v === '' || v == null ? null : parseInt(v, 10));
  return {
    id: ds.id,
    navn: ds.navn,
    lag: ds.lag,
    round: deadlinePassed() ? null : ds.round,
    // Lag-id-en peker på drakt-templaten som duell-hodet kloner.
    teamId: ds.team,
    pris: ds.price,
    form: ds.form,
    poeng: ds.poeng,
    pk: ds.pk,
    eid: ds.eid,
    xg: ds.xg,
    xa: ds.xa,
    min: ds.min,
    bonus: ds.bonus,
    straffer: rolle(ds.straffer),
    hjorner: rolle(ds.hjorner),
    frispark: rolle(ds.frispark),
  };
}

/**
 * Hvem vinner hver rad: 'a', 'b' eller null (uavgjort / ingen av dem).
 * Pris: lavest vinner. Dødballroller: satt slår null, ellers lavest ordenstall.
 * Alt annet: høyest vinner.
 */
function duelWinners(a, b) {
  const winners = {};
  for (const [key, , regel] of DUELL_RADER) {
    const av = a[key];
    const bv = b[key];
    if (regel === 'rolle') {
      if (av == null && bv == null) winners[key] = null;
      else if (av == null) winners[key] = 'b';
      else if (bv == null) winners[key] = 'a';
      else winners[key] = av === bv ? null : (av < bv ? 'a' : 'b');
      continue;
    }
    const an = display.decimal(av);
    const bn = display.decimal(bv);
    if (!Number.isFinite(an) || !Number.isFinite(bn) || an === bn) winners[key] = null;
    else if (regel === 'lav') winners[key] = an < bn ? 'a' : 'b';
    else winners[key] = an > bn ? 'a' : 'b';
  }
  return winners;
}

/**
 * Draktene er server-rendret markup fra <template>-elementene på siden, så
 * `shirtHtml` settes inn RÅTT — den kommer aldri fra brukerdata. Navnene
 * escapes som før.
 */
function duelHtml(a, b, winners, shirtA, shirtB) {
  const e = escapeHtml;
  const celle = (key, verdi, vant) => {
    const formatted = ['pris', 'form', 'pk', 'eid'].includes(key) ? display.one(verdi) : display.number(verdi);
    const tekst = e(formatted + (key === 'eid' && formatted !== '–' ? ' %' : ''));
    return '<td class="num">' + (vant ? '<strong class="accent">' + tekst + '</strong>' : tekst) + '</td>';
  };
  const hode = (d, shirtHtml) =>
    '<th scope="col" class="duell-hode-celle"><div class="duell-hode">' + (shirtHtml || '') +
    '<span><span class="duell-hode-navn">' + e(d.navn) + '</span>' +
    '<span class="duell-hode-lag">' + e(d.lag) + '</span>' +
    (d.round ? '<span class="duell-hode-lag" data-expiring>' + e(d.round) + '</span>' : '') + '</span></div></th>';

  return '<h3 tabindex="-1">Sammenligning</h3><p class="dim">Sesongtall fra FPL. Form gjelder siste 30 dager. Pris i £ mill.</p><div class="table-scroll"><table class="data"><caption class="sr-only">Sammenligning</caption><thead><tr>' +
    '<th scope="col">Mål</th>' + hode(a, shirtA) + hode(b, shirtB) +
    '</tr></thead><tbody>' +
    DUELL_RADER.map(([key, label]) =>
      '<tr><th scope="row">' + e(label) + '</th>' +
      celle(key, a[key], winners[key] === 'a') +
      celle(key, b[key], winners[key] === 'b') + '</tr>').join('') +
    '</tbody></table></div>';
}

// Leser én query-parameter uten URLSearchParams (testbar i ren V8-kontekst).
// Rad-taket på /spillere (v1.13.2). 686 rader er ~13 500 DOM-noder og gjorde
// siden treg på telefon. `content-visibility` hjelper ikke — size containment
// gjelder ikke table-interne bokser — så taket settes i klienten med `hidden`.
const PLAYER_ROW_LIMIT = 100;

/** Hvor mange treff som vises og hvor mange som holdes tilbake av taket. */
function rowLimit(matchCount, limit, showAll) {
  const shown = showAll ? matchCount : Math.min(matchCount, limit);
  return { shown, hidden: matchCount - shown };
}

function queryParam(qs, name) {
  return new URLSearchParams(qs).get(name);
}

// Live-polling: ett kall i minuttet mens kamper pågår, og et enkelt
// vekkesignal ved neste avspark ellers. Aldri et intervall utenfor kampvinduer.
const LIVE_POLL_MS = 60000;
const LIVE_KICKOFF_BUFFER_MS = 30000;

/**
 * Hvor lenge siden skal vente før den sjekker på nytt når ingen kamper pågår.
 * null = ingenting å vente på (kamper pågår alt, eller ingen kjent avspark).
 */
function nextWakeupDelay(live, nowMs, bufferMs) {
  if (!live || live.anyLive || !live.nextKickoff) return null;
  const at = new Date(live.nextKickoff).getTime();
  if (!Number.isFinite(at)) return null;
  return Math.max(at + bufferMs - nowMs, 0);
}

/**
 * Statuslinja på /live. Mellom runder er «neste avspark» det eneste
 * interessante — datoen formateres som `formatDay` + `formatTime` på serveren,
 * så teksten er identisk med den server-rendrede og aldri blafrer ved lasting.
 */
function liveStatusText(live) {
  if (live && live.anyLive) return 'Kamper pågår';
  if (live?.checked) return 'Runden er ferdigbehandlet av FPL';
  if (live?.finished) return 'Kampene er ferdige. Oppgjøret pågår.';
  const at = live && live.nextKickoff ? new Date(live.nextKickoff) : null;
  if (!at || !Number.isFinite(at.getTime())) return 'Ingen kamper pågår akkurat nå';
  const dag = at.toLocaleDateString('nb-NO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Oslo' });
  const klokke = at.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Oslo' });
  return 'Ingen kamper pågår — neste avspark ' + dag + ' kl. ' + klokke;
}

function liveUpdatedText(source, failure) {
  return failure ? failure + ' Viser siste brukbare data. ' + source + '. Prøver igjen om ett minutt.' : source;
}

// Tema: «auto» følger systemet, «light»/«dark» er lagret valg. Inline-
// scriptet i layout.ejs setter data-theme før første paint med samme
// regel — dette er bare bryteren og live-lytting på systemet etterpå.
const THEME_KEY = 'fpl-theme';
const THEME_MODES = ['auto', 'light', 'dark'];
const THEME_LABELS = {
  auto: 'Tema: automatisk (følger systemet)',
  light: 'Tema: lyst',
  dark: 'Tema: mørkt',
};

function resolveTheme(stored, prefersLight) {
  if (stored === 'light' || stored === 'dark') return stored;
  return prefersLight ? 'light' : 'dark';
}

function nextMode(mode) {
  const i = THEME_MODES.indexOf(mode);
  return THEME_MODES[(i + 1) % THEME_MODES.length];
}

// Klubbmerke i klientrendret markup (/live). Speiler partials/club-badge.ejs.
// Klienten vet ikke hvilke bilder som finnes — feiler et bilde, bytter
// den delte error-lytteren det til plassholderen.
function clubBadgeHtml(shortName, code, version, size) {
  const name = '<span class="club-name">' + escapeHtml(shortName == null ? '?' : shortName) + '</span>';
  const img =
    Number.isInteger(code) && version
      ? '<img class="club-img" src="/img/clubs/t' + code + '.png?v=' + escapeHtml(version) +
        '" width="70" height="70" alt="" loading="lazy" decoding="async">'
      : '<span class="club-fallback" aria-hidden="true"></span>';
  return '<span class="club club--' + (size || 'sm') + '">' + img + name + '</span>';
}

// Kantfade-tilstand for en vannrett scrollboks. Ren funksjon (testes i
// test/app-client.test.js); 4 px slingring så subpiksel-scroll ikke flimrer.
function edgeFadeState(scrollLeft, scrollWidth, clientWidth) {
  const maxScroll = scrollWidth - clientWidth;
  return { left: scrollLeft > 4, right: maxScroll - scrollLeft > 4 };
}

// Én delegert lytter. Ingen liste med DOM-referanser som kan beholde
// tabeller fra tidligere Live-oppdateringer eller lukkede spillerkort.
function initEdgeFades(el, prefix = 'table-fade') {
  const s = edgeFadeState(el.scrollLeft, el.scrollWidth, el.clientWidth);
  el.classList.toggle(prefix + '-left', s.left);
  el.classList.toggle(prefix + '-right', s.right);
}

(function () {
  'use strict';
  function refresh() {
    for (const box of document.querySelectorAll('.table-scroll')) initEdgeFades(box);
  }
  refresh();
  window.addEventListener('resize', refresh);
  document.addEventListener('toggle', refresh, true);
  document.addEventListener('scroll', ({ target }) => {
    if (target.classList?.contains('table-scroll')) initEdgeFades(target);
  }, true);

  // Ved Tab kan nettleseren la deler av knappen ligge bak navnekolonnen.
  // Flytt bare den vannrette tabellflaten, aldri siden eller oppdaterte rader.
  document.addEventListener('focusin', ({ target }) => {
    if (!target.matches?.('.player-sort:focus-visible')) return;
    const box = target.closest('.player-table-scroll, #live-player-scroll');
    if (!box || box.scrollWidth <= box.clientWidth) return;
    const first = target.closest('tr').cells[0];
    if (first.contains(target)) return;
    const { left, right } = target.getBoundingClientRect();
    const start = first.getBoundingClientRect().right;
    const end = box.getBoundingClientRect().left + box.clientLeft + box.clientWidth;
    if (left < start) box.scrollLeft -= Math.ceil(start - left);
    else if (right > end) box.scrollLeft += Math.ceil(right - end);
  });

  const menu = document.querySelector('.more-nav');
  if (menu) {
    function closeOutside({ target }) {
      if (menu.open && !menu.contains(target)) menu.open = false;
    }
    document.addEventListener('click', closeOutside);
    document.addEventListener('focusin', closeOutside);
    document.addEventListener('keydown', e => {
      if (!menu.open || e.key !== 'Escape') return;
      menu.open = false;
      menu.querySelector('summary').focus();
    });
    window.addEventListener('pagehide', () => { menu.open = false; });
  }
  const retry = document.querySelector('[data-retry]');
  if (retry && location.pathname !== '/offline') retry.href = location.href;

  function fallback(img) {
    if (!img.classList?.contains('club-img') && !img.classList?.contains('shirt-img')) return;
    const ph = document.createElement('span');
    ph.className = 'club-fallback' + (img.classList.contains('shirt-img') ? ' club-fallback--shirt' : '');
    ph.setAttribute('aria-hidden', 'true');
    img.replaceWith(ph);
  }
  document.addEventListener('error', e => fallback(e.target), true);
  for (const img of document.querySelectorAll('img.club-img, img.shirt-img')) {
    if (img.complete && !img.naturalWidth) fallback(img);
  }
})();

// Modul 1: Den absolutte fristen står alltid synlig, også uten JavaScript.
(function () {
  'use strict';
  const box = document.querySelector('[data-deadline]');
  if (!box) return;
  const deadline = Date.parse(box.dataset.deadline);
  if (!Number.isFinite(deadline)) return;
  function tick() {
    const sec = Math.ceil((deadline - Date.now()) / 1000);
    if (sec <= 0) {
      clearInterval(timer);
      box.textContent = 'Fristen er passert';
      const action = document.querySelector('[data-preparation]');
      if (action) {
        action.href = '/';
        action.className = 'action';
        const check = document.querySelector('[data-check]');
        if (check) {
          check.href = '/lag';
          check.className = 'secondary';
          check.textContent = 'Se siste lag';
        }
        action.textContent = 'Oppdater rundestatus';
      }
      return;
    }
    const days = Math.floor(sec / 86400);
    const hours = Math.floor(sec / 3600) % 24;
    const min = Math.floor(sec / 60) % 60;
    const value = days ? days + (days === 1 ? ' dag' : ' dager') + (hours ? ' ' + hours + ' t' : '')
      : hours ? hours + ' t ' + min + ' min'
      : min ? min + ' min' : sec + ' sek';
    const text = value + ' igjen';
    if (text !== box.textContent) box.textContent = text;
  }
  const timer = setInterval(tick, 1000);
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('pageshow', tick);
  tick();
})();

// En åpen fane kan ha ligget i dvale eller i nettleserens historikk.
(function () {
  const notice = document.querySelector('[data-valid-until]');
  if (!notice) return;
  const deadline = Date.parse(notice.dataset.validUntil);
  if (!Number.isFinite(deadline)) return;
  let timer;
  function check() {
    clearTimeout(timer);
    const remaining = deadline - Date.now();
    if (remaining > 0) {
      timer = setTimeout(check, Math.min(remaining, 2147483647));
      return;
    }
    notice.hidden = false;
    for (const el of document.querySelectorAll('[data-expiring]')) el.hidden = true;
    for (const el of document.querySelectorAll('[data-expired-text]')) el.textContent = el.dataset.expiredText;
    for (const el of document.querySelectorAll('#planner-root button, #planner-root select, [data-revise]')) el.disabled = true;
    for (const el of document.querySelectorAll('#planner-root input')) el.readOnly = true;
    const draft = document.getElementById('planner-save-msg');
    if (draft) draft.textContent = 'Fristen er passert. Utkastet står her, men kan ikke lagres.';
  }
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', check);
  check();
})();

(function () {
  const list = document.getElementById('lineup-list');
  if (!list) return;
  try { list.checked = sessionStorage.getItem('lineup-list') === '1'; } catch { /* Uten lagring */ }
  function showPlayer() {
    const id = window.location.hash.slice(1);
    if (!/^spiller-\d+$/.test(id)) return;
    const target = document.getElementById(id);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center' });
  }
  list.addEventListener('change', () => {
    try { sessionStorage.setItem('lineup-list', list.checked ? '1' : '0'); } catch { /* Uten lagring */ }
  });
  window.addEventListener('hashchange', showPlayer);
  window.addEventListener('pageshow', event => { if (!event.persisted) showPlayer(); });
})();

// Modul 2: Sortering av tabeller med data-sortable (/spillere, /live).
(function () {
  'use strict';

  const tables = document.querySelectorAll('table[data-sortable]');
  if (tables.length === 0) return;

  function applySort(table, index, dir) {
    const type = table.tHead.rows[0].cells[index].dataset.type || 'text';
    const tbody = table.tBodies[0];
    const isLive = table.id === 'live-players';
    const rows = [...tbody.rows].filter(row => !isLive || row.dataset.player);
    const explanations = new Map();
    if (isLive) {
      for (const row of rows) {
        if (row.nextElementSibling?.classList.contains('live-explanation')) {
          explanations.set(row, row.nextElementSibling);
        }
      }
    }
    rows.sort((a, b) => {
      // data-sort vinner over celleteksten, som kan inneholde rolle og bonusstatus.
      const av = (a.cells[index].dataset.sort ?? a.cells[index].textContent).trim();
      const bv = (b.cells[index].dataset.sort ?? b.cells[index].textContent).trim();
      if (isLive || table.id === 'players-table') return sortCellDirection(av, bv, type, dir);
      const cmp = compareCells(av, bv, type);
      return dir === 'descending' ? -cmp : cmp;
    });
    rows.forEach(row => {
      tbody.appendChild(row);
      if (explanations.has(row)) tbody.appendChild(explanations.get(row));
    });
  }

  function sortBy(table, th, index) {
    const dir = nextSortDir(th.getAttribute('aria-sort'));
    [...table.tHead.rows[0].cells].forEach((h) => {
      if (table.id === 'players-table') h.removeAttribute('aria-sort');
      else h.setAttribute('aria-sort', 'none');
    });
    th.setAttribute('aria-sort', dir);
    applySort(table, index, dir);
    // Spillertabellen har et rad-tak (Modul 2b) som måles på DOM-rekkefølgen.
    if (table.id === 'players-table' && window.playersReapplyLimit) {
      window.playersReapplyLimit();
    }
  }

  tables.forEach((table) => {
    [...table.tHead.rows[0].cells].forEach((th, index) => {
      if (th.hasAttribute('data-nosort')) return;
      const button = th.querySelector('button');
      if (button) {
        button.disabled = false;
        button.addEventListener('click', () => sortBy(table, th, index));
        return;
      }
      th.tabIndex = 0;
      th.addEventListener('click', () => sortBy(table, th, index));
      th.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          sortBy(table, th, index);
        }
      });
    });
  });

  // Live-tabellen bytter ut radene sine ved hver polling og re-appliserer
  // gjeldende sortering med denne (modul 3).
  window.reapplySort = function (table) {
    const headers = [...table.tHead.rows[0].cells];
    const index = headers.findIndex((h) => {
      const s = h.getAttribute('aria-sort');
      return s === 'ascending' || s === 'descending';
    });
    if (index !== -1) applySort(table, index, headers[index].getAttribute('aria-sort'));
  };
})();

// Spillertabellen eier filtre, sortering og valgte spillere i historikken.
(function () {
  'use strict';

  const byId = id => document.getElementById(id);
  const table = byId('players-table');
  if (!table) return;

  // Samme observatør for drakt og merke, også når klubbkolonnen er utenfor skjermen.
  function showRowImages(slot) {
    const row = slot.closest('tr');
    const player = row.dataset;
    const template = shirtTemplate(player.team, player.pos === '1');
    if (template) slot.replaceWith(template.content.cloneNode(true));
    const badge = row.querySelector('[data-row-badge]');
    if (badge) {
      const img = new Image(70, 70);
      img.className = 'club-img';
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = badge.dataset.rowBadge;
      badge.replaceWith(img);
    }
  }
  const shirts = table.querySelectorAll('[data-row-shirt]');
  if (window.IntersectionObserver) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        showRowImages(entry.target);
      }
    }, { root: table.parentElement, rootMargin: '100px 0px' });
    shirts.forEach(slot => observer.observe(slot));
  } else {
    shirts.forEach(showRowImages);
  }

  const form = byId('player-filters');
  const fields = byId('filter-fields');
  const toggle = byId('filter-toggle');
  const active = byId('filter-active');
  const search = byId('filter-search');
  const price = byId('filter-price');
  const controls = new Map([
    ['sok', search], ['pos', byId('filter-position')], ['klubb', byId('filter-team')],
    ['makspris', price], ['status', byId('filter-status')],
  ]);
  const rows = new Map([...table.tBodies[0].rows].map(row => [row.dataset.id, row]));
  const headers = [...table.tHead.rows[0].cells];
  const slots = byId('duell-slots');
  const compare = byId('duell-start');
  const duel = byId('duell');
  const more = byId('players-more');
  const tabs = [...document.querySelectorAll('[data-fane]')];
  let chosen = [];
  let compared = false;
  let limit = PLAYER_ROW_LIMIT;
  let editingSearch = false;
  let snapshot;

  function currentTab() {
    return tabs.find(tab => '#' + tab.dataset.fane === location.hash) ?? tabs[0];
  }

  function sortedBy() {
    return headers.find(th => th.hasAttribute('aria-sort'));
  }

  function save(method, tab) {
    const url = new URL(location.href);
    if (tab) url.hash = tab;
    for (const [key, control] of controls) {
      if (control.value.trim() && control.validity.valid) url.searchParams.set(key, control.value.trim());
      else url.searchParams.delete(key);
    }
    const sort = sortedBy();
    history[method]({
      ...history.state,
      players: { chosen, compared, limit, sort: sort.dataset.column, direction: sort.getAttribute('aria-sort') },
    }, '', url);
    snapshot = location.href + JSON.stringify(history.state.players);
  }

  function describeFilter(key, control) {
    if (control === search) return 'Søk: ' + search.value.trim();
    if (key === 'makspris') return 'Makspris: ' + display.one(control.value.replace(',', '.')) + ' mill.';
    return control.selectedOptions[0]?.textContent;
  }

  function applyFilters() {
    const filters = {
      q: search.value.trim().toLocaleLowerCase('nb-NO'), pos: controls.get('pos').value,
      team: controls.get('klubb').value, maxPrice: price.validity.valid ? display.decimal(price.value.replace(',', '.')) : null,
      status: controls.get('status').value,
    };
    let matches = 0;
    for (const row of table.tBodies[0].rows) {
      const ok = rowMatchesFilters(row.dataset, filters);
      if (ok) matches++;
      row.hidden = !ok || matches > limit;
    }
    const { shown, hidden } = rowLimit(matches, limit, false);
    byId('filter-count').textContent = matches === 1 ? '1 spiller'
      : hidden ? 'Viser ' + display.number(shown) + ' av ' + display.number(matches) + ' spillere'
        : display.number(matches) + ' spillere';
    byId('players-empty').hidden = matches !== 0;
    table.parentElement.hidden = matches === 0;
    more.hidden = hidden === 0;

    const sort = sortedBy();
    const direction = sort.dataset.type === 'text'
      ? ['A–Å', 'Å–A'] : ['lavest først', 'høyest først'];
    byId('players-sort').textContent = sort.textContent.trim() + ', ' +
      direction[sort.getAttribute('aria-sort') === 'ascending' ? 0 : 1];

    const filtersSet = [...controls].filter(([, control]) => control.value.trim() && control.validity.valid);
    toggle.textContent = 'Filtre' + (filtersSet.length ? ' (' + filtersSet.length + ')' : '');
    active.replaceChildren(...filtersSet.map(([key, control]) => {
      const button = document.createElement('button');
      const description = describeFilter(key, control);
      button.type = 'button';
      button.dataset.removeFilter = key;
      button.textContent = description + ' ×';
      button.setAttribute('aria-label', 'Fjern ' + description);
      return button;
    }));
  }

  function renderDuel() {
    const boxes = [...table.querySelectorAll('.duell-velg')];
    for (const box of boxes) box.checked = chosen.includes(box.closest('tr').dataset.id);
    duellLaas(boxes, chosen.length);
    const status = duelStatus(chosen.length);
    byId('duell-teller').textContent = (chosen.length ? status.tekst : 'Kryss av to spillere i tabellen.') +
      (status.enabled ? '. Fjern et valg for å velge en annen.' : '');
    compare.disabled = !status.enabled;
    slots.replaceChildren(...chosen.map(id => {
      const li = document.createElement('li');
      const row = rows.get(id);
      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'navn-lenke js-spillerkort';
      name.dataset.id = row.dataset.id;
      name.textContent = row.dataset.navn;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn-quiet';
      button.dataset.removePlayer = row.dataset.id;
      button.textContent = 'Fjern';
      button.setAttribute('aria-label', 'Fjern ' + row.dataset.navn + ' fra sammenligningen');
      li.append(name, button);
      return li;
    }));
    duel.hidden = !compared || !status.enabled;
    if (duel.hidden) {
      duel.replaceChildren();
      return;
    }
    const [a, b] = chosen.map(id => duelData(rows.get(id).dataset));
    const shirts = chosen.map(id => rows.get(id).querySelector('.player-identity .shirt')?.outerHTML);
    duel.innerHTML = duelHtml(a, b, duelWinners(a, b), ...shirts);
  }

  function showTab() {
    const selected = currentTab();
    for (const tab of tabs) {
      const on = selected === tab;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      byId(tab.dataset.fane).hidden = !on;
    }
  }

  function restore() {
    const state = history.state?.players;
    for (const [key, control] of controls) {
      control.value = queryParam(location.search, key) ?? '';
      if (control.tagName === 'SELECT' && control.selectedIndex < 0) control.value = '';
    }
    chosen = (state?.chosen ?? []).filter(id => rows.has(id)).slice(0, 2);
    compared = Boolean(state?.compared);
    limit = state?.limit ?? PLAYER_ROW_LIMIT;
    const sort = headers.find(th => th.dataset.column === state?.sort) ??
      headers.find(th => th.dataset.column === 'points');
    for (const th of headers) th.removeAttribute('aria-sort');
    sort.setAttribute('aria-sort', state?.direction ?? 'descending');
    window.reapplySort(table);
    showTab();
    applyFilters();
    renderDuel();
    editingSearch = false;
  }

  function filterChanged(method = 'pushState') {
    limit = PLAYER_ROW_LIMIT;
    applyFilters();
    save(method);
  }

  form.addEventListener('submit', event => event.preventDefault());
  toggle.addEventListener('click', () => {
    fields.hidden = !fields.hidden;
    toggle.setAttribute('aria-expanded', String(!fields.hidden));
  });
  fields.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      toggle.click();
      toggle.focus();
    }
  });
  search.addEventListener('input', () => {
    filterChanged(editingSearch ? 'replaceState' : 'pushState');
    editingSearch = true;
  });
  search.addEventListener('blur', () => { editingSearch = false; });
  for (const control of controls.values()) {
    if (control !== search && control !== price) control.addEventListener('change', () => filterChanged());
  }
  price.addEventListener('change', () => {
    if (!price.validity.valid) {
      price.reportValidity();
      return;
    }
    price.value = price.value.replace('.', ',');
    filterChanged();
  });
  active.addEventListener('click', event => {
    const key = event.target.dataset.removeFilter;
    if (!controls.has(key)) return;
    controls.get(key).value = '';
    filterChanged();
    (active.querySelector('button') ?? search).focus();
  });
  for (const id of ['filter-reset', 'players-empty-reset']) {
    byId(id).addEventListener('click', () => {
      for (const control of controls.values()) control.value = '';
      filterChanged();
      search.focus();
    });
  }
  more.addEventListener('click', () => {
    const firstHidden = [...table.tBodies[0].rows].filter(row => !row.hidden).at(-1);
    limit += PLAYER_ROW_LIMIT;
    applyFilters();
    save('replaceState');
    if (more.hidden) {
      let row = firstHidden?.nextElementSibling;
      while (row?.hidden) row = row.nextElementSibling;
      row?.querySelector('.js-spillerkort').focus({ preventScroll: true });
    }
  });

  window.playersReapplyLimit = () => {
    applyFilters();
    save('replaceState');
  };

  function changeSelection(id, checked) {
    if (checked && chosen.length >= 2) return;
    chosen = checked ? [...chosen, id] : chosen.filter(value => value !== id);
    compared = false;
    renderDuel();
    save('replaceState');
  }

  table.addEventListener('change', event => {
    const box = event.target.closest('.duell-velg');
    if (box) changeSelection(box.closest('tr').dataset.id, box.checked);
  });
  slots.addEventListener('click', event => {
    const id = event.target.dataset.removePlayer;
    if (!id) return;
    changeSelection(id, false);
    (slots.querySelector('[data-remove-player]') ?? search).focus();
  });
  compare.addEventListener('click', () => {
    compared = true;
    renderDuel();
    save('replaceState');
    duel.querySelector('h3').focus();
  });
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      if (tab === currentTab()) return;
      save('pushState', tab.dataset.fane);
      showTab();
    });
    tab.addEventListener('keydown', event => {
      const index = tabs.indexOf(tab);
      const target = {
        ArrowRight: tabs[(index + 1) % tabs.length],
        ArrowLeft: tabs[(index + tabs.length - 1) % tabs.length],
        Home: tabs[0], End: tabs.at(-1),
      }[event.key];
      if (!target) return;
      event.preventDefault();
      target.click();
      target.focus();
    });
  }

  window.addEventListener('popstate', () => {
    const next = location.href + JSON.stringify(history.state?.players);
    if (next === snapshot) return;
    snapshot = next;
    const focusedTab = tabs.includes(document.activeElement);
    restore();
    if (focusedTab) currentTab().focus();
  });
  restore();
  save('replaceState');
})();

// Live: én pågående forespørsel. Både forklaring og fokus følger spiller-ID.
(function () {
  'use strict';

  const get = id => document.getElementById(id);
  const root = get('live-root');
  const dataEl = get('live-data');
  if (!root || !dataEl) return;

  const table = get('live-players');
  const playersBody = table.tBodies[0];
  const matchesRoot = get('live-matches');
  const leaguesRoot = get('live-leagues');
  const imgVersion = root.dataset.imgVersion || '';
  const number = value => value == null ? 'Ukjent' : display.number(value);
  const stampFormat = new Intl.DateTimeFormat('nb-NO', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Oslo',
  });
  const sourceRows = live => (live.sources ?? []).filter(s => s.family === 'live' && s.gw === live.gameweek);
  const sourceTime = live => sourceRows(live)
    .map(s => Date.parse(s.fetchedIso)).filter(Number.isFinite).sort((a, b) => a - b)[0];
  const sourceText = live => {
    const at = sourceTime(live);
    return at == null ? 'Tidspunkt for spillerpoeng er ukjent' : 'Spillerpoeng hentet ' + stampFormat.format(at);
  };
  function setText(id, text) {
    const element = get(id);
    if (element.textContent !== String(text)) element.textContent = text;
  }
  function cell(value, text = number(value)) {
    return '<td class="num" data-sort="' + (Number.isFinite(value) ? value : '') + '">' + text + '</td>';
  }
  function explainHtml(p) {
    const byMatch = new Map();
    for (const row of p.explain ?? []) {
      const key = row.match ?? (row.fixture == null ? 'Kamp ikke oppgitt' : 'Kamp ' + display.number(row.fixture));
      if (!byMatch.has(key)) byMatch.set(key, []);
      byMatch.get(key).push(row);
    }
    const lines = [...byMatch].map(([match, rows]) =>
      '<li><strong>' + escapeHtml(match) + '</strong> ' + escapeHtml(explainText(rows)) + '</li>');
    if (!lines.length) lines.push('<li>Ingen poenghendelser oppgitt.</li>');
    lines.push('<li>Kamper i runden: ' + number(p.matchCount) + '.</li>');
    const reported = p.reported == null ? 'Rapportert bidrag er ukjent.'
      : number(p.points) + ' spillerpoeng × ' + number(p.multiplier) + ' = ' + number(p.reported) + ' rapportert.';
    const estimated = p.bonusEst > 0 && p.effective != null
      ? '<p><strong>' + number(p.reported) + ' rapportert + ' + number(p.bonusEst * p.multiplier) +
        ' anslått bonus = ' + number(p.effective) + '</strong></p>'
      : '';
    const gap = p.explanationGap;
    const warning = gap ? '<p class="source-warning">Ufullstendig forklaring. Hendelsene gir ' +
      number(gap.explained) + ' poeng. Differansen til FPLs ' + number(p.points) + ' er ' +
      display.signed(gap.difference) + '.' +
      (gap.missing.length ? ' Ingen hendelser oppgitt for ' + escapeHtml(gap.missing.join(', ')) + '.' : '') +
      '</p>' : '';
    if (p.bonusPublished != null && p.bonusPublished !== p.bonusIncluded) {
      lines.push('<li>Publisert bonus i runden: ' + number(p.bonusPublished) +
        '. Bonus ført i spillerpoeng: ' + number(p.bonusIncluded) + '.</li>');
    }
    if (p.bonusPending && !p.bonusEst) {
      lines.push('<li>Bonus avventer avstemming. Bare ført bonus er med i bidraget.</li>');
    }
    return estimated + '<p' + (estimated ? '' : ' class="live-calculation"') + '>' + reported + '</p>' +
      warning + '<ul class="live-breakdown">' + lines.join('') + '</ul>';
  }
  function playerRow(p, open) {
    const role = p.onBench ? 'Benk' : p.isCaptain ? 'Kaptein' : p.isViceCaptain ? 'Vise&shy;kaptein' : '';
    const who = clubBadgeHtml(p.team, p.teamCode, imgVersion) + ' <strong>' + escapeHtml(p.name) + '</strong>' +
      (role ? '<span class="live-player-role">' + role + '</span>' : '');
    const id = escapeHtml(p.id ?? p.name);
    const panelId = 'live-explanation-' + encodeURIComponent(String(p.id ?? p.name));
    const bonus = '<span>' + number(p.bonusIncluded) + (p.bonusIncluded == null ? '' : ' ført') + '</span>' +
      (p.bonusPublished !== p.bonusIncluded && p.bonusPublished != null
        ? '<span>' + number(p.bonusPublished) + ' <abbr title="Publisert">publ.</abbr></span>' : '') +
      (p.bonusPending ? '<span>' + (p.bonusEst > 0 ? number(p.bonusEst) + ' <abbr title="Anslått">ansl.</abbr>' : 'Venter') + '</span>' : '');
    return '<tr data-player="' + id + '"' + (p.onBench ? ' class="row-bench"' : '') +
      '><th scope="row" data-sort="' + escapeHtml(p.name) + '">' +
      '<button type="button" class="live-why" aria-expanded="' + Boolean(open) + '" aria-controls="' + panelId +
      '">' + who + '</button></th>' + cell(p.minutes) + cell(p.points) +
      cell(p.bonusIncluded, bonus) + cell(p.effective, '<strong>' + number(p.effective) + '</strong>') + '</tr>' +
      '<tr class="live-explanation" id="' + panelId + '"' + (open ? '' : ' hidden') + '><td colspan="5">' +
      explainHtml(p) + '</td></tr>';
  }

  playersBody.addEventListener('click', event => {
    const button = event.target.closest('.live-why');
    if (!button) return;
    const panel = get(button.getAttribute('aria-controls'));
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
  });

  function renderPlayers(players) {
    const openIds = new Set([...playersBody.querySelectorAll('.live-why[aria-expanded="true"]')]
      .map(button => button.closest('tr').dataset.player));
    const previousFocus = document.activeElement.closest('#live-players .live-why');
    const focusId = previousFocus?.closest('tr').dataset.player;
    const scroll = get('live-player-scroll');
    // Ved første visning håndterer nettleseren selv lenkemål og rulleposisjon.
    const scrollTop = request ? window.scrollY : null;
    playersBody.innerHTML = players.map(p => playerRow(p, openIds.has(String(p.id ?? p.name)))).join('');
    if (window.reapplySort) window.reapplySort(table);
    if (previousFocus) {
      const row = [...playersBody.rows].find(r => r.dataset.player === focusId);
      const target = row?.querySelector('.live-why') ?? table.querySelector('thead button');
      target?.focus({ preventScroll: true });
    }
    if (scrollTop != null && window.scrollY !== scrollTop) window.scrollTo({ top: scrollTop, behavior: 'instant' });
    scroll.hidden = players.length === 0;
  }

  function render(live) {
    const score = live.bookedNet ?? live.totalLive;
    setText('live-total', number(score));
    const bonus = live.totalLive != null && live.totalReported != null ? live.totalLive - live.totalReported : 0;
    setText('live-total-label', live.bookedNet != null ? 'Bokførte poeng etter trekk'
      : live.checked ? 'Beregnet fra spillerpoeng' : 'Anslåtte lagpoeng' + (bonus > 0 ? ' (+' + number(bonus) + ' i bonus)' : ''));
    get('live-reconciliation').hidden = !live.checked || live.bookedNet != null;
    setText('live-reported', number(live.totalReported));
    setText('live-cost', number(live.transferCost));
    setText('live-coverage', live.coverage?.expected == null ? '' :
      number(live.coverage.observed) + ' av ' + number(live.coverage.expected) + ' spillere med poenggrunnlag.');
    get('live-no-round').hidden = Boolean(live.gameweek);
    get('live-round').hidden = !live.gameweek;
    get('live-no-players').hidden = live.myPlayers.length > 0;
    get('live-bonus-guide').hidden = !live.myPlayers.length;
    const issues = [...new Set((live.sources ?? []).filter(s => s.error || s.stale).map(s => s.label))];

    const sources = get('live-sources');
    const rows = live.sources ?? [];
    sources.hidden = rows.length === 0;
    sources.querySelector('ul').innerHTML = rows.map(s => {
      const stamp = Date.parse(s.fetchedIso);
      const date = Number.isFinite(stamp) ? stampFormat.format(stamp) : 'Tidspunkt ukjent';
      const status = s.error ? ' Kunne ikke hente nye data.' : s.stale ? ' Eldre data.' : '';
      return '<li><strong>' + escapeHtml(s.label) + (s.gw ? ', runde ' + number(s.gw) : '') +
        '</strong> ' + escapeHtml(date) + '.' + status + '</li>';
    }).join('');
    get('live-source-warning').hidden = !issues.length;
    // Avlys bare varsler fra første sidelasting når den samme kilden er bekreftet igjen.
    if (sourceRows(live).some(s => s.fetchedIso && !s.stale && !s.error)) {
      if (live.tooOld === false) document.querySelector('[data-age-warning]')?.remove();
      if (live.gameUpdating === false && !rows.some(s => s.error)) {
        document.querySelector('[data-fetch-warning]')?.remove();
      }
    }
    setText('live-source-warning', 'Eldre eller ufullstendige data: ' + issues.join(', ') + '.');
    if (live.gameweek) {
      const title = document.querySelector('.round-head h1');
      if (title && title.textContent !== 'Live runde ' + number(live.gameweek)) {
        title.textContent = 'Live runde ' + number(live.gameweek);
      }
    }
    renderPlayers(live.myPlayers);
    matchesRoot.innerHTML = live.matches.map(m => {
      const status = m.finished ? 'Slutt' : m.started ? number(m.minutes) + ' min' : 'Venter';
      const active = m.started && !m.finished;
      const score = m.homeScore == null || m.awayScore == null ? '–' :
        number(m.homeScore) + '–' + number(m.awayScore);
      return '<div class="match' + (active ? ' match-live' : '') + '">' +
        '<span class="match-team">' + clubBadgeHtml(m.home, m.homeCode, imgVersion, 'md') + '</span>' +
        '<span class="match-score">' + score + '</span>' +
        '<span class="match-team">' + clubBadgeHtml(m.away, m.awayCode, imgVersion, 'md') + '</span>' +
        '<span class="match-status">' + status + '</span>' + bpsRaceHtml(m) + '</div>';
    }).join('') || '<p class="empty">Ingen kampdata tilgjengelig.</p>';
    setText('live-count-players', number(live.myPlayers.length));
    setText('live-count-matches', number(live.matches.length));
    leaguesRoot.innerHTML = live.leagues.map(l =>
      '<section class="home-section"><h2>' + escapeHtml(l.name) + '</h2><div class="table-scroll"><table class="data">' +
      '<caption class="sr-only">Ligatabell ' + escapeHtml(l.name) + '</caption>' +
      '<thead><tr><th scope="col" class="num">Plass</th><th scope="col">Lag</th><th scope="col" class="num">Runden</th><th scope="col" class="num">Totalt</th></tr></thead><tbody>' +
      l.top.map(r => '<tr' + (r.me ? ' class="row-me"' : '') + '>' + cell(r.rank) +
        '<th scope="row">' + escapeHtml(r.name) + (r.me ? ' <small>Mitt lag</small>' : '') + '</th>' +
        cell(r.gw) + cell(r.total) + '</tr>').join('') +
      '</tbody></table></div></section>').join('');
    if (live.leagueErrors) leaguesRoot.insertAdjacentHTML('afterbegin', '<p class="source-warning">Én eller flere ligaer kunne ikke oppdateres.</p>');
    for (const box of leaguesRoot.querySelectorAll('.table-scroll')) initEdgeFades(box, 'table-fade');
    setText('live-status', liveStatusText(live));
    setText('live-updated', sourceText(live));
    get('live-pulse').classList.toggle('pulse-on', live.anyLive);
  }

  let current = JSON.parse(dataEl.textContent);
  // Kun visningsvalg på denne historikkoppføringen. Ingen lagnavn, poeng
  // eller spiller-ID-er i lenken eller nettleserens lagringsområder.
  const scope = root.dataset.scope;
  const initial = current;
  const headers = [...table.tHead.rows[0].cells];
  const playerIds = initial.myPlayers.map(p => String(p.id));
  function rememberTable(event) {
    if (!scope || current.gameweek !== initial.gameweek ||
        current.roundContext?.season !== initial.roundContext?.season) return;
    const column = headers.findIndex(th => th.getAttribute('aria-sort') !== 'none');
    const direction = headers[column]?.getAttribute('aria-sort');
    const rowIndex = button => playerIds.indexOf(button.closest('tr').dataset.player);
    const open = [...playersBody.querySelectorAll('.live-why[aria-expanded="true"]')].map(rowIndex);
    const focus = rowIndex(event.target.closest('button'));
    history.replaceState({ ...history.state, liveTable: { scope, column, direction, open, focus } }, '');
  }
  function restoreTable() {
    const state = history.state?.liveTable;
    if (!scope || state?.scope !== scope || !Array.isArray(state.open)) return;
    const header = headers[state.column];
    if (header && ['ascending', 'descending'].includes(state.direction)) {
      header.setAttribute('aria-sort', state.direction);
      window.reapplySort(table);
    }
    for (const button of playersBody.querySelectorAll('.live-why')) {
      const index = playerIds.indexOf(button.closest('tr').dataset.player);
      if (state.open.includes(index)) {
        button.setAttribute('aria-expanded', 'true');
        get(button.getAttribute('aria-controls')).hidden = false;
      }
      if (index === state.focus) button.focus({ preventScroll: true });
    }
    if (state.focus === -1) header?.querySelector('button')?.focus({ preventScroll: true });
  }
  let timer;
  let suspended = false;
  let inFlight = false;
  let request;
  function schedule(retry = false) {
    clearTimeout(timer);
    if (suspended) return;
    const kickoff = nextWakeupDelay(current, Date.now(), LIVE_KICKOFF_BUFFER_MS);
    const delay = current.anyLive || retry ? LIVE_POLL_MS : kickoff;
    if (delay !== null) timer = setTimeout(poll, delay === 0 && request ? LIVE_POLL_MS :
      Math.min(delay, 2147483647));
  }
  async function poll() {
    if (suspended || inFlight) return;
    inFlight = true;
    request = new AbortController();
    const signal = request.signal;
    let retry = false;
    let incomplete = false;
    try {
      const response = await fetch('/api/live.json', { signal });
      if (!response.ok) throw new Error('Live-svar');
      const next = await response.json();
      if (signal.aborted) return;
      const nextTime = sourceTime(next);
      const currentTime = sourceTime(current);
      incomplete = next.gameweek === current.gameweek && current.totalReported != null &&
        next.totalReported == null && (next.sources ?? []).some(s => s.error &&
          s.gw === current.gameweek && (s.family === 'live' || s.family === 'picks'));
      if (incomplete || !Array.isArray(next.myPlayers) || !Array.isArray(next.matches) || !Array.isArray(next.leagues) ||
          (current.gameweek != null && (next.gameweek == null || next.gameweek < current.gameweek)) ||
          (next.gameweek === current.gameweek && nextTime != null && currentTime != null && nextTime < currentTime)) {
        throw new Error('Utdatert eller ufullstendig live-svar');
      }
      render(next);
      current = next;
    } catch {
      if (signal.aborted) return;
      retry = true;
      const reason = incomplete ? 'Siste svar mangler poenggrunnlag.' : 'Oppdateringen mislyktes.';
      setText('live-updated', liveUpdatedText(sourceText(current), reason));
    } finally {
      inFlight = false;
      schedule(retry);
    }
  }
  window.addEventListener('pagehide', () => {
    suspended = true;
    clearTimeout(timer);
    request?.abort();
  });
  window.addEventListener('pageshow', () => {
    if (!suspended) return;
    suspended = false;
    schedule();
  });

  render(current);
  restoreTable();
  table.addEventListener('click', event => {
    if (event.target.closest('button')) rememberTable(event);
  });
  schedule();
})();


// Modul 4: AI-rådgiver på /lag.
(function () {
  'use strict';

  const btn = document.getElementById('ai-advice-btn');
  const out = document.getElementById('ai-advice-result');
  if (!btn || !out) return;

  btn.addEventListener('click', async () => {
    // Behold tastaturfokus mens vi venter. Ikke flytt det tilbake hvis brukeren går videre.
    if (btn.getAttribute('aria-disabled') === 'true') return;
    btn.setAttribute('aria-disabled', 'true');
    btn.textContent = 'Tenker …';
    out.hidden = false;
    // Tre prikker som animeres bak prefers-reduced-motion; ellers ren tekst.
    out.innerHTML = '<p class="loading">Henter råd <span class="dots"><i></i><i></i><i></i></span></p>';
    try {
      const res = await fetch('/api/ai-rad', { method: 'POST', signal: AbortSignal.timeout(20000) });
      const data = await res.json();
      if (!res.ok) {
        out.textContent = data.error || 'Noe gikk galt.';
      } else {
        out.innerHTML = data.text.replace(/(\d+)\.(\d+)/g, '$1,$2')
          .split('\n')
          .filter((l) => l.trim())
          .map((l) => '<p>' + escapeHtml(l).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>') + '</p>')
          .join('');
      }
    } catch {
      out.textContent = 'Vi fikk ikke svar. Prøv igjen eller bruk anbefalingene over.';
    } finally {
      btn.removeAttribute('aria-disabled');
      btn.textContent = 'Spør AI om råd';
    }
  });
})();

// Modul 5: Temabryteren i topbaren. Sykler auto → lys → mørk, lagrer valget
// (auto = ingen nøkkel), og følger systemet live så lenge valget er auto.
(function () {
  'use strict';

  const btn = document.getElementById('theme-toggle');
  if (!btn) return;

  const media = window.matchMedia('(prefers-color-scheme: light)');
  const read = () => {
    try {
      return localStorage.getItem(THEME_KEY);
    } catch {
      return null;
    }
  };
  const write = (mode) => {
    try {
      if (mode === 'auto') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, mode);
    } catch {
      // Privat modus / blokkert lagring: valget gjelder til neste sidelast.
    }
  };

  function apply(mode) {
    const theme = resolveTheme(mode === 'auto' ? null : mode, media.matches);
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    btn.dataset.mode = mode;
    btn.setAttribute('aria-label', THEME_LABELS[mode]);
    btn.title = THEME_LABELS[mode];
  }

  let mode = THEME_MODES.includes(read()) ? read() : 'auto';
  apply(mode);
  btn.addEventListener('click', () => {
    mode = nextMode(mode);
    write(mode);
    apply(mode);
  });
  media.addEventListener('change', () => {
    if (mode === 'auto') apply(mode);
  });
})();

// Modul 6: Klikkbare tabellrader (/liga). Raden speiler lenken i cellen —
// tastatur og fokus dekkes av selve <a>-en, raden er bare et større mål.
(function () {
  'use strict';
  document.addEventListener('click', (e) => {
    const row = e.target.closest('tr[data-href]');
    if (!row || e.target.closest('a')) return;
    window.location.href = row.dataset.href;
  });
})();

// Delt med testene (test/app-client.test.js): klient-speilet av planlegger-
// reglene. Serveren (validateScenario i scenarios.js) er alltid fasit —
// dette er bare umiddelbar tilbakemelding i UI-et. ok: true/false/null
// (null = kan ikke avgjøres, f.eks. ukjent salgspris).
function plannerRules({ out, inn, bank, squad = [], maxPerClub = 3 }) {
  if (!out || !inn) return [];
  const id = p => p.lagId ?? p.lagKode;
  const players = [...squad.filter(p => p.id !== out.id), inn];
  const counts = new Map();
  for (const player of players) {
    const club = id(player);
    if (club != null) counts.set(club, (counts.get(club) ?? 0) + 1);
  }
  const over = [...counts.values()].some(count => count > maxPerClub);
  const same = out.pos != null && out.pos === inn.pos;
  const owned = squad.some(p => p.id === inn.id);
  const left = plannerBank(out, inn, bank);
  return [
    { kode: 'eierskap', ok: !owned, tekst: owned ? 'Allerede i troppen. Velg en annen spiller.' : 'Ny spiller i troppen' },
    { kode: 'posisjon', ok: same, tekst: same ? 'Samme posisjon' : 'Velg en spiller i samme posisjon.' },
    { kode: 'budsjett', ok: left == null ? null : left >= 0,
      tekst: left == null ? 'Mangler pris eller bank. Budsjettet kan ikke kontrolleres.'
        : left < 0 ? 'Mangler £' + display.price(-left) + ' mill. Velg en rimeligere spiller.' : 'Pris innenfor budsjettet' },
    { kode: 'klubbtak', ok: over ? false : players.some(p => id(p) == null) ? null : true,
      tekst: over ? 'Maks ' + maxPerClub + ' fra samme klubb. Velg en annen klubb.'
        : players.some(p => id(p) == null) ? 'Ukjent klubbtilhørighet.' : 'Høyst ' + maxPerClub + ' fra samme klubb' },
  ];
}

function plannerBank(out, inn, bank) {
  return [out.sellPrice, bank, inn.pris].every(Number.isInteger) ? out.sellPrice + bank - inn.pris : null;
}

function plannerCost(data, event) {
  if (data.freeTransfers == null || data.hitCost == null || event !== data.event) return null;
  return data.freeTransfers > 0 ? 0 : data.hitCost;
}

// Modul 7: Utvidbare rader (/overganger) — per-runde-detaljene for et bytte.
// Kantfaden kan først initieres når raden faktisk vises (skjulte bokser har
// ingen bredde å måle).
(function () {
  'use strict';
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-expand');
    if (!btn) return;
    const detail = btn.closest('tr')?.nextElementSibling;
    if (!detail || !detail.classList.contains('row-detail')) return;
    const show = detail.hidden;
    detail.hidden = !show;
    btn.setAttribute('aria-expanded', String(show));
    const icon = btn.querySelector('[aria-hidden]');
    if (icon) icon.textContent = show ? '−' : '+';
    if (show && !detail.dataset.fadeInit) {
      detail.dataset.fadeInit = '1';
      for (const box of detail.querySelectorAll('.table-scroll')) {
        initEdgeFades(box, 'table-fade');
      }
    }
  });
})();

function fixtureLabel(gw, count, complete) {
  if (!Number.isInteger(gw) || gw < 1 || gw > 38) return 'Velg en gyldig runde';
  const label = !complete || count == null ? 'kamp uavklart' : count === 0 ? 'ingen kamp'
    : count === 1 ? '1 kamp' : display.number(count) + ' kamper';
  return 'R' + gw + ' · ' + label;
}

// Plan- og alternativsøket deler spillerlisten, også mens den hentes.
(function () {
  'use strict';
  const root = document.getElementById('planner-root');
  if (!root) return;
  const byId = id => document.getElementById(id);
  const expired = deadlinePassed;
  const saved = window.history.state?.savedScenario;
  if (saved && window.location.hash === '#scenario-' + saved) {
    window.history.replaceState(null, '', window.location.href);
    const scenario = byId('scenario-' + saved);
    if (scenario) {
      const state = scenario.querySelector('[role=status]');
      state.textContent = 'Simuleringen «' + scenario.querySelector('h3').textContent.trim() +
        '» er lagret. Ingen bytter er sendt til FPL.';
      state.tabIndex = -1;
      state.classList.add('save-confirmation');
      window.addEventListener('pageshow', () => {
        // Vent til nettleseren har gjenopprettet posisjonen fra den gamle siden.
        requestAnimationFrame(() => {
          state.focus({ preventScroll: true });
          state.scrollIntoView({ block: 'center' });
          window.history.scrollRestoration = 'auto';
        });
      }, { once: true });
    }
  }
  const POS = { 1: 'Keeper', 2: 'Forsvar', 3: 'Midtbane', 4: 'Angrep' };
  const money = n => n == null ? 'Ukjent' : '£' + display.price(n) + ' mill.';
  const player = id => data.players.find(p => p.id === Number(id));
  const member = id => data.squad.find(p => p.id === Number(id));
  let data, request, out, inn, saving = false;
  // Samme nøkkel for samme valg etter et avbrudd, selv om brukeren undersøker andre kandidater i mellomtiden.
  const keys = new Map();

  function ensureData() {
    if (!request) request = fetch(root.dataset.endpoint).then(async response => {
      if (!response.ok) throw Error('Spillerlisten er utilgjengelig');
      data = await response.json();
    }).catch(error => {
      request = null;
      throw error;
    });
    return request;
  }

  function matches(q, attr) {
    const query = q.trim().toLowerCase();
    if (query.length < 2) return '';
    const hits = data.players.filter(p => p.navn.toLowerCase().includes(query));
    return hits.slice(0, 12).map(p =>
      `<li ${attr}="${p.id}"><button type="button">${escapeHtml(p.navn)}
        <span class="dim">${escapeHtml(p.lag ?? '?')} / ${POS[p.pos] ?? '?'} / ${money(p.pris)}</span></button></li>`
    ).join('') || '<li>Ingen treff. Prøv et annet navn.</li>';
  }

  function status(p) {
    return escapeHtml(p.statusTekst ?? 'Ukjent status');
  }

  function renderControls() {
    const info = data.basis?.sourceGw ? 'Grunnlag fra runde ' + data.basis.sourceGw + '. ' : '';
    const stale = data.sources?.filter(source => source.error || source.stale).map(source => source.label);
    const warning = [data.warning, stale?.length ? 'Sjekk datagrunnlaget for ' + [...new Set(stale)].join(', ') + '.' : ''].filter(Boolean).join(' ');
    const intro = `<p class="dim" tabindex="-1" id="planner-info">${info}Bank før bytte <strong>${money(data.bank)}</strong></p>
      ${warning ? '<p class="source-warning">' + escapeHtml(warning) + '</p>' : ''}`;
    if (!data.event || !data.squad.length || !data.basis?.inherited) {
      root.innerHTML = intro + '<p>Planleggeren trenger en kommende frist og en tropp før fristen.</p>';
      byId('planner-info').focus();
      return;
    }
    root.innerHTML = intro + `
      <div class="planner-grid">
        <label>Spiller ut
          <select id="planner-out"><option value="">Velg fra troppen</option>
          ${data.squad.map(p => `<option value="${p.id}">${escapeHtml(p.navn)} / ${POS[p.pos] ?? '?'} / ${money(p.sellPrice)}</option>`).join('')}
          </select>
        </label>
        <label>Spiller inn
          <input type="search" id="planner-search" disabled placeholder="Skriv minst to tegn" autocomplete="off">
        </label>
      </div>
      <ul id="planner-hits" class="planner-hits"></ul>
      <div id="planner-details" hidden>
        <div id="planner-compare" tabindex="-1" data-expiring></div>
        <form id="planner-save" class="planner-save">
          <label>Runde <input id="planner-event" type="number" required min="${data.event}" max="${data.maxEvent}" value="${data.event}"></label>
          <label>Navn på scenarioet <input id="planner-name" required pattern=".*\\S.*" maxlength="60" autocomplete="off"></label>
          <button type="submit" class="action" id="planner-save-btn">Lagre scenario</button>
        </form>
        <div id="planner-field-error" role="status"></div>
        <p id="planner-save-msg" role="status"></p>
      </div>`;
    byId('planner-out').addEventListener('change', e => {
      out = member(e.target.value);
      byId('planner-search').disabled = !out;
      if (inn) renderCompare();
    });
    byId('planner-search').addEventListener('input', e => {
      inn = null;
      byId('planner-details').hidden = true;
      byId('planner-hits').innerHTML = matches(e.target.value, 'data-id');
    });
    byId('planner-event').addEventListener('input', renderCompare);
    byId('planner-name').addEventListener('input', () => { if (!expired()) byId('planner-save-msg').textContent = ''; });
    const form = byId('planner-save');
    // Bruk nettleserens validering, men gi første ugyldige felt norsk veiledning.
    form.addEventListener('invalid', e => {
      e.preventDefault();
      if (form.querySelector(':invalid') !== e.target) return;
      clearFieldError();
      const field = e.target;
      byId('planner-field-error').textContent = field.id === 'planner-name'
        ? 'Gi scenarioet et navn.'
        : 'Skriv et helt rundenummer fra ' + field.min + ' til ' + field.max + '.';
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', 'planner-field-error');
      field.focus();
    }, true);
    form.addEventListener('input', e => {
      if (e.target.hasAttribute('aria-invalid') && e.target.validity.valid) clearFieldError();
    });
    form.addEventListener('submit', saveScenario);
  }

  function clearFieldError() {
    const field = byId('planner-save').querySelector('[aria-invalid]');
    field?.removeAttribute('aria-invalid');
    field?.removeAttribute('aria-describedby');
    byId('planner-field-error').textContent = '';
  }

  function selectPlayer(p) {
    inn = p;
    byId('planner-search').value = p?.navn ?? '';
    byId('planner-hits').replaceChildren();
    renderCompare();
  }

  async function openPlanner(revision) {
    if (saving || expired()) return;
    const button = byId('planner-load');
    if (button) {
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = 'Henter troppen …';
      try {
        await ensureData();
        if (expired()) return;
        renderControls();
      } catch {
        button.disabled = false;
        button.textContent = 'Kunne ikke hente troppen. Prøv igjen';
        button.focus();
        return;
      }
    }
    if (!byId('planner-out')) return;
    clearFieldError();
    const query = new URLSearchParams(window.location.search);
    const params = revision?.dataset;
    out = member(params?.out ?? query.get('ut'));
    byId('planner-out').value = out?.id ?? '';
    byId('planner-search').disabled = !out;
    byId('planner-name').value = params ? (params.name.slice(0, 47) + ' (ny versjon)') : '';
    byId('planner-event').value = Math.max(data.event, Number(params?.event) || 0);
    selectPlayer(out && player(params?.in ?? query.get('inn')));
    byId(out ? 'planner-search' : 'planner-out').focus();
  }

  document.addEventListener('click', e => {
    const revision = e.target.closest('[data-revise]');
    if (revision || e.target.closest('#planner-load')) openPlanner(revision);
    const hit = e.target.closest('#planner-hits li[data-id]');
    if (hit) {
      selectPlayer(player(hit.dataset.id));
      byId('planner-compare').focus();
    }
  });

  function renderCompare() {
    if (expired()) return;
    byId('planner-details').hidden = !out || !inn;
    if (!out || !inn) return;
    const gw = byId('planner-event').valueAsNumber;
    const current = player(out.id) ?? {};
    const checks = plannerRules({ ...data, out, inn });
    const invalid = checks.filter(check => check.ok === false);
    const unknown = checks.filter(check => check.ok == null);
    const future = gw !== data.event;
    const count = p => data.matchCounts?.[p.lagId]?.[gw];
    const schedule = p => fixtureLabel(gw, count(p), data.scheduleComplete);
    const warning = !data.scheduleComplete || count(inn) == null ? 'Kamp uavklart'
      : count(inn) === 0 ? 'Ingen kamp for spilleren du kjøper' : '';
    const open = data.warning || unknown.length || future;
    const cost = plannerCost(data, gw);
    const bank = plannerBank(out, inn, data.bank);
    const row = (label, a, b) => `<tr><th scope="row">${label}</th><td class="num">${a}</td><td class="num">${b}</td></tr>`;
    const reasons = [...invalid, ...unknown].map(r => `<li>${escapeHtml(r.tekst)}</li>`).join('');
    const summary = invalid.length ? 'Byttet bryter med reglene' : warning || (open ? 'Byttet er uavklart' : 'Byttet passer i dagens tropp');
    const panel = byId('planner-compare');
    const expanded = panel.querySelector('details')?.open;
    const end = Math.min(data.event + 2, data.maxEvent);
    const period = data.event === end ? 'R' + end : 'R' + data.event + '–' + end;
    const estimate = p => count(p) === 0 ? 'Ingen kamp' : p.epNext == null ? 'Ukjent' : display.number(p.epNext);
    panel.innerHTML = `
      <h3>${summary}</h3>
      ${reasons ? `<ul class="source-warning">${reasons}</ul>` : ''}
      ${future ? '<p class="source-warning">Vi bruker dagens priser og tropp. Senere bytter kan endre grunnlaget.</p>' : ''}
      <dl class="exchange">
        <div><dt>Ut / ${escapeHtml(out.navn)}</dt><dd>${money(out.sellPrice)}</dd><dd class="dim">${schedule(current)}</dd></div>
        <div><dt>Inn / ${escapeHtml(inn.navn)}</dt><dd>${money(inn.pris)}</dd><dd class="${warning ? 'dim source-warning' : 'dim'}">${schedule(inn)}</dd></div>
        <div><dt>Bank etter bytte</dt><dd>${money(bank)}</dd></div>
        <div><dt>${cost == null ? 'Poengtrekk ukjent' : 'Beregnet trekk'}</dt><dd>${cost == null ? '–' : display.number(cost) + ' poeng'}</dd></div>
      </dl>
      <p class="hint">${cost == null ? 'Vi mangler et sikkert grunnlag for gratisbytter i valgt runde.' :
        'Beregnet med ' + display.number(data.freeTransfers) + (data.freeTransfers === 1 ? ' gratisbytte' : ' gratisbytter') + ' igjen, uten flere bytter eller chip.'}
        Salgsprisen bygger på kjøpshistorikken. Serveren sjekker planen ved lagring.</p>
      <details class="hint-details"${expanded ? ' open' : ''}><summary>Sammenlign spillerne før runde ${Number.isInteger(gw) ? gw : '–'}</summary>
        ${future ? '<p>Poenganslag og kampvanskelighet gjelder fra R' + data.event + ' og vises bare når du velger den runden.</p>'
          : !data.scheduleComplete ? '<p>Kampprogrammet er ufullstendig. Vi holder tilbake poenganslag og kampvanskelighet.</p>'
            : '<p>Vanskelighet er snittet for oppførte kamper. Runder uten kamp teller ikke med.</p>'}
        <div class="table-scroll"><table class="data compare"><caption class="sr-only">Sammenligning ut mot inn</caption>
        <thead><tr><th scope="col">Måling</th><th scope="col" class="num">${escapeHtml(out.navn)}</th><th scope="col" class="num">${escapeHtml(inn.navn)}</th></tr></thead>
        <tbody>
        ${row('Nåpris (£ mill.)', display.price(current.pris), display.price(inn.pris))}
        ${row('Form', display.number(current.form), display.number(inn.form))}
        ${!future && data.scheduleComplete ? row('FPLs poenganslag R' + data.event, estimate(current), estimate(inn)) +
          row('Vanskelighet ' + period, display.one(current.fdr3), display.one(inn.fdr3)) : ''}
        ${row('Eid av (%)', display.number(current.eid), display.number(inn.eid))}
        ${row('Spillerstatus nå', status(current), status(inn))}
        </tbody></table></div>
      </details>`;
    byId('planner-save-btn').disabled = invalid.length > 0;
    byId('planner-save-msg').textContent = '';
  }

  async function saveScenario(e) {
    e.preventDefault();
    if (saving || expired() || byId('planner-save-btn').disabled) return;
    const msg = byId('planner-save-msg');
    const choice = {
      name: byId('planner-name').value.trim(), event: byId('planner-event').valueAsNumber,
      moves: [{ out: out.id, in: inn.id }],
    };
    if (!choice.name) return;
    const key = JSON.stringify(choice);
    if (!keys.has(key)) keys.set(key, crypto.randomUUID());
    saving = true;
    const controls = root.querySelectorAll('select, input, button');
    for (const el of controls) el.disabled = true;
    msg.textContent = 'Lagrer simuleringen …';
    try {
      const response = await fetch('/api/scenarier', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...choice, requestId: keys.get(key) }),
        signal: AbortSignal.timeout(20000),
      });
      const body = await response.json();
      if (response.ok && body.scenario?.id) {
        window.history.scrollRestoration = 'manual';
        window.history.replaceState({ savedScenario: body.scenario.id }, '', '/overganger#scenario-' + encodeURIComponent(body.scenario.id));
        window.location.reload();
        return;
      }
      const reason = (body.errors ?? []).map(err => err.message).join(' ');
      msg.textContent = (reason || 'Kunne ikke lagre.') + ' Valgene står fortsatt i skjemaet. Sjekk dem og prøv igjen.';
    } catch {
      msg.textContent = 'Vi fikk ikke bekreftet lagringen. Prøv igjen med samme valg for å unngå duplikater. ';
      const check = document.createElement('a');
      check.href = '/overganger?vis=lagret#scenarier';
      check.target = '_blank';
      check.rel = 'noopener';
      check.textContent = 'Sjekk lagrede scenarier i ny fane';
      msg.append(check);
    }
    saving = false;
    for (const el of controls) el.disabled = expired();
    byId('planner-save-btn').focus();
  }

  const latest = new WeakMap();
  document.addEventListener('input', async e => {
    const input = e.target.closest('.alt-sok');
    if (!input) return;
    const box = input.closest('.alt-egen');
    const hits = box.querySelector('.alt-hits');
    const token = {};
    latest.set(box, token);
    box.querySelector('.alt-state').textContent = '';
    hits.replaceChildren();
    if (input.value.trim().length < 2) return;
    try {
      await ensureData();
      if (latest.get(box) === token) hits.innerHTML = matches(input.value, 'data-alt-id');
    } catch {
      if (latest.get(box) === token) hits.textContent = 'Kunne ikke hente spillerlisten. Prøv igjen.';
    }
  });

  document.addEventListener('click', async e => {
    const li = e.target.closest('li[data-alt-id]');
    if (!li) return;
    const box = li.closest('.alt-egen');
    const state = box.querySelector('.alt-state');
    const candidate = player(li.dataset.altId);
    const token = {};
    latest.set(box, token);
    box.querySelector('.alt-hits').replaceChildren();
    box.querySelector('.alt-sok').value = '';
    box.querySelector('.alt-sok').focus();
    state.textContent = 'Henter poeng for ' + candidate.navn + ' …';
    try {
      const res = await fetch(`/api/alternativ.json?spiller=${candidate.id}&fra=${box.dataset.fra}&til=${box.dataset.til}`);
      if (!res.ok) throw Error();
      const r = await res.json();
      if (latest.get(box) !== token) return;
      const item = document.createElement('li');
      const points = box.dataset.innpoints;
      const diff = r.points != null && points !== '' ? display.signed(r.points - Number(points)) + ' mot ditt valg' : 'Kan ikke sammenlignes';
      const coverage = r.coverage ? ` (${r.coverage.observed} av ${r.coverage.expected} runder)` : '';
      item.textContent = candidate.navn + ' / ' + display.number(r.points) + ' poeng' + coverage + '. ' + diff +
        (r.unchecked?.length ? '. Foreløpige tall' : '');
      box.querySelector('.alt-resultater').prepend(item);
      state.textContent = 'La til ' + candidate.navn + ' i sammenligningen.';
    } catch {
      if (latest.get(box) === token) state.textContent = 'Kunne ikke hente poeng for ' + candidate.navn + '. Prøv igjen.';
    }
  });

  document.addEventListener('click', async e => {
    const del = e.target.closest('[data-scenario-delete]');
    if (!del || del.disabled) return;
    const entry = del.closest('.scenario');
    const name = entry.querySelector('strong').textContent;
    if (!window.confirm('Slette simuleringen «' + name + '»? Dette kan ikke angres.')) return;
    del.disabled = true;
    const message = entry.querySelector('[role="status"]');
    message.textContent = 'Sletter …';
    try {
      const res = await fetch('/api/scenarier/' + encodeURIComponent(del.dataset.scenarioDelete), {
        method: 'DELETE', signal: AbortSignal.timeout(20000),
      });
      if (res.status === 204) {
        const next = entry.nextElementSibling?.querySelector('[data-scenario-delete]');
        entry.remove();
        const result = byId('scenario-state');
        result.textContent = 'Slettet «' + name + '».';
        (next || result).focus();
        return;
      }
    } catch { /* Behold raden så brukeren kan prøve på nytt. */ }
    message.textContent = 'Sletting er ikke bekreftet. Last inn siden på nytt eller prøv igjen.';
    del.disabled = false;
    del.focus();
  });

  if (window.location.hash === '#planlegger' && new URLSearchParams(window.location.search).has('ut')) openPlanner();
})();

// En eksplisitt lenke har forrang. Minne og navigasjon gjelder valgt liga.
function rivalNavAction({ search, stored, validIds, leagueId, selected }) {
  const params = new URLSearchParams(search);
  const requested = params.get('rival');
  if (leagueId) params.set('league', leagueId);
  function url(value) {
    if (value) params.set('rival', value);
    else params.delete('rival');
    const query = params.toString();
    return '/liga' + (query ? '?' + query : '');
  }
  if (requested !== null) {
    if (validIds.has(requested)) return { type: 'store', value: requested };
    return { type: 'normalize', to: url(validIds.has(selected) ? selected : null) };
  }
  if (stored && validIds.has(stored)) return { type: 'redirect', to: url(stored) };
  if (stored) return { type: 'clear' };
  return { type: 'none' };
}

(function initRivalPicker() {
  const select = document.getElementById('rival-select');
  if (!select) return;
  const form = document.getElementById('rival-form');
  const leagueId = form.elements.league?.value;
  const key = form.dataset.scope ? 'fpl-rival:v2:' + form.dataset.scope : null;
  let stored = null;
  try { if (key) stored = localStorage.getItem(key); } catch { /* Valget ligger i adressen. */ }
  const validIds = new Set(Array.from(select.options).map(o => o.value).filter(Boolean));
  if (!validIds.size) return;
  const action = rivalNavAction({ search: location.search, stored, validIds, leagueId, selected: select.value });
  try {
    if (key && action.type === 'store') localStorage.setItem(key, action.value);
    else if (key && (action.type === 'clear' || action.type === 'normalize')) localStorage.removeItem(key);
  } catch { /* Navigasjon og skjema fungerer uten lagring. */ }
  if (action.type === 'normalize') history.replaceState(history.state, '', action.to);
  if (action.type === 'redirect') location.replace(action.to);
})();

// Last bare kortet brukeren åpner. Et sent svar kan fylle hurtigbufferen.
(function () {
  'use strict';

  const root = document.getElementById('spillerkort');
  if (!root) return;
  for (const button of document.querySelectorAll('#players-table .js-spillerkort')) button.disabled = false;

  const body = document.getElementById('spillerkort-body');
  const title = document.getElementById('spillerkort-tittel');
  const close = document.getElementById('spillerkort-lukk');
  const dialog = root.querySelector('[role="dialog"]');
  const cache = new Map();
  let source;
  let locked = [];
  let closing = false;
  let request = 0;

  function open(id, trigger) {
    source = trigger;
    root.hidden = false;
    root.scrollTop = 0;
    document.body.classList.add('modal-apen');
    for (let node = root; node !== document.body; node = node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (sibling !== node && !sibling.inert) {
          sibling.inert = true;
          locked.push(sibling);
        }
      }
    }
    close.focus({ preventScroll: true });
    show(id, trigger?.textContent.trim());
  }

  function hide() {
    request++;
    closing = false;
    root.hidden = true;
    document.body.classList.remove('modal-apen');
    for (const sibling of locked) sibling.inert = false;
    locked = [];
    const target = source?.isConnected && !source.closest('[hidden]')
      ? source : document.querySelector('[data-fane][aria-selected="true"]');
    target?.focus({ preventScroll: true });
    source = null;
  }

  function render(data) {
    title.textContent = data.fulltNavn || data.navn || 'Spillerkort';
    body.innerHTML = playerCardHtml(data, shirtTemplate(data.lag?.id, data.erKeeper)?.innerHTML ?? '');
  }

  async function show(id, name) {
    const active = ++request;
    title.textContent = name || 'Spillerkort';
    if (cache.has(id)) {
      render(cache.get(id));
      return;
    }
    body.innerHTML = '<p class="loading" role="status">Henter spillerkort …</p>';
    try {
      const res = await fetch('/api/spiller/' + encodeURIComponent(id));
      if (!res.ok) throw Error('Kunne ikke hente spillerkortet');
      const data = await res.json();
      cache.set(id, data);
      if (active === request) render(data);
    } catch {
      if (active !== request) return;
      body.innerHTML = '<p class="empty">Kunne ikke hente spillerkortet.</p>' +
        '<button type="button" class="btn-quiet" id="spillerkort-retry">Prøv igjen</button>';
      body.querySelector('#spillerkort-retry').addEventListener('click', () => {
        close.focus({ preventScroll: true });
        show(id, name);
      });
    }
  }

  function sync() {
    const id = history.state?.playerCard;
    if (id && root.hidden) {
      const trigger = [...document.querySelectorAll('.js-spillerkort')].find(
        button => button.dataset.id === id && !button.closest('[hidden]'),
      );
      open(id, trigger);
    } else if (!id && !root.hidden) {
      hide();
    }
  }

  document.addEventListener('click', event => {
    const trigger = event.target.closest('.js-spillerkort');
    if (trigger && root.hidden) {
      const id = trigger.dataset.id;
      history.pushState({ ...history.state, playerCard: id }, '');
      open(id, trigger);
    }
    if (!root.hidden && event.target.hasAttribute('data-modal-close')) requestClose();
  });

  function requestClose() {
    if (closing) return;
    closing = true;
    history.back();
  }

  close.addEventListener('click', requestClose);
  window.addEventListener('popstate', sync);
  sync();

  document.addEventListener('keydown', event => {
    if (root.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      requestClose();
    }
    if (event.key !== 'Tab') return;
    const focusable = [...dialog.querySelectorAll('button, [href], [tabindex], summary')]
      .filter(el => !el.disabled && el.tabIndex !== -1 && el.getClientRects().length);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
})();


// Terskelvelgeren paa /spillere: hvilke differensialtabeller som skal ligge
// skjult. Ren funksjon, saa regelen kan testes uten DOM.
// Modul 2: neste sorteringsretning fra dagens aria-sort. Første klikk på en
// kolonne gir synkende (høyest først), klikk på den synkende gir stigende.
// Bonuskampen (v1.11.0): topp fem på BPS i én kamp. Ren — testes i vm.
function bpsRaceHtml(match) {
  const rows = (match && match.bpsTop) || [];
  if (rows.length === 0) return '';
  const source = match.bpsSource === 'fpl' ? 'FPL' : 'estimat';
  return (
    '<div class="bps-race"><span class="bps-label">Bonus <span class="bps-src">(' + source + ')</span></span><ol class="bps-list">' +
    rows
      .map(function (r) {
        return (
          '<li class="bps-row' + (r.mine ? ' bps-mine' : '') + '">' +
          '<span class="bps-name">' + escapeHtml(r.name) + ' <span class="bps-team">' + escapeHtml(r.teamShort) + '</span></span>' +
          '<span class="bps-bps">' + display.number(r.bps) + '</span>' +
          '<span class="bps-bonus' + (r.bonus > 0 ? ' accent' : '') + '">' + (r.bonus > 0 ? display.signed(r.bonus) : display.number(r.bonus)) + '</span>' +
          '</li>'
        );
      })
      .join('') +
    '</ol></div>'
  );
}

// PWA (v1.12.0): SW-URL-en bærer asset-hashen — ny URL per deploy gir ny
// registrering. Uten kjent versjon registreres ingenting.
function swRegistrationUrl(assetVersion) {
  if (!assetVersion) return null;
  return '/sw.js?v=' + encodeURIComponent(assetVersion);
}

function nextSortDir(current) {
  return current === 'descending' ? 'ascending' : 'descending';
}

function terskelSynlighet(valgt, terskler = [5, 10, 15]) {
  const ut = {};
  for (const t of terskler) ut[t] = String(t) !== String(valgt);
  return ut;
}

// Modul 11: terskelvelgeren (/spillere). Tabellene er pre-rendret av serveren
// og byttes bare ut med hidden — ingen henting, ingen omregning.
(function () {
  'use strict';

  const velger = document.querySelector('.terskel-velger');
  const bokser = Array.from(document.querySelectorAll('[data-terskel]'));
  if (!velger || bokser.length === 0) return;

  const terskler = bokser.map((b) => Number(b.dataset.terskel));

  velger.addEventListener('change', (e) => {
    const input = e.target;
    if (!input || input.name !== 'diff-terskel') return;
    const skjult = terskelSynlighet(input.value, terskler);
    for (const boks of bokser) boks.hidden = skjult[Number(boks.dataset.terskel)];
  });
})();

// Modul 13: PWA — registrer service workeren (v1.12.0). ?v er asset-hashen fra
// <meta name="fpl-asset-version">: ny URL per deploy → ny SW → gamle cacher
// ryddes ved activate. updateViaCache 'none': SW-kilden leses aldri fra
// HTTP-cachen (Cloudflare kan ikke holde en gammel SW i live).
(function () {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const meta = document.querySelector('meta[name="fpl-asset-version"]');
  const url = swRegistrationUrl(meta && meta.getAttribute('content'));
  if (!url) return;
  window.addEventListener('load', function () {
    navigator.serviceWorker.register(url, { updateViaCache: 'none' }).catch(function (err) {
      console.warn('Service worker ikke registrert:', err && err.message);
    });
  });
})();
