# Spill av en fiktiv FPL-uke

Fra prosjektroten, med samme [lokale verktøy og isolasjon som standardprøven](README.md).

```powershell
node scripts/preview/week.mjs U07
node scripts/preview/week.mjs U10 --wide
node scripts/preview/week.mjs U06 --cold
node scripts/preview/week.mjs U02 --gaps
```

Velg én kommando om gangen. Lukk siste fane eller bruk Ctrl+C. Hver prosess får en egen port, klokke og midlertidig datamappe. Standard er U07 på mobilbredde. `--wide` gir 1440 × 900. `--server` gir bare en HTTP-server for isolerte testklienter uten nettleserklokke eller frakobling. Bruk det medfølgende Chromium-vinduet for visuell kontroll.

U01 starter uten lag-ID i en egen prosess. Fra U03 opprettes planene lokalt via API-et før det valgte tidspunktet vises. Det går ingen bytter til FPL. I den sammenhengende reisen beholdes samme lag og filer fra U02. Mellom stegene tømmes datacachen etter at bakgrunnshentinger er ferdige. U04 og U06 varmer cachen med tidligere kildesvar før en kontrollert 503. Dette gir samme tilstand også ved direkte start midt i uken.

## Tidspunkter og fasit

Syntetisk sesong 2026/27, fem runder og 80 spillere. Frist lørdag 12. september kl. 14 i Oslo, kl. 12 UTC. Alle klokkeslett nedenfor er lokale. Se [datagrunnlaget](../../docs/DATAGRUNNLAG.md) for sesongreglene. BPS og tildelt bonus er kildeverdier.

| Valg | Forventet tilstand |
| --- | --- |
| U01 | Torsdag kl. 14. Frist, ti kamper og spillere uten personlige data. |
| U02 | Fredag kl. 14. Spiller 7 har 50 % sjanse. Spiller 15 stiger fra 7,0 til 7,1 og kan selges for 7,0. Bank 1,5. Spiller 28 topper kapteinsrådet med form 8,5 og FDR 1. Med `--gaps` mangler formen til 15 og kortet til 7 får 503. |
| U02+ og U03 | Lørdag kl. 00 og 02, henholdsvis lokal midnatt og UTC-midnatt. U03 har planene Borte og Hjemme revidert. Begge selger 15. Første utkast med 23 inn er erstattet etter at revisjonen med 35 inn ble lagret. Borte har fortsatt 31 inn. Ingen trekk ved ett bytte. |
| U04 | Kl. 13.45. Spillerdataene er 90 minutter gamle. Kamp 28 er flyttet fra kl. 15.30 til 18.30 mandag. |
| U05−, U05 og U05+ | Bruk `U05-` for kl. 13.59.59, deretter kl. 14 og kl. 14.00.01. Det faktiske byttet 15 → 39 er kjent før frist. R2 er fortsatt siste publiserte lag etter frist. |
| U06 | Kl. 14.20. Gamle data og 503. R2 beholdes med 39 poeng. `--cold` gir 503 uten brukbare lagrede data. |
| U07− og U07 | Bruk `U07-` for kl. 16.45. Tre kamper pågår, spiller 10 mangler og kaptein 3 ligger an til tre bonuspoeng. Kl. 16.50 er rapportert sum 37 og anslaget 44. I kamp 30 har kapteinen 2 for minutter, 5 for mål og 3 for assist. To forventede bonuspoeng gir 24 etter dobling, mot 20 rapportert. |
| U08 | Kl. 18. Bonus er inkludert. Kapteinen har spilt 90 minutter og bidrar med 24. Laget har 44. Neste kamp for kapteinen er mandag mot Lag 18. |
| U09 | Mandag kl. 21. Alle kamper ferdige. Historikken viser 66 før innbytte. Ligaen har fortsatt 44 fra U08. Kamp 28 har fordelt bonus før den er med i spillernes total. Ingen bekreftet netto. |
| U10 | Tirsdag kl. 14. R3 kontrollert. Se regnestykkene nedenfor. |
| U11 | Neste lørdag kl. 15. Aktiv R4 før avspark. Kommende R5 har frist 26. september kl. 14. De lagrede planene gjelder fortsatt R3. |
| U12 | Kl. 15.15. Chromium åpner laget uten nett, deretter slås nettet på igjen. Velg «Prøv igjen». `--cold` viser første forsøk uten installert service worker. |

**Kontrollregnskap for U10**

Spiller 3 bidrar med (12 + 2) × 2 = 28. Spiller 7 har ingen minutter. Reserve 18 tilfører to poeng. Startplassene etter innbytte gir 4 + 4 + 1 + 2 + 2 + 28 + 2 + 3 + 5 + 8 + 9 = 68. Testlaget har 40 + 39 + 68 = 147. Rivalen beholdt 15 (to poeng) fremfor 39 (fem), og doblet 24 (åtte) fremfor 3 (fjorten). Det gir 68 − 3 − 6 = 59 og 45 + 46 + 59 = 150.

Uten bytter blir totalen 144. Byttet 16 → 24 i R2 gir ingen forskjell i R2 eller R3. I R3 fikk 15 og 31 to poeng hver, 35 åtte og 39 fem. Planene gir henholdsvis 0 og +6 mot å beholde 15. Det faktiske byttet gir +3. R2 og R3 har ett gratisbytte hver og ingen chip.

## Repeterbar kontroll

```powershell
node --test test/week-anonymous.test.js test/week.test.js
node scripts/preview/week-browser.mjs mobil
node scripts/preview/week-browser.mjs bred
node scripts/preview/week-browser.mjs avvik
```

HTTP-testene bruker separat testprosess per fil. Nettleserreisene kjører i hver sin ferske Chromium-profil på 390 × 844, 1440 × 900 og 360 × 800. Avvik inkluderer kildefeil, ukjent verdi og temasvitsj. De kontrollerer også lagring mot midlertidig fil, sen respons etter navigering og gjenoppkobling med og uten tidligere besøk. For U07 utløser testen klientens minuttjobb manuelt og holder tilbake et ekte lokalt svar til neste oppdatering forsøkes. Den kontrollerer samtidighet og sluttverdi. Den måler ikke faktisk tidsintervall. Feil ved bekreftelse eller overlapp rapporteres til slutt slik at resten av uken fortsatt prøves.
