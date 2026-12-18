---
title: "Integrasjon mellom Kustom og regnskap"
seoTitle: "Kustom utbetalinger til ReAI | Gratis integrasjon"
description: "Hent utbetalinger fra Kustom Settlements API og lag et balansert bilag til kontroll i ReAI for hver utbetaling, med bank, oppgjørskonto og gebyrer. Gratis og åpen kildekode."
summary: "Før hver Kustom utbetaling i ReAI som et balansert bilag med salg, returer og gebyrer."
industry: payments
webAppUrl: /app/kustom/
sourcePath: web/worker/apps/kustom/
highlights:
  - "Leser utbetalingene fra Kustom Settlements API med dine egne API-nøkler"
  - "Ett balansert bilag til kontroll per utbetaling"
  - "Samme oppgjørskonto 1579 som ReAI bruker for Kustom i WooCommerce"
---

## Dette kommer over i ReAI

Integrasjonen henter utbetalingene Kustom laget i valgt måned. For hver utbetaling i selskapets valuta lager den et bilag til kontroll i ReAI, datert på utbetalingsdagen.

| Fra Kustom | I ReAI |
| --- | --- |
| Utbetalt beløp | Debet bankkontoen du velger |
| Salg | Kredit underkonto på 1579 for Kustom |
| Returer og tilbakeføringer | Debet 1579 |
| Gebyrer og MVA på gebyrene | Debet gebyrkonto, standard 7770 |
| Tilbakebetalte gebyrer | Kredit gebyrkonto |
| Tilbakeholdt beløp, frigitt beløp og gjeld til Kustom | 1579 |

Alle linjene får MVA-kode 0. Salgsinntekt og utgående MVA kommer fra fakturaene dine, ikke fra utbetalingen.

Bruker du WooCommerce med Kustom og lar ReAI føre betalingene, debiteres de på en underkonto på 1579. Velg den samme underkontoen her, så viser kontoen det Kustom fortsatt skylder deg.

Gebyroppgjør som Kustom krever inn med faktura, gjeldsoppgjør og utbetalinger i annen valuta enn selskapets blir ikke bokført. Bokfør dem manuelt.

## Slik kommer du i gang

1. Logg inn i Kustom Portal, åpne **Developers** og **API**, og klikk **Generate new**. Du trenger rollen admin eller super admin.
2. Kopier API-brukernavnet (Key ID) og API-passordet. Passordet vises bare én gang.
3. Opprett en underkonto på 1579 for Kustom i ReAI hvis du ikke har en.
4. Klikk **Åpne integrasjon**, koble til ReAI og velg selskap.
5. Lim inn nøklene, velg måned, bankkonto og underkonto, og hent utbetalingene.
6. Kontroller hver utbetaling mot oppgjørsrapporten i Kustom Portal og klikk **Create review voucher**.

Nøklene brukes bare til disse forespørslene og lagres aldri.
