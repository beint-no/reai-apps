---
title: "Integrasjon mellom Flow Retail og regnskap"
seoTitle: "Integrasjon mellom Flow Retail og ReAI: daglige posteringer per butikk"
description: "Bokfør regnskapsrapporten fra Flow Retail som ett bilag per butikk og dag i ReAI, med kontoene og MVA-kodene fra Flow Retail og rapporten som vedlegg. Gratis og åpen kildekode."
summary: "Hent regnskapsrapporten fra Flow Retail for én eller flere butikker og en periode, og lag ett balansert bilag til kontroll per butikk og dag i ReAI."
industry: payments
webAppUrl: /app/flow-retail/
sourcePath: web/worker/apps/flow-retail/
highlights:
  - "Leser den daglige regnskapsrapporten fra Flow Retail API v2 for flere butikker og opptil 31 dager om gangen"
  - "Beholder kontoene og MVA-kodene fra Flow Retail og kontrollerer satsene mot MVA-listen i Flow Retail"
  - "Lager ett bilag til kontroll per butikk og dag med rapporten som PDF, og hopper over dager som allerede er ført"
---

## Dette kommer over i ReAI

Flow Retail samler hver dags salg i debet- og kreditposteringer med konto og MVA-kode. Integrasjonen henter rapporten for hver butikk og dag du velger, og viser status for hver dag før du fører.

| Linje | Konto i ReAI |
| --- | --- |
| Kontant, terminal, Vipps og andre betalinger | Kontoene du har satt opp i Flow Retail |
| Salg | Inntektskontoene du har satt opp i Flow Retail |
| Øreavrunding, kontantuttak og innskudd i bank | Kontoene Flow Retail oppgir |

Salget føres inklusive MVA med MVA-koden fra Flow Retail, og ReAI deler beløpet i grunnlag og utgående MVA. Fører Flow Retail MVA på en egen `27xx`-linje, legges den til salget med samme kode etter en kontroll av satsen. Et bilag kan bare opprettes når debet og kredit er like.

Hver butikk får sitt eget bilag. Finnes det en avdeling i ReAI med samme navn som butikken, føres bilaget på den avdelingen. Regnskapsrapporten fra Flow Retail legges ved bilaget som PDF.

## Slik kommer du i gang

1. API-tilgang følger med fra Flow Pro. Lag en integrasjonsbruker i Flow Retail Admin, gi den tilgang til rapporter og lag et integrasjonstoken.
2. Finn tenant-id (klient) i Flow Retail Admin. Har du flere organisasjoner, trenger du også id til organisasjonen som hører til dette selskapet.
3. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
4. Fyll inn token, tenant-id og periode. La butikkfeltet stå tomt for å ta med alle aktive butikker, eller skriv navn eller id.
5. Kontroller dagene i forhåndsvisningen, kryss av for bekreftelse og opprett bilagene. Inntil 8 bilag lages per klikk, og knappen for neste omgang fører resten.

Bruker Flow Retail en konto som ikke finnes i ReAI, eller en kundefordring som krever kunde i ReAI, kan du legge inn en kobling som `1500=1570`. Dager som allerede er ført, hoppes over. Dagen i dag kan forhåndsvises, men føres først når den er over.

Tokenet sendes bare med forespørslene du starter, og lagres aldri.
