# Lokal FPL-prøve

Kjør fra prosjektroten med Node 22 eller 24 og prosjektets lokale avhengigheter. Den interaktive prøven trenger i tillegg en eksisterende Playwright-installasjon med Chromium. Nettleserprøvene ble kjørt med Playwright 1.65.2 og Chromium 156.0.8078.4. Kommandoene henter ingen pakker. Det er trygt å importere prøvemodulene uten Playwright. De starter bare ved eksplisitt kjøring.

```powershell
node scripts/preview/start.mjs frist
```

Et eget Chromium-vindu åpnes med mobilbredde, mørkt systemtema og en ny profil. Klokka står på torsdag 10. september 2026 kl. 14.00 i Oslo. Lukk siste fane eller trykk Ctrl+C i terminalen før du velger en ny verden. Lokale testplaner forsvinner ved ordinær avslutning. Tvangsavbrudd av Node-prosessen kan etterlate en midlertidig fpl-preview-mappe.

**Fem minutter i appen**

1. I `frist` går du fra forsiden til brief og laget. R3 låser 14.15. Spiller 7 er usikker med 50 % oppgitt sjanse, spiller 28 har blank og klubb 9 har to kamper. Sjekk en lokal plan for R3 med 15 ut og 23 inn.
2. Kjør `node scripts/preview/start.mjs live` og åpne Live. I R2 har kaptein 3 ti poeng og to estimerte bonuspoeng. Kapteinens bidrag er 20 rapportert og 24 med anslag. Laget har 40 rapportert og 44 med anslag.
3. Kjør `node scripts/preview/start.mjs ferdig`. To bonuspoeng inngår nå i kapteinens tolv. Se etter 24 fra kapteinen og 44 på laget, 124 totalt og fem poeng ned til rivalen. R2 er avsluttet i både `ferdig` og `frist`.

Hver kjøring er en separat øyeblikksprøve. Klokke, poeng og kamper går ikke videre av seg selv. Ingen scenarier overføres mellom kjøringene. [Den sammenhengende uken](WEEK.md) lar deg i stedet velge en av tolv situasjoner med tilhørende lag og planer. Se [datagrunnlaget](../../docs/DATAGRUNNLAG.md) for beregningene.

| Navn | Formål og avgrensning |
|---|---|
| standard | Opprinnelig liten rutefikstur med 80 spillere. Delene er enkle eksempler og kan avvike innbyrdes. Bruk demonstrasjonsverdenene for poengavstemming. |
| utvidet, stor | 120 og 480 spillere. ID 109 leder på poeng og pris, 111 på form. Formfeltet for 112, 113 og 114 er 9, ukjent og 0. |
| uten-lag | Tom lag-ID. Velges i egen prosess fordi konfigurasjonen fryses ved import. |
| overgang | Spiller 16 er i R1 før 24 tar plassen i R2. |
| avspark | R2 starter om ett minutt. Ingen kamp i gang ennå. |
| ufullstendig | Én manglende R3-kamp og én uten rundetildeling. Åtte kamper har fortsatt R3. |
| feil | Bootstrap svarer 503 selv når cachen er tom. |
| tom, delvis, nede | To vellykkede tomme feeder, én av to nede eller begge nede. |
| ai | Én lokal, simulert oppsummering før serveren åpner. Vanlige sidevisninger skal ikke øke telleren. |
| sesongslutt | Forenklet test med to avsluttede runder og ingen neste runde. |

## Isolasjon og kjøring

Prosessen bruker `createApp()` på 127.0.0.1 med en ledig port, egen midlertidig datamappe og frakoblet lesing av miljøfil. `src/server.js` importeres aldri. FPL og RSS svarer lokalt, øvrige eksterne forsøk blokkeres. Nettleseren begrenses til serverens opprinnelse. Bruk det nye vinduet siden en annen nettleserprofil ikke har den samme nettverkssperren eller testklokken. Serveralternativet `--server` er bare for egne isolerte testklienter.

Bruk bare betrodde lokale verktøy. Sett eventuelt absolutte stier der `FPL_PLAYWRIGHT` peker på den eksisterende lokale Playwright-pakken og `FPL_CHROMIUM` på den eksisterende kjørbare filen. På Windows ser verktøyet etter en entydig lokal Playwright-pakke i npm-cachen og Chromium under `%LOCALAPPDATA%/ms-playwright`. Kontrollene uten nettleser trenger kun Node og appens avhengigheter.

```powershell
node --test test/preview.test.js test/week-anonymous.test.js test/week.test.js
node scripts/preview/check.mjs stor
node scripts/preview/check.mjs uten-lag
```

`check.mjs` stopper visningen selv. To avviste forespørsler i terminalen er forventet under kontrollen av nettverksvernet. For nye skjermbilder og fire handlinger i fem måleserier, velg et uversjonert mål. Ytelsestesten bruker kontrollene i spillerlisten og på live-siden. Ved redesign må testens selektorer samsvare med gjeldende grensesnitt.

```powershell
$bilder = Join-Path $env:TEMP ("fpl-provebilder-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $bilder | Out-Null
node scripts/preview/capture.mjs $bilder . frist
node scripts/preview/performance.mjs stor . "$bilder/ytelse-stor.json"
```

`capture.mjs` skriver index.html, visning.json og 41 skjermbilder. `performance.mjs` tømmer tjenestecachen for kalde forsøk. Den måler også varm app og aktiv service worker separat. Nettverksvernet slår av vanlig HTTP-nettlesercache. Resource Timing med service worker omfatter nettleserens eget byteregnskap. Bruk `nativePerformance: true` i `newContext` når ytelsesklokken skal være urørt.

## Flere lokale kontroller

Kjør fra prosjektroten med én ny prosess per prøve. Bruk den nye bildemappen `$bilder` fra eksemplet over. Testene kan skrive over egne filer ved gjentakelse. Behold rapportene lokalt. De kan inneholde maskinopplysninger eller filstier.

| Kommando | Hva den prøver |
|---|---|
| `node scripts/preview/audit-data.mjs "$bilder/data"` | Følger spillerdata, klokke, poeng og lagring fra kilde til grensesnitt. Starter selv en lokal arbeidstråd for eierskifte. |
| `node scripts/preview/players-browser.mjs "--evidence=$bilder"` | Søker og sorterer 480 spillere, sammenligner to og forsinker et spillerkort. |
| `node scripts/preview/choices-browser.mjs` | Prøver forsinket alternativ, avvist lagring, gjentatt forsøk og sletting. |
| `node scripts/preview/decisions-browser.mjs frist $bilder` | Kontrollerer plan, anker, lagring og utløpt frist. Velg også `ufullstendig` for manglende kamper. |
| `node scripts/preview/rounds-browser.mjs live $bilder` | Prøver avspark og poengoppdatering. Bruk `ferdig` for rival og responsive tabeller eller `historikk` for hull i grafen. |
| `node scripts/preview/performance-browser.mjs` | Kontrollerer utsatt draktlasting, anker og rulling under oppdatering. |
| `node scripts/preview/keyboard.mjs frist "$bilder/tastatur"` | Prøver navigasjon med og uten JavaScript. Velg også `live` og `ai` for poeng og simulerte råd. |
| `node scripts/preview/keyboard-zoom.mjs "$bilder/zoom"` | Måler Chromiums sidezoom med separat midlertidig profil ved 100, 200 og 400 %. |
| `node scripts/preview/matrix.mjs "$bilder/matrise" all` | Kontrollerer alle ni sider. Velg enkeltgrupper med `base`, `edges`, `zoom`, `tables`, `states` eller `extras`. |
| `node scripts/preview/resilience.mjs recovery "$bilder/feil"` | Prøver gjenoppretting etter kildefeil. Øvrige valg er `failures`, `basic`, `compact`, `rival`, `busy`, `tom`, `nede`, `delvis` og `uten-lag`. |

Se [PWA-oppgraderingen](PWA.md) for prøven med to versjoner på samme port. Nettleserprøvene kjøres separat fra `npm test`. Se etter avslutningskode 0 i hver prosess.

For styrt tid i en egen prøve, bruk `session.advance(ms)` og deretter `await context.clock.setFixedTime(new Date(session.now))` med standardkontekst. Endre `session.world` før ny henting og bruk `session.served.fail(...)`, `session.served.clearFailures()`, `await session.cache._flush()` og `session.cache.clear()` etter behov. Lukk alltid nettleseren og kjør `await session.close()` i en finally-blokk i samme prosess.
