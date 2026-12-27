---
title: "SkatteFUNN-rapportering for revisor"
seoTitle: "SkatteFUNN-rapport, timelister og kvartalsvis signering | ReAI Apps"
description: "Lag SkatteFUNN-dokumentasjon for revisor med automatisk timesats (maks 700 kr/t), kvartalsvis signering i nettleseren og PDF-eksport."
summary: "Dokumenter SkatteFUNN-timer og kostnader, signer kvartalsvis i nettleseren og lag PDF-rapport til revisor."
industry: operations
tool: true
webAppUrl: /app/skattefunn/
sourcePath: web/worker/apps/skattefunn/
highlights:
  - "Beregner lovpålagt timesats automatisk (1,2 ‰ av 100 % årslønn, maks 700 kr/t og 1 850 timer/år)"
  - "Kvartalsvis elektronisk signering i nettleseren for både ansatt og prosjektleder med tidsstempel og SHA-256-kontroll"
  - "Fungerer helt manuelt i nettleseren uten ReAI-konto, eller henter ansatte, lønn, timer og prosjektkostnader fra ReAI"
  - "Genererer komplett revisor-PDF og CSV-arbeidsark lokalt i nettleseren"
---

## Lag dokumentasjonen revisor trenger for SkatteFUNN

Alle bedrifter som krever skattefradrag gjennom [SkatteFUNN](https://www.forskningsradet.no/skattefunn/) må føre eget prosjektregnskap og få kostnadene attestert av statsautorisert revisor før fradraget kreves i skattemeldingen (skatteloven § 16-40 og FSFIN § 16-40).

Verktøyet samler alt revisor kontrollerer i én strukturert PDF-rapport:

- **Prosjekt- og selskapsopplysninger:** Organisasjonsnummer, prosjektnummer fra Forskningsrådet, godkjent prosjektperiode, prosjektleder, arbeidspakker (delmål) og eventuell annen offentlig støtte.
- **Personalkostnader (lønn + timer):** Timesats beregnes automatisk som **1,2 promille** av avtalt og reell brutto årslønn omregnet til 100 % stilling, begrenset oppad til **700 kr/time** og maksimalt **1 850 timer** per ansatt per kalenderår. Satsen dekker også indirekte kostnader som arbeidsgiveravgift, pensjon og kontorkostnader.
- **Innkjøpt FoU og øvrige direkte kostnader:** Egen spesifikasjon for godkjente forskningsinstitusjoner, øvrige FoU-leverandører og direkte materialer/utstyr (eks. fradragsberettiget MVA). Enkeltposter over **50 000 kr** merkes automatisk for revisor.
- **Skattefradrag (19 %):** Summerer godkjent kostnadsgrunnlag opp mot årlig ramme på **25 millioner kroner** per foretak og viser beregnet skattefradrag (19 %).

## Kvartalsvis elektronisk signering i nettleseren

Skatteetaten og Forskningsrådet stiller absolutt krav om at timelister signeres løpende, og **minst hvert kvartal**, av både prosjektmedarbeider og prosjektleder med dato.

I appen signerer dere direkte i nettleseren med elektronisk avkrysningsboks for hvert kvartal (Q1–Q4). Hver signering registrerer navn, nøyaktig UTC-tidspunkt og et SHA-256-fingeravtrykk av timene og lønnen for kvartalet. Dersom tallene endres i ettertid, varsler appen automatisk at kvartalet må signeres på nytt.

## Manuell modus eller direkte import fra ReAI

- **Manuell modus (uten innlogging):** Fyll inn prosjektinformasjon, ansatte, årslønn og timer direkte i nettleseren, eller last inn eksempelprosjektet. Alle tall lagres bare lokalt i nettleseren din, og du kan lagre/laste inn JSON-sikkerhetskopier mellom kvartalene.
- **Import fra ReAI:** Koble til ReAI (kun lesetilgang) og velg regnskapsår og prosjekt. Appen henter selskapsinformasjon, ansatte og avtalt 100 % årslønn, daglige timelister og prosjektmerkede kostnader fra hovedboken (lønnskontoer i 5-serien utelates automatisk fra direkte kostnader siden egne timer beregnes med sjablongsats).

Selve revisorattestasjonen sendes inn av statsautorisert revisor i Altinn sammen med skattemeldingen.
