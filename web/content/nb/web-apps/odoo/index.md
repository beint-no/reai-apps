---
title: "Integrasjon mellom Odoo og regnskap"
seoTitle: "Odoo fakturaer til ReAI | Gratis integrasjon"
description: "Hent bokførte kundefakturaer og kreditnotaer fra Odoo via API og importer dem i ReAI med fakturanummer, linjer, MVA og valuta fra Odoo. Gratis og åpen kildekode."
summary: "Hent bokførte fakturaer og kreditnotaer fra Odoo for en periode og importer dem i ReAI med Odoo-nummeret."
industry: operations
webAppUrl: /app/odoo/
sourcePath: web/worker/apps/odoo/
highlights:
  - "Leser fakturaer gjennom Odoo sitt JSON-2 API med API-nøkkelen din"
  - "Beholder fakturanummer, linjer, MVA-sats og valuta fra Odoo"
  - "Finner kunden på organisasjonsnummer eller e-post, ellers opprettes kunden"
---

## Dette kommer over i ReAI

Integrasjonen henter bokførte kundefakturaer og kreditnotaer med fakturadato i perioden du velger. Hver faktura blir importert i ReAI med samme nummer som i Odoo og bokført av ReAI. Passer når du selger i Odoo og fører regnskapet i ReAI, eller når du flytter fra Odoo til ReAI.

| Fra Odoo | I ReAI |
| --- | --- |
| Kundefaktura | Importert faktura med nummeret fra Odoo |
| Kreditnota | Importert kreditnota med negativt beløp |
| Fakturalinje | Linje uten MVA, med MVA-kode for satsen |
| Kunde | Eksisterende kunde funnet på organisasjonsnummer eller e-post, ellers ny kunde |
| Øreavrunding | Avrunding på fakturaen |

Utkast, kansellerte fakturaer, leverandørfakturaer og linjer med flere avgifter blir stående i Odoo. Betalinger blir ikke hentet. Avstem dem mot banken i ReAI. Kreditnotaer kobler du til den opprinnelige fakturaen i ReAI.

## Slik kommer du i gang

1. Integrasjonen krever Odoo 19 eller nyere. På Odoo Online er eksternt API en del av planen Custom.
2. I Odoo klikker du på profilbildet ditt øverst til høyre og velger **My Preferences**.
3. Åpne fanen **Sikkerhet** (Security), klikk **Add API Key**, gi nøkkelen et navn og en varighet, og kopier nøkkelen.
4. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
5. Fyll inn adressen til Odoo, for eksempel https://firma.odoo.com, databasenavnet hvis serveren har flere databaser, API-nøkkelen og perioden.
6. Kontroller beløpene og klikk **Import** for hver faktura.

Brukeren som eier nøkkelen, må ha lesetilgang til fakturering i Odoo. Nøkkelen brukes bare til disse forespørslene og lagres aldri.
