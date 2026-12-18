---
title: "Integrasjon mellom OfficeRnD og regnskap"
seoTitle: "OfficeRnD fakturaer til ReAI | Gratis integrasjon"
description: "Hent fakturaer og kreditnotaer fra OfficeRnD Flex via API og importer dem i ReAI med fakturanummer, linjer, MVA og PDF. Gratis og åpen kildekode."
summary: "Importer fakturaer og kreditnotaer fra OfficeRnD i ReAI med originalt nummer og PDF."
industry: real-estate
webAppUrl: /app/officernd/
sourcePath: web/worker/apps/officernd/
highlights:
  - "Leser fakturaer og kreditnotaer fra OfficeRnD API v2 med en egen applikasjon"
  - "Beholder fakturanummer, linjer, MVA, inntektskonto og PDF fra OfficeRnD"
  - "Bokfører fakturaen på kunden i ReAI, med sperre mot dobbel import"
---

## Dette kommer over i ReAI

Integrasjonen henter fakturaer og kreditnotaer med fakturadato i perioden du velger. Hver faktura importeres i ReAI med samme nummer og bokføres på kunden.

| Fra OfficeRnD | I ReAI |
| --- | --- |
| Faktura | Importert faktura med nummeret og forfallsdatoen fra OfficeRnD |
| Kreditnota | Importert kreditnota med negative beløp |
| Fakturalinje | Linje med beløp og MVA fra OfficeRnD og MVA-kode for satsen |
| Inntektskonto (revenue account) | Kontoen med samme kode i ReAI hvis den finnes, ellers `3000`, `3010`, `3020` eller `3100` etter sats |
| Selskap eller medlem | Eksisterende kunde funnet på organisasjonsnummer, e-post eller navn, ellers ny kunde |
| PDF | Vedlegg på fakturaen |

Linjer uten MVA får koden du velger, for eksempel unntatt for utleie av kontorplass. Utkast og annullerte fakturaer blir stående i OfficeRnD. Betalinger avstemmes mot banken i ReAI.

## Slik kommer du i gang

1. Gå til **Settings → Data & Extensibility → Developer Tools** i OfficeRnD og opprett en applikasjon med lesetilgang til payments, payment documents, revenue accounts, companies og members.
2. Klikk **View** ved applikasjonen og kopier **Client ID** og **Client secret**.
3. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
4. Fyll inn organisasjonsnavnet fra adressen til OfficeRnD (det som står etter `app.officernd.com/`), client ID, secret og periode.
5. Velg MVA-kode for linjer med 0 %, hent fakturaene og klikk **Import** for hver faktura.

Nøkkelen brukes bare til disse forespørslene og lagres aldri.
