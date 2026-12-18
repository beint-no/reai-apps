---
title: Integrasjon mellom Klarna og regnskap
seoTitle: "Integrasjon mellom Klarna og ReAI: avstemming av utbetalinger"
description: Sammenlign utbetalinger fra Klarna med banktransaksjoner i ReAI og last ned en avstemmingsrapport. Gratis og åpen kildekode.
summary: Sammenlign utbetalinger fra Klarna Settlements API med banktransaksjoner i ReAI, eksporter avstemmingsrapport og bokfør hvert oppgjør som bilag.
industry: payments
webAppUrl: /app/klarna/
sourcePath: web/worker/apps/klarna/
highlights:
  - "Henter utbetalinger fra Klarna Settlements API med salg, gebyrer og returer"
  - "Finner banktransaksjoner i ReAI på utbetalingsreferanse og beløp"
  - "Bokfører hvert oppgjør som bilag til kontroll, med sperre mot dobbel føring"
---

## Slik bokfører du Klarna-oppgjør

Klarna samler kjøp, returer og gebyrer i periodiske oppgjør. Beløpet som kommer inn på bankkontoen er netto etter gebyrer og returer, og har Klarnas utbetalingsreferanse (`payment_reference`). Før salget mot en mellomregningskonto, typisk `1580`, slik at saldoen går i null når netto utbetaling og gebyr (`7770`, MVA-kode `0`) er bokført.

## Bokfør hvert oppgjør som bilag

Velger du bankkontoen i ReAI, kan du bokføre hvert oppgjør som et eget bilag til kontroll. Salg, returer, tvister, gebyrer og tilbakeholdte beløp hentes fra totalene i oppgjøret fra Klarna. Bilaget lages bare når tallene går opp mot utbetalt beløp, og et oppgjør som allerede er bokført, hoppes over.

| Linje | Konto i ReAI |
| --- | --- |
| Netto utbetaling | Bankkontoen du velger |
| Innbetalinger fra kunder og refusjoner | `1580`, eller mellomregningskontoen du velger |
| Gebyrer til Klarna | `7770`, eller kostnadskontoen du velger |
| Tilbakeføringer og andre justeringer | Mellomregningskontoen, eller en egen konto |

Betalingstjenester er fritatt for MVA, så gebyrene får MVA-kode `0`. Viser fakturaen fra Klarna omvendt avgiftsplikt, kan du velge kode `86`. Oppgir Klarna MVA på gebyrene, kan du også velge inngående MVA. Gebyrer som faktureres for seg, fører du fra fakturaen.

## Slik kommer du i gang

1. Hent en API-nøkkel (`klarna_live_api_…`) i Klarna Partner Portal, eller be Klarnas kundestøtte for forhandlere om en.
2. Klikk **Åpne integrasjon**, koble til ReAI og velg bankkonto og måned.
3. Kontroller treffene mellom utbetalingene fra Klarna og banklinjene i ReAI, og last ned CSV-rapporten som dokumentasjon.

Integrasjonen bruker Klarnas europeiske API (`api.klarna.com`). Nøkkelen brukes bare til denne ene forespørselen og lagres aldri.
