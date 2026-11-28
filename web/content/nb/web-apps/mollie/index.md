---
title: "Integrasjon mellom Mollie og regnskap"
seoTitle: "Avstemming av Mollie oppgjør mot bank i ReAI"
description: "Avstem utbetalinger fra Mollie mot banktransaksjoner i ReAI og last ned en CSV for avstemmingen. Gratis og åpen kildekode."
summary: Hent Mollie oppgjør via Settlements API, match hver utbetaling mot banken i ReAI og bokfør oppgjøret som bilag.
industry: payments
webAppUrl: /app/mollie/
sourcePath: web/worker/apps/mollie/
highlights:
  - "Leser Mollie oppgjør med en avansert tilgangsnøkkel"
  - "Bokfører hvert oppgjør som bilag til kontroll, med sperre mot dobbel føring"
  - "Matcher utbetalinger mot uavstemte banktransaksjoner i ReAI innenfor 8 dager"
---

## Dette overføres til ReAI

Integrasjonen viser alle Mollie oppgjør som ble utbetalt i valgt måned i selskapets valuta, med utbetalt beløp, betalingsvolum og kostnadene Mollie har trukket. Hver utbetaling matches mot uavstemte transaksjoner på bankkontoen du velger i ReAI: samme beløp innenfor 8 dager, og oppgjørsreferansen når den står i bankteksten.

## Bokfør hvert oppgjør som bilag

Velger du bankkontoen i ReAI, kan du bokføre hvert oppgjør som et eget bilag til kontroll. Betalinger, refusjoner og kostnader hentes fra oppgjørsperiodene. Mollie trekker kostnadene fra utbetalingen og sender en faktura som kvittering, så den fakturaen skal ikke bokføres på nytt. Salget selv kommer fra nettbutikken. Bilaget lages bare når tallene går opp mot utbetalt beløp, og et oppgjør som allerede er bokført, hoppes over.

| Linje | Konto i ReAI |
| --- | --- |
| Netto utbetaling | Bankkontoen du velger |
| Innbetalinger fra kunder og refusjoner | `1580`, eller mellomregningskontoen du velger |
| Gebyrer til Mollie | `7770`, eller kostnadskontoen du velger |
| Tilbakeføringer og andre justeringer | Mellomregningskontoen, eller en egen konto |

Betalingstjenester er fritatt for MVA, så gebyrene får MVA-kode `0`. Viser fakturaen fra Mollie omvendt avgiftsplikt, kan du velge kode `86`. Oppgir Mollie MVA på gebyrene, kan du også velge inngående MVA. Gebyrer som faktureres for seg, fører du fra fakturaen.

## Oppsett

1. Logg inn i Mollie som administrator og gå til **Developers → API keys**.
2. Lag en avansert tilgangsnøkkel (advanced access token) med tilgangen **settlements.read**, og kopier den. Nøkkelen vises bare én gang.
3. Klikk **Åpne integrasjon**, koble til ReAI, velg bankkonto og måned, og lim inn nøkkelen.

Nøkkelen brukes bare til denne forespørselen og lagres aldri.
