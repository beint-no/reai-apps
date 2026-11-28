---
title: "Integrasjon mellom INFO-Subscription og regnskap"
seoTitle: "INFO-Subscription til ReAI | Gratis integrasjon"
description: "Hent fakturaer og kreditnotaer fra INFO-Subscription via API og bokfør månedens salg som et balansert bilag i ReAI med MVA-koder. Gratis og åpen kildekode."
summary: "Bokfør fakturaer og kreditnotaer fra INFO-Subscription som ett bilag per måned i ReAI, fordelt på fakturadag og MVA-sats."
industry: operations
webAppUrl: /app/infosoft/
sourcePath: web/worker/apps/infosoft/
highlights:
  - "Leser fakturaer og kreditnotaer fra INFO-Subscription API"
  - "Fordeler salget på MVA-sats med riktige MVA-koder i ReAI"
  - "Lager ett bilag per måned som du kontrollerer før det bokføres"
---

## Dette kommer over i ReAI

Integrasjonen henter fakturaene og kreditnotaene som INFO-Subscription har utstedt i en måned, og lager ett balansert bilag til kontroll i ReAI. Hver fakturadag blir egne posteringer med riktig dato.

| Fra INFO-Subscription | I ReAI |
| --- | --- |
| Fakturert beløp | Debet 1570 (kundefordringer som følges opp i INFO-Subscription) |
| Salg med 25 % MVA | Kredit 3000 med MVA-kode 3 |
| Salg med 15 % og 12 % MVA | Kredit 3010 og 3020 med MVA-kode 31 og 33 |
| Salg uten MVA, for eksempel aviser | Kredit 3100 med MVA-kode 5 |
| Kreditnota | Motsatt postering samme dag som kreditnotaen |
| Øreavrunding | 7790 |

Abonnentreskontro, betalinger, purringer og tap blir værende i INFO-Subscription. Innbetalinger i banken fører du mot 1570 i ReAI.

Dokumenter i annen valuta eller med utenlandske MVA-satser stopper bokføringen og vises i en liste, slik at du kan rette dem først.

## Slik kommer du i gang

1. Be Infosoft support (support@infosoft.no) om API-nøkler for INFO-Subscription med lesetilgang til fakturaer og kreditnotaer. Du får klient-ID, klienthemmelighet og tenant-ID.
2. Har dere flere selgende organisasjoner i INFO-Subscription, be også om organisasjons-ID for selskapet som skal bokføres.
3. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
4. Fyll inn nøklene, velg måned og hent fakturaene.
5. Kontroller tallene mot fakturajournalen i INFO-Subscription og klikk **Create review voucher in ReAI**. Måneden kan bokføres når den er avsluttet.

Nøklene brukes bare til disse forespørslene og lagres aldri.
