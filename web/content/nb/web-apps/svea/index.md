---
title: "Integrasjon mellom Svea Checkout og regnskap"
seoTitle: "Avstemming av Svea Checkout utbetalinger i ReAI"
description: "Avstem daglige utbetalinger fra Svea Checkout mot banktransaksjoner i ReAI og last ned en CSV for avstemmingen. Gratis og åpen kildekode."
summary: Hent avstemmingsrapporter fra Svea for hver dag i måneden, match hver utbetaling mot banken i ReAI og bokfør den som bilag.
industry: payments
webAppUrl: /app/svea/
sourcePath: web/worker/apps/svea/
highlights:
  - "Leser avstemmingsrapporten fra Svea Payment Admin API for hver utbetalingsdato"
  - "Bokfører hver utbetaling som bilag til kontroll, med sperre mot dobbel føring"
  - "Matcher utbetalinger mot uavstemte banktransaksjoner i ReAI innenfor 8 dager"
---

## Dette overføres til ReAI

Svea lager én avstemmingsrapport per utbetalingsdato. Integrasjonen leser rapportene for alle passerte dager i valgt måned og viser beløpet Svea betalte til bankkontoen din (inkludert tilbakeholdt beløp og inngående gjeld), gebyrer fra Svea inkludert mva og antall transaksjoner i utbetalingen. Hver utbetaling matches mot uavstemte transaksjoner på bankkontoen du velger i ReAI: samme beløp innenfor 8 dager.

## Bokfør hver utbetaling som bilag

Velger du bankkontoen i ReAI, kan du bokføre hver utbetaling som et eget bilag til kontroll. Ordrebeløp og krediteringer hentes fra radene i rapporten, og gebyrene med MVA fra sammendraget. Bilaget lages bare når tallene går opp mot utbetalt beløp, og et oppgjør som allerede er bokført, hoppes over.

| Linje | Konto i ReAI |
| --- | --- |
| Netto utbetaling | Bankkontoen du velger |
| Innbetalinger fra kunder og refusjoner | `1580`, eller mellomregningskontoen du velger |
| Gebyrer til Svea | `7770`, eller kostnadskontoen du velger |
| Tilbakeføringer og andre justeringer | Mellomregningskontoen, eller en egen konto |

Gebyrene får MVA-kode `0`. Oppgir rapporten MVA på gebyrene, kan du velge inngående MVA i stedet. Gebyrer som faktureres for seg, fører du fra fakturaen.

## Oppsett

1. Finn merchant ID og secret key som Svea ga deg for avtalen om Svea Checkout. Spør Svea hvis du ikke har dem.
2. Be Svea aktivere avstemmingsrapporter for butikken din hvis de ikke er aktive. Rapporten finnes når Svea er betalingsformidler for deg.
3. Klikk **Åpne integrasjon**, koble til ReAI, velg bankkonto og måned, og skriv inn merchant ID og secret key.

Secret key brukes bare til å signere forespørslene og lagres aldri.
