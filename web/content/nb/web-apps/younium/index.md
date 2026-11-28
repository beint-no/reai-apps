---
title: "Integrasjon mellom Younium og regnskap"
seoTitle: "Younium fakturaer til ReAI | Gratis integrasjon"
description: "Hent bokførte fakturaer og kreditnotaer fra Younium via API og importer dem i ReAI med fakturanummer, linjer, MVA, KID og PDF. Gratis og åpen kildekode."
summary: "Importer fakturaer og kreditnotaer fra Younium i ReAI med originalt nummer og PDF."
industry: operations
webAppUrl: /app/younium/
sourcePath: web/worker/apps/younium/
highlights:
  - "Leser bokførte fakturaer fra Younium API 2.1 med et personlig token"
  - "Beholder fakturanummer, linjer, MVA, KID og PDF fra Younium"
  - "Bokfører fakturaen på kunden i ReAI, med sperre mot dobbel import"
---

## Dette kommer over i ReAI

Integrasjonen henter fakturaer og kreditnotaer med status bokført eller betalt i perioden du velger. Hver faktura importeres i ReAI med samme nummer og bokføres på kunden.

| Fra Younium | I ReAI |
| --- | --- |
| Faktura | Importert faktura med nummeret, forfallsdatoen og KID fra Younium |
| Kreditnota | Importert kreditnota med negative beløp |
| Fakturalinje | Linje med beløp og MVA fra Younium og utgående MVA-kode for satsen |
| Inntektskonto på linjen | Samme konto i ReAI hvis den finnes, ellers `3000`, `3010`, `3020` eller `3100` etter sats |
| Kunde | Eksisterende kunde funnet på organisasjonsnummer, e-post eller navn, ellers ny kunde |
| PDF | Vedlegg på fakturaen |

Utkast, kansellerte fakturaer og a konto-fakturaer blir stående i Younium. Betalinger avstemmes mot banken i ReAI.

## Slik kommer du i gang

1. Klikk på navnet ditt øverst til høyre i Younium og velg **Privacy & Security → Personal Tokens → Generate Token**. Kopier **Client ID** og **Secret Key**.
2. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
3. Fyll inn client ID, secret key, region og periode. Har du flere juridiske enheter i Younium, skriver du inn navnet eller ID-en til enheten.
4. Velg MVA-kode for linjer med 0 % og hent fakturaene.
5. Kontroller listen og klikk **Import** for hver faktura.

Nøkkelen brukes bare til disse forespørslene og lagres aldri.
