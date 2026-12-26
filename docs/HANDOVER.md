# HANDOVER — FPL-dashboard

> Levende overleveringsfil. Oppdateres ved hver milepæl og ved arbeidsstans.
> Les også [CLAUDE.md](../CLAUDE.md) og [ROADMAP.md](../ROADMAP.md). Hold filen
> under 200 linjer. Eldre historikk ligger i [arkivet](arkiv/HANDOVER-historikk.md).

**Sist oppdatert 26. desember 2026** · `redesign/fpl-2026-12-26` · utgangspunkt `5505e3a`.

## Status og avgrensning

Redesignet står under [Unreleased](../CHANGELOG.md). Arbeidet gjelder lokal kode
og syntetiske data. Publisering, produksjonskontroll og migrering er ikke del av
denne verifiseringen. Septemberplanen for «Slanking» beskriver forrige grensesnitt.
Kontroller gjeldende filer og `git status -sb` før videre arbeid.

- Før frist viser forsiden hvilken runde valget gjelder. Gå til brief og lag for
  å kontrollere risiko. Lag en plan på Overganger. Den endrer ikke laget hos FPL.
- Under kamp viser Live rapporterte bidrag og mulige tillegg. Åpne en spiller
  for å se hva hendelsene forklarer. En differanse kan stå uavklart.
- Etter runden kan du sammenligne bytter, benk, kaptein og rivaler. En kjent
  kapteinssum kan vises selv om en manglende lagkamerat hindrer sammenligning
  mot beste spiller i elleveren.
- Spillere bevarer valg ved retur. Nyheter viser status for kildene. Den felles
  menyen beholder «Til marsk.no».

## Start og etterprøv lokalt

Bruk prosjektets avhengigheter og eksisterende Playwright med Chromium.
Kjør fra prosjektroten. Bruk bare vinduet som prøven åpner.

```powershell
node scripts/preview/start.mjs frist
```

Lukk vinduet eller trykk Ctrl+C. Gjenta med `live` og `ferdig`. Hver kjøring
har egen klokke, profil og datamappe. Vanlig serverstart kan lese miljøfilen
og starte eksterne jobber. Se [prøveoppsettet](../scripts/preview/README.md),
[ukeprøven](../scripts/preview/WEEK.md) og [PWA-prøven](../scripts/preview/PWA.md).

## Teknisk kart

- [Datagrunnlaget](DATAGRUNNLAG.md) forklarer sesongregler, felt, beregninger og
  usikkerhet. `season.js` og `squad.js` i `src/services/` skiller publisert tropp
  fra neste anslag. Manglende eller motstridende data kan stanse råd.
- `points.js`, `live.js` og `transfers.js` skiller råpoeng, bonus, multiplikatorer
  og trekk. `scenarios.js` knytter planer til sesong og lag. Eldre planer uten
  identitet telles separat og blir ikke automatisk overført.
- `views/partials/` samler blant annet kilder, friststatus, råd og planer.
  `public/app.js` håndterer interaksjonene. Se `src/pwa/sw.js` for frakobling.

## Neste kontroll ved endring

1. Kjør `npm test` og `npm run lint` i isolert oppsett. Kontroller spesielt
   [datakontrakt](../test/data-contract.test.js) og [HTTP-flyt](../test/data-flow.test.js).
2. Gjenta berørte prøver fra ny prosess. Kontroller delvise svar, kildefeil,
   retur fra spillerkort og oppgradering fra tidligere tjenestearbeider.
3. Før eventuell utgivelse, avklar fysisk mobil, skjermleser og aktuelle
   sesongregler. Emulert bredde dokumenterer ikke fysisk berøring. Tidligere
   åpne driftspunkter om avslutning, kostnad og eksterne varsler krever egen tilgang.

## Driftslærdommer (ikke glem disse)

- Push til `main` kan utløse deploy. Kontroller gren og mandat før eksterne handlinger.
- **En mock som KASTER for en FPL-sti koster sekunder i retry-søvn** (`fplFetch` prøver
  på nytt for alt unntatt 503/404). Ukjent FPL-sti skal svare `{ ok: false, status: 404 }`
  — mønsteret ligger i `test/fixtures/fpl-world.js`.
- Hold historiske og ferske FPL-svar på egne nøkler. En eldre feil ga
  Live seks timers levetid fra historikkcachen. Kontroller også sesongen.
- Les chipvinduer fra sesongens bootstrap. Unngå faste rundetall.
- **To Coolify-lærdommer fra 25. aug (fullt løst, detaljene i historikkfila):** en
  huket «HTTP Basic Authentication» gir 401 på ALLE stier inkl. `/health`, og
  «Running (healthy)» sier bare at appen svarer INNE i containeren. «Prod svarer
  rart» feilsøkes ALLTID utenfra først.
- **`kill 1` virker FRA v1.3.5 — før det gjorde det ingenting** (målt 25. aug): PID 1 i
  et container-namespace mottar kun signaler den har egen handler for. Med
  `createShutdown` er `kill 1` den trygge måten å bevise ryddig avslutning — containeren
  restartes av `unless-stopped` og BEHOLDER loggen. Aldri `docker stop`/`kill` på prod.
- **Restart serveren etter endringer i `src/`** — ESM lastes én gang.
- **Sjekk `git status -sb`, ikke anta at `main` = `origin/main`:** ved starten av økt 30
  lå `main` 2 docs-commits foran origin selv om prompten sa «main = origin/main».
- **Klubbgrafikken hentes på nytt hver sesong:** `npm run fetch-clubs` + bump
  `IMG_VERSION` i `src/middleware.js` i SAMME commit, ellers serverer
  Cloudflare fjorårets drakter som `immutable`. Rutine: DEPLOY.md.
- Bevar hvert dokuments linjeskift og eventuell BOM ved redigering.
- **AI og kostnad.** På en konfigurert server kan bakgrunnsjobber og eksplisitte råd
  koste penger. Bruk `aiStats` og `npm run ai-kostnad` med godkjent, lokalt grunnlag.
  Se [tidligere måling](sjekkpunkt-d-kostnad.md). Samme versjon alene garanterer
  ikke gjenbruk. Kontroller også alder og grunnlag.
- **Drift.** Behold volumet for planer, varsler, AI-svar og statistikk. Følg
  [DEPLOY.md](../DEPLOY.md) om versjonerte filer, CSP og Cloudflare ved avtalt utrulling.

## Brukerens beslutninger (IKKE re-spør)

- Tiltale: **Marius** — alle svar starter med «Hei Marius!».
- AI-modell: `claude-sonnet-5` via `AI_MODEL`-env (`claude-haiku-4-5` billig-alternativ).
- Kostnadskrav: AI billig for én person — alt on-demand + cachet.
- Økter stoppes ved ~95 % usage → oppdater denne filen grundig først.
- Alle beskjeder fra Marius loggføres i loggen nederst.
- ROADMAP/CHANGELOG/CLAUDE.md/HANDOVER oppdateres løpende, i samme commit
  som endringen.
- UI-overhalingen (økt 30): de 15 designbeslutningene står i
  `docs/arkiv/plan-v130-ui-overhaul.md` §2. Brainstorming-formen gjelder
  videre: ett spørsmålssett om gangen, anbefaling først.
- Doks-opprydningen (økt 24): konsumerte prompter slettes, utførte planer
  arkiveres til `docs/arkiv/`, docs/-rot holdes lav, HANDOVER-tak 200
  linjer med rotering til historikkfila.
- **v1.8.0 (1. sep):** fasit i `docs/arkiv/plan-spillerpakka-v180.md`.
- Sluttpakka fra september er dokumentert i `docs/arkiv/plan-sluttpakka-v183-v1120.md`.
  Gamle fullmakter for merge og publisering gjaldt den leveransen.
- Eldre, fortsatt gyldige beslutninger: rotert til historikkfila.

## Miljø

Finn gjeldende arbeidsmappe med `git rev-parse --show-toplevel`. Hold miljøfiler,
lagdata, lokale logger og skjermbilder utenfor Git. Se [driftsveiledningen](../DEPLOY.md).

## Logg over brukerbeskjeder (siste økter — eldre: `docs/arkiv/HANDOVER-historikk.md`)

- 2026-12-26. Redesign av FPL med fiktive data, lokale prøver og uavhengig etterkontroll.
- 2026-09-07 (økt 64, Fable, del 2): «lag en kjapp prompt til fable for å planlegge eller
  brainstorme kandidat D, be den lage en kjøreprompt til opus når planen er godkjent».
  Handling: `docs/prompt-plan-slanking-kandidat-d.md` (rammer, målte premisser — 14 av 218
  klassenavn uten referanse, fem retninger, åpne valg), ROADMAP § 9, HANDOVER ajour. 0 kode.
- 2026-09-07 (økt 64, Fable): «Lag en planlegging for sjekkpunkt D». Handling: plan mode —
  prod-`aiStats` hentet, priser live-verifisert (ingen økning 1. sep), deploystøyen påvist
  (3 kall per restart). Ett spørsmålssett: scope (måling + doc + v1.15.0 med skript) og
  invalidering (ved versjonsbytte) — Marius valgte anbefalingene. Bygget med rød test først
  (841 → 861), docs ajour, push → CI grønn → `anyLive:false` → merge `e1cb27b` → tag → prod
  16:12 (footer, `<script` 2, `/health` 200, +3 kall som ventet). Branch slettet begge steder.
  Docs-push 16:14 → 0 nye kall (56 → 56): første deploy i prosjektet som ikke kostet AI.

