import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fsp from 'node:fs/promises';
import ejs from 'ejs';
import * as fx from './fixtures/views.js';
import { formatSigned } from '../src/services/format.js';

const VIEWS = path.resolve('views');
function renderView(name, locals) {
  return ejs.renderFile(path.join(VIEWS, `${name}.ejs`), locals, { async: false });
}

const cases = [
  ['dashboard', fx.dashboard, 'Frist fredag 21. august kl. 19:30'],
  ['dashboard', fx.dashboard, 'Kneskade – 25 % sjanse for spilletid'],
  ['dashboard', fx.dashboardEmpty, 'Fristen er uavklart'],
  ['dashboard', fx.dashboardEmpty, 'Ingen positive formtall'],
  ['dashboard', fx.dashboardEmpty, 'Ingen overganger er registrert'],
  ['team', fx.team, 'Marius XI'],
  ['team', fx.team, 'Ingen anbefaling'], // QA-funn 2: chip uten anbefaling får grå pille
  ['team', fx.teamEmpty, 'Fant ingen lagoppstilling'],
  ['players', fx.players, 'players-table'],
  ['players', fx.players, 'Differensialer'],
  ['players', fx.players, 'Dødballtakere'],
  ['players', fx.playersNoDiff, 'Dødballtakere'],
  ['league', fx.league, 'Differensialer'],
  ['league', fx.leagueEmpty, 'Fant ingen miniligaer for laget ditt'],
  ['league', fx.leagueNoRows, 'Ligatabellen er tom fram til første runde'],
  ['league', fx.leagueEmptyDiff, 'Differensialer'],
  ['league', fx.league, 'Sammenlign med en rival'],
  ['league', fx.league, 'rival-select'],
  ['league', fx.league, 'Felles spillere'],
  ['league', fx.league, '+5'],
  ['league', fx.league, 'Kaptein-liga'],
  ['league', fx.league, 'Avvik fra beste'],
  ['league', fx.leagueCaptainsCapped, 'siste 10 ferdige rundene'],
  ['league', fx.league, 'Sesongutvikling'],
  ['league', fx.league, 'league-graph'],
  ['league', fx.league, 'Rundens rapport'],
  ['league', fx.league, '<strong>Rival FC</strong>'],
  ['brief', fx.brief, 'Rundebrief'],
  ['brief', fx.briefEmpty, 'Rundebrief'],
  ['live', fx.live, 'live-root'],
  ['live', fx.liveEmpty, 'Ingen aktiv runde'],
  ['news', fx.news, '<h1>Nyheter</h1>'],
  ['news', fx.news, 'Liverpool vant 3–0 på Anfield.'],
  ['news', fx.newsEmpty, 'Fant ingen saker'],
  ['transfers', fx.transfers, 'Haaland'],
  ['transfers', fx.transfers, 'Free Hit'],
  ['transfers', fx.transfers, 'rå spillerpoeng'],
  ['transfers', fx.transfersEmpty, 'Ingen overganger registrert ennå'],
  ['transfers', fx.transfersPending, 'Venter på runde 2'],
  ['transfers', fx.transfers, 'Treffprosent'],
  ['transfers', fx.transfers, 'row-detail'],
  ['transfers', fx.transfers, 'Prisgevinst'],
  ['transfers', fx.transfers, 'Laget uten bytter'],
  ['transfers', fx.transfers, 'planner-root'],
  ['transfers', fx.transfersEmpty, 'planner-root'],
  ['transfers', fx.transfers, 'Plan A: Isak inn'],
  ['transfers', fx.transfers, 'I stedet for Haaland'],
  ['transfers', fx.transfers, 'alt-sok'],
  ['transfers', fx.transfers, 'Kommentar til byttene'],
  ['innsikt', fx.insights, 'Benkesløsing'],
  ['innsikt', fx.insightsEmpty, 'Innsikt kommer når første runde er ferdigspilt'],
  ['no-team', {}, 'FPL_TEAM_ID'],
  ['404', {}, '404'],
  ['offline', {}, 'frakoblet'],
  ['error', { code: 500, heading: 'Noe gikk galt', message: null }, 'Noe gikk galt'],
  ['error', { code: 503, heading: 'Vi får ikke hentet FPL-data nå', message: 'Prøv igjen om noen minutter.' }, 'Vi får ikke hentet FPL-data nå'],
];

let n = 0;
for (const [name, locals, marker] of cases) {
  n += 1;
  test(`${n}. views/${name}.ejs rendrer med mockdata og inneholder «${marker}»`, async () => {
    const html = await renderView(name, locals);
    assert.ok(html.includes(marker), `${name}: fant ikke «${marker}»`);
  });
}

// layout.ejs var lenge utenfor testdekningen, og både en EJS-syntaksfeil og en
// ødelagt aria-current slapp gjennom. Den rendres derfor her også.
const layoutLocals = (path) => ({
  body: '<p>innhold</p>', title: 'Test', path,
  gameUpdating: false, staleSince: null, version: '1.0.1', assetVersion: 'a1b2c3d4',
  startedAt: '19.08.2026, 21:00', cspNonce: 'testnonce', iconVersion: '1',
});

// v1.13.2 (fiks 10): fem kolonner sprengte 390 px, og «Gevinst» — den ene man
// faktisk er ute etter — falt utenfor. «Nå» er den minst viktige og skjules.
test('transfers.ejs merker Nå-kolonna i Prisgevinst', async () => {
  const html = await renderView('transfers', fx.transfers);
  assert.match(html, /<th scope="col" class="num col-now">Nå<\/th>/);
  // Hodet, hver spillerrad og sumraden — ellers rakner kolonnetellinga.
  assert.ok(
    (html.match(/class="num[^"]* col-now"/g) || []).length >= 2,
    'både datacellene og sumraden må merkes',
  );
  // Ukjent-raden hadde colspan=4 tvers over «Nå». Med kolonna skjult ville
  // raden kreve én kolonne mer enn de andre og skape en fantomkolonne.
  assert.doesNotMatch(html, /colspan="4"/);
  assert.match(html, /<td class="dim">ukjent<\/td>/);
});

// v1.13.2 (fiks 8): forklaringene sto som 6–9 linjer brødtekst FØR tallene på
// 390 px. De legges sammen, lukket, så tallene står rett under overskriften.
test('innsikt.ejs legger forklaringene i lukkede details', async () => {
  const html = await renderView('innsikt', fx.insights);
  const apnede = html.match(/<details class="hint-details" open/g) || [];
  assert.equal(apnede.length, 0, 'ingen forklaring skal stå åpen');
  assert.ok(
    (html.match(/<details class="hint-details">/g) || []).length >= 3,
    'minst tre forklaringer skal være sammenleggbare',
  );
  assert.ok(
    (html.match(/<summary>Slik regnes det<\/summary>/g) || []).length >= 3,
    'hver sammenleggbare forklaring trenger samme etikett',
  );
});

// v1.13.2 (fiks 7): «4.9.2026, 01:40:13» var eneste stedet i appen med
// tallrik dato og sekunder. Resten bruker formatDay/formatTime.
test('news.ejs viser publiseringstidspunkt i appens datoformat, uten sekunder', async () => {
  const html = await renderView('news', {
    ...fx.news,
    items: [{ ...fx.news.items[0], published: '2026-09-04T01:40:13Z' }],
  });
  assert.match(html, /fredag 4\. september kl\. 03:40/);
  assert.match(html, /datetime="2026-09-04T01:40:13Z"/);
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /\d{2}:\d{2}:\d{2}/);
});

// v1.13.2 (fiks 9): serveren skriver samme streng som klienten regner ut, ellers
// blafrer teksten når app.js rendrer fra JSON-beholderen ved lasting.
test('Kaptein-liga skiller manglende runder fra observerte nuller og viser avgrensningen', async () => {
  const cl = fx.league.insights.captainLeague;
  const rows = [
    { ...cl.rows[0], sum: { points: 0, lost: 0, rounds: 2 } },
    { ...cl.rows[1], sum: { points: 9, lost: 3, rounds: 1 }, missingGws: [1] },
    { ...cl.rows[2], sum: { points: 0, lost: 0, rounds: 0 }, missingGws: [1, 2] },
  ];
  const html = await renderView('league', { ...fx.league, insights: {
    ...fx.league.insights, partial: true, captainLeague: { ...cl, rows },
  } });
  const section = html.split('<h2>Kaptein-liga ')[1].split('</section>')[0];
  const cells = section.split('<tbody>')[1].split('</tr>').map(row =>
    row.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  assert.match(cells[0], /2 av 2.* 0 0$/);
  assert.match(cells[1], /1 av 2.*Mangler R1.* 9 −3$/);
  assert.match(cells[2], /Nykommer FC.*0 av 2.*Ukjent Ukjent$/);
  assert.doesNotMatch(section, /Sum over hele sesongen/);
  assert.match(html, /Ufullstendige ligadata/);
});

test('live.ejs viser neste avspark mellom runder', async () => {
  const mellom = { ...fx.live, live: { ...fx.live.live, anyLive: false }, nextKickoffText: 'fredag 4. september kl. 21:00' };
  const html = await renderView('live', mellom);
  assert.match(html, /Ingen kamper pågår — neste avspark fredag 4\. september kl\. 21:00/);

  const uten = await renderView('live', { ...mellom, nextKickoffText: null });
  assert.match(uten, /Ingen kamper pågår akkurat nå/);
});

// v1.13.2 (fiks 4): assembleDeadlineCheck gir null både uten team-id og når
// hentingen feiler. Uten et eget flagg forsvant kortet sporløst i feiltilfellet.
test('brief.ejs viser tomtilstand når lagsjekken feilet', async () => {
  const html = await renderView('brief', { ...fx.brief, deadlineCheck: null, deadlineCheckFailed: true });
  assert.match(html, /id="lagsjekk"/);
  assert.match(html, /Kunne ikke gjennomføre lagsjekken/);
});

test('brief.ejs skjuler Lagsjekk-kortet uten team-id', async () => {
  const html = await renderView('brief', { ...fx.brief, deadlineCheck: null, deadlineCheckFailed: false });
  assert.doesNotMatch(html, /id="lagsjekk"/);
});

// v1.13.2 (fiks 3): lagnavn og managernavn på samme linje gjorde «Lag»-kolonna
// så bred at «Totalt» falt utenfor 390 px. Managernavnet får egen klasse så
// mobilregelen kan bryte det ned på egen linje.
test('league.ejs merker managernavnet så det kan brytes ned', async () => {
  const html = await renderView('league', fx.league);
  assert.match(html, /<span class="dim manager">/);
});

// v1.13.2 (fiks 2): knappen som løfter rad-taket står under tabellen, før
// tomtilstanden. Den er skjult til klienten finner skjulte treff.
test('players.ejs har knappen som viser flere rader', async () => {
  const html = await renderView('players', fx.players);
  assert.match(html, /<button type="button" id="players-more" class="btn-quiet" hidden>/);
  assert.ok(
    html.indexOf('id="players-more"') < html.indexOf('id="players-empty"'),
    'knappen skal stå før tomtilstanden',
  );
});

test('layout.ejs viser marsk.no i menyen også på en underside', async () => {
  const html = await renderView('layout', layoutLocals('/spillere'));
  const menu = html.match(/<div class="more-links">[\s\S]*?<\/div>/);
  assert.ok(menu && menu[0].includes('href="https://marsk.no/" referrerpolicy="no-referrer" aria-label="Til marsk.no">marsk.no</a>'));
  assert.ok(html.includes('class="wordmark" href="/"'));
});

test('layout.ejs gir tema-scriptet CSP-noncen', async () => {
  const html = await renderView('layout', layoutLocals('/'));
  assert.ok(html.includes('<script nonce="testnonce">'), 'tema-scriptet mangler nonce');
});

// ---- v1.8.3: tilgjengelighet ----------------------------------------------------

test('layout.ejs har hopp-lenken «Hopp til innhold» som første fokuserbare element og main#innhold', async () => {
  const html = await renderView('layout', layoutLocals('/'));
  const body = html.slice(html.indexOf('<body>'));
  const firstFocusable = body.match(/<(a|button|input|select|textarea)\b[^>]*>/);
  assert.ok(firstFocusable, 'fant ingen fokuserbare elementer');
  assert.match(firstFocusable[0], /class="skip-link"/, `første fokuserbare er ${firstFocusable[0]}`);
  assert.match(firstFocusable[0], /href="#innhold"/);
  assert.ok(body.includes('Hopp til innhold'), 'lenketeksten mangler');
  assert.ok(body.includes('<main id="innhold">'), 'main mangler id="innhold"');
});

// Skjermlesere leser tabellens caption før de går inn i cellene. Alle
// datatabeller får en (sr-only der overskriften alt står synlig over).
test('hver datatabell har caption rett etter <table>', async () => {
  const rendered = new Map();
  for (const [name, locals] of cases) rendered.set(`${name}:${JSON.stringify(locals).length}`, [name, await renderView(name, locals)]);
  let tables = 0;
  for (const [name, html] of rendered.values()) {
    for (const m of html.matchAll(/<table[^>]*>([\s\S]{0,120})/g)) {
      tables += 1;
      assert.match(m[1], /^\s*<caption/, `${name}.ejs: tabell uten caption: <table${m[0].slice(6, 60)}`);
    }
  }
  assert.ok(tables >= 20, `fant bare ${tables} tabeller — mønsteret matcher ikke lenger`);
});

// Knapper uten lesbar tekst (×, ikon-SVG) må ha aria-label, ellers leses de
// som «knapp».
test('alle ikon-knapper har aria-label', async () => {
  const pages = [...cases.map(([name, locals]) => [name, locals]), ['layout', layoutLocals('/')]];
  for (const [name, locals] of pages) {
    const html = await renderView(name, locals);
    for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
      const text = m[2].replace(/<[^>]+>/g, '').trim();
      if (/\p{L}/u.test(text)) continue;
      assert.match(m[1], /aria-label="[^"]+"/, `${name}.ejs: ikon-knapp uten aria-label: <button${m[1]}>${m[2].slice(0, 40)}`);
    }
  }
});

// QA-funn 8 (v1.12.1): `line.replace(/^[-*]\s*/, '• ')` traff første stjerne i
// «**Watkins** …» og etterlot «• *Watkins**» — fet-regexen fant aldri lukkingen.
test('brief.ejs: en linje som starter rett på **fet** blir fet, ikke et punkt med stjerner', async () => {
  const html = await renderView('brief', fx.briefBoldFirst);
  assert.ok(html.includes('<p><strong>Watkins</strong> (AVL, eid 5,4 %)'), 'fet skrift i linjestart mangler');
  assert.ok(!html.includes('• *'), 'stjerner lekker ut som punkttegn');
  assert.ok(html.includes('<p>• <strong>Haaland</strong>'), 'ekte punktlinje beholder punktet');
});

// QA-funn 10 (v1.12.1): Gevinst-kolonnen brukte '+' + formatPrice → «+0.2»,
// mens prisendringskortet på samme side skriver «+0,1» (formatSigned).
// Prisdelta har norsk komma (Marius' beslutning); absolutte priser bruker også komma.
// Fixturen stubber formatSigned — bruk den ekte.
test('transfers.ejs: Gevinst i Prisgevinst-tabellen er et prisdelta med norsk komma', async () => {
  const html = await renderView('transfers', { ...fx.transfers, formatSigned });
  const table = html.slice(html.indexOf('Prisgevinst per spiller'));
  assert.ok(table.includes('>+0,2<'), 'Haaland: gain 2 (tideler) → +0,2');
  assert.ok(!table.includes('>+0.2<'), 'gammelt punktum-format henger igjen');
});

test('live.ejs annonserer status og totalsum med aria-live', async () => {
  const html = await renderView('live', fx.live);
  assert.match(html, /<span id="live-status" role="status"/);
  assert.match(html, /<span class="stat-val" id="live-total" aria-live="polite"/);
});

test('dashboard.ejs merker nedtellingen som timer (aldri opplest hvert sekund)', async () => {
  const html = await renderView('dashboard', fx.dashboard);
  assert.match(html, /<div class="countdown" role="timer"/);
});

test('layout.ejs har nøyaktig ett inline-script, og det bærer nonce', async () => {
  const html = await renderView('layout', layoutLocals('/'));
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)].map((m) => m[0]);
  assert.equal(inline.length, 1, `fant ${inline.length} inline-script: ${inline.join(' ')}`);
  assert.match(inline[0], /nonce="testnonce"/);
});

test('layout.ejs har returlenke til marsk.no i hovedmenyen', async () => {
  const html = await renderView('layout', layoutLocals('/lag'));
  const nav = html.match(/<nav aria-label="Hovedmeny">([\s\S]*?)<\/nav>/)[1];
  const links = [...nav.matchAll(/<a\b([^>]*\bhref="https:\/\/marsk\.no\/"[^>]*)>([^<]*)<\/a>/g)];
  assert.equal(links.length, 1);
  const [, attributes, label] = links[0];
  assert.equal(label, 'marsk.no');
  assert.match(attributes, /\baria-label="Til marsk\.no"/);
  assert.match(attributes, /\breferrerpolicy="no-referrer"/);
  assert.doesNotMatch(attributes, /\s(?:target|aria-current)=/);
});

const NAV = [
  ['/', 'Oversikt'],
  ['/spillere', 'Spillere'],
  ['/lag', 'Mitt lag'],
  ['/overganger', 'Overganger'],
  ['/liga', 'Liga'],
  ['/innsikt', 'Innsikt'],
  ['/brief', 'Rundebrief'],
  ['/live', 'Live'],
  ['/nyheter', 'Nyheter'],
];

for (const [path, label] of NAV) {
  test(`layout.ejs markerer «${label}» som aktiv side for ${path}`, async () => {
    const html = await renderView('layout', layoutLocals(path));
    const marked = [...html.matchAll(/<a href="([^"]+)" aria-current="page">([\s\S]*?)<\/a>/g)].map(m => {
      assert.equal(m[1], path);
      return m[2].replace(/<[^>]*>/g, '').trim();
    });
    assert.deepEqual(marked, [label], `${path}: feil aktiv nav-lenke`);
    assert.ok(!html.includes('&#34;page&#34;'), 'aria-current ble escapet');
  });
}

test('menyen har fem undersider før inngangen til marsk.no', async () => {
  const html = await renderView('layout', layoutLocals('/liga'));
  const details = html.match(/<details class="more-nav current">([\s\S]*?)<\/details>/)[1];
  const links = [...details.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)];
  assert.deepEqual(links.map(m => m[1]), ['/overganger', '/liga', '/innsikt', '/brief', '/nyheter', 'https://marsk.no/']);
});

test('layout.ejs viser 503-banneret bare når en kilde feiler', async () => {
  const uten = await renderView('layout', layoutLocals('/'));
  const med = await renderView('layout', { ...layoutLocals('/'), gameUpdating: true });
  assert.ok(!uten.includes('Vi får ikke hentet FPL-data nå'));
  assert.ok(med.includes('Vi får ikke hentet FPL-data nå'));
});

test('layout.ejs viser alderstak-banneret bare når staleSince er satt', async () => {
  const uten = await renderView('layout', layoutLocals('/'));
  const med = await renderView('layout', { ...layoutLocals('/'), staleSince: '14:05' });
  assert.ok(!uten.includes('Viser data fra'));
  assert.ok(med.includes('Viser data fra kl. 14:05'));
});

// P0-1: uversjonerte asset-URL-er lot Cloudflare servere gammel CSS/JS etter
// deploy. Layouten skal aldri referere /style.css eller /app.js uten ?v=.
// P1-2: ingressen ber brukeren klikke på et lag — den skal ikke vises når
// ingen liga har rader å klikke på.
test('league.ejs viser rivalvelger ved tilgjengelige rivaler', async () => {
  const tom = await renderView('league', fx.leagueNoRows);
  const full = await renderView('league', fx.league);
  assert.ok(!tom.includes('id="rival-select"'), 'rivalvelger på tom ligatabell');
  assert.ok(full.includes('id="rival-select"'), 'rivalvelgeren mangler ved tilgjengelige rivaler');
});

// P2-5 og P2-6: uten tropp finnes verken poengsum, rank eller gameweek —
// statstripa viste likevel tall fra forrige sesong, og undertittelen «Gameweek –».
test('team.ejs viser – i hele statstripa når troppen mangler', async () => {
  const html = await renderView('team', fx.teamEmpty);
  const stats = html
    .split('<span class="stat-val">')
    .slice(1)
    .map((chunk) => chunk.split('<')[0].trim());

  assert.equal(stats.length, 5);
  assert.deepEqual(stats, ['–', '–', '–', '–', '–']);
});

test('team.ejs utelater runde-leddet i undertittelen når runden mangler', async () => {
  const tom = await renderView('team', fx.teamEmpty);
  const full = await renderView('team', fx.team);

  assert.ok(!tom.includes('· Runde'), 'runde-leddet vises uten runde');
  assert.ok(full.includes('· Runde'), 'runde-leddet mangler når runden finnes');
});

// P2-4: fullnavnet i FDR-matrisen skjules visuelt på mobil, men må bli stående
// i markupen for skjermlesere.
test('dashboard.ejs merker fullnavnet i FDR-matrisen', async () => {
  const html = await renderView('dashboard', fx.dashboard);

  assert.ok(html.includes('team-name-full'), 'fullnavnet mangler klassen');
  assert.ok(html.includes('Arsenal'), 'fullnavnet er fjernet fra markupen');
});

// v1.12.0: PWA — manifest, ikoner og asset-versjonen som meta (leses av SW-registreringen).
test('layout.ejs lenker manifest, apple-touch-icon og asset-versjon-meta', async () => {
  const html = await renderView('layout', layoutLocals('/'));
  assert.ok(html.includes('<link rel="manifest" href="/manifest.webmanifest?v=1">'), 'manifest-lenken mangler eller er uversjonert');
  assert.ok(html.includes('<link rel="apple-touch-icon" href="/img/apple-touch-icon.png?v=1">'), 'apple-touch-icon mangler');
  assert.ok(html.includes('<meta name="fpl-asset-version" content="a1b2c3d4">'), 'asset-versjon-meta mangler');
  assert.ok(html.includes('<meta name="theme-color" content="#091f20">'), 'theme-color mangler');
  assert.ok(html.includes('<meta name="mobile-web-app-capable" content="yes">'), 'mobile-web-app-capable mangler');
  assert.ok(html.includes('<meta name="apple-mobile-web-app-title" content="FPL">'), 'apple-mobile-web-app-title mangler');
});

test('layout.ejs versjonerer css og js med innholdshash', async () => {
  const html = await renderView('layout', layoutLocals('/'));
  assert.ok(html.includes('href="/style.css?v=a1b2c3d4"'), 'css mangler ?v=');
  assert.ok(html.includes('src="/app.js?v=a1b2c3d4"'), 'js mangler ?v=');
  assert.ok(!html.includes('"/style.css"'), 'uversjonert /style.css i layout');
  assert.ok(!html.includes('"/app.js"'), 'uversjonert /app.js i layout');
});

test('layout.ejs preloader fonten med samme ?v som @font-face i style.css', async () => {
  const html = await renderView('layout', layoutLocals('/'));
  const css = await fsp.readFile(path.join('public', 'style.css'), 'utf8');
  const pick = (text, start, end) => {
    const i = text.indexOf(start);
    return i === -1 ? null : text.slice(i + start.length, text.indexOf(end, i + start.length));
  };
  const preload = pick(html, 'rel="preload" href="', '"');
  const face = pick(css, "src: url('", "'");
  assert.equal(preload, face, 'preload og @font-face peker på ulike URL-er');
  assert.ok(preload?.includes('?v='), 'fonten er ikke versjonert');
});

test('layout.ejs setter data-theme i et inline-script FØR stilarket lastes', async () => {
  const html = await renderView('layout', layoutLocals('/'));
  const script = html.indexOf("localStorage.getItem('fpl-theme')");
  const css = html.indexOf('href="/style.css?v=');
  assert.notEqual(script, -1, 'inline-scriptet mangler');
  assert.ok(script < css, 'scriptet må ligge før stilarket, ellers blaffer siden i feil tema');
  assert.ok(html.includes("setAttribute('data-theme'"), 'scriptet setter ikke data-theme');
  assert.ok(html.includes('prefers-color-scheme: light'), 'auto-fallback mangler');
});

test('layout.ejs har temabryteren i topbaren med aria-label', async () => {
  const html = await renderView('layout', layoutLocals('/'));
  assert.match(html, /<button type="button" class="theme-toggle" id="theme-toggle" data-mode="auto" aria-label="Tema: automatisk \(følger systemet\)"/);
  const topbarEnd = html.indexOf('</header>');
  assert.ok(html.indexOf('id="theme-toggle"') < topbarEnd, 'bryteren ligger ikke i topbaren');
  assert.equal((html.match(/class="theme-icon /g) ?? []).length, 3, 'tre ikoner (auto/lys/mørk)');
});

test('live.ejs escaper < i lagnavn inne i script-blokken', async () => {
  const html = await renderView('live', fx.live);
  assert.ok(!html.includes('</script><img'), 'lagnavn brøt ut av script-taggen');
  assert.ok(html.includes('\\u003c/script'), 'forventet escapet <');
  // JSON-en skal fortsatt parses tilbake til det opprinnelige lagnavnet.
  const json = html.match(/<script id="live-data"[^>]*>([\s\S]*?)<\/script>/)[1];
  assert.equal(JSON.parse(json).leagues[0].top[0].name, fx.HOSTILE_TEAM_NAME);
});

test('news.ejs escaper AI-tekst men beholder **fet**', async () => {
  const html = await renderView('news', {
    ...fx.news,
    points: ['**Salah** & <script>alert(1)</script>'],
  });
  assert.ok(html.includes('<strong>Salah</strong>'), 'fet markering forsvant');
  assert.ok(!html.includes('<script>alert(1)'), 'AI-tekst ble ikke escapet');
  assert.ok(html.includes('&amp;'), 'ampersand ble ikke escapet');
});

test('news.ejs blokkerer lenker som ikke er http(s)', async () => {
  const html = await renderView('news', fx.newsUnsafeLink);
  assert.ok(!html.includes('javascript:alert'), 'javascript-lenke slapp gjennom');
  assert.ok(html.includes('href="#"'), 'forventet at usikker lenke ble byttet til #');
});

test('innsikt.ejs viser FPL-karrieren også før første runde', async () => {
  const html = await renderView('innsikt', fx.insightsEmpty);
  assert.ok(html.includes('Innsikt kommer når første runde er ferdigspilt'), 'tomtilstanden forsvant');
  assert.ok(html.includes('id="karriere"'), 'karrierekortet mangler før første runde');
  assert.ok(html.includes('2024/25') && html.includes('2025/26'), 'sesongene mangler');
  assert.ok(/<tr[^>]*class="[^"]*row-best[^"]*"[^>]*>[\s\S]*?2024\/25/.test(html), 'beste sesong er ikke markert');
  assert.ok(!html.includes('Denne sesongen så langt'), 'sesongen så langt vises uten ferdige runder');
  assert.ok(html.includes('id="merkedager"'), 'merkedagene mangler før første runde');
  const withCurrent = await renderView('innsikt', { ...fx.insightsEmpty, insights: { ...fx.insightsEmpty.insights, career: fx.career } });
  assert.ok(withCurrent.includes('Denne sesongen så langt') && withCurrent.includes('2026/27'), 'sesongen så langt mangler');
  const none = await renderView('innsikt', { ...fx.insightsEmpty, insights: { ...fx.insightsEmpty.insights, career: null, badges: null } });
  assert.ok(!none.includes('id="karriere"') && !none.includes('id="merkedager"'), 'kortene vises uten data');
});

test('innsikt.ejs viser merkedager og vilkår uansett om de er opptjent', async () => {
  const html = await renderView('innsikt', { ...fx.insights, insights: { ...fx.insights.insights, career: fx.career, badges: fx.badges } });
  const tiles = html.match(/<li class="merke[^"]*"[^>]*>/g) ?? [];
  assert.equal(tiles.length, 4, 'fire fliser');
  assert.equal(tiles.filter((t) => t.includes('merke--laast')).length, 2, 'to låste');
  assert.ok(tiles.every(t => !t.includes('aria-disabled')), 'merkedager er lesbare listeelementer');
  assert.equal((html.match(/Ikke opptjent ennå/g) ?? []).length, 2);
  assert.ok(html.includes('Sesongbeste') && html.includes('Runde 2 · 78 p'), 'opptjent merke mangler detaljen');
  assert.ok(html.includes('Hundreklubben'), 'låst merke skal fortsatt vises');
  const opened = html.slice(html.indexOf('Sesongbeste') - 400, html.indexOf('Sesongbeste'));
  assert.ok(!opened.includes('merke--laast'), 'opptjent merke har egen visuell tilstand');
});

test('transfers.ejs viser prisendringene i natt med troppen først', async () => {
  const html = await renderView('transfers', fx.transfers);
  assert.ok(html.includes('id="prisendringer"'), 'priskortet mangler');
  assert.ok(html.includes('Prisendringer natt til torsdag 3. september'), 'tittelen mangler datoen');
  assert.ok(html.includes('Troppen din'), 'troppseksjonen mangler');
  const mine = html.indexOf('Troppen din');
  const up = html.indexOf('Opp (2 av 7)');
  const down = html.indexOf('Ned (1 av 5)');
  assert.ok(mine > 0 && up > mine && down > up, 'rekkefølgen skal være troppen, opp, ned');
  assert.ok(html.includes('Haaland'), 'Haaland mangler');
  assert.ok(html.includes('14,0') && html.includes('14,1'), 'prisene mangler');
  assert.ok(html.includes('FPL endrer priser om natten'), 'hintet mangler');
});

// v1.14.0 (T8): de globale ligaene /liga filtrerte bort.
test('league.ejs prioriterer valgt miniliga og viser globale plasseringer separat', async () => {
  const html = await renderView('league', fx.league);
  assert.ok(html.includes('id="plasseringer"'), 'kortet mangler');
  const plass = html.indexOf('id="plasseringer"');
  const tabeller = html.indexOf('id="ligatabell"');
  assert.ok(tabeller > 0 && plass > tabeller, 'miniligaen skal stå først');
  assert.ok(html.includes('Globalt') && html.includes('Norge'), 'norske navn mangler');
  assert.ok(html.includes('rank-down') && html.includes('rank-same'), 'trendpilene mangler');
  assert.ok(html.includes('35 %'), 'topp-prosenten mangler');

  const tom = await renderView('league', { ...fx.league, standingsGlobal: [] });
  assert.ok(!tom.includes('id="plasseringer"'), 'ingen kort uten globale ligaer');
});

// v1.14.0 (T7): låneklausul i Lagsjekk og nyhetsdato i Ukens flagg.
test('brief.ejs viser klausul-funnet', async () => {
  const html = await renderView('brief', {
    ...fx.brief,
    deadlineCheck: {
      ...fx.brief.deadlineCheck,
      ok: false,
      findings: [{ type: 'klausul', player: { name: 'Garnacho', teamShort: 'AVL', teamCode: 7 }, detail: 'kan ikke møte moderklubben i runden (låneklausul)' }],
    },
  });
  assert.match(html, /Låneklausul/, 'etiketten mangler');
  assert.match(html, /Garnacho/);
  assert.ok(!/Garnacho<\/strong>[\s\S]{0,200}>er /.test(html), 'klausul-linja skal ikke få «er»');
});

test('dashboard.ejs viser nyhetsdatoen i Ukens flagg', async () => {
  const html = await renderView('dashboard', fx.dashboard);
  assert.match(html, /meldt torsdag 23\. juli/, 'nyhetsdatoen mangler');
});

// v1.14.0 (T5): forsvarsbidrag som kolonne — 313 av 652 spillere har verdi.
test('players.ejs skiller ukjent forsvarsbidrag og null', async () => {
  const html = await renderView('players', {
    ...fx.players,
    players: fx.players.players.map(player => player.id === 1
      ? { ...player, defensive_contribution: 0 } : player),
  });
  assert.match(html, /data-column="dc" data-type="num"[^>]*><button[^>]*>Forsvarsbidrag<\//);
  assert.match(html, /data-dc="0"/);
  assert.match(html, /data-dc=""/);
  assert.match(html, /<td class="num" data-sort="0">0<\/td>/);
  assert.match(html, /<td class="num" data-sort="">–<\/td>/);
});

// v1.14.0 (T4): FPLs percentile_rank — «du var i topp X %» — per runde.
test('team.ejs viser topp-prosenten i hero og tabellen under rankgrafen', async () => {
  const html = await renderView('team', fx.team);
  assert.ok(html.includes('topp 34 % av'), 'hero-flisen mangler topp-prosenten');
  assert.ok(html.includes('Topp %'), 'tabellkolonna mangler');
  const graf = html.indexOf('rank-graph');
  const tabell = html.indexOf('Topp %');
  assert.ok(graf > 0 && tabell > graf, 'tabellen skal stå under grafen');
  assert.ok(html.includes('25 %') && html.includes('50 %'), 'percentil per runde mangler');

  const tom = await renderView('team', fx.teamEmpty);
  assert.ok(!tom.includes('Topp %'), 'ingen tabell uten historikk');
  assert.ok(!tom.includes('topp 34 % av'), 'ingen underlinje uten historikk');
});

// v1.14.0 (T3): FPLs fasit for siste ferdige runde, som kort på dashbordet.
test('dashboard.ejs viser runden i tall og tomtilstanden', async () => {
  const html = await renderView('dashboard', fx.dashboard);
  assert.ok(html.includes('id="runden-i-tall"'), 'kortet mangler');
  assert.ok(html.includes('Runde 2 i tall'), 'overskriften skal navngi runden');
  assert.ok(html.includes('João Pedro') && html.includes('B.Fernandes'), 'navnene mangler');
  assert.ok(html.includes('Bench Boost'), 'chip-etiketten mangler');
  assert.ok(html.includes('/spillere?sok=Haaland'), 'spillernavn skal lenke til /spillere');

  const tom = await renderView('dashboard', fx.dashboardEmpty);
  assert.ok(tom.includes('Tallene kommer når første runde er ferdigspilt.'), 'tomtilstand mangler');
  assert.ok(!tom.includes('Runde 2 i tall'), 'tom tilstand skal ikke navngi en runde');
});

// v1.14.0 (T1): prognosen står under prisendringene og lover aldri en endring.
test('transfers.ejs viser prisprognosen med troppen først og tomtilstand', async () => {
  const html = await renderView('transfers', fx.transfers);
  assert.ok(html.includes('id="prisprognose"'), 'prognosekortet mangler');
  const endringer = html.indexOf('id="prisendringer"');
  const prognose = html.indexOf('id="prisprognose"');
  assert.ok(endringer > 0 && prognose > endringer, 'prognosen skal stå under prisendringene');
  const mine = html.indexOf('Din tropp', prognose);
  const opp = html.indexOf('Stiger (1 av 4)');
  const ned = html.indexOf('Faller (1 av 6)');
  assert.ok(mine > prognose && opp > mine && ned > opp, 'rekkefølgen skal være troppen, stiger, faller');
  assert.ok(html.includes('svært trolig'), 'likelihood 5 mangler etiketten');
  assert.ok(html.includes('trolig'), 'likelihood 3 mangler etiketten');
  assert.ok(html.includes('Cherki') && html.includes('Mbeumo'), 'markedsradene mangler');
  assert.ok(html.includes('låst til'), 'låst spiller mangler tidspunktet');
  assert.ok(!/100 % gir en prisendring|garantert/.test(html), 'prognosen skal aldri love en endring');

  const tom = await renderView('transfers', fx.transfersEmpty);
  assert.ok(tom.includes('id="prisprognose"'), 'kortet vises også uten data');
  assert.ok(tom.includes('Ingen i troppen din er nær en prisendring.'), 'tomtilstand for troppen mangler');
  assert.ok(tom.includes('Stiger (0 av 0)'), 'tomme markedslister mangler');
});

test('transfers.ejs skjuler priskortet uten snapshot og sier fra om tom tropp', async () => {
  const none = await renderView('transfers', { ...fx.transfers, priceChanges: null });
  assert.ok(!none.includes('id="prisendringer"'), 'priskortet vises uten data');
  const empty = await renderView('transfers', { ...fx.transfers, priceChanges: { ...fx.priceChanges, mine: [] } });
  assert.ok(empty.includes('Ingen endringer i troppen din'), 'tom tropp skal sies eksplisitt');
  assert.ok(!empty.includes('Troppen din</'), 'troppstabellen rendret uten rader');
});

test('dashboard.ejs og brief.ejs viser kalenderlenken med webcal-adresse', async () => {
  for (const [name, locals] of [['dashboard', fx.dashboard], ['brief', fx.brief]]) {
    const html = await renderView(name, locals);
    assert.ok(html.includes('href="webcal://fpl.marsk.no/kalender.ics"'), `${name}: webcal-lenken mangler`);
    assert.ok(html.includes(name === 'brief' ? 'Abonner på frister og kamper' : 'Abonner på kalender'), `${name}: lenketeksten mangler`);
    assert.ok(html.includes('webcal://fpl.marsk.no/kalender.ics</code>'), `${name}: adressen til å lime inn mangler`);
    if (name === 'brief') {
      const heading = html.slice(0, html.indexOf('</header>'));
      assert.match(heading, /<a href="webcal:[^"]+">Abonner på frister og kamper<\/a>/);
      assert.ok(heading.indexOf('<details') > heading.indexOf('Abonner på frister og kamper'));
    }
  }
  const none = await renderView('dashboard', fx.dashboardEmpty ?? { ...fx.dashboard, deadlineEvent: null, calendarUrl: null });
  assert.ok(!none.includes('Abonner på kalender'), 'kalenderlenken vises uten calendarUrl');
});

test('brief.ejs viser Lagsjekk med funn, grunnlag og gratisbytter', async () => {
  const html = await renderView('brief', fx.brief);
  assert.ok(html.includes('id="lagsjekk"'), 'Lagsjekk-kortet mangler');
  assert.ok(html.includes('Kaptein'), 'kapteinsfunnet mangler etiketten');
  assert.ok(html.includes('Saka'), 'kapteinsfunnet mangler spilleren');
  assert.ok(html.includes('Skadet — Kneskade'), 'detaljen mangler');
  assert.ok(html.includes('Uten kamp'), 'blank-funnet mangler etiketten');
  assert.ok(html.includes('har ingen kamp i runden'), 'blank-detaljen mangler');
  assert.ok(html.includes('Gratisbytter igjen: 1'), 'footer mangler gratisbytter');
  assert.ok(html.includes('laget fra runde 1 + byttene dine for runde 2'), 'grunnlaget mangler');
  assert.ok(!html.includes('Alt klart'), 'viste «Alt klart» tross funn');
});

test('brief.ejs viser «Alt klart» uten funn og skjuler kortet uten sjekk', async () => {
  const clean = await renderView('brief', { ...fx.brief, deadlineCheck: fx.deadlineCheckClean });
  assert.ok(clean.includes('Alt klart'), '«Alt klart» mangler');
  assert.ok(clean.includes('Wildcard'), 'aktiv chip mangler i footer');
  assert.ok(!clean.includes('lagsjekk-liste'), 'funnliste rendret uten funn');
  const none = await renderView('brief', fx.briefEmpty);
  assert.ok(!none.includes('id="lagsjekk"'), 'kortet vises uten deadlineCheck');
});

test('brief.ejs escaper AI-tekst men beholder **fet**', async () => {
  const html = await renderView('brief', {
    ...fx.brief,
    aiBrief: { text: '**Salah** <script>alert(1)</script>', generatedAt: Date.now() },
  });
  assert.ok(html.includes('<strong>Salah</strong>'), 'fet markering forsvant');
  assert.ok(!html.includes('<script>alert(1)'), 'AI-tekst ble ikke escapet');
});

// ---- B-3: hvilken runde anbefalingene gjelder, og hva de bygger på --------

test('team.ejs navngir runden anbefalingene gjelder og forklarer ep_next-fallbacken', async () => {
  const html = await renderView('team', {
    ...fx.team,
    recommendations: {
      ...fx.team.recommendations,
      captains: [
        {
          player: fx.team.recommendations.captains[0].player,
          criterion: 'ep_next',
          reasons: ['Forventet poeng (FPL) 4.0', 'FDR 2.0 neste kamp', 'Full spilletid ventet'],
        },
      ],
    },
  });
  assert.ok(html.includes('Anbefalinger for runde 2'), 'runde-overskriften mangler');
  assert.ok(html.includes('Ingen positive formtall'), 'kriterielinja mangler');
  assert.ok(html.includes('Forventet poeng (FPL) 4,0'), 'begrunnelsen mangler');
});

test('team.ejs viser tomtilstand når ingen kapteinskandidater er spilleklare', async () => {
  const html = await renderView('team', {
    ...fx.team,
    recommendations: { ...fx.team.recommendations, captains: [] },
  });
  assert.ok(html.includes('Ingen aktuelle kapteiner'), 'tomtilstanden mangler');
  assert.ok(!html.includes('Ingen positive formtall'), 'kriterielinja skal ikke vises uten kandidater');
});

// ---- v1.3.1: klubbgrafikk ---------------------------------------------------
const badgeLocals = (team, extra = {}) => ({ team, clubAssets: fx.clubAssets, ...extra });

test('partials/club-badge.ejs skriver versjonert <img> når merket finnes på disk', async () => {
  const html = await renderView('partials/club-badge', badgeLocals(fx.teamsById.get(1)));
  assert.match(html, /<img class="club-img" src="\/img\/clubs\/t3\.png\?v=2627" width="70" height="70" alt="" loading="lazy" decoding="async">/);
  assert.ok(html.includes('<span class="club-name">ARS</span>'));
  assert.ok(!html.includes('club-fallback'));
});

test('partials/club-badge.ejs faller tilbake på plassholder — aldri brutt bilde', async () => {
  const html = await renderView('partials/club-badge', badgeLocals(fx.teamsById.get(2)));
  assert.ok(!html.includes('<img'), 'skrev <img> for et merke som ikke finnes');
  assert.ok(html.includes('class="club-fallback" aria-hidden="true"'));
  assert.ok(html.includes('<span class="club-name">LIV</span>'));
  // Uten clubAssets i det hele tatt (gamle locals): også tekst.
  const bare = await renderView('partials/club-badge', { team: fx.teamsById.get(1) });
  assert.ok(!bare.includes('<img'));
  // showName:false → navnet som skjermlesertekst, ikke synlig.
  const quiet = await renderView('partials/club-badge', badgeLocals(fx.teamsById.get(1), { showName: false }));
  assert.ok(quiet.includes('<span class="sr-only">Arsenal</span>'));
  assert.ok(!quiet.includes('club-name'));
});

test('partials/club-shirt.ejs velger keeperdrakt, drakt, merke eller plassholder', async () => {
  const gk = await renderView('partials/club-shirt', badgeLocals(fx.teamsById.get(1), { keeper: true }));
  assert.match(gk, /src="\/img\/clubs\/shirt_3_1\.png\?v=2627" width="110" height="145"/);
  const out = await renderView('partials/club-shirt', badgeLocals(fx.teamsById.get(1), { keeper: false }));
  assert.match(out, /src="\/img\/clubs\/shirt_3\.png\?v=2627"/);
  const none = await renderView('partials/club-shirt', badgeLocals(fx.teamsById.get(2)));
  assert.ok(!none.includes('<img'));
  assert.ok(none.includes('club-fallback'));
});

test('dashboard.ejs viser klubbmerker i FDR-matrisen og lagkolonnene', async () => {
  const html = await renderView('dashboard', fx.dashboard);
  assert.ok(html.includes('/img/clubs/t3.png?v=2627'), 'Arsenal-merket mangler');
  assert.ok(html.includes('club--md'), 'FDR-radhodet bruker ikke md-størrelsen');
  assert.ok(html.includes('team-name-full'), 'fullnavnet i FDR-matrisen forsvant');
  // En klubb-URL som lukkes uten spørrestreng er uversjonert. (Planens form,
  // `[^"]+"(?![^>]*\?v=)`, slukte selve `?v=` inn i `[^"]+` og så etter en ny
  // `?v=` i resten av taggen — den flagget dermed korrekte URL-er.)
  assert.ok(!/\/img\/clubs\/[^"?]+"/.test(html), 'uversjonert bilde-URL');
});

test('layout.ejs krediterer klubbmerker og drakter i footeren', async () => {
  const html = await renderView('layout', layoutLocals('/'));
  assert.ok(html.includes('Klubbmerker og drakter tilhører respektive klubber og Premier League.'));
});

// ---- v1.3.2: markup-kontrakter som app.js og feilsidene avhenger av -------

test('dashboard.ejs: absolutt frist og stille timer har samme dato, også uten JS', async () => {
  const html = await renderView('dashboard', fx.dashboard);
  assert.match(html, /Runde 1<\/strong>\s*<time datetime="2026-08-21T17:30:00Z">Frist fredag 21\. august kl\. 19:30<\/time>/);
  assert.match(html, /role="timer" data-deadline="2026-08-21T17:30:00Z"/);
});

test('feilsidene (404, error, no-team) bruker empty-state og lenker tilbake til dashbordet', async () => {
  for (const name of ['404', 'error', 'no-team']) {
    const locals = name === 'error'
      ? { code: 500, heading: 'Noe gikk galt', message: null }
      : {};
    const html = await renderView(name, locals);
    assert.ok(html.includes('class="empty-state"'), `${name}: mangler empty-state`);
    assert.match(html, /href="\/"[^>]*class="btn-link"/, `${name}: mangler knappelenke til /`);
  }
});

test('players.ejs har sorteringsknapper med datatyper og én startsortering på poeng', async () => {
  const html = await renderView('players', fx.players);
  const head = html.slice(html.indexOf('id="players-table"'), html.indexOf('</thead>'));
  const headers = head.match(/<th scope="col"[^>]*><button[^>]*>[^<]+<\/button><\/th>/g) ?? [];
  assert.equal(headers.length, 12);
  assert.deepEqual(headers.slice(0, 4).map(th => th.match(/data-column="([^"]+)"/)[1]), ['name', 'price', 'points', 'status']);
  for (const th of headers) assert.match(th, /data-type="(text|num)"/);
  assert.equal(headers.filter(th => th.includes('aria-sort')).length, 1);
  assert.match(headers[2], /aria-sort="descending"/);
});

// v1.8.3: kolonnehoder i sorterbare tabeller har scope=col, så skjermlesere
// kobler cellen til riktig overskrift også etter at radene er sortert om.
test('sorterbare kolonnehoder har scope=col og aria-sort', async () => {
  const spillere = await renderView('players', fx.players);
  const live = await renderView('live', fx.live);
  for (const [navn, html, id] of [['players', spillere, 'players-table'], ['live', live, 'live-players']]) {
    const start = html.indexOf(`id="${id}"`);
    const head = html.slice(start, html.indexOf('</thead>', start));
    const ths = head.match(/<th[ >][^>]*>/g) ?? [];
    assert.ok(ths.length >= 5, `${navn}: fant for få kolonnehoder`);
    for (const th of ths) {
      assert.match(th, /scope="col"/, `${navn}: ${th}`);
      if (navn === 'live' && !th.includes('data-nosort')) assert.match(th, /aria-sort="/, `${navn}: ${th}`);
    }
  }
});

// ---- v1.8.0: spiller-pakka ------------------------------------------------

test('players.ejs viser forklaring av xG og xA i et tastaturtilgjengelig felt', async () => {
  const html = await renderView('players', fx.players);
  assert.match(html, /<details class="player-guide">\s*<summary>Om tallene i tabellen<\/summary>/);
  assert.match(html, /forventede mål \(xG\) og forventede målgivende pasninger \(xA\)/);
});

test('players.ejs deler siden i tre faner og viser bare tabellen fra serveren', async () => {
  const html = await renderView('players', fx.players);
  assert.match(html, /class="fane-rad" role="tablist"/, 'fanene erstatter hopplenkene');
  assert.doesNotMatch(html, /class="jump-nav"/, 'hopplenkene skal være borte');
  for (const id of ['tabell', 'differensialer', 'dodballtakere']) {
    assert.match(html, new RegExp(`data-fane="${id}"[^>]*aria-controls="${id}"`), `mangler fane for #${id}`);
    assert.match(html, new RegExp(`id="${id}"`), `mangler seksjonen #${id}`);
  }
  assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1, 'nøyaktig én aktiv fane');
  assert.match(html, /id="tabell"(?![^>]*hidden)/, 'Tabell er standardfanen');
  assert.match(html, /id="differensialer"[^>]*hidden/, 'Differensialer skal ligge skjult');
  assert.match(html, /id="dodballtakere"[^>]*hidden/, 'Dødballtakere skal ligge skjult');
});

test('players.ejs gjør spillernavn klikkbare og gir radene duell-data', async () => {
  const html = await renderView('players', fx.players);
  assert.match(html, /class="navn-lenke js-spillerkort" data-id="1"[^>]*>Saka</);
  assert.doesNotMatch(html, /btn-link js-spillerkort/, 'spillernavn skal være lavmælte lenker, ikke fylte knapper');
  assert.match(html, /data-navn="Saka"/);
  assert.match(html, /data-lag="ARS"/);
  assert.match(html, /data-bonus="7"/);
  assert.match(html, /data-min="900"/);
  assert.match(html, /data-straffer="1"/);
  assert.match(html, /class="duell-velg"[^>]*aria-label="Velg Saka til sammenligning"/);
});

test('players.ejs knytter avkryssing og spillernavn sammen i en fast radoverskrift', async () => {
  const html = await renderView('players', fx.players);
  assert.match(html, /<th scope="row" class="player-identity" data-sort="Saka">\s*<div[^>]*>\s*<label[^>]*><input type="checkbox"[^>]*aria-label="Velg Saka til sammenligning"/);
  assert.match(html, /<h2 id="duell-title">Sammenlign spillere<\/h2>/);
});

test('players.ejs viser lesbar status også når spilleren kan spille', async () => {
  const html = await renderView('players', fx.players);
  const row = name => html.match(new RegExp(`<tr[^>]*data-navn="${name}"[\\s\\S]*?</tr>`))[0];
  assert.match(row('Saka'), /class="player-status player-status--a">Tilgjengelig<\//);
  assert.match(row('Salah'), /class="player-status player-status--d">Tvilsom<\//);
  assert.match(row('Saka'), /data-status="a"/);
});

test('players.ejs har duell-skallet og en tom duell-seksjon', async () => {
  const html = await renderView('players', fx.players);
  assert.match(html, /id="duell-teller"[^>]*>Kryss av to spillere i tabellen\.</);
  assert.match(html, /class="btn-accent"[^>]*id="duell-start"[^>]*disabled/, 'Sammenlign er primærknappen');
  assert.match(html, /id="duell-slots"><\/ol>/);
  // Duellen bor inne i Tabell-fanen og følger dens synlighet.
  assert.match(html, /<section id="duell" class="duell-panel" hidden>/);
  const tabell = html.slice(html.indexOf('id="tabell"'), html.indexOf('id="differensialer"'));
  assert.ok(tabell.includes('id="duell"'), 'duell-seksjonen skal ligge inne i Tabell-fanen');
});

test('players.ejs viser tre terskler, men bare 10 % synlig fra start', async () => {
  const html = await renderView('players', fx.players);
  for (const p of [5, 10, 15]) {
    assert.match(html, new RegExp(`data-terskel="${p}"`), `mangler terskel ${p}`);
  }
  assert.match(html, /data-terskel="10"(?![^>]*hidden)/, '10 % skal være synlig');
  assert.match(html, /data-terskel="5"[^>]*hidden/, '5 % skal være skjult');
  assert.match(html, /value="10" checked/, '10 % skal være forhåndsvalgt');
});

test('players.ejs tegner terskelvelgeren som segmenter og scoren med søylestripe', async () => {
  const html = await renderView('players', fx.players);
  // Radioene beholdes (tastatur + JS), men teksten pakkes i et span som styles.
  assert.match(html, /name="diff-terskel" value="10" checked><span>under 10&nbsp;%<\/span>/);
  assert.match(html, /class="terskel-segmenter"/, 'labelene skal ligge i en segmentbryter');
  // Bredden på stripa kommer fra servicen som andel av toppscoren.
  assert.match(html, /class="num score-celle" style="--andel: 100%"/);
  assert.match(html, /class="num score-celle" style="--andel: 69%"/);
});

test('players.ejs sier fra når differensiallista ikke finnes ennå', async () => {
  const html = await renderView('players', fx.playersNoDiff);
  assert.match(html, /Differensialer krever formtall og et bekreftet kampprogram/);
  assert.doesNotMatch(html, /data-terskel=/);
});

test('players.ejs lister dødballtakere som klubbkort med synlig tekst for tomme roller', async () => {
  const html = await renderView('players', fx.players);
  const seksjon = html.slice(html.indexOf('id="dodballtakere"'));
  assert.match(seksjon, /class="dodball-grid"/, 'kortene skal ligge i et rutenett');
  assert.equal((seksjon.match(/class="dodball-kort"/g) ?? []).length, 2, 'ett kort per klubb');
  assert.doesNotMatch(seksjon, /<table/, 'tabellen erstattes av kort');
  assert.match(seksjon, /class="dodball-rolle">Straffer</);
  assert.match(seksjon, /<ol><li><button type="button" class="navn-lenke js-spillerkort" data-id="1">Saka<\/button>/);
  assert.match(seksjon, /club-name">LIV</, 'klubber uten takere skal ha kort likevel');
  assert.match(seksjon, /Ingen registrert/, 'tomme roller skal forklares i tekst');
});

test('players.ejs gjenbruker klubbmerker og begge drakttyper for flere spillere fra samme klubb', async () => {
  async function renderRoster(count) {
    const calls = { hasBadge: 0, hasShirt: 0, hasKeeper: 0 };
    const assets = { ...fx.clubAssets };
    for (const method of Object.keys(calls)) {
      assets[method] = code => {
        calls[method]++;
        return fx.clubAssets[method](code);
      };
    }
    const players = Array.from({ length: count }, (_, index) =>
      ({ ...fx.players.players[0], id: index + 1, element_type: index % 2 ? 1 : 3 }));
    const html = await renderView('players', { ...fx.players, players, clubAssets: assets });
    const table = html.split('id="players-table"')[1].split('</table>')[0];
    assert.equal(table.match(/shirt_3_1\.png/g)?.length, count / 2);
    assert.equal(table.match(/shirt_3\.png/g)?.length, count / 2);
    assert.equal(table.match(/src="\/img\/clubs\/t3\.png/g)?.length, count);
    assert.equal(table.match(/data-row-badge="\/img\/clubs\/t3\.png/g)?.length, count);
    return calls;
  }
  assert.deepEqual(await renderRoster(20), await renderRoster(2));
});

test('players.ejs har modal-skallet og server-rendrede drakt-templates', async () => {
  const html = await renderView('players', fx.players);
  assert.match(html, /<div id="spillerkort"[^>]*hidden>/);
  assert.match(html, /role="dialog"[^>]*aria-modal="true"/);
  assert.match(html, /id="spillerkort-lukk"/);
  assert.match(html, /id="spillerkort-body"/);
  assert.match(html, /<template data-shirt="1">/);
  assert.match(html, /<template data-shirt-keeper="1">/);
  // Arsenal har grafikk, Liverpool ikke — vokteren skal ha valgt riktig gren.
  assert.match(html, /<template data-shirt="1">[\s\S]*?shirt_3\.png/);
  assert.match(html, /<template data-shirt="2">\s*<span class="shirt shirt--shirt"><span class="club-fallback/);
});

test('league.ejs viser retningsmarkører med skjermlesertekst', async () => {
  const html = await renderView('league', fx.league);
  assert.match(html, /class="rank-up" aria-label="opp 2 plasser">▲/);
  assert.match(html, /class="rank-down" aria-label="ned 1 plass">▼/);
});

// QA-funn (økt 51): «#» sto over trendpila fordi hele cellen er høyrestilt.
// Hode og celle deler klassen som reserverer plass til pila.
test('league.ejs gir plassifferet og hodet samme rang-klasse', async () => {
  const html = await renderView('league', fx.league);
  assert.match(html, /<th class="num rang" scope="col">Plass<\/th>/);
  assert.match(html, /<td class="num rang">/);
});

test('league.ejs viser nøytral markør uten historikk', async () => {
  const html = await renderView('league', fx.league);
  assert.match(html, /class="rank-same" aria-label="uendret plassering">–/);
});

test('league.ejs viser ikke ai-badge for datarapport', async () => {
  const html = await renderView('league', fx.leagueDataReport);
  assert.ok(html.includes('Rundens rapport'), 'rapporten skal vises');
  assert.ok(!html.includes('ai-badge'), 'datafallback skal ikke bære AI-merket');
});

test('league.ejs uten grafdata utelater league-graph', async () => {
  const html = await renderView('league', fx.leagueEmpty);
  assert.ok(!html.includes('league-graph'), 'grafen skal utelates helt uten data');
});

test('league.ejs gjør radene klikkbare og markerer valgt rival', async () => {
  const html = await renderView('league', fx.league);
  assert.match(html, /data-href="\/liga\?(?:league=\d+&amp;)?rival=456#rival"/);
  assert.match(html, /row-rival/);
  assert.doesNotMatch(html, /data-href="\/liga\?(?:league=\d+&amp;)?rival=123\b/);
});

test('team.ejs viser formasjonen i Oppstilling-hodet', async () => {
  const html = await renderView('team', fx.team);
  assert.match(html, /h2-meta"><span class="dim">3-4-3<\/span>/);
});

test('live.ejs viser antall til høyre i korthodene', async () => {
  const html = await renderView('live', fx.live);
  assert.match(html, new RegExp('id="live-count-players">' + fx.live.live.myPlayers.length + '<'));
  assert.match(html, new RegExp('id="live-count-matches">' + fx.live.live.matches.length + '<'));
});

test('team.ejs tegner en synlig markør når grafen bare har ett punkt', async () => {
  const html = await renderView('team', { ...fx.team, graph: { points: '0,70', area: null, single: true, min: 5, max: 5, first: 5, last: 5 } });
  assert.match(html, /<circle cx="0" cy="70" r="5" fill="var\(--accent-text\)"/);
});

test('players.ejs har en skjult tomtilstand for null filtertreff', async () => {
  const html = await renderView('players', fx.players);
  assert.match(html, /id="players-empty" hidden>Ingen spillere matcher filtrene\./);
  assert.match(html, /id="players-empty-reset"[^>]*>Nullstill filtre</);
});

test('team.ejs merker AI-rådgiveren som AI-kort', async () => {
  const html = await renderView('team', fx.team);
  assert.match(html, /card-wide card-ai" id="ai-advice-box"/);
  assert.match(html, /ai-badge">AI<\/span> AI-rådgiver/);
});

test('404.ejs har bare knappelenken tilbake', async () => {
  const html = await renderView('404', {});
  assert.ok(!html.includes('>dashbordet</a>'), 'tekstlenka i brødteksten skal bort');
  assert.match(html, /href="\/" class="btn-link"/);
});

test('team.ejs lar ikke anbefalingskortene strekkes forbi innholdet', async () => {
  const html = await renderView('team', fx.team);
  assert.match(html, /class="grid grid--start"/);
});

test('transfers.ejs merker beste og verste bytte som piller', async () => {
  const html = await renderView('transfers', fx.transfers);
  assert.match(html, /status status-best">Beste</);
  assert.match(html, /status status-worst">Verste</);
});

test('transfers.ejs: prisgevinst med salgspris, ukjent-fallback og tapte salg', async () => {
  const html = await renderView('transfers', fx.transfers);
  assert.match(html, /14,2/); // salgspris 142 tideler
  // Salah mangler element_in_cost. «Kjøpt» står i kolonnehodet, så cella sier
  // bare «ukjent» — «ukjent kjøpspris» gjorde kolonna 15 px for bred på 390 px.
  assert.match(html, /<td class="dim">ukjent<\/td>/);
  assert.match(html, /Saka: solgt for 5,5, nå 6,0/);

  const uten = await renderView('transfers', fx.transfersEmpty);
  assert.doesNotMatch(uten, /Prisgevinst/); // priceReport null → seksjonen skjules
});

test('transfers.ejs: detaljraden viser per-runde-tabell og milepæl', async () => {
  const html = await renderView('transfers', fx.transfers);
  assert.match(html, /btn-expand" aria-expanded="false"/);
  assert.match(html, /row-detail" hidden/);
  assert.match(html, /Hittil \(2 av 5 runder\): \+10/);
  assert.match(html, /Byttet varte 1 runde: \+3/);
  assert.match(html, /100 %/); // treffprosent: 2 av 2 bytter i pluss

  // Komplett 5-rundersvindu får den endelige dommen.
  const rows = fx.transfers.analysis.rows;
  const komplett = {
    ...fx.transfers,
    analysis: {
      ...fx.transfers.analysis,
      rows: [{ ...rows[0], after5: { diff: 12, gws: 5, complete: true } }, rows[1]],
    },
  };
  const html2 = await renderView('transfers', komplett);
  assert.match(html2, /Etter 5 runder: \+12/);
});

// v1.7.0: benkesløsingen skal både summere sesongen og merke chip-rundene —
// en Bench Boost-runde er 0 sløst, ikke bare 0 benkepoeng.
test('innsikt.ejs viser sumraden og BB-merket i benkesløsingen', async () => {
  const html = await renderView('innsikt', fx.insights);

  assert.ok(html.includes('Sum sesongen'), 'sumraden mangler');
  assert.ok(html.includes('>20<'), 'sum benkepoeng mangler');
  assert.ok(html.includes('−11'), 'sum unngåelig tap mangler fortegn');
  assert.ok(html.includes('<span class="status">BB</span>'), 'BB-merket mangler');
});

test('innsikt.ejs viser kapteinsfasiten med begge treffprosentene', async () => {
  const html = await renderView('innsikt', fx.insights);

  assert.ok(html.includes('Kapteinsfasit'), 'seksjonen mangler');
  assert.ok(html.includes('67 %'), 'treffprosent mot troppens beste');
  assert.ok(html.includes('50 %'), 'treffprosent mot global favoritt');
  assert.ok(html.includes('Haaland'), 'kapteinsraden mangler');
  assert.ok(html.includes('Ikke målt'), 'runde uten most_captained skal merkes, ikke telles som bom');
});

test('innsikt.ejs viser flaksbarometeret med fortegn per runde', async () => {
  const html = await renderView('innsikt', fx.insights);

  assert.ok(html.includes('Flaksbarometer'), 'seksjonen mangler');
  assert.ok(html.includes('+4,2'), 'positiv runde mangler fortegn');
  assert.ok(html.includes('−3,1'), 'negativ runde mangler fortegn');
  assert.ok(html.includes('+1,1'), 'sesongsummen mangler');
});

test('innsikt.ejs lister topp 3 og bunn 3 på flaks', async () => {
  const html = await renderView('innsikt', fx.insights);

  assert.ok(html.includes('Mest flaks'), 'topplista mangler');
  assert.ok(html.includes('Mest uflaks'), 'bunnlista mangler');
  assert.ok(html.includes('Watkins'), 'bunnlista har ingen spillere');
  assert.ok(html.includes('−10'), 'flakspoeng for bunnlista');
  assert.ok(html.includes('gjelder hele sesongen'), 'hintet om spillertallenes vindu mangler');
});

test('innsikt.ejs viser rundens XI og merker mine spillere', async () => {
  const html = await renderView('innsikt', fx.insights);

  assert.ok(html.includes('Rundens XI'), 'seksjonen mangler');
  assert.ok(html.includes('Startet'), 'merking av egne startende mangler');
  assert.ok(html.includes('Benket'), 'merking av egne benkede mangler');
  assert.ok(html.includes('6 av 11'), 'oppsummeringen av hvor mange jeg eide mangler');
  assert.ok(html.includes('Rundens beste'), 'top_player er ikke fremhevet');
});

test('innsikt.ejs rendrer trendlinjen bare når den finnes', async () => {
  const med = await renderView('innsikt', fx.insights);
  const uten = await renderView('innsikt', fx.insightsNoTrend);

  assert.ok(med.includes('Dine i rundens XI per runde'), 'trenden mangler');
  assert.ok(!uten.includes('Dine i rundens XI per runde'), 'trenden vises uten data');
  assert.ok(uten.includes('Rundens XI'), 'resten av seksjonen skal stå');
});

// ---- v1.9.0: chip-planlegger på /lag ----------------------------------------------

test('team.ejs viser chip-planleggeren med brukt/tilgjengelig', async () => {
  const html = await renderView('team', fx.team);
  assert.ok(html.includes('id="chip-planlegger"'), 'kortet mangler');
  assert.ok(html.includes('Chip-planlegger'), 'overskriften mangler');
  for (const label of ['Bench Boost', 'Triple Captain', 'Free Hit', 'Wildcard']) {
    assert.ok(html.includes(label), `${label} mangler`);
  }
  assert.ok(html.includes('Brukt i runde 1'), 'brukt chip skal vises som pille');
  assert.ok(html.includes('Runde 5'), 'anbefalt runde mangler');
  assert.ok(html.includes('Ingen blankrunde rammer troppen bredt nok'), 'begrunnelse uten anbefaling mangler');
  assert.ok(html.includes('Runde 5 (ARS, CHE)'), 'dobbelrunden mangler');
  assert.ok(html.includes('Runde 6 (LIV, EVE)'), 'blankrunden mangler');
  assert.ok(html.includes('runde 20–38'), 'andre halvdel mangler');

  const tom = await renderView('team', fx.teamEmpty);
  assert.ok(!tom.includes('Chip-planlegger'), 'uten plan skal kortet ikke rendres');
});

test('team.ejs forklarer når ingen spesialrunder er kjent', async () => {
  const html = await renderView('team', fx.teamNoSpecial);
  assert.ok(html.includes('Ingen dobbel- eller blankrunder er kjent ennå'), 'forklaringen mangler');
  assert.ok(html.includes('Bench Boost'), 'anbefalingene skal stå likevel');
  assert.ok(!html.includes('Dobbelrunder:'), 'tom liste skal ikke rendres');
});

// ---- v1.8.3: CSP -------------------------------------------------------------

// CSP-en (script-src 'self' + nonce) blokkerer inline-hendelsesattributter
// stille — et onsubmit/onclick i et view ville bare slutte å virke i prod.
test('ingen view har inline on*-hendelsesattributter (CSP)', async () => {
  const inlineHandler = /\son[a-z]+=["']/i;
  for (const [name, locals] of cases) {
    const html = await renderView(name, locals);
    assert.ok(!inlineHandler.test(html), `${name}.ejs rendrer et inline on*-attributt`);
  }
  const files = (await fsp.readdir(VIEWS, { recursive: true })).filter((f) => f.endsWith('.ejs'));
  for (const file of files) {
    const src = await fsp.readFile(path.join(VIEWS, file), 'utf8');
    assert.ok(!inlineHandler.test(src), `${file} har et inline on*-attributt i kilden`);
  }
});

test('Liga viser historikkhull mellom grafsegmenter og bevarer null i tabellen', async () => {
  const graph = {
    width: 100, height: 100, gwFirst: 1, gwLast: 3, managers: 2, single: false,
    series: [{
      name: 'Mitt lag', me: true, points: '0,0 100,100', segments: ['0,0', '100,100'],
      values: [{ gw: 1, rank: 1, total: 0 }, { gw: 2, rank: null, total: null }, { gw: 3, rank: 2, total: 28 }],
    }],
  };
  const html = await renderView('league', { ...fx.league, insights: { ...fx.league.insights, graph } });
  assert.equal([...html.matchAll(/<rect /g)].length, 2);
  assert.doesNotMatch(html, /points="0,0 100,100"/);
  assert.match(html, /<td class="num">Ukjent<\/td><td class="num">Ukjent<\/td>/);
  assert.match(html, /<td class="num">0<\/td>/);
});

test('Live starter med faktisk kildetid og separate avstemte tall', async () => {
  const html = await renderView('live', { ...fx.live, live: {
    ...fx.live.live, gameweek: 2, anyLive: false, checked: true,
    totalLive: 44, totalReported: 44, transferCost: 4, bookedNet: 40,
    sources: [{ family: 'live', gw: 2, fetchedIso: '2026-09-05T12:16:00.000Z', stale: true }],
  } });
  assert.match(html, /Spillerpoeng hentet [^<]*14:16/);
  assert.match(html, /live-total" aria-live="polite">40/);
  assert.match(html, /live-reported">44/);
  assert.match(html, /live-cost">4/);
  assert.match(html, /Runden er ferdigbehandlet/);
});

test('Live viser beregnede poeng når ferdigbehandlet runde ikke er avstemt', async () => {
  const html = await renderView('live', { ...fx.live, live: {
    ...fx.live.live, gameweek: 2, anyLive: false, checked: true,
    totalLive: 82, totalReported: 82, bookedNet: null,
  } });
  assert.match(html, /live-total-label">Beregnet fra spillerpoeng/);
  assert.match(html, /live-total" aria-live="polite">82/);
  assert.match(html, /id="live-reconciliation">FPL har ferdigbehandlet runden/);
});

test('Innsikt viser egen dekning og uavklarte runder over delresultatene', async () => {
  const html = await renderView('innsikt', { ...fx.insights, insights: {
    ...fx.insights.insights, coverage: { observed: 2, expected: 3, missing: [2] }, unchecked: [3],
  } });
  assert.match(html, /2 av 3 ferdigspilte runder/);
  assert.match(html, /Mangler komplett grunnlag for runde 2/);
  assert.match(html, /FPL behandler fortsatt runde 3/);
  assert.match(html, /href="#kapteinsfasit"/);
});
