# Datagrunnlag og beregninger

Kontrollert mot regelkildene for 2026/27 den 26. desember 2026. Eksemplene bruker oppdiktede lag med kontrollerte klokkeslett. Tallene er ikke en avstemming av en virkelig konto.

## Hvilken runde gjelder?

`src/services/season.js` samler reglene og rundekonteksten. En sesong må kunne identifiseres med årstall fra `season`, `season_name` eller en tidssonefestet frist for første runde i juli–desember. Andre sesonger må få egen regelkontroll før kjøpsråd, saldo og simulering kan regnes som bekreftet.

| Tilstand i bootstrap | Resultat og publisert tropp | Handling |
|---|---|---|
| Før første frist | Ingen synlige picks ennå | Vis kommende frist og generelle data |
| R10 pågår, også mellom to kamper | Live og låst tropp gjelder R10 | Beregn for R11 fra R10 og registrerte R11-bytter |
| FPL har flyttet fristen | Bruk nytt `deadline_time` | Ny frist endrer grunnlaget for råd. Passert frist eller motstridende flagg stanser tidskritiske valg |
| FPL har skiftet til R11, men picks mangler | Vis siste tilgjengelige R10 med forbehold | Avvent R11 før troppen kan brukes til R12 |
| R11 er publisert | FPLs R11 erstatter anslaget | Bare R12-bytter kan endre R12-anslaget |
| Ingen neste runde etter sesongen | Gjeldende eller siste kontrollerte resultat | Ingen ny frist eller fremtidig plan |

Fristene sammenlignes som absolutte tidspunkt og vises med norsk tid. Klokken 12 UTC er 13 i Oslo om vinteren og 14 om sommeren. I timen som gjentas ved overgang til vintertid skiller vi mellom 02:30 (UTC+02:00) og 02:30 (UTC+01:00). Kalenderen beholder fristen i UTC.

`is_current` og `is_next` angir to ulike roller. Kampstatus følger `started`, `finished_provisional` og `finished`. En runde regnes som kontrollert når `finished` og `data_checked` begge er sanne.

## Fra kilde til tall

`fplClient.js` er serverens FPL-klient. Alle radene under har sesong og hentetid som del av sammenhengen. Nøkler i tabellen er ID-er innen sesongen. Navn og grafikk kan endres. Klubb fra siste bootstrap er nåværende klubb og beviser ikke hvor spilleren spilte tidligere.

| Kilde og nøkkel | Felt og enhet | Bruk ved ufullstendige data |
|---|---|---|
| `bootstrap-static`, runde-ID | `deadline_time` med sone, rundeflagg, `average_entry_score`, `highest_score`, `top_element_info`, `most_captained`, `transfers_made` | Bare publiserte rundetall kan brukes til sammenligning. `total_players` er populasjonen, rang er en plassering |
| `teams` og `elements`, spiller-ID | `team` peker på klubb, `element_type` på posisjon. `code` og `team_code` brukes til grafikk | Spiller uten kobling i bootstrap kan mangle i listen. Ingen sikker lagtotal |
| `elements`, spiller-ID ved avlesning | `now_cost`, `cost_change_start` i tideler av £ mill., `form`, `total_points`, `minutes`, `ep_next`, `selected_by_percent` | Tallstrenger leses som desimaltall. Manglende pris eller form begrenser utvalget. `price_change_projections` er en prognose |
| Samme spiller før målrunden | `status`, `news`, `chance_of_playing_next_round` i prosent, `scout_risks` med `property` og `gameweek` | Låneklausul følger runden. Dødballrekkefølge, form og status garanterer ingen startplass |
| `fixtures`, kamp-ID og runde | `team_h`, `team_a`, `event`, `kickoff_time`, hjemme- og borte-FDR fra 1 til 5 | Ukjent avspark beholder kampen. Manglende FDR gir ingen kunstig middelverdi |
| Samme kamp etter avspark | Statusflagg, mål, `minutes`, `stats` med BPS og bonus per spiller | Sluttfløyten beviser ikke at bonus er publisert |
| `entry/{lag}/event/{runde}/picks` | Spiller, plass 1–15, kaptein, vise, `multiplier`, `active_chip`, `entry_history.bank` og `value` i tideler | Tom liste er ugyldig. Delvis tropp kan vise enkeltrader. `value` gjengis som FPL-verdi uten antatt bankjustering |
| `entry/{lag}/transfers`, runde og tidspunkt | To spiller-ID-er, `element_in_cost`, `element_out_cost` i tideler | Kostnad og eierskap må stemme. Manglende liste og bekreftet tom liste behandles separat |
| `event/{runde}/live`, spiller-ID | `stats.total_points`, `bonus`, `minutes`, kamp-ID og poeng i `explain` | En rundesum per spiller også i dobbeltrunde. Fravær av spilleren er ukjent |
| `entry/{lag}/history`, runde | `points`, `total_points`, `points_on_bench`, `event_transfers_cost` i poeng, `event_transfers` i antall, `chips` med navn og runde | Hull eller avvik stanser saldoanslag. Bokført trekk beholdes. `past` er historiske sesonger |
| Manager og ligatabell, liga, side og lag | `event_total`, `total`, `rank`, `last_rank`, `overall_rank`, `has_next` | Sammenlign samme runde. Ved historisk rapport hentes poeng fra rundens picks. Utelat ukjent plass og entydig vinner ved delt eller ufullstendig grunnlag |
| `element-summary`, spiller og kamp | Historisk runde, motstander, hjemme/borte, minutter, poeng, bonus, verdi, xG og xA | Hentes ved klikk. Framtidige kamper følger samme terminliste som resten av appen |
| RSS, kilde og artikkellenke | Tittel, beskrivelse og publiseringstid | Manglende dato forblir ukjent. Ved kildefeil beholdes en tidligere gyldig liste når den finnes |

### Ferskhet

På hver forespørsel knyttes ett bootstrap-svar til sesongavhengige nøkler. `sources` oppgir kildefamilie, etikett, runde der den er kjent, antall, hentetid, alder i sekunder, utløpt status og feil. `roundContext` angir rundene og kampdekningen. En gyldig nullverdi er tallet 0. Ukjente beregninger gir `null`. Tidspunktet siden ble bygd er ikke kildens hentetid.

- Bootstrap og komplett kampliste lagres i 15 minutter. Rundens kamper og aktive spillerpoeng har ett minutt. Manager, bytter, picks, tabell og egen historikk har fem minutter. Spillerkort har 30 minutter.
- Historiske poeng, historiske picks og historikk for andre lag har egne nøkler med seks timer. Ukontrollerte resultater kan fortsatt endres. Historiske grafer brytes ved hull.
- `cache.js` deler samtidige kall. På nettsidene kan første lesing etter utløp gi forrige kopi mens den nye kontrolleres. Prisovervåking, varsler og oppfrisking av AI-grunnlaget venter på fornyelsen av kildene de trenger. Etter feil ventes 30 sekunder før ny oppfrisking av gammel kopi. Ugyldig svar erstatter ikke gyldig kopi.
- Når sesongen ikke kan identifiseres, gjelder mellomlagrede spillerpoeng og andre sesongdata bare for samme bootstrap-svar. [Testene for bakgrunnsoppdatering](../test/background-sources.test.js) simulerer tretten timer uten besøk, feil og gjenoppretting, flyttet frist, oppdatering av nyheter og sesongskifte.
- 404 kan bety at oppstillingen ennå ikke er publisert. 503 angir oppdatering av den aktuelle kilden. Formatfeil og nettverksfeil merkes separat. Uten bootstrap eller gyldig kopi stopper hovedberegningen. Feil på andre kilder kan begrense en del, som alternativpoeng eller et ligautvalg.

## Etterregning

### D1 og D2 · priser og lag

FPL beskriver [troppen](https://www.premierleague.com/en/news/2174419), [oppstillingen](https://www.premierleague.com/en/news/2174899) og [overgangene](https://www.premierleague.com/en/news/2174907). Profilen er 2 keepere, 5 forsvarere, 5 midtbanespillere og 3 spisser. Elleveren har én keeper og minst 3, 2 og 1 i de øvrige leddene. Ved bytte kontrolleres posisjon, eierskap, samlet budsjett og maksimalt tre fra samme klubb etter hele pakken.

`pricing.js` rekonstruerer kjøpsprisen for en spiller fra R1 som nåpris minus endring siden start. Ved gjenkjøp gjelder det siste varige kjøpet. Kjøp 55 og nåpris 58 gir 55 + heltallsdelen av 3/2 = 56 ved salg. Med 2 i banken kan laget bruke 58. Ved fall til 53 blir salgsprisen 53. Ukjent kjøpspris gjør et kjøpsforslag betinget og planens gjennomførbarhet uavklart. Et registrert nullbeløp i banken er gyldig.

`squad.js` bruker siste publiserte oppstilling, bytter i tidsrekkefølge og registrert ut- og innpris. Bank 2 + salg 56 − kjøp 57 gir 1. Begge priser må være positive heltall. Ugyldig pris gir ukjent bank etter byttet. Hvis en klubb mangler i sesongens klubbregister, må klubbgrensen kontrolleres før kjøpsrådet kan regnes som gjennomførbart. [Byttetestene](../test/transfer-integrity.test.js) kontrollerer begge tilfeller og visning av troppen ved feil i chiplisten.

Roller arves. Free Hit går tilbake til forrige varige tropp. Uten bekreftet bytteliste kan lagsjekken fremdeles melde skade på en kjent kaptein.

### D3 · kampdekning og råd

En full sesong med 20 klubber gir 380 ordnede klubbpar. Kamp-ID må være unik og alle kamper tildelt en runde. Små syntetiske tester kan oppgi dekning uttrykkelig. En ufordelt kamp, tom liste eller ufullstendig dekning stanser sikker klassifisering av blankrunder. Observerte oppgjør beholdes. En dobbeltrunde har to kamper i samme runde.

- Kapteinsrangeringen bruker form × (6 − gjennomsnittlig FDR i målrunden) × spilletidsvekt. Når ingen kandidat har positiv form, brukes positivt `ep_next` fra FPL. Lik score markeres og ordnes etter spiller-ID. En tilgjengelig spiller uten prosent gis vekt 1 uten noen garanti om minutter. Usikker status uten sannsynlighet utgår.
- [Spillerstatus og kampdekning](../test/availability.test.js) gjelder samme spiller i lagsjekken, tabellen, spillerkortet og planleggeren. En ukjent klubb gir uavklart kampprogram. Ved status `a` og oppgitt sjanse under 100 % vises en risiko. En ukjent statuskode eller et fraværsflagg med 100 % sjanse for spill gir ingen kapteinsrangering for spilleren. En melding datert før sesongens første kalenderår kan leses på spillerkortet uten å utløse nytt varsel alene. Når sesong eller dato mangler, beholdes meldingen.
- Bytteforslag krever at spilleren er klar og har kamp i målrunden. Deretter vurderes tre runder med form × (6 − FDR) + 2 × sesongpoeng / pris i tideler. Hvert forslag er et eget alternativ. Manglende eller utløpt kampgrunnlag stopper ubetingede kjøpsråd. Utløpte spillerdata stanser både global og personlig kapteinsrangering.
- [Chipreglene for 2026/27](https://www.premierleague.com/en/news/4679879/whats-happening-with-fpl-chips-in-202627) gir separate sett for R1–19 og R20–38. `chips.js` følger tilgjengelige vinduer. Free Hit kan ikke brukes i R1 eller to runder på rad. Bench Boost ser på troppens kamper, Triple Captain på utespillernes klubber, Free Hit på blankrunder som rammer minst fire og Wildcard på omlegging etter tre tunge runder. Dette er prioriteringer under dagens kampoppsett.

### D4 · rapporterte poeng og bonus

`live.js` bruker publisert multiplikator 0–3, også ved benkeinnbytte og visekaptein. Med 10 råpoeng og faktor 2 er bidraget 20. To ytterligere estimerte bonuspoeng gir 24. Når råpoengene blir 12 med bonus inkludert, er både rapportert og beregnet bidrag 24. Estimat bygger på kampens BPS-rekkefølge med delte plasser. Det legges bare til på en pågående kamp når bonusen kan skilles fra det som allerede står i rundesummen. Avvik mellom kildene markeres.

Summen krever 15 forskjellige spillere og plasser. Bokført netto krever kontrollert runde, riktig trekk og samsvar med endring i sesongtotalen. Ved 24 rapportert, 4 i trekk og sesongtotal fra 100 til 120 er netto 20. Hvis grunnlaget spriker, vises feltene hver for seg.

### D5 · fri saldo og historiske vinduer

Etter første runde opptjenes ett gratisbytte per ordinær runde, opptil fem. Utover saldoen koster hvert bytte fire poeng. [FPLs FAQ](https://fantasy.premierleague.com/help/faqs) og [regelforklaring](https://www.premierleague.com/es/news/4661029) dekker beholdningen gjennom Wildcard og Free Hit. Den beholdes uendret. [Endringene for 2026/27](https://www.premierleague.com/en/news/4679873) gir ingen ekstra AFCON-påfylling. Manglende start, duplikater, ukjent chip eller avvik i trekk gjør saldoen ukjent selv ved null i siste trekk.

`transfers.js` sammenligner råpoeng fra bytterunden til før salg eller gjenkjøp. En Free Hit gjelder bare egen runde. Ved 15 → 23 → 27 før samme frist med henholdsvis 2, 10 og 6 poeng er forskjellen 6 − 2 = 4. Etter et bokført trekk på 4 er netto 0. Mellomspilleren har ingen egen runde. Fordeling av trekk på transaksjoner er en analyse. Sesongtotalen bruker bokførte trekk én gang.

`points.js` skiller observerte runder fra forventede og viser hull. Manglende data gjør en full differanse ukjent. `scenarios.js` fryser salgs- og kjøpspriser, bank, saldo, allerede utførte bytter og frist ved lagring. Sammenligningen utelater tidligere felles bytter og allerede utløst trekk. Den avkortes ved første opphør av et faktisk bytte. Senere planer har ukjent trekk når mellomrundene er uavklart. Alternativspillere vurderes mot en beregnet startpris innen £0,5 mill. av kjøpet. Historisk pris og tilgjengelighet på kjøpsdagen er ikke bekreftet.

`insights.js` beregner en mulig beste lovlige ellever i ettertid. Benk, kaptein og avvik fra forventede mål og assist er separate analyser. `baseline.js` beholder R1-laget, simulerer lovlige innbytter med spilletid og prøver faktisk kaptein i elleveren, deretter R1-vise og R1-kaptein. Simuleringen bruker vanlig dobling, ingen chips eller byttetrekk. Ufullstendige oppstillinger gir ingen sikker sesongsammenligning. Ligaanalysen er begrenset til opptil 20 lag og ti siste ferdige runder for kapteiner.

### D6 · sesong, lagring og valgfri AI

En ny sesong får egne kilder selv når spiller- og runde-ID-er gjentas. Planer leses og slettes i samme sesong og lag. Eldre planer uten identitet telles separat og evalueres ikke. Ingen automatisk migrering er gjort. Et gjentatt lagringsforsøk med samme forespørsels-ID og innhold returnerer samme plan i appens prosess. Endret innhold gir konflikt.

Modellen kan prioritere inntil tre nummererte punkter ved råd, brief, byttekommentar og ligarapport. Serveren gjengir de kontrollerte punktene. Ugyldig valg eller et endret beregningsgrunnlag skjuler svaret. Nyheter har egen oppsummering med kontroll mot artiklene og samme tekstgrunnlag i hurtiglageret. RSS alene bekrefter aldri lagstatus. Det lages ingen nye AI-svar ved ordinær sidevisning.

## Kontroller i prosjektet

[Datakontrakt](../test/data-contract.test.js) dekker regneeksemplene og skifte av sesong. [HTTP-flyt](../test/data-flow.test.js) dekker blant annet frist, kildesvikt, lagring og syntetisk AI i én isolert prosess. [Live](../test/live.test.js), [overganger](../test/transfers.test.js), [scenarier](../test/scenarios.test.js), [liga](../test/league-insights.test.js) og [nyheter](../test/news.test.js) dekker enkeltfunksjonene. [Appens rutetest](../test/app.test.js) beholder oppretting og sletting av scenarioet med 15 ut og 23 inn i R3.
