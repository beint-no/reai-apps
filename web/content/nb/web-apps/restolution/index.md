---
title: "Restolution kassesystem og regnskap"
seoTitle: "Restolution dagsoppgjør til ReAI | Gratis integrasjon med åpen kildekode"
description: "Hent bokføringsradene for en dag fra Restolution JSON API og lag et balansert bilag til kontroll i ReAI, med kontoene fra Restolution og utgående mva-koder."
summary: "Gjør dagens bokføringsrader fra Restolution om til ett balansert bilag til kontroll i ReAI."
industry: payments
webAppUrl: /app/restolution/
sourcePath: web/worker/apps/restolution/
highlights:
  - "Henter bokføringsradene fra Restolution JSON API med API-nøkkel og hemmelighet"
  - "Bruker kontoene du har satt opp i Restolution og mva-kodene i ReAI"
  - "Lager et bilag du godkjenner i ReAI; nøklene lagres aldri"
---

## Dette overføres til ReAI

For salgsdatoen du velger, henter appen bokføringsradene fra Restolution (`getBookkeepingRows`) og samler dem i ett bilag til kontroll i ReAI:

| Fra Restolution | I ReAI | Mva-kode |
| --- | --- | --- |
| Betalinger (kort, kontant, Vipps og lignende) | Debet på kontoen fra Restolution | 0 |
| Salg 25 % mva, inkl. mva | Kredit på kontoen fra Restolution | 3 |
| Salg 15 % mva, inkl. mva | Kredit på kontoen fra Restolution | 31 |
| Salg 12 % mva, inkl. mva | Kredit på kontoen fra Restolution | 33 |
| Salg uten mva i kontoklasse 3 | Kredit på kontoen fra Restolution | 5 |
| Innbetalinger, for eksempel gavekort | Kredit på kontoen fra Restolution | 0 |

ReAI deler hver salgslinje i inntekt og utgående mva ut fra mva-koden, slik at omsetningen kommer med i mva-meldingen. Koststed vises i teksten på hver linje. Bilaget merkes for kontroll og lages bare når betalinger og salg går i null. Samme dag og koststed kan ikke bokføres to ganger.

## Slik kommer du i gang

1. Sett opp bokføringskontoene i Restolution, slik at varegrupper og betalingsmåter har kontoer som finnes i ReAI.
2. Be Restolution support (support@restolution.no) om en nøkkel til JSON API for kundene dine. Du får en API-nøkkel og en hemmelighet.
3. Avstem dagen i Restolution.
4. Åpne appen, klikk **Connect to ReAI** og velg selskap.
5. Fyll inn nøkkelen, hemmeligheten og salgsdatoen, og eventuelt koststedene. Klikk **Fetch from Restolution API**, kontroller forhåndsvisningen og lag bilaget.

Bare norske mva-satser støttes. Lagerendringer bokføres ikke. Kontroller bilaget mot dagsrapportene i Restolution.
