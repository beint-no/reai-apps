---
title: "Integrasjon mellom Nexi Checkout og regnskap"
seoTitle: "Nexi Checkout (tidligere Nets Easy) og ReAI: avstem utbetalinger"
description: "Hent utbetalingene fra Nexi Checkout for en måned og avstem dem mot banktransaksjonene i ReAI. Gratis og åpen kildekode."
summary: Avstem utbetalinger fra Nexi Checkout, tidligere Nets Easy, mot banken i ReAI, last ned avstemmingen som CSV og bokfør hver utbetaling som bilag.
industry: payments
webAppUrl: /app/nets/
sourcePath: web/worker/apps/nets/
highlights:
  - "Leser utbetalinger fra Nexi Checkout Reporting API med den hemmelige nøkkelen"
  - "Bokfører hver utbetaling som bilag til kontroll, med sperre mot dobbel føring"
  - "Matcher utbetalingene mot ventende banktransaksjoner i ReAI"
---

## Dette gjør integrasjonen

Integrasjonen henter utbetalingene for valgt måned fra Nexi Checkout Reporting API. Hver utbetaling vises med dato, referanse, utbetalt beløp og gebyrene Nexi har trukket. Har du valgt en bankkonto i ReAI, matches utbetalingene mot ventende banktransaksjoner på referanse eller beløp. Du kan laste ned avstemmingen som CSV til månedsavslutningen.

| Postering | Vanlig konto |
| --- | --- |
| Mellomregning for kortsalg på nett | `1580` |
| Gebyrer fra Nexi | `7770` |
| Utbetaling til bank | `1920` |

## Bokfør hver utbetaling som bilag

Velger du bankkontoen i ReAI, kan du bokføre hver utbetaling som et eget bilag til kontroll. Belastet beløp, refusjoner og gebyrer hentes fra utbetalingen. En utbetaling med tilbakeføringer eller justeringer går ikke opp og må føres for hånd. Bilaget lages bare når tallene går opp mot utbetalt beløp, og et oppgjør som allerede er bokført, hoppes over.

| Linje | Konto i ReAI |
| --- | --- |
| Netto utbetaling | Bankkontoen du velger |
| Innbetalinger fra kunder og refusjoner | `1580`, eller mellomregningskontoen du velger |
| Gebyrer til Nexi | `7770`, eller kostnadskontoen du velger |
| Tilbakeføringer og andre justeringer | Mellomregningskontoen, eller en egen konto |

Nexi oppgir at gebyrene ikke har MVA, så de får MVA-kode `0`. Gebyrer som faktureres for seg, fører du fra fakturaen.

## Slik kommer du i gang

1. Logg inn i Nexi Checkout portalen, åpne **Company → Integration** og kopier den hemmelige nøkkelen for live (den starter med `live-secret-key-`).
2. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
3. Lim inn nøkkelen, velg måned og eventuelt bankkonto. Merchant number trengs bare for partnernøkler.
4. Kontroller matchene og last ned CSV ved behov.

Nøkkelen brukes bare til denne ene forespørselen og lagres aldri.
