---
title: "Integrasjon mellom GPS Insight Field Service (ServiceBridge) og regnskap"
seoTitle: "GPS Insight Field Service fakturaer til ReAI | Gratis integrasjon"
description: "Hent fakturaer fra GPS Insight Field Service Management, tidligere ServiceBridge, via API og importer dem i ReAI med nummer, forfall og MVA. Gratis og åpen kildekode."
summary: "Importer fakturaer fra GPS Insight Field Service (ServiceBridge) i ReAI, bokført på kunden."
industry: operations
webAppUrl: /app/servicebridge/
sourcePath: web/worker/apps/servicebridge/
highlights:
  - "Leser fakturaer fra Public API v4.5 med brukernavn og passord"
  - "Beholder fakturanummer, forfallsdato og MVA fra fagsystemet"
  - "Bokfører fakturaen på kunden i ReAI, med sperre mot dobbel import"
---

## Dette kommer over i ReAI

Integrasjonen henter fakturaer med fakturadato i perioden du velger. Hver faktura importeres i ReAI med samme nummer og bokføres på kunden.

| Fra GPS Insight Field Service | I ReAI |
| --- | --- |
| Faktura | Importert faktura med nummeret og forfallsdatoen fra fagsystemet |
| Beløp uten MVA og MVA | Én linje med beløpet og MVA-kode for satsen (25 %, 15 %, 12 % eller 0 %) |
| Jobbnummer | Tekst på fakturalinjen |
| Kunde | Eksisterende kunde funnet på e-post eller navn, ellers ny kunde |

API-et gir bare totaler per faktura. En faktura med flere MVA-satser blir derfor stående, og du fører den manuelt. Betalinger avstemmes mot banken i ReAI.

## Slik kommer du i gang

1. Bruk en bruker i GPS Insight Field Service som har tilgang til fakturaer. Får du melding om at Public API ikke er slått på, ber du GPS Insight support om å åpne det for kontoen.
2. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
3. Fyll inn bruker-ID, passord og periode. Skriv inn salgskonto hvis du ikke vil bruke standardkontoen for satsen.
4. Hent fakturaene, kontroller listen og klikk **Import** for hver faktura.

Passordet brukes bare til å hente en øktnøkkel og lagres aldri.
