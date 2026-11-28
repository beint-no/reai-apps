---
title: "Integrasjon mellom PayPal Point of Sale (Zettle) og regnskap"
seoTitle: "Integrasjon mellom PayPal Point of Sale (Zettle) og ReAI: avstemming av utbetalinger"
description: "Avstem utbetalinger fra PayPal Point of Sale, tidligere Zettle, mot uavstemte banktransaksjoner i ReAI og last ned en CSV-rapport. Gratis og åpen kildekode."
summary: Match utbetalinger fra PayPal Point of Sale (Zettle) mot uavstemte banktransaksjoner i ReAI, last ned CSV-rapport og bokfør hver utbetaling som bilag.
industry: payments
webAppUrl: /app/zettle/
sourcePath: web/worker/apps/zettle/
highlights:
  - "Henter utbetalinger fra Finance API med en API-nøkkel med tilgangen READ:FINANCE"
  - "Matcher utbetalinger mot banktransaksjoner i ReAI innenfor 8 dager"
  - "Bokfører hver utbetaling som bilag til kontroll, med sperre mot dobbel føring"
---

## Avstemming av utbetalinger mot bank

Zettle by PayPal heter nå PayPal Point of Sale. Kortbetalinger fra kassen samles på likviditetskontoen, kortgebyret trekkes fra og nettobeløpet utbetales til bankkontoen eller PayPal-kontoen din. Integrasjonen henter utbetalingene for én måned, regnet i norsk tid, og matcher dem mot uavstemte banktransaksjoner i ReAI på beløp, dato og referanse. Utbetalinger som feilet og ble ført tilbake til likviditetskontoen, tas ikke med.

## Bokfør hver utbetaling som bilag

Velger du bankkontoen i ReAI, kan du bokføre hver utbetaling som et eget bilag til kontroll. Hver utbetaling bygges av transaksjonene på likviditetskontoen siden forrige utbetaling: kortbetalinger, refusjoner, gebyrer og eventuelle tilbakeføringer. Utbetalinger til PayPal-kontoen kommer ikke inn i banken, så dem lar du stå uten kryss. Bilaget lages bare når tallene går opp mot utbetalt beløp, og et oppgjør som allerede er bokført, hoppes over.

| Linje | Konto i ReAI |
| --- | --- |
| Netto utbetaling | Bankkontoen du velger |
| Innbetalinger fra kunder og refusjoner | `1580`, eller mellomregningskontoen du velger |
| Gebyrer til PayPal | `7770`, eller kostnadskontoen du velger |
| Tilbakeføringer og andre justeringer | Mellomregningskontoen, eller en egen konto |

Betalingstjenester er fritatt for MVA, så gebyrene får MVA-kode `0`. Viser fakturaen fra PayPal omvendt avgiftsplikt, kan du velge kode `86`. Gebyrer som faktureres for seg, fører du fra fakturaen.

## Slik kommer du i gang

1. Logg inn på **my.zettle.com/apps/api-keys** og lag en API-nøkkel med tilgangen **READ:FINANCE**. Kopier nøkkelen og client ID som vises når nøkkelen er laget.
2. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
3. Fyll inn client ID, API-nøkkel og måned, og velg bankkontoen i ReAI.
4. Kontroller treffene og last ned CSV-rapporten.

Nøkkelen brukes bare til denne ene forespørselen og lagres aldri.
