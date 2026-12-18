---
title: "Integrasjon mellom Telaris og regnskap"
seoTitle: "Telaris fakturaer til ReAI | Gratis integrasjon"
description: "Hent fakturaer og kreditnotaer fra Telaris via API og importer dem i ReAI med fakturanummer, linjer, MVA og original PDF. Gratis og åpen kildekode."
summary: "Hent fakturaer og kreditnotaer fra Telaris og importer dem i ReAI med nummeret fra Telaris."
industry: operations
webAppUrl: /app/telaris/
sourcePath: web/worker/apps/telaris/
highlights:
  - "Leser fakturaer og kreditnotaer fra Telaris API v3"
  - "Beholder fakturanummer, KID, linjer, valuta og MVA fra Telaris"
  - "Finner kunden i ReAI på organisasjonsnummer eller e-post, ellers opprettes den"
---

## Dette kommer over i ReAI

Integrasjonen henter fakturaer og kreditnotaer fra Telaris for perioden du velger. Hver faktura blir importert i ReAI med samme nummer og bokført, med den originale PDF-en fra Telaris som vedlegg.

| Fra Telaris | I ReAI |
| --- | --- |
| Faktura | Importert faktura med nummer og KID fra Telaris |
| Kreditnota | Importert kreditnota med negativt beløp |
| Fakturalinje | Ordrelinje uten MVA, med MVA-kode for satsen |
| Kunde | Eksisterende kunde funnet på organisasjonsnummer eller e-post, ellers ny kunde |

Fakturaer som Telaris allerede har overført til et regnskapssystem, blir stående for å unngå dobbel bokføring. Det samme gjelder avskrevne fakturaer og fakturaer der linjene ikke stemmer med totalen. Innbetalinger hentes ikke; dem avstemmer du mot banken i ReAI.

## Slik kommer du i gang

1. En administrator i Telaris oppretter en API-bruker under **Admin** (Users) med tilgangene `finance.invoice.read` og `customer.read`, og gir deg den offentlige nøkkelen (sk_prod_…).
2. Logg inn på api.telaris.no, velg **Add new API connection**, lim inn den offentlige nøkkelen og kopier den private nøkkelen (pk_prod_…).
3. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
4. Lim inn den private nøkkelen, velg datoer og hent fakturaene.
5. Kontroller beløpene og klikk **Import** for hver faktura.

Nøkkelen brukes bare til disse forespørslene og lagres aldri. Fakturadelen av Telaris API v3 er ny, så kontroller de første fakturaene ekstra nøye.
