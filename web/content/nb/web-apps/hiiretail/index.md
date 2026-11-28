---
title: "Integrasjon mellom Hii Retail og regnskap"
seoTitle: "Hii Retail fra Extenda Retail til ReAI | Gratis integrasjon"
description: "Hent dagens hovedbokstall for en butikk fra Hii Retail General Ledger API og lag ett balansert bilag til kontroll i ReAI med utgående MVA-koder. Gratis og åpen kildekode."
summary: "Gjør hovedboksjournalen for en butikkdag i Hii Retail om til ett balansert bilag til kontroll i ReAI."
industry: payments
webAppUrl: /app/hiiretail/
sourcePath: web/worker/apps/hiiretail/
highlights:
  - "Leser dagstallene per konto fra General Ledger API i Hii Retail"
  - "Fører salget inklusive MVA med MVA-kodene i ReAI"
  - "Lager et bilag til kontroll med sperre mot dobbel føring"
---

## Dette kommer over i ReAI

Hii Retail summerer hver butikkdag per konto etter regnskapsreglene dere har satt opp. Integrasjonen henter tallene for én butikk og én avsluttet dag og viser ett balansert bilag. Ingenting bokføres før du har kontrollert forslaget og opprettet bilaget.

| Fra Hii Retail | I ReAI |
| --- | --- |
| Betalinger per betalingsmåte | Kontoen du velger, uten MVA |
| Salg og returer per salgskonto | Salgskontoen, inklusive MVA, med utgående MVA-kode for satsen |
| MVA-konto | Lagt til salget med samme sats, slik at ReAI fører MVA |
| Øreavrunding, gavekort, innskudd og uttak fra kassen | Kontoen du velger, uten MVA |

Salg og returer holdes hver for seg, slik som i Hii Retail. Firesifrede kontonummer fra Hii Retail foreslås som konto i ReAI, og du velger MVA-sats for hver MVA-konto.

Integrasjonen gjelder butikker på skyplattformen Hii Retail. Eldre installasjoner av Extenda Retail Suite og tidligere Visma Retail har ikke dette API-et. ExtendaGO har en egen integrasjon.

## Slik kommer du i gang

1. Logg inn i OCMS for leietakeren deres på `https://<leietaker>.hiiretail.com/ocms` med administratorbrukeren fra Extenda.
2. Lag en registreringsmal under **Templates** med en rolle som har tilgangene `gle.general-ledger.aggregations` og `gle.general-ledger.transactions`, eller be Extenda om å sette den opp.
3. Registrer en OAuth-klient fra malen og godkjenn den i OCMS hvis den står som ventende. Ta vare på klient-ID og klienthemmelighet.
4. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
5. Fyll inn klient-ID, klienthemmelighet, butikkens ID og dagen, og hent tallene.
6. Kontroller kontoene og MVA-satsene, kryss av for bekreftelse og opprett bilaget.

Klient-ID og hemmelighet brukes bare til denne hentingen og lagres aldri. Endringer som kommer inn i Hii Retail etter at dagen er bokført, fører du som en korrigering i ReAI.
