# Lokal prøve av PWA-oppgradering

Kjør fra prosjektroten med [det lokale prøveoppsettet](README.md). Bruk en **klarert lokal kopi** av 5505e3a med `src`, `views`, `public`, `package.json` og tilgang til de vanlige Node-avhengighetene. Ingen miljøfiler eller lagrede data trengs. Velg en egen bevismappe utenfor prosjektet. Prøven skriver over tidligere prøver med samme filnavn der.

```powershell
node scripts/preview/pwa.mjs "$b/5505e3a" "$b/PWA"
```

Her er `$b` mappen som inneholder den gamle kopien. Kjøringen forutsetter at den gamle og nye utgaven har ulikt innhold i CSS eller JS. Kontrollene antar ikonversjon 1 i den gamle utgaven, 3 nå og klubbversjon 2627 i begge. Ved senere sesong- eller ikonbytte må disse forventningene oppdateres.

- To nye Node-prosesser starter etter tur med `startPreview`, verdenen `live` og samme lokale port. Chromium beholder profilen ved byttet, én per bredde på 390 og 1440 CSS-piksler. Den gamle fanen står åpen mens en ny henter Live. Begge må få den nye workeren. Deretter prøver testen den gamle menyen, temavalget og frakoblet navigasjon med retur til samme adresse.
- Egne profiler starter uten nett. Nettleseren skal melde nettfeil før første vellykkede besøk. Etter at workeren har tatt kontroll, skal en ny adresse vise den lagrede frakobletsiden selv uten mellomliggende omlasting. Testen henter alle hovedsider, sjekker CSP og leser Cache Storage. Bare `/offline` kan være HTML. Innholdet i lagrede statiske filer sammenlignes med filene på disk.
- I de separate temaprøvene er workeren sperret for å kunne holde tilbake lokal Archivo og `/app.js` til nettleseren rapporterer første synlige innhold. Skjermbildene viser reservefonten på dette tidspunktet. Nettleserfarge, tema, manuell overstyring, systemendring og omlasting testes med og uten tilgang til `localStorage`. Når lagring er sperret, gjelder manuelt valg til neste sidelast.
- Se `pwa.json` for svar, filsummer, lagrede stier, avvisningstester, tidlige farger, feil og porter. Godkjent kjøring krever både exitkode 0 og `ok: true`. Ingen telefon, installasjon på hjemskjerm eller produksjonsserver er involvert. Browserens tidlige målinger med holdte svar er funksjonstester og skal ikke brukes som ytelsesmål.
