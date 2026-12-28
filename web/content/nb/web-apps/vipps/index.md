---
title: Integrasjon mellom Vipps og regnskap
seoTitle: "Integrasjon mellom Vipps og ReAI: avstemming av utbetalinger"
description: Avstem Vipps-utbetalinger mot bank i ReAI helt gratis via ReAIs offisielle regnskapspartner-integrasjon. Virker for både Vippsnummer og ePayment.
summary: Match utbetalinger fra Vipps mot banktransaksjoner i ReAI, last ned avstemmingsrapport i CSV og bokfør hver utbetaling som bilag – helt uten API-nøkler.
industry: payments
webAppUrl: /app/vipps/
sourcePath: web/worker/apps/vipps/
highlights:
  - "Offisiell regnskapspartner hos Vipps MobilePay – ingen API-nøkler å kopiere"
  - "Virker for både ePayment/Recurring og salgssteder med Vipps-nummer"
  - "Matcher utbetalinger mot uavstemte banktransaksjoner i ReAI (±8 dager) og bokfører bilag til kontroll"
---

## Hvordan Vipps fungerer i regnskapet

Vipps MobilePay utbetaler ofte nettobeløpet etter gebyrer, eller samler flere dagers salg i én utbetaling. Integrasjonen henter de planlagte utbetalingene for én måned fra Report API via ReAIs tilgang som regnskapspartner og matcher dem mot uavstemte banktransaksjoner i ReAI på beløp, dato og referanse.

| Postering | Typisk konto | Hva som kontrolleres |
| --- | --- | --- |
| Salgsinntekt | `3000` eller `3100` | Bokføres fra nettbutikk, kasse eller faktura |
| Mellomregning Vipps | `1580` | Tidsforskjell mellom salg og utbetaling |
| Vipps-gebyrer | `7770` (MVA-kode `0`) | Finansiell tjeneste uten MVA |
| Innbetaling bank | `1920` | Avstemmes mot utbetalingen fra Vipps |

## Bokfør hver utbetaling som bilag

Velger du bankkontoen i ReAI, kan du bokføre hver utbetaling som et eget bilag til kontroll. En utbetaling dekker en eller flere hele bokføringsdager. Bilaget tar med innbetalinger, refusjoner og gebyrer fra disse dagene, og saldoen som eventuelt blir stående hos Vipps. Bilaget lages bare når tallene går opp mot utbetalt beløp, og et oppgjør som allerede er bokført, hoppes over.

| Linje | Konto i ReAI |
| --- | --- |
| Netto utbetaling | Bankkontoen du velger |
| Innbetalinger fra kunder og refusjoner | `1580`, eller mellomregningskontoen du velger |
| Gebyrer til Vipps | `7770`, eller kostnadskontoen du velger |
| Tilbakeføringer og andre justeringer | Mellomregningskontoen, eller en egen konto |

Gebyrene fra Vipps er en finansiell tjeneste uten MVA og får MVA-kode `0`. Gebyrer som faktureres for seg, fører du fra fakturaen.

## Slik kommer du i gang

1. Logg inn på **portal.vippsmobilepay.com**, klikk **Rapporter** i sidemenyen og velg fanen **Regnskapspartnere**. Klikk **Rediger partnertilgang** og gi **ReAI** tilgang til salgsstedene du vil avstemme.
2. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap. Godkjente Vipps-salgssteder og tilhørende bankkonto lastes inn automatisk.
3. Velg måned, klikk **Review Vipps payouts**, kontroller treffene og last ned CSV-rapporten eller bokfør bilag til kontroll.

Du trenger ikke kopiere eller dele API-nøkler. Integrasjonen støtter både ePayment/Recurring og salgssteder med Vipps-nummer, og et salgssted kan ha flere regnskapspartnere samtidig. ReAI viser bare Vipps-oppgjør som tilhører det tilkoblede selskapets organisasjonsnummer.
