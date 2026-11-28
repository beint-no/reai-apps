---
title: "Integrasjon mellom Walley og regnskap"
seoTitle: "Avstemming av Walley oppgjør mot bank i ReAI"
description: "Avstem utbetalinger fra Walley mot banktransaksjoner i ReAI og last ned en CSV for avstemmingen. Gratis og åpen kildekode."
summary: Hent Walley oppgjør via Reports API, match hver utbetaling mot banken i ReAI og bokfør oppgjøret som bilag.
industry: payments
webAppUrl: /app/walley/
sourcePath: web/worker/apps/walley/
highlights:
  - "Leser Walley oppgjør med en API-nøkkel fra Merchant Hub"
  - "Bokfører hvert oppgjør som bilag til kontroll, med sperre mot dobbel føring"
  - "Matcher utbetalinger mot uavstemte banktransaksjoner i ReAI innenfor 8 dager"
---

## Dette overføres til ReAI

Integrasjonen viser alle Walley oppgjør som ble utbetalt i valgt måned, med utbetalt beløp, gebyrer fra Walley (compensations), butikk og perioden oppgjøret gjelder. Hver utbetaling matches mot uavstemte transaksjoner på bankkontoen du velger i ReAI: samme beløp innenfor 8 dager, og oppgjørsreferansen når den står i bankteksten.

## Bokfør hvert oppgjør som bilag

Velger du bankkontoen i ReAI, kan du bokføre hvert oppgjør som et eget bilag til kontroll. Kjøp, returer, gebyrer, justeringer og saldo fra forrige oppgjør hentes fra oppgjøret i Walley. Bilaget lages bare når tallene går opp mot utbetalt beløp, og et oppgjør som allerede er bokført, hoppes over.

| Linje | Konto i ReAI |
| --- | --- |
| Netto utbetaling | Bankkontoen du velger |
| Innbetalinger fra kunder og refusjoner | `1580`, eller mellomregningskontoen du velger |
| Gebyrer til Walley | `7770`, eller kostnadskontoen du velger |
| Tilbakeføringer og andre justeringer | Mellomregningskontoen, eller en egen konto |

Betalingstjenester er fritatt for MVA, så gebyrene får MVA-kode `0`. Viser fakturaen fra Walley omvendt avgiftsplikt, kan du velge kode `86`. Gebyrer som faktureres for seg, fører du fra fakturaen.

## Oppsett

1. Logg inn i Walley Merchant Hub, klikk på navnet ditt øverst til høyre og velg **Manage Organization**.
2. Velg **Create new** og deretter **Api key**, fyll ut skjemaet og velg **Create**.
3. Kopier client ID og secret. Secret vises bare én gang.
4. Klikk **Åpne integrasjon**, koble til ReAI, velg bankkonto og måned, og lim inn client ID og secret.

Nøklene brukes bare til denne forespørselen og lagres aldri.
