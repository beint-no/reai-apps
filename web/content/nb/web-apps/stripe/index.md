---
title: Integrasjon mellom Stripe og regnskap
seoTitle: "Integrasjon mellom Stripe og ReAI: fakturaer og abonnementer"
description: Importer betalte Stripe-fakturaer og flytt faste abonnementer til ReAI gratis. Guide til trygg regnskapsføring og overgang fra Stripe.
summary: Importer betalte Stripe-fakturaer til ReAI, klargjør aktive abonnementer og bokfør hver utbetaling fra Stripe som bilag med salg, refusjoner og gebyrer.
industry: payments
webAppUrl: /app/stripe/
sourcePath: web/worker/apps/stripe/
highlights:
  - "Bruker begrenset lesenøkkel fra Stripe (rk_live_ eller rk_test_) uten skrivetilgang"
  - "Idempotent import av historiske fakturaer (accounting=none) så ingenting dobbeltføres"
  - "Klargjør måneds- og årsabonnementer i ReAI med autofakturering skrudd av"
  - "Bokfører hver utbetaling som bilag til kontroll, med sperre mot dobbel føring"
---

## Dette kommer over i ReAI

Integrasjonen er laget for deg som flytter fakturering fra Stripe til ReAI.

* **Betalte fakturaer** uten MVA importeres som historiske fakturaer med `accounting=none`, koblet til kunden med samme e-post i ReAI. Inntekt og MVA bokføres ikke på nytt, og samme faktura kan ikke importeres to ganger.
* **Aktive abonnementer** med én fast måneds- eller årspris klargjøres i ReAI fra neste periode i Stripe, med automatisk fakturering skrudd av. Du kontrollerer kunde, pris og MVA før du skrur på fakturering i ReAI og stopper den i Stripe.

Fakturaer og abonnementer med rabatt, MVA, flere linjer eller annen valuta enn selskapet vises med årsak og må håndteres manuelt.

## Bokfør utbetalinger fra Stripe

Integrasjonen henter utbetalingene som kom inn på banken i valgt måned, matcher dem mot uavstemte banktransaksjoner i ReAI og bokfører hver utbetaling som et eget bilag til kontroll. Bilaget bygges av transaksjonene Stripe oppgir for utbetalingen: betalinger, refusjoner, tvister og gebyrer. Bare automatiske utbetalinger kan bokføres, fordi Stripe ikke kan liste transaksjonene i manuelle utbetalinger eller lynutbetalinger.

| Linje | Konto i ReAI |
| --- | --- |
| Netto utbetaling | Bankkontoen du velger |
| Betalinger fra kunder og refusjoner | `1580`, eller mellomregningskontoen du velger |
| Gebyrer til Stripe | `7770`, eller kostnadskontoen du velger |
| Tvister og andre justeringer | Mellomregningskontoen, eller en egen konto |

Gebyrene får MVA-kode `0` som standard. Stripe legger norsk MVA på gebyrene til kontoer som ikke har oppgitt organisasjonsnummer, og da kan du velge inngående MVA. Viser fakturaen fra Stripe omvendt avgiftsplikt, kan du velge kode `86`. Et oppgjør som allerede er bokført, hoppes over.

## Slik kommer du i gang

1. Gå til **Developers → API keys** i Stripe Dashboard og klikk **Create restricted key**. Gi lesetilgang til Customers, Invoices og Subscriptions, og kopier nøkkelen som starter med `rk_live_`.
2. Opprett et produkt uten MVA i ReAI som fakturalinjene kan knyttes til.
3. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
4. Lim inn nøkkelen, velg produktet og eventuelt en startdato for fakturaene, og kontroller listen. Importer fakturaer og klargjør abonnementer én og én.

For utbetalinger lager du en begrenset nøkkel med lesetilgang til Balance og Payouts, velger måned og bankkonto i ReAI og krysser av for utbetalingene du vil bokføre.

Nøkkelen brukes bare til disse forespørslene og lagres aldri.
