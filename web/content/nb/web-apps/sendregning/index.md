---
title: "Integrasjon mellom SendRegning og regnskap"
seoTitle: "SendRegning fakturaer til ReAI | Gratis integrasjon"
description: "Hent fakturaer og kreditnotaer fra SendRegning via API og importer dem i ReAI med samme nummer, linjer, MVA og KID. Gratis og åpen kildekode."
summary: "Hent månedens fakturaer og kreditnotaer fra SendRegning og bokfør dem i ReAI med nummeret fra SendRegning."
industry: operations
webAppUrl: /app/sendregning/
sourcePath: web/worker/apps/sendregning/
highlights:
  - "Leser fakturaer og kreditnotaer fra SendRegning med din vanlige innlogging"
  - "Beholder fakturanummer, linjer, valuta, MVA og KID fra SendRegning"
  - "Bokfører kundefordring, salg og utgående MVA i ReAI"
---

## Dette kommer over i ReAI

Integrasjonen henter fakturaer og kreditnotaer med fakturadato i måneden du velger. Hver faktura blir importert i ReAI med samme nummer og KID som i SendRegning og bokført som en vanlig faktura. Du kan bruke den løpende mens du fakturerer i SendRegning, eller når du flytter faktureringen til ReAI.

| Fra SendRegning | I ReAI |
| --- | --- |
| Faktura | Importert faktura med nummeret fra SendRegning, bokført |
| Kreditnota | Importert kreditnota, koblet til fakturaen den krediterer når den ligger i ReAI |
| Fakturalinje | Linje uten MVA, med MVA-kode for satsen |
| KID | Betalingsreferanse på fakturaen |
| Mottaker | Eksisterende kunde funnet på organisasjonsnummer eller e-post, ellers ny kunde |

Innbetalinger hentes ikke. De avstemmes mot fakturaene i bankavstemmingen i ReAI. Originalfakturaene blir liggende i SendRegning, som oppbevarer dem så lenge loven krever.

## Slik kommer du i gang

1. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
2. Skriv inn e-postadressen og passordet du logger inn med på sendregning.no.
3. Har innloggingen tilgang til flere kontoer i SendRegning, viser integrasjonen kontoene med ID. Skriv inn ID for kontoen du vil hente fra.
4. Velg måned og hent dokumentene.
5. Kontroller beløpene og klikk **Import** for hver faktura og kreditnota.

Innloggingen brukes bare til disse forespørslene og lagres aldri.
