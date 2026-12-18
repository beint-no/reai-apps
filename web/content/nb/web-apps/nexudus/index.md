---
title: "Integrasjon mellom Nexudus og regnskap"
seoTitle: "Nexudus fakturaer til ReAI | Gratis integrasjon"
description: "Hent fakturaer og kreditnotaer fra Nexudus via API og importer dem i ReAI med fakturanummer, linjer og MVA, bokført på kunden. Gratis og åpen kildekode."
summary: "Importer fakturaer og kreditnotaer fra kontorfellesskapet i Nexudus i ReAI med originalt nummer."
industry: real-estate
webAppUrl: /app/nexudus/
sourcePath: web/worker/apps/nexudus/
highlights:
  - "Leser utstedte fakturaer fra Nexudus REST API med en administratorbruker"
  - "Beholder fakturanummer, linjer, MVA og inntektskonto fra Nexudus"
  - "Bokfører fakturaen på kunden i ReAI, med sperre mot dobbel import"
---

## Dette kommer over i ReAI

Integrasjonen henter utstedte fakturaer og kreditnotaer som er opprettet i perioden du velger, for alle lokasjoner eller én lokasjon. Hver faktura importeres i ReAI med samme nummer og bokføres på kunden.

| Fra Nexudus | I ReAI |
| --- | --- |
| Faktura | Importert faktura med nummeret og forfallsdatoen fra Nexudus |
| Kreditnota | Importert kreditnota med negative beløp |
| Fakturalinje | Linje med beløp og MVA fra Nexudus og MVA-kode for satsen |
| Finanskonto på linjen | Samme konto i ReAI hvis den finnes, ellers `3000`, `3010`, `3020` eller `3100` etter sats |
| Kunde | Eksisterende kunde funnet på organisasjonsnummer, e-post eller navn, ellers ny kunde |

Linjer uten MVA får koden du velger, for eksempel unntatt for utleie av kontorplass. Utkast og annullerte fakturaer blir stående i Nexudus. Betalinger avstemmes mot banken i ReAI.

## Slik kommer du i gang

1. Bruk en administrator i Nexudus med tilgang til fakturaer. Har brukeren tofaktorpålogging, trenger du koden fra autentiseringsappen.
2. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
3. Fyll inn e-post, passord, eventuell kode og periode. La lokasjon stå tom for å ta med alle lokasjoner.
4. Velg MVA-kode for linjer med 0 % og hent fakturaene.
5. Kontroller listen og klikk **Import** for hver faktura.

Passordet brukes bare til å hente et tilgangstoken og lagres aldri.
